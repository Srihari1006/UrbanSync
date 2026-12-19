import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import { seedDefaults } from './seed.js';
import Complaint from '../models/Complaint.js';
import ComplaintHistory from '../models/ComplaintHistory.js';

const DEMO_TAG = 'DEMO-SEED';

const now = Date.now();
const hoursAgo = (h) => new Date(now - h * 3600 * 1000);
const hoursFromNow = (h) => new Date(now + h * 3600 * 1000);

const DEMO_COMPLAINTS = [
  {
    id: 'CP-DEMO-2001',
    name: 'Demo Citizen One',
    phone: '9000000101',
    email: 'demo1@example.local',
    title: 'Large pothole near Demo Central Bus Stop',
    category: 'Road Damage',
    department: 'Roads & Infrastructure Dept',
    area: 'Uppal (Demo Area)',
    landmark: 'Opposite Demo Bus Depot',
    description: 'Wide pothole on the main carriageway causing traffic slowdown after rain.',
    priority: 'high',
    status: 'Pending',
    lat: '17.4058',
    lng: '78.5591',
    location: { type: 'Point', coordinates: [78.5591, 17.4058] },
    date: hoursAgo(6),
    channel: 'web',
    channelRef: DEMO_TAG,
    slaHours: 24,
    slaDeadline: hoursFromNow(18),
    mergedCount: 2,
    mergedReports: [
      {
        reportId: 'CP-DEMO-2001-R2',
        channel: 'phone',
        channelRef: DEMO_TAG,
        reporterName: 'Demo Caller Two',
        reporterPhone: '9000000102',
        title: 'Road crater near Demo Bus Stop',
        description: 'Caller reported the same pothole outside Demo Bus Depot.',
        receivedAt: hoursAgo(3),
      },
    ],
    updates: [
      { status: 'Received', time: hoursAgo(6), note: 'Synthetic demo complaint registered.', done: true },
      { status: 'Merged', time: hoursAgo(3), note: 'Duplicate phone report merged (93% match).', done: true },
    ],
  },
  {
    id: 'CP-DEMO-2002',
    name: 'Demo Citizen Three',
    phone: '9000000103',
    email: 'demo3@example.local',
    title: 'Overflowing garbage bins at Demo Market Lane',
    category: 'Garbage & Sanitation',
    department: 'Sanitation & Waste Management Dept',
    area: 'Madhapur (Demo Area)',
    landmark: 'Near Demo Market Gate',
    description: 'Uncollected waste bags piled beside overflowing public dustbins.',
    priority: 'medium',
    status: 'In Progress',
    officer: 'Govind Singh',
    officerPhone: '+91 9333444555',
    lat: '17.4480',
    lng: '78.3910',
    location: { type: 'Point', coordinates: [78.3910, 17.4480] },
    date: hoursAgo(20),
    channel: 'web',
    channelRef: DEMO_TAG,
    slaHours: 72,
    slaDeadline: hoursFromNow(52),
    updates: [
      { status: 'Received', time: hoursAgo(20), note: 'Synthetic demo complaint registered.', done: true },
      { status: 'In Progress', time: hoursAgo(5), note: 'Sanitation truck dispatched.', active: true },
    ],
  },
  {
    id: 'CP-DEMO-2003',
    name: 'Demo Citizen Four',
    phone: '9000000104',
    email: 'demo4@example.local',
    title: 'Drinking water pipeline leak on Demo Park Road',
    category: 'Water Leakage',
    department: 'Water Supply & Sewerage Board',
    area: 'Begumpet (Demo Area)',
    landmark: 'Beside Demo Community Park',
    description: 'Clean water leaking continuously from a cracked roadside pipe.',
    priority: 'high',
    status: 'Pending',
    lat: '17.4440',
    lng: '78.4660',
    location: { type: 'Point', coordinates: [78.4660, 17.4440] },
    date: hoursAgo(40),
    channel: 'social_media',
    channelRef: DEMO_TAG,
    slaHours: 24,
    slaDeadline: hoursAgo(16), // Intentionally overdue for escalation demo
    escalated: false,
    escalationLevel: 0,
    updates: [
      { status: 'Received', time: hoursAgo(40), note: 'Synthetic demo complaint (overdue SLA).', done: true },
    ],
  },
  {
    id: 'CP-DEMO-2004',
    name: 'Demo Citizen Five',
    phone: '9000000105',
    email: 'demo5@example.local',
    title: 'Blocked stormwater drain near Demo Junction',
    category: 'Water Leakage',
    department: 'Water Supply & Sewerage Board',
    area: 'Secunderabad (Demo Area)',
    landmark: 'Near Demo Clock Tower',
    description: 'Debris clogging drainage grate causing waterlogging after showers.',
    priority: 'high',
    status: 'In Progress',
    officer: 'Anil Sharma',
    officerPhone: '+91 9222333444',
    lat: '17.4399',
    lng: '78.4983',
    location: { type: 'Point', coordinates: [78.4983, 17.4399] },
    date: hoursAgo(14),
    channel: 'phone',
    channelRef: DEMO_TAG,
    slaHours: 24,
    slaDeadline: hoursFromNow(10),
    updates: [
      { status: 'Received', time: hoursAgo(14), note: 'Synthetic demo drainage complaint.', done: true },
      { status: 'In Progress', time: hoursAgo(4), note: 'Clearing crew assigned.', active: true },
    ],
  },
  {
    id: 'CP-DEMO-2005',
    name: 'Demo Citizen Six',
    phone: '9000000106',
    email: 'demo6@example.local',
    title: 'Streetlight pole repaired at Demo Colony',
    category: 'Streetlight & Electrical',
    department: 'GHMC Electrical Wing',
    area: 'Kukatpally (Demo Area)',
    landmark: 'Near Demo School Gate',
    description: 'Two faulty LED streetlights replaced and restored.',
    priority: 'low',
    status: 'Resolved',
    officer: 'Suresh Babu',
    officerPhone: '+91 9222333445',
    lat: '17.4840',
    lng: '78.4110',
    location: { type: 'Point', coordinates: [78.4110, 17.4840] },
    date: hoursAgo(60),
    resolvedDate: hoursAgo(12),
    channel: 'web',
    channelRef: DEMO_TAG,
    slaHours: 120,
    slaDeadline: hoursFromNow(60),
    updates: [
      { status: 'Received', time: hoursAgo(60), note: 'Synthetic demo complaint registered.', done: true },
      { status: 'In Progress', time: hoursAgo(24), note: 'Electrician dispatched.', done: true },
      { status: 'Resolved', time: hoursAgo(12), note: 'Streetlights restored and verified.', done: true },
    ],
  },
  {
    id: 'CP-DEMO-2006',
    name: 'Demo Citizen Seven',
    phone: '9000000107',
    email: 'demo7@example.local',
    title: 'Damaged footpath tiles near Demo Plaza',
    category: 'Road Damage',
    department: 'Roads & Infrastructure Dept',
    area: 'Banjara Hills (Demo Area)',
    landmark: 'Road No 12 Demo Plaza',
    description: 'Broken concrete tiles creating a tripping hazard for pedestrians.',
    priority: 'medium',
    status: 'Pending',
    lat: '17.4150',
    lng: '78.4350',
    location: { type: 'Point', coordinates: [78.4350, 17.4150] },
    date: hoursAgo(2),
    channel: 'letter',
    channelRef: DEMO_TAG,
    slaHours: 72,
    slaDeadline: hoursFromNow(70),
    updates: [
      { status: 'Received', time: hoursAgo(2), note: 'Synthetic demo walk-in letter complaint.', done: true },
    ],
  },
];

async function run() {
  await connectDB();
  await seedDefaults();

  for (const item of DEMO_COMPLAINTS) {
    await Complaint.findOneAndUpdate({ id: item.id }, item, { upsert: true, returnDocument: 'after' });
    const existsHist = await ComplaintHistory.findOne({ complaintId: item.id, action: 'created' });
    if (!existsHist) {
      await ComplaintHistory.create({
        complaintId: item.id,
        action: 'created',
        newStatus: item.status,
        actorType: 'system',
        actorName: 'Demo Seeder',
        note: 'Synthetic demonstration record inserted (DEMO-SEED).',
      });
    }
  }

  console.log(`Seeded ${DEMO_COMPLAINTS.length} synthetic demo complaints (tag: ${DEMO_TAG}).`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
