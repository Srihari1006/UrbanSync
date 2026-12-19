import express from 'express';
import Complaint from '../models/Complaint.js';
import Department from '../models/Department.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import { authenticate, optionalAuth } from '../middleware/auth.js';
import { canAccessDepartmentRecord, requireRole } from '../middleware/roleCheck.js';
import {
  createIncomingComplaint,
  transitionComplaintStatus,
} from '../services/complaintService.js';
import { mergeReportIntoMaster } from '../services/duplicateService.js';
import { calculateSlaDeadline } from '../services/slaService.js';
import { notifyComplaintCitizens } from '../services/notificationService.js';

const router = express.Router();

function sanitizePublicComplaint(c) {
  const obj = c.toObject ? c.toObject() : { ...c };
  delete obj.phone;
  delete obj.email;
  delete obj.mergedReports;
  return obj;
}

/* ── Public Dashboard Summary ── */
router.get('/public/summary', async (req, res) => {
  try {
    const now = new Date();
    const baseFilter = { isDuplicate: false };

    const [
      total,
      pending,
      pendingReview,
      inProgress,
      resolved,
      rejected,
      reopened,
      overdue,
      escalated,
      byCategoryAgg,
      byDepartmentAgg,
      resolvedDocs,
    ] = await Promise.all([
      Complaint.countDocuments(baseFilter),
      Complaint.countDocuments({ ...baseFilter, status: 'Pending' }),
      Complaint.countDocuments({ ...baseFilter, status: 'Pending Review' }),
      Complaint.countDocuments({ ...baseFilter, status: 'In Progress' }),
      Complaint.countDocuments({ ...baseFilter, status: 'Resolved' }),
      Complaint.countDocuments({ ...baseFilter, status: 'Rejected' }),
      Complaint.countDocuments({ ...baseFilter, status: 'Reopened' }),
      Complaint.countDocuments({
        ...baseFilter,
        slaDeadline: { $ne: null, $lt: now },
        status: { $nin: ['Resolved', 'Rejected'] },
      }),
      Complaint.countDocuments({ ...baseFilter, escalated: true }),
      Complaint.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      Complaint.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: '$department',
            total: { $sum: 1 },
            resolved: { $sum: { $cond: [{ $eq: ['$status', 'Resolved'] }, 1, 0] } },
            pending: { $sum: { $cond: [{ $eq: ['$status', 'Pending'] }, 1, 0] } },
            inProgress: { $sum: { $cond: [{ $eq: ['$status', 'In Progress'] }, 1, 0] } },
          },
        },
        { $sort: { total: -1 } },
      ]),
      Complaint.find({ ...baseFilter, status: 'Resolved', resolvedDate: { $ne: null } })
        .select('date resolvedDate')
        .lean(),
    ]);

    const avgHours = resolvedDocs.length
      ? Math.round(
          resolvedDocs.reduce(
            (sum, c) => sum + (new Date(c.resolvedDate) - new Date(c.date)) / (1000 * 3600),
            0
          ) / resolvedDocs.length
        )
      : 0;

    res.json({
      stats: {
        total,
        pending,
        pendingReview,
        inProgress,
        resolved,
        rejected,
        reopened,
        overdue,
        escalated,
        avgHours,
      },
      byCategory: byCategoryAgg.map((x) => ({ category: x._id || 'Other', count: x.count })),
      byDepartment: byDepartmentAgg.map((x) => ({
        department: x._id || 'General Public Services Dept',
        total: x.total,
        resolved: x.resolved,
        pending: x.pending,
        inProgress: x.inProgress,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load public summary', detail: err.message });
  }
});

/* ── Public Map Markers (PII stripped) ── */
router.get('/public/map', async (req, res) => {
  try {
    const complaints = await Complaint.find({ isDuplicate: false })
      .select(
        'id title category department priority status area landmark lat lng mergedCount escalated slaDeadline date resolvedDate'
      )
      .sort({ date: -1 })
      .limit(200)
      .lean();
    res.json(complaints);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load public map', detail: err.message });
  }
});

/* ── List Complaints (RBAC-scoped when authenticated, PII-masked when public) ── */
router.get('/', optionalAuth, async (req, res) => {
  try {
    const filter = { isDuplicate: false };
    if (req.query.includeDuplicates === 'true' && req.user?.role === 'admin') {
      delete filter.isDuplicate;
    }
    if (req.query.status) filter.status = req.query.status;
    if (req.query.priority) filter.priority = req.query.priority;
    if (req.query.escalated === 'true') filter.escalated = true;
    if (req.query.duplicateStatus) filter.duplicateStatus = req.query.duplicateStatus;
    if (req.query.channel) filter.channel = req.query.channel;

    if (req.user?.role === 'department') {
      filter.department = req.user.department;
    } else if (req.query.department) {
      filter.department = req.query.department;
    }

    const complaints = await Complaint.find(filter).sort({ date: -1 }).lean();

    if (!req.user) {
      return res.json(complaints.map(sanitizePublicComplaint));
    }
    res.json(complaints);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch complaints' });
  }
});

/* ── Get Single Complaint by Case ID (or Merged Report ID) ── */
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const requestedId = req.params.id;
    let complaint = await Complaint.findOne({ id: requestedId });
    let isMerged = false;

    if (complaint && complaint.isDuplicate && complaint.masterComplaintId) {
      const master = await Complaint.findOne({ id: complaint.masterComplaintId });
      if (master) {
        complaint = master;
        isMerged = true;
      }
    } else if (!complaint) {
      complaint = await Complaint.findOne({ 'mergedReports.reportId': requestedId });
      if (complaint) {
        isMerged = true;
      }
    }

    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const payload =
      !req.user || !canAccessDepartmentRecord(req.user, complaint.department)
        ? sanitizePublicComplaint(complaint)
        : complaint.toObject();

    res.json({
      ...payload,
      requestedId,
      isMerged,
      masterComplaintId: complaint.id,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch complaint' });
  }
});

/* ── Multi-Channel Complaint Intake ── */
router.post('/', optionalAuth, async (req, res) => {
  try {
    const channel = req.body?.channel || 'web';
    if (channel !== 'web' && !req.user) {
      return res.status(401).json({
        error: `Authentication required to submit ${channel} complaints.`,
      });
    }

    const result = await createIncomingComplaint(req.body || {});
    res.status(201).json(result);
  } catch (err) {
    console.error('Save error:', err);
    res
      .status(err.statusCode || 500)
      .json({ error: err.message || 'Failed to save complaint', detail: err.message });
  }
});

/* ── Backward-compatible Update Route (CivicPulse Authority.jsx) ── */
router.put('/:id', optionalAuth, async (req, res) => {
  try {
    const complaint = await Complaint.findOne({ id: req.params.id });
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (req.user && !canAccessDepartmentRecord(req.user, complaint.department)) {
      return res.status(403).json({ error: 'Access denied for this department complaint.' });
    }

    const { status, officer, officerPhone, note } = req.body || {};
    const updated = await transitionComplaintStatus(complaint, {
      newStatus: status,
      officer,
      officerPhone,
      note,
      actor: req.user || { role: 'admin', name: 'Authority' },
    });

    res.json(updated);
  } catch (err) {
    console.error('Update error:', err);
    res
      .status(err.statusCode || 500)
      .json({ error: err.message || 'Failed to update complaint', detail: err.message });
  }
});

/* ── Lifecycle Status Transition (Protected) ── */
router.patch('/:id/status', authenticate, requireRole('admin', 'department'), async (req, res) => {
  try {
    const complaint = await Complaint.findOne({ id: req.params.id });
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (!canAccessDepartmentRecord(req.user, complaint.department)) {
      return res.status(403).json({ error: 'Access denied for this department complaint.' });
    }

    const { status, officer, officerPhone, note } = req.body || {};
    const updated = await transitionComplaintStatus(complaint, {
      newStatus: status,
      officer,
      officerPhone,
      note,
      actor: req.user,
    });

    res.json(updated);
  } catch (err) {
    res
      .status(err.statusCode || 500)
      .json({ error: err.message || 'Failed to update complaint status' });
  }
});

/* ── Controlled Department Assignment (Admin Only) ── */
router.patch('/:id/assign', authenticate, requireRole('admin'), async (req, res) => {
  try {
    const complaint = await Complaint.findOne({ id: req.params.id });
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const { department, officer, officerPhone, priority } = req.body || {};
    if (department) {
      const deptDoc = await Department.findOne({ name: department }).lean();
      if (!deptDoc) {
        return res.status(400).json({ error: `Invalid department: "${department}"` });
      }
      complaint.department = deptDoc.name;
    }

    if (officer !== undefined) complaint.officer = officer;
    if (officerPhone !== undefined) complaint.officerPhone = officerPhone;
    if (priority && ['low', 'medium', 'high'].includes(priority)) {
      complaint.priority = priority;
    }

    const { slaHours, slaDeadline } = await calculateSlaDeadline({
      departmentName: complaint.department,
      priority: complaint.priority,
      baseDate: complaint.date || new Date(),
    });
    complaint.slaHours = slaHours;
    complaint.slaDeadline = slaDeadline;

    const note = `Assigned to ${complaint.department}${
      complaint.officer ? ` (Officer: ${complaint.officer})` : ''
    }`;
    complaint.updates.push({
      status: complaint.status,
      time: new Date(),
      note,
      done: true,
    });

    await complaint.save();

    await ComplaintHistory.create({
      complaintId: complaint.id,
      action: 'assigned',
      previousStatus: complaint.status,
      newStatus: complaint.status,
      actorType: 'admin',
      actorId: req.user.id,
      actorName: req.user.name,
      note,
    });

    await notifyComplaintCitizens(complaint, {
      event: 'assigned',
      dedupePrefix: `assigned:${complaint.id}:${complaint.department}:${complaint.officer}`,
      message: `UrbanSync Update: Complaint "${complaint.title}" (${complaint.id}) has been assigned to ${complaint.department}.`,
    });

    res.json(complaint);
  } catch (err) {
    res.status(500).json({ error: 'Failed to assign complaint', detail: err.message });
  }
});

/* ── Manual Merge Duplicate into Master Complaint ── */
router.post('/:id/merge', authenticate, requireRole('admin', 'department'), async (req, res) => {
  try {
    const child = await Complaint.findOne({ id: req.params.id });
    if (!child) return res.status(404).json({ error: 'Candidate complaint not found' });

    if (!canAccessDepartmentRecord(req.user, child.department)) {
      return res.status(403).json({ error: 'Access denied for this department complaint.' });
    }

    if (child.isDuplicate) {
      return res.status(400).json({ error: `Complaint ${child.id} is already merged into ${child.masterComplaintId}.` });
    }

    const { masterComplaintId } = req.body || {};
    if (!masterComplaintId) {
      return res.status(400).json({ error: 'masterComplaintId is required.' });
    }
    if (masterComplaintId === child.id) {
      return res.status(400).json({ error: 'Cannot merge a complaint into itself.' });
    }

    const { master } = await mergeReportIntoMaster({
      masterComplaintId,
      reportId: child.id,
      incomingReport: {
        channel: child.channel,
        channelRef: child.channelRef,
        name: child.name,
        phone: child.phone,
        email: child.email,
        title: child.title,
        description: child.description,
        photos: child.photos,
        lat: child.lat,
        lng: child.lng,
        date: child.date,
      },
      confidence: child.duplicateConfidence || 1,
      reason: `Manually merged by ${req.user.name}`,
      actorType: req.user.role,
      actorId: req.user.id,
      actorName: req.user.name,
    });

    child.isDuplicate = true;
    child.masterComplaintId = master.id;
    child.duplicateStatus = 'confirmed_duplicate';
    child.status = master.status;
    await child.save();

    await ComplaintHistory.create({
      complaintId: child.id,
      action: 'review_resolved',
      previousStatus: 'Pending Review',
      newStatus: master.status,
      actorType: req.user.role,
      actorId: req.user.id,
      actorName: req.user.name,
      note: `Marked as duplicate and merged into master case ${master.id}.`,
    });

    await notifyComplaintCitizens(master, {
      event: 'merged',
      dedupePrefix: `manual-merge:${child.id}`,
      message: `UrbanSync Update: Report ${child.id} has been consolidated into master case ${master.id} (${master.department}).`,
    });

    res.json({ merged: true, masterComplaintId: master.id, master, child });
  } catch (err) {
    res.status(500).json({ error: 'Failed to merge complaint', detail: err.message });
  }
});

/* ── Dismiss Duplicate Flag from Human Review Queue ── */
router.post(
  '/:id/dismiss-duplicate',
  authenticate,
  requireRole('admin', 'department'),
  async (req, res) => {
    try {
      const complaint = await Complaint.findOne({ id: req.params.id });
      if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

      if (!canAccessDepartmentRecord(req.user, complaint.department)) {
        return res.status(403).json({ error: 'Access denied for this department complaint.' });
      }

      const prevStatus = complaint.status;
      complaint.duplicateStatus = 'dismissed';
      if (complaint.status === 'Pending Review') {
        complaint.status = 'Pending';
      }
      await complaint.save();

      await ComplaintHistory.create({
        complaintId: complaint.id,
        action: 'review_resolved',
        previousStatus: prevStatus,
        newStatus: complaint.status,
        actorType: req.user.role,
        actorId: req.user.id,
        actorName: req.user.name,
        note: 'Duplicate match dismissed; complaint kept as independent case.',
      });

      res.json({ dismissed: true, complaint });
    } catch (err) {
      res.status(500).json({ error: 'Failed to dismiss duplicate', detail: err.message });
    }
  }
);

/* ── Complaint Audit History ── */
router.get('/:id/history', authenticate, requireRole('admin', 'department'), async (req, res) => {
  try {
    const complaint = await Complaint.findOne({ id: req.params.id }).select('department').lean();
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (!canAccessDepartmentRecord(req.user, complaint.department)) {
      return res.status(403).json({ error: 'Access denied for this department complaint.' });
    }

    const history = await ComplaintHistory.find({ complaintId: req.params.id })
      .sort({ timestamp: -1 })
      .lean();
    res.json({ history });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch complaint history', detail: err.message });
  }
});

export default router;
