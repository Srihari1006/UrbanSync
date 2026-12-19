import mongoose from 'mongoose';

const complaintHistorySchema = new mongoose.Schema({
  complaintId: { type: String, required: true, index: true },
  action: {
    type: String,
    enum: [
      'created',
      'classified',
      'assigned',
      'status_changed',
      'merged',
      'escalated',
      'review_resolved',
      'reopened',
    ],
    required: true,
  },
  previousStatus: { type: String, default: '' },
  newStatus: { type: String, default: '' },
  actorType: {
    type: String,
    enum: ['system', 'citizen', 'department', 'admin', 'ai'],
    required: true,
  },
  actorId: { type: String, default: '' },
  actorName: { type: String, default: 'System' },
  note: { type: String, default: '' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now, index: true },
});

export default mongoose.model('ComplaintHistory', complaintHistorySchema);
