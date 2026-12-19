import express from 'express';
import Department from '../models/Department.js';
import { authenticate } from '../middleware/auth.js';

const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  try {
    const departments = await Department.find().sort({ name: 1 }).lean();
    res.json({ departments });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch departments', detail: err.message });
  }
});

export default router;
