import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema({
  complaintId: { type: String, required: true, index: true },
  recipientPhone: { type: String, default: '' },
  recipientRole: { type: String, enum: ['citizen', 'department', 'admin', 'commissioner'], default: 'citizen' },
  channel: { type: String, enum: ['sms', 'in_app'], default: 'sms' },
  event: {
    type: String,
    enum: ['submitted', 'assigned', 'merged', 'status_update', 'resolved', 'escalated'],
    required: true,
  },
  dedupeKey: { type: String, default: '', index: true },
  message: { type: String, required: true },
  providerSid: { type: String, default: '' },
  providerStatus: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'sent' },
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now, index: true },
});

export default mongoose.model('Notification', notificationSchema);
