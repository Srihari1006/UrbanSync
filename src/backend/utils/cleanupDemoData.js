import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import Complaint from '../models/Complaint.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import Escalation from '../models/Escalation.js';
import Notification from '../models/Notification.js';

const DEMO_TAG = 'DEMO-SEED';

async function run() {
  await connectDB();
  const demoDocs = await Complaint.find({ channelRef: DEMO_TAG }).select('id').lean();
  const ids = demoDocs.map((d) => d.id);

  if (ids.length === 0) {
    console.log('No DEMO-SEED records found. Nothing deleted.');
    await mongoose.disconnect();
    return;
  }

  await Complaint.deleteMany({ id: { $in: ids } });
  await ComplaintHistory.deleteMany({ complaintId: { $in: ids } });
  await Escalation.deleteMany({ complaintId: { $in: ids } });
  await Notification.deleteMany({ complaintId: { $in: ids } });

  console.log(`Removed ${ids.length} synthetic DEMO-SEED complaints and related logs:`, ids.join(', '));
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Demo cleanup failed:', err);
  process.exit(1);
});
