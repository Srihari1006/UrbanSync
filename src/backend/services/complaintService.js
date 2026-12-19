import Complaint from '../models/Complaint.js';
import Department from '../models/Department.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import {
  ALLOWED_STATUS_TRANSITIONS,
  CATEGORY_TO_DEPARTMENT,
  CONTROLLED_CATEGORIES,
  CONTROLLED_DEPARTMENTS,
  LEGACY_TO_CONTROLLED_CATEGORY,
} from '../config/constants.js';
import { generateCaseId } from '../utils/idGenerator.js';
import { classifyComplaint } from './geminiService.js';
import { evaluateDuplicates, mergeReportIntoMaster } from './duplicateService.js';
import { calculateSlaDeadline } from './slaService.js';
import { notifyComplaintCitizens } from './notificationService.js';

export function resolveControlledCategory(rawCategory, aiCategory) {
  if (rawCategory && LEGACY_TO_CONTROLLED_CATEGORY[rawCategory]) {
    return LEGACY_TO_CONTROLLED_CATEGORY[rawCategory];
  }
  if (rawCategory && CONTROLLED_CATEGORIES.includes(rawCategory)) {
    return rawCategory;
  }
  if (aiCategory && CONTROLLED_CATEGORIES.includes(aiCategory)) {
    return aiCategory;
  }
  return 'Other';
}

export async function validateDepartmentName(candidateDept, category) {
  const mapped = CATEGORY_TO_DEPARTMENT[category] || 'General Public Services Dept';
  const targetName = CONTROLLED_DEPARTMENTS.includes(candidateDept) ? candidateDept : mapped;

  const deptDoc = await Department.findOne({ name: targetName }).lean();
  if (deptDoc) return deptDoc.name;

  return mapped;
}

/**
 * Unified multi-channel complaint intake pipeline.
 */
export async function createIncomingComplaint(payload, options = {}) {
  const title = String(payload.title || payload.description || '').trim().slice(0, 120);
  const description = String(payload.description || payload.title || '').trim();
  if (!title || !description) {
    const err = new Error('Complaint title or description is required.');
    err.statusCode = 400;
    throw err;
  }

  const channel = ['web', 'phone', 'letter', 'social_media'].includes(payload.channel)
    ? payload.channel
    : 'web';

  // 1. Atomic unique case ID
  const caseId = await generateCaseId();

  // 2. Gemini classification (never mutates DB directly)
  const aiAnalysis = await classifyComplaint(
    {
      title,
      description,
      categoryHint: payload.category,
      area: payload.area,
      landmark: payload.landmark,
      photos: payload.photos,
    },
    options.geminiOptions
  );

  // 3. Backend validation of category, department, priority
  const category = resolveControlledCategory(payload.category, aiAnalysis.category);
  const department = await validateDepartmentName(aiAnalysis.department, category);
  const priority = ['low', 'medium', 'high'].includes(payload.priority)
    ? payload.priority
    : ['low', 'medium', 'high'].includes(aiAnalysis.priority)
    ? aiAnalysis.priority
    : 'medium';

  // 4. Geospatial + Gemini duplicate detection
  const dupEval = await evaluateDuplicates(
    {
      title,
      description,
      category,
      area: payload.area || aiAnalysis.extractedLocation || '',
      landmark: payload.landmark || '',
      lat: payload.lat,
      lng: payload.lng,
    },
    options
  );

  // 5A. Auto-merge if >= 0.85 confidence
  if (dupEval.decision === 'auto_merged' && dupEval.masterComplaint) {
    const { master } = await mergeReportIntoMaster({
      masterComplaintId: dupEval.masterComplaint.id,
      reportId: caseId,
      incomingReport: { ...payload, title, description, channel },
      confidence: dupEval.confidence,
      reason: dupEval.reason,
      actorType: 'ai',
      actorName: 'Gemini Duplicate Detector',
    });

    // Notify all citizens (including newly merged reporter)
    if (payload.phone) {
      await notifyComplaintCitizens(
        master,
        {
          event: 'merged',
          dedupePrefix: `merged:${caseId}`,
          message: `UrbanSync Update: Your report (${caseId}) was linked to existing case ${master.id} (${master.department}) for faster consolidated resolution.`,
        },
        options.notifyOptions
      );
    }

    return {
      id: master.id,
      reportId: caseId,
      merged: true,
      masterComplaintId: master.id,
      duplicateStatus: 'auto_merged',
      duplicateConfidence: dupEval.confidence,
      category: master.category,
      department: master.department,
      priority: master.priority,
      status: master.status,
      slaDeadline: master.slaDeadline,
      aiAnalysis,
      complaint: master,
    };
  }

  // 5B. Create new master complaint (or Pending Review if 0.60 - 0.84)
  const initialStatus = dupEval.decision === 'needs_review' ? 'Pending Review' : 'Pending';
  const duplicateStatus = dupEval.decision === 'needs_review' ? 'needs_review' : 'unique';
  const now = new Date();
  const { slaHours, slaDeadline } = await calculateSlaDeadline({
    departmentName: department,
    priority,
    baseDate: now,
  });

  const complaintData = {
    id: caseId,
    name: payload.name || '',
    phone: payload.phone || '',
    email: payload.email || '',
    title,
    category,
    department,
    area: payload.area || aiAnalysis.extractedLocation || '',
    landmark: payload.landmark || '',
    description,
    priority,
    status: initialStatus,
    officer: payload.officer || '',
    officerPhone: payload.officerPhone || '',
    lat: dupEval.coordinates ? String(dupEval.coordinates[1]) : '',
    lng: dupEval.coordinates ? String(dupEval.coordinates[0]) : '',
    photos: Array.isArray(payload.photos) ? payload.photos : [],
    date: now,
    channel,
    channelRef: payload.channelRef || '',
    isDuplicate: false,
    masterComplaintId: null,
    duplicateStatus,
    duplicateConfidence: dupEval.confidence,
    duplicateCandidates: dupEval.candidates,
    mergedCount: 1,
    aiAnalysis,
    slaHours,
    slaDeadline,
    updates: [
      {
        status: 'Received',
        time: now,
        note: `Complaint registered via ${channel}. Routed to ${department}.`,
        done: true,
      },
    ],
  };

  if (dupEval.coordinates) {
    complaintData.location = {
      type: 'Point',
      coordinates: dupEval.coordinates,
    };
  }

  const complaint = await Complaint.create(complaintData);

  // Post-insert reconciliation: if two simultaneous requests both passed initial
  // geospatial search before either was written, reconcile the newer one into the
  // earlier master complaint (id < complaint.id) created within the last 60 seconds.
  if (dupEval.hasValidCoords && duplicateStatus === 'unique') {
    const raceWindowStart = new Date(now.getTime() - 60 * 1000);
    const raceEval = await evaluateDuplicates(
      {
        title,
        description,
        category,
        area: payload.area || aiAnalysis.extractedLocation || '',
        landmark: payload.landmark || '',
        lat: payload.lat,
        lng: payload.lng,
      },
      {
        ...options,
        onlyEarlierThanId: complaint.id,
        createdAfter: raceWindowStart,
      }
    );

    if (raceEval.decision === 'auto_merged' && raceEval.masterComplaint) {
      const { master } = await mergeReportIntoMaster({
        masterComplaintId: raceEval.masterComplaint.id,
        reportId: complaint.id,
        incomingReport: { ...payload, title, description, channel, date: now },
        confidence: raceEval.confidence,
        reason: `Concurrent race reconciliation: ${raceEval.reason}`,
        actorType: 'system',
        actorName: 'Concurrent Duplicate Reconciler',
      });

      await Complaint.findOneAndUpdate(
        { id: complaint.id },
        {
          $set: {
            isDuplicate: true,
            masterComplaintId: master.id,
            duplicateStatus: 'auto_merged',
            duplicateConfidence: raceEval.confidence,
            status: master.status,
          },
        }
      );

      if (payload.phone) {
        await notifyComplaintCitizens(
          master,
          {
            event: 'merged',
            dedupePrefix: `merged:${complaint.id}`,
            message: `UrbanSync Update: Your report (${complaint.id}) was linked to existing case ${master.id} (${master.department}) for faster consolidated resolution.`,
          },
          options.notifyOptions
        );
      }

      return {
        id: master.id,
        reportId: complaint.id,
        merged: true,
        masterComplaintId: master.id,
        duplicateStatus: 'auto_merged',
        duplicateConfidence: raceEval.confidence,
        category: master.category,
        department: master.department,
        priority: master.priority,
        status: master.status,
        slaDeadline: master.slaDeadline,
        aiAnalysis,
        complaint: master,
      };
    }
  }

  await ComplaintHistory.create({
    complaintId: complaint.id,
    action: 'created',
    previousStatus: '',
    newStatus: initialStatus,
    actorType: channel === 'web' ? 'citizen' : 'system',
    actorName: payload.name || channel,
    note: `Complaint created via ${channel}. SLA deadline: ${slaDeadline.toISOString()} (${slaHours}h).`,
    metadata: { channel, duplicateStatus, aiSource: aiAnalysis.source },
  });

  if (payload.phone) {
    await notifyComplaintCitizens(
      complaint,
      {
        event: 'submitted',
        dedupePrefix: `submitted:${complaint.id}`,
        message: `UrbanSync Registered: Your complaint "${complaint.title}" (${complaint.id}) has been assigned to ${complaint.department}.`,
      },
      options.notifyOptions
    );
  }

  return {
    id: complaint.id,
    reportId: complaint.id,
    merged: false,
    masterComplaintId: complaint.id,
    duplicateStatus,
    duplicateConfidence: dupEval.confidence,
    category: complaint.category,
    department: complaint.department,
    priority: complaint.priority,
    status: complaint.status,
    slaDeadline: complaint.slaDeadline,
    aiAnalysis,
    complaint,
  };
}

export async function transitionComplaintStatus(
  complaint,
  { newStatus, officer, officerPhone, note, actor },
  options = {}
) {
  const prevStatus = complaint.status;

  if (newStatus && newStatus !== prevStatus) {
    const allowed = ALLOWED_STATUS_TRANSITIONS[prevStatus] || [];
    if (!allowed.includes(newStatus)) {
      const err = new Error(
        `Invalid status transition from "${prevStatus}" to "${newStatus}". Allowed: ${allowed.join(', ') || 'none'}`
      );
      err.statusCode = 400;
      throw err;
    }
    if (newStatus === 'Rejected' && (!note || !note.trim())) {
      const err = new Error('A rejection note/reason is required when setting status to Rejected.');
      err.statusCode = 400;
      throw err;
    }
    complaint.status = newStatus;
  }

  if (officer !== undefined) complaint.officer = officer;
  if (officerPhone !== undefined) complaint.officerPhone = officerPhone;

  if (complaint.status === 'Resolved' && !complaint.resolvedDate) {
    complaint.resolvedDate = new Date();
  }
  if (complaint.status === 'Reopened') {
    complaint.resolvedDate = null;
    const { slaHours, slaDeadline } = await calculateSlaDeadline({
      departmentName: complaint.department,
      priority: complaint.priority,
    });
    complaint.slaHours = slaHours;
    complaint.slaDeadline = slaDeadline;
  }

  const updateNote = note || `Status updated to "${complaint.status}"`;
  complaint.updates.push({
    status: complaint.status,
    time: new Date(),
    note: updateNote,
    done: complaint.status === 'Resolved',
    active: complaint.status === 'In Progress',
    rejected: complaint.status === 'Rejected',
  });

  await complaint.save();

  const action =
    complaint.status === 'Reopened'
      ? 'reopened'
      : newStatus && newStatus !== prevStatus
      ? 'status_changed'
      : 'assigned';

  await ComplaintHistory.create({
    complaintId: complaint.id,
    action,
    previousStatus: prevStatus,
    newStatus: complaint.status,
    actorType: actor?.role || 'admin',
    actorId: actor?.id || '',
    actorName: actor?.name || 'Authority',
    note: updateNote,
  });

  if (['In Progress', 'Resolved', 'Rejected', 'Reopened'].includes(complaint.status)) {
    const event = complaint.status === 'Resolved' ? 'resolved' : 'status_update';
    await notifyComplaintCitizens(
      complaint,
      {
        event,
        dedupePrefix: `status:${complaint.id}:${complaint.status}:${complaint.updates.length}`,
        message: `UrbanSync Update: Complaint "${complaint.title}" (${complaint.id}) is now ${complaint.status}.${
          complaint.officer ? ` Officer: ${complaint.officer}.` : ''
        }`,
      },
      options.notifyOptions
    );
  }

  return complaint;
}
