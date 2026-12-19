import express from 'express';
import Escalation from '../models/Escalation.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessDepartmentRecord, requireRole } from '../middleware/roleCheck.js';
import { runEscalationSweep } from '../services/slaService.js';

const router = express.Router();

router.get('/', authenticate, requireRole('admin', 'department'), async (req, res) => {
  try {
    const filter = {};
    if (req.user.role === 'department') {
      filter.department = req.user.department;
    } else if (req.query.department) {
      filter.department = req.query.department;
    }
    if (req.query.acknowledged === 'true') filter.acknowledged = true;
    if (req.query.acknowledged === 'false') filter.acknowledged = false;

    const escalations = await Escalation.find(filter).sort({ escalatedAt: -1 }).lean();
    res.json({ escalations });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch escalations', detail: err.message });
  }
});

router.post('/run', authenticate, requireRole('admin'), async (req, res) => {
  try {
    const result = await runEscalationSweep();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Escalation sweep failed', detail: err.message });
  }
});

router.patch('/:id/acknowledge', authenticate, requireRole('admin', 'department'), async (req, res) => {
  try {
    const escalation = await Escalation.findById(req.params.id);
    if (!escalation) {
      return res.status(404).json({ error: 'Escalation record not found.' });
    }
    if (!canAccessDepartmentRecord(req.user, escalation.department)) {
      return res.status(403).json({ error: 'Access denied for this department escalation.' });
    }

    escalation.acknowledged = true;
    escalation.acknowledgedBy = req.user.name || req.user.email;
    escalation.acknowledgedAt = new Date();
    await escalation.save();

    res.json({ escalation });
  } catch (err) {
    res.status(500).json({ error: 'Failed to acknowledge escalation', detail: err.message });
  }
});

export default router;
