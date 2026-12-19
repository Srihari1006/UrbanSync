process.env.NODE_ENV = 'test';

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import app from '../server.js';
import { connectDB } from '../db.js';
import { seedDefaults } from '../utils/seed.js';
import Complaint from '../models/Complaint.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import Escalation from '../models/Escalation.js';
import Notification from '../models/Notification.js';
import { createIncomingComplaint } from '../services/complaintService.js';
import { mergeReportIntoMaster, parseValidCoordinates } from '../services/duplicateService.js';
import { runEscalationSweep, startSlaScheduler } from '../services/slaService.js';
import { sendSmsNotification } from '../services/notificationService.js';

const TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/NOVAS_Hackathon_Test';
let server;
let baseUrl;
let adminToken;
let roadsToken;
let waterToken;

function mockGeminiClassify(responseObj) {
  return {
    models: {
      generateContent: async () => ({
        text: JSON.stringify(responseObj),
      }),
    },
  };
}

before(async () => {
  await connectDB(TEST_MONGO_URI);
  await mongoose.connection.dropDatabase();
  await Complaint.syncIndexes();
  await Escalation.syncIndexes();
  await seedDefaults();

  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  // Login Admin, Roads Officer, Water Officer
  const login = async (email, password) => {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    return data.token;
  };

  adminToken = await login('admin@urbansync.gov', 'Admin@123');
  roadsToken = await login('roads@urbansync.gov', 'Dept@123');
  waterToken = await login('water@urbansync.gov', 'Dept@123');
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('1. Unique atomic case IDs under concurrent complaint submissions', async () => {
  const results = await Promise.all([
    createIncomingComplaint({
      title: 'Concurrent pothole 1',
      description: 'Pothole near gate 1',
      category: 'Road Damage',
      lat: '17.4100',
      lng: '78.4800',
    }),
    createIncomingComplaint({
      title: 'Concurrent pothole 2',
      description: 'Pothole near gate 2',
      category: 'Road Damage',
      lat: '17.4500',
      lng: '78.5200',
    }),
  ]);

  assert.notEqual(results[0].id, results[1].id);
  assert.match(results[0].id, /^CP-\d{4}-\d+$/);
  assert.match(results[1].id, /^CP-\d{4}-\d+$/);
});

test('2. Invalid coordinates are safely rejected without geospatial collision', async () => {
  assert.equal(parseValidCoordinates('', ''), null);
  assert.equal(parseValidCoordinates('0', '0'), null);
  assert.equal(parseValidCoordinates('95.1', '78.4'), null);
  assert.equal(parseValidCoordinates('abc', '78.4'), null);
  assert.deepEqual(parseValidCoordinates('17.4065', '78.4772'), [78.4772, 17.4065]);

  const res = await createIncomingComplaint({
    title: 'Garbage pile without GPS',
    description: 'Garbage near old market',
    category: 'Garbage & Sanitation',
    lat: 'invalid',
    lng: '0',
  });
  assert.equal(res.merged, false);
  assert.equal(res.complaint.location?.coordinates?.length || 0, 0);
});

test('3. Gemini classification integration (mocked) + SLA deadline calculation', async () => {
  const mockClient = mockGeminiClassify({
    category: 'Road Damage',
    department: 'Roads & Infrastructure Dept',
    priority: 'high',
    severity: 'high',
    keywords: ['pothole', 'rain'],
    extractedLocation: 'Uppal Ring Road',
    summary: 'Severe pothole on Uppal Ring Road.',
    recommendedAction: 'Patch road immediately.',
    confidence: 0.95,
  });

  const res = await createIncomingComplaint(
    {
      title: 'Severe pothole on Uppal Ring Road',
      description: 'Huge crater flooding in rain',
      lat: '17.4058',
      lng: '78.5591',
      phone: '9876543210',
      name: 'Ravi',
    },
    { geminiOptions: { client: mockClient } }
  );

  assert.equal(res.category, 'Road Damage');
  assert.equal(res.department, 'Roads & Infrastructure Dept');
  assert.equal(res.priority, 'high');
  assert.ok(res.slaDeadline);
  // High priority SLA = 24 hours
  const diffHours = Math.round(
    (new Date(res.slaDeadline) - new Date(res.complaint.date)) / (1000 * 3600)
  );
  assert.equal(diffHours, 24);
});

test('4. Geospatial + Gemini duplicate auto-merge (>= 0.85) & safeguard against repeated merge', async () => {
  const masterRes = await createIncomingComplaint({
    title: 'Burst water pipe near Jubilee Bus Stand',
    description: 'Main water pipe leaking heavily at Jubilee Bus Stand entrance.',
    category: 'Water Leakage',
    lat: '17.4410',
    lng: '78.4980',
    phone: '9111111111',
    name: 'Citizen A',
  });

  const dupMock = mockGeminiClassify({
    isDuplicate: true,
    matchedComplaintId: masterRes.id,
    confidence: 0.91,
    matchType: 'exact_duplicate',
    reason: 'Both reports describe the same burst water pipe at Jubilee Bus Stand.',
  });

  const dupRes = await createIncomingComplaint(
    {
      channel: 'phone',
      title: 'Water flooding Jubilee Bus Stand',
      description: 'Water leaking from broken pipe at Jubilee Bus Stand gate.',
      category: 'Water Leakage',
      lat: '17.4412', // ~25m away
      lng: '78.4981',
      phone: '9222222222',
      name: 'Citizen B',
    },
    { geminiOptions: { client: dupMock } }
  );

  assert.equal(dupRes.merged, true);
  assert.equal(dupRes.masterComplaintId, masterRes.id);
  assert.equal(dupRes.complaint.mergedCount, 2);
  assert.equal(dupRes.complaint.mergedReports.length, 1);

  // Safeguard: repeated merge of the same reportId is a no-op
  const repeat = await mergeReportIntoMaster({
    masterComplaintId: masterRes.id,
    reportId: dupRes.reportId,
    incomingReport: { description: 'duplicate retry' },
  });
  assert.equal(repeat.alreadyMerged, true);
  assert.equal(repeat.master.mergedCount, 2);
});

test('5. Human review queue (0.60 - 0.84) and manual merge/dismiss endpoints', async () => {
  const master = await createIncomingComplaint({
    title: 'Streetlight out at KPHB Phase 1',
    description: 'Lamp post near metro pillar 12 is off.',
    category: 'Streetlight & Electrical',
    lat: '17.4940',
    lng: '78.3990',
  });

  const reviewMock = mockGeminiClassify({
    isDuplicate: true,
    matchedComplaintId: master.id,
    confidence: 0.72,
    matchType: 'possible_duplicate',
    reason: 'Nearby streetlight issue in KPHB Phase 1; pillar number unclear.',
  });

  const candidate = await createIncomingComplaint(
    {
      title: 'Dark street in KPHB Phase 1',
      description: 'Lights not working near KPHB metro.',
      category: 'Streetlight & Electrical',
      lat: '17.4943',
      lng: '78.3992',
    },
    { geminiOptions: { client: reviewMock } }
  );

  assert.equal(candidate.merged, false);
  assert.equal(candidate.status, 'Pending Review');
  assert.equal(candidate.duplicateStatus, 'needs_review');

  // Admin dismisses duplicate -> becomes Pending
  const dismissRes = await fetch(`${baseUrl}/complaints/${candidate.id}/dismiss-duplicate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(dismissRes.status, 200);
  const dismissData = await dismissRes.json();
  assert.equal(dismissData.complaint.status, 'Pending');
  assert.equal(dismissData.complaint.duplicateStatus, 'dismissed');

  // Admin manually merges it into master
  const mergeRes = await fetch(`${baseUrl}/complaints/${candidate.id}/merge`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ masterComplaintId: master.id }),
  });
  assert.equal(mergeRes.status, 200);
  const mergeData = await mergeRes.json();
  assert.equal(mergeData.merged, true);
  assert.equal(mergeData.master.mergedCount, 2);
});

test('6. Department assignment, lifecycle transitions, history, and RBAC isolation', async () => {
  const created = await createIncomingComplaint({
    title: 'Broken road divider',
    description: 'Road divider damaged near Secunderabad',
    category: 'Road Damage',
    lat: '17.4399',
    lng: '78.4983',
  });

  // Water officer must be blocked (403) from Roads complaint
  const forbiddenRes = await fetch(`${baseUrl}/complaints/${created.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${waterToken}`,
    },
    body: JSON.stringify({ status: 'In Progress', officer: 'Anil' }),
  });
  assert.equal(forbiddenRes.status, 403);

  // Admin assigns department + officer
  const assignRes = await fetch(`${baseUrl}/complaints/${created.id}/assign`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      department: 'Roads & Infrastructure Dept',
      officer: 'Ramesh Kumar',
      officerPhone: '+91 9111222333',
    }),
  });
  assert.equal(assignRes.status, 200);

  // Roads officer transitions Pending -> In Progress -> Resolved -> Reopened
  const step1 = await fetch(`${baseUrl}/complaints/${created.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${roadsToken}`,
    },
    body: JSON.stringify({ status: 'In Progress', note: 'Crew dispatched' }),
  });
  assert.equal(step1.status, 200);

  // Invalid transition: In Progress -> Reopened should fail with 400
  const invalidStep = await fetch(`${baseUrl}/complaints/${created.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${roadsToken}`,
    },
    body: JSON.stringify({ status: 'Reopened' }),
  });
  assert.equal(invalidStep.status, 400);

  const step2 = await fetch(`${baseUrl}/complaints/${created.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${roadsToken}`,
    },
    body: JSON.stringify({ status: 'Resolved', note: 'Divider repaired' }),
  });
  assert.equal(step2.status, 200);

  const step3 = await fetch(`${baseUrl}/complaints/${created.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${roadsToken}`,
    },
    body: JSON.stringify({ status: 'Reopened', note: 'Citizen reported damage again' }),
  });
  assert.equal(step3.status, 200);

  const histRes = await fetch(`${baseUrl}/complaints/${created.id}/history`, {
    headers: { Authorization: `Bearer ${roadsToken}` },
  });
  assert.equal(histRes.status, 200);
  const histData = await histRes.json();
  assert.ok(histData.history.length >= 4);
});

test('7. Overdue detection & multi-level escalation without duplicate records', async () => {
  const overdueComp = await Complaint.create({
    id: 'CP-2026-9001',
    title: 'Overdue drainage blockage',
    description: 'Drainage blocked for days',
    category: 'Water Leakage',
    department: 'Water Supply & Sewerage Board',
    priority: 'medium',
    status: 'Pending',
    phone: '9333333333',
    slaHours: 24,
    slaDeadline: new Date(Date.now() - 30 * 3600 * 1000), // 30h overdue -> Level 2 (Admin)
  });

  const resolvedComp = await Complaint.create({
    id: 'CP-2026-9002',
    title: 'Already resolved issue',
    description: 'Should not escalate',
    category: 'Road Damage',
    department: 'Roads & Infrastructure Dept',
    status: 'Resolved',
    slaDeadline: new Date(Date.now() - 50 * 3600 * 1000),
  });

  const sweep1 = await runEscalationSweep();
  assert.ok(sweep1.escalated.some((e) => e.complaintId === 'CP-2026-9001' && e.level === 2));
  assert.ok(!sweep1.escalated.some((e) => e.complaintId === 'CP-2026-9002'));

  // Second sweep at same time must NOT create duplicate escalation records
  const sweep2 = await runEscalationSweep();
  assert.ok(!sweep2.escalated.some((e) => e.complaintId === 'CP-2026-9001'));

  const escRecords = await Escalation.find({ complaintId: overdueComp.id });
  assert.equal(escRecords.length, 1);
  assert.equal(escRecords[0].levelLabel, 'Admin');
});

test('8. Twilio notification failure handling & deduplication', async () => {
  const failingTwilio = {
    messages: {
      create: async () => {
        throw new Error('Twilio network timeout');
      },
    },
  };

  const res = await sendSmsNotification(
    {
      complaintId: 'CP-2026-9001',
      recipientPhone: '9876543210',
      event: 'status_update',
      dedupeKey: 'test-dedupe-1',
      message: 'Test failure handling',
    },
    { twilioClient: failingTwilio }
  );
  // Even if Twilio fails, notification is logged cleanly without throwing
  assert.equal(res.skipped, false);
  assert.ok(['failed', 'skipped'].includes(res.providerStatus));

  // Repeated call with same dedupeKey is skipped
  const dup = await sendSmsNotification(
    {
      complaintId: 'CP-2026-9001',
      recipientPhone: '9876543210',
      event: 'status_update',
      dedupeKey: 'test-dedupe-1',
      message: 'Test failure handling',
    },
    { twilioClient: failingTwilio }
  );
  assert.equal(dup.skipped, true);
  assert.equal(dup.duplicate, true);
});

test('9. Public dashboard PII masking & multi-channel auth enforcement', async () => {
  // Phone channel without JWT must be rejected (401)
  const unauthPhone = await fetch(`${baseUrl}/complaints`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: 'phone', title: 'Test', description: 'Test' }),
  });
  assert.equal(unauthPhone.status, 401);

  const pubSummary = await fetch(`${baseUrl}/complaints/public/summary`);
  assert.equal(pubSummary.status, 200);
  const summaryData = await pubSummary.json();
  assert.ok(typeof summaryData.stats.total === 'number');

  const pubList = await fetch(`${baseUrl}/complaints`);
  assert.equal(pubList.status, 200);
  const listData = await pubList.json();
  assert.ok(Array.isArray(listData));
  if (listData.length > 0) {
    assert.equal(listData[0].phone, undefined);
    assert.equal(listData[0].email, undefined);
  }
});

test('10. Regression: Existing /otp/* and /ai/assign-officer endpoints remain intact', async () => {
  const otpRes = await fetch(`${baseUrl}/otp/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '9876543210' }),
  });
  // Returns 503 when Twilio env vars are unset (cleanly handled instead of crashing)
  assert.ok([200, 400, 503].includes(otpRes.status));

  const aiRes = await fetch(`${baseUrl}/ai/assign-officer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Pothole',
      description: 'Road hole',
      category: 'Road Damage',
      area: 'Uppal',
      priority: 'high',
      department: 'Roads & Infrastructure Dept',
    }),
  });
  assert.equal(aiRes.status, 200);
  const aiData = await aiRes.json();
  assert.equal(aiData.success, true);
  assert.ok(aiData.officer);
});

test('11. Simultaneous complaints describing same issue reconcile into one master', async () => {
  // Mock Gemini to classify as Road Damage and match any candidate as exact_duplicate (0.92)
  const raceMockClient = {
    models: {
      generateContent: async ({ contents }) => {
        const promptText = String(contents?.[0] || '');
        if (promptText.includes('NEARBY CANDIDATES:')) {
          const match = promptText.match(/"id":\s*"(CP-\d{4}-\d+)"/);
          return {
            text: JSON.stringify({
              isDuplicate: Boolean(match),
              matchedComplaintId: match ? match[1] : null,
              confidence: match ? 0.92 : 0.1,
              matchType: match ? 'exact_duplicate' : 'distinct',
              reason: 'Same pothole at Begumpet flyover.',
            }),
          };
        }
        return {
          text: JSON.stringify({
            category: 'Road Damage',
            department: 'Roads & Infrastructure Dept',
            priority: 'high',
            severity: 'high',
            keywords: ['pothole'],
            extractedLocation: 'Begumpet Flyover',
            summary: 'Large pothole near Begumpet flyover.',
            recommendedAction: 'Repair road.',
            confidence: 0.93,
          }),
        };
      },
    },
  };

  const [r1, r2] = await Promise.all([
    createIncomingComplaint(
      {
        title: 'Pothole at Begumpet Flyover',
        description: 'Deep pothole near Begumpet flyover ramp.',
        lat: '17.4440',
        lng: '78.4660',
        phone: '9444444441',
        name: 'Simultaneous A',
      },
      { geminiOptions: { client: raceMockClient } }
    ),
    createIncomingComplaint(
      {
        title: 'Dangerous crater Begumpet Flyover',
        description: 'Road crater at Begumpet flyover ramp.',
        lat: '17.4441',
        lng: '78.4661',
        phone: '9444444442',
        name: 'Simultaneous B',
      },
      { geminiOptions: { client: raceMockClient } }
    ),
  ]);

  // One must be the master and the other merged into it
  assert.equal(r1.masterComplaintId, r2.masterComplaintId);
  assert.ok(r1.merged !== r2.merged || (r1.merged && r2.merged));
  const masterDoc = await Complaint.findOne({ id: r1.masterComplaintId });
  assert.equal(masterDoc.mergedCount, 2);
  assert.equal(masterDoc.mergedReports.length, 1);
});

test('12. Simultaneous merges into same master & duplicate merge prevention', async () => {
  const master = await createIncomingComplaint({
    title: 'Overflowing bin at Banjara Hills',
    description: 'Garbage bin overflowing at Road No 12.',
    category: 'Garbage & Sanitation',
    lat: '17.4150',
    lng: '78.4350',
    phone: '9555555550',
  });

  // Two different reports merged concurrently into the same master
  const [m1, m2] = await Promise.all([
    mergeReportIntoMaster({
      masterComplaintId: master.id,
      reportId: 'CP-2026-CONC-1',
      incomingReport: { description: 'Concurrent report 1', phone: '9555555551', channel: 'phone' },
      confidence: 0.9,
    }),
    mergeReportIntoMaster({
      masterComplaintId: master.id,
      reportId: 'CP-2026-CONC-2',
      incomingReport: { description: 'Concurrent report 2', phone: '9555555552', channel: 'social_media' },
      confidence: 0.91,
    }),
  ]);

  assert.equal(m1.alreadyMerged, false);
  assert.equal(m2.alreadyMerged, false);

  const updatedMaster = await Complaint.findOne({ id: master.id });
  assert.equal(updatedMaster.mergedCount, 3);
  assert.equal(updatedMaster.mergedReports.length, 2);

  // Concurrent attempt to merge the SAME reportId twice
  const [dupA, dupB] = await Promise.all([
    mergeReportIntoMaster({
      masterComplaintId: master.id,
      reportId: 'CP-2026-SAME-ID',
      incomingReport: { description: 'Same ID race' },
      confidence: 0.9,
    }),
    mergeReportIntoMaster({
      masterComplaintId: master.id,
      reportId: 'CP-2026-SAME-ID',
      incomingReport: { description: 'Same ID race' },
      confidence: 0.9,
    }),
  ]);

  assert.equal([dupA.alreadyMerged, dupB.alreadyMerged].filter((x) => !x).length, 1);
  assert.equal([dupA.alreadyMerged, dupB.alreadyMerged].filter((x) => x).length, 1);
});

test('13. Retrieve auto-merged report ID & manually merged ID with PII masking', async () => {
  const master = await createIncomingComplaint({
    title: 'Broken pole at Madhapur',
    description: 'Streetlight pole bent near Cyber Towers.',
    category: 'Streetlight & Electrical',
    lat: '17.4504',
    lng: '78.3810',
    phone: '9666666660',
    email: 'master@example.com',
  });

  // Auto-merge via reportId
  await mergeReportIntoMaster({
    masterComplaintId: master.id,
    reportId: 'CP-2026-AUTO-99',
    incomingReport: {
      description: 'Same bent pole near Cyber Towers',
      phone: '9666666661',
      channel: 'phone',
    },
    confidence: 0.93,
  });

  // Public lookup of auto-merged reportId returns master complaint with PII masked
  const pubRes = await fetch(`${baseUrl}/complaints/CP-2026-AUTO-99`);
  assert.equal(pubRes.status, 200);
  const pubData = await pubRes.json();
  assert.equal(pubData.isMerged, true);
  assert.equal(pubData.requestedId, 'CP-2026-AUTO-99');
  assert.equal(pubData.masterComplaintId, master.id);
  assert.equal(pubData.id, master.id);
  assert.equal(pubData.phone, undefined);
  assert.equal(pubData.email, undefined);
  assert.equal(pubData.mergedReports, undefined);

  // Authorized admin lookup includes PII & mergedReports
  const adminRes = await fetch(`${baseUrl}/complaints/CP-2026-AUTO-99`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminRes.status, 200);
  const adminData = await adminRes.json();
  assert.equal(adminData.isMerged, true);
  assert.equal(adminData.phone, '9666666660');
  assert.ok(Array.isArray(adminData.mergedReports));

  // Manually merged child complaint lookup also resolves to master
  const child = await createIncomingComplaint({
    title: 'Manual child pole',
    description: 'Separate child report',
    category: 'Streetlight & Electrical',
    lat: '17.4600',
    lng: '78.3900',
  });
  await fetch(`${baseUrl}/complaints/${child.id}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ masterComplaintId: master.id }),
  });

  const childTrackRes = await fetch(`${baseUrl}/complaints/${child.id}`);
  assert.equal(childTrackRes.status, 200);
  const childTrackData = await childTrackRes.json();
  assert.equal(childTrackData.isMerged, true);
  assert.equal(childTrackData.requestedId, child.id);
  assert.equal(childTrackData.masterComplaintId, master.id);
});

test('14. Immediate SLA scheduler on startup, overlap prevention, and restart idempotency', async () => {
  await Complaint.create({
    id: 'CP-2026-9901',
    title: 'Restart recovery overdue test',
    description: 'Overdue before server restart',
    category: 'Road Damage',
    department: 'Roads & Infrastructure Dept',
    priority: 'medium',
    status: 'Pending',
    slaHours: 24,
    slaDeadline: new Date(Date.now() - 10 * 3600 * 1000), // 10h overdue -> Level 1
  });

  // 1. Immediate startup execution
  const scheduler1 = startSlaScheduler({ intervalMs: 60000 });
  const initialResult = await scheduler1.initialSweepPromise;
  scheduler1.stop();
  assert.ok(initialResult.escalated.some((e) => e.complaintId === 'CP-2026-9901' && e.level === 1));

  // 2. Restart recovery idempotency: second scheduler start must NOT duplicate Escalation
  const scheduler2 = startSlaScheduler({ intervalMs: 60000 });
  const restartResult = await scheduler2.initialSweepPromise;
  scheduler2.stop();
  assert.ok(!restartResult.escalated.some((e) => e.complaintId === 'CP-2026-9901'));
  const escCount = await Escalation.countDocuments({ complaintId: 'CP-2026-9901' });
  assert.equal(escCount, 1);

  // 3. Overlap prevention: two simultaneous runEscalationSweep() calls
  const [s1, s2] = await Promise.all([runEscalationSweep(), runEscalationSweep()]);
  assert.ok(s1.skipped || s2.skipped);
  assert.ok(!(s1.skipped && s2.skipped));
});

