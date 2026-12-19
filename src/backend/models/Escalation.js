import mongoose from 'mongoose';

const escalationSchema = new mongoose.Schema({
  complaintId: { type: String, required: true, index: true },
  department: { type: String, required: true, index: true },
  level: { type: Number, enum: [1, 2, 3], required: true }, // 1=Department, 2=Admin, 3=Commissioner
  levelLabel: { type: String, enum: ['Department', 'Admin', 'Commissioner'], required: true },
  reason: { type: String, required: true },
  overdueHours: { type: Number, default: 0 },
  escalatedTo: { type: String, default: '' },
  acknowledged: { type: Boolean, default: false, index: true },
  acknowledgedBy: { type: String, default: '' },
  acknowledgedAt: { type: Date, default: null },
  escalatedAt: { type: Date, default: Date.now },
});

// Prevent duplicate escalation records for the same complaint at the same level
escalationSchema.index({ complaintId: 1, level: 1 }, { unique: true });

export default mongoose.model('Escalation', escalationSchema);
