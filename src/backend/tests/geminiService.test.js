import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyComplaint,
  compareDuplicateCandidates,
  CONTROLLED_CATEGORIES,
  CONTROLLED_DEPARTMENTS,
} from '../services/geminiService.js';

function createMockClient(handler) {
  return {
    models: {
      generateContent: handler,
    },
  };
}

test('classifyComplaint: Road damage complaint returns valid controlled JSON', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Road Damage',
      department: 'Roads & Infrastructure Dept',
      priority: 'high',
      severity: 'high',
      keywords: ['pothole', 'main road', 'rain'],
      extractedLocation: 'main road',
      summary: 'Large pothole near the main road creating a safety hazard when it rains.',
      recommendedAction: 'Inspect and patch the pothole with hot-mix asphalt.',
      confidence: 0.94,
    }),
  }));

  const res = await classifyComplaint(
    'My street has a huge pothole near the main road. It becomes dangerous when it rains.',
    { client: mockClient }
  );

  assert.equal(res.category, 'Road Damage');
  assert.equal(res.department, 'Roads & Infrastructure Dept');
  assert.equal(res.priority, 'high');
  assert.equal(res.severity, 'high');
  assert.deepEqual(res.keywords, ['pothole', 'main road', 'rain']);
  assert.equal(res.extractedLocation, 'main road');
  assert.equal(res.confidence, 0.94);
  assert.equal(res.source, 'gemini');
});

test('classifyComplaint: Garbage complaint', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Garbage & Sanitation',
      department: 'Sanitation & Waste Management Dept',
      priority: 'medium',
      severity: 'medium',
      keywords: ['garbage', 'overflowing bin'],
      extractedLocation: null,
      summary: 'Overflowing garbage bin uncollected for three days.',
      recommendedAction: 'Dispatch sanitation collection truck.',
      confidence: 0.91,
    }),
  }));

  const res = await classifyComplaint(
    'Garbage bins have been overflowing for 3 days and causing foul smell.',
    { client: mockClient }
  );
  assert.equal(res.category, 'Garbage & Sanitation');
  assert.equal(res.department, 'Sanitation & Waste Management Dept');
  assert.equal(res.extractedLocation, null);
});

test('classifyComplaint: Water leakage complaint', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Water Leakage',
      department: 'Water Supply & Sewerage Board',
      priority: 'high',
      severity: 'high',
      keywords: ['water', 'burst pipe', 'flooding'],
      extractedLocation: 'Gandhi Nagar',
      summary: 'Burst drinking water pipeline flooding the street in Gandhi Nagar.',
      recommendedAction: 'Shut off main valve and repair leaking pipeline.',
      confidence: 0.95,
    }),
  }));

  const res = await classifyComplaint(
    'Main water supply pipe burst near Gandhi Nagar, wasting thousands of liters.',
    { client: mockClient }
  );
  assert.equal(res.category, 'Water Leakage');
  assert.equal(res.department, 'Water Supply & Sewerage Board');
  assert.equal(res.priority, 'high');
});

test('classifyComplaint: Streetlight & Electrical complaints', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Streetlight & Electrical',
      department: 'GHMC Electrical Wing',
      priority: 'medium',
      severity: 'medium',
      keywords: ['streetlight', 'dark'],
      extractedLocation: 'Sector 4 park',
      summary: 'Three streetlights outside Sector 4 park are not working.',
      recommendedAction: 'Replace faulty LED fixtures and check timer relay.',
      confidence: 0.89,
    }),
  }));

  const streetlightRes = await classifyComplaint(
    'Three streetlights outside Sector 4 park have been off all week.',
    { client: mockClient }
  );
  assert.equal(streetlightRes.category, 'Streetlight & Electrical');
  assert.equal(streetlightRes.department, 'GHMC Electrical Wing');

  const electricalMock = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Streetlight & Electrical',
      department: 'GHMC Electrical Wing',
      priority: 'high',
      severity: 'critical',
      keywords: ['sparking', 'exposed wire', 'electric pole'],
      extractedLocation: null,
      summary: 'Sparking exposed wire hanging from an electric pole.',
      recommendedAction: 'Isolate power immediately and secure exposed wiring.',
      confidence: 0.96,
    }),
  }));

  const elecRes = await classifyComplaint(
    'Live electrical wire is sparking and hanging low from a pole.',
    { client: electricalMock }
  );
  assert.equal(elecRes.category, 'Streetlight & Electrical');
  assert.equal(elecRes.severity, 'critical');
});

test('classifyComplaint: Ambiguous complaint coerced to controlled enums', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      category: 'Uncontrolled Custom Category',
      department: 'Made Up Dept',
      priority: 'urgent',
      severity: 'unknown',
      keywords: ['issue'],
      extractedLocation: '',
      summary: 'General civic concern reported.',
      recommendedAction: 'Contact citizen for clarification.',
      confidence: 1.8, // out of range -> clamped to 1
    }),
  }));

  const res = await classifyComplaint('Something looks wrong near the corner.', {
    client: mockClient,
  });
  assert.ok(CONTROLLED_CATEGORIES.includes(res.category));
  assert.ok(CONTROLLED_DEPARTMENTS.includes(res.department));
  assert.equal(res.priority, 'medium');
  assert.equal(res.confidence, 1);
});

test('compareDuplicateCandidates: Same issue returns isDuplicate true', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      isDuplicate: true,
      matchedComplaintId: 'CP-2026-1001',
      confidence: 0.91,
      matchType: 'exact_duplicate',
      reason: 'Both reports describe the same large pothole in front of Uppal Bus Depot.',
    }),
  }));

  const res = await compareDuplicateCandidates(
    {
      title: 'Dangerous road crater at Uppal depot',
      category: 'Road Damage',
      description: 'Deep pothole right outside Uppal Bus Depot entrance.',
      area: 'Uppal',
    },
    [
      {
        id: 'CP-2026-1001',
        title: 'Pothole near Uppal Bus Stop',
        category: 'Road Damage',
        description: 'Huge pothole in front of Uppal Bus Depot causing traffic.',
        area: 'Uppal',
        distanceM: 35,
      },
    ],
    { client: mockClient }
  );

  assert.equal(res.isDuplicate, true);
  assert.equal(res.matchedComplaintId, 'CP-2026-1001');
  assert.equal(res.confidence, 0.91);
});

test('compareDuplicateCandidates: Different nearby issues return isDuplicate false', async () => {
  const mockClient = createMockClient(async () => ({
    text: JSON.stringify({
      isDuplicate: false,
      matchedComplaintId: null,
      confidence: 0.18,
      matchType: 'distinct',
      reason: 'New report is about a broken streetlight, whereas candidate is a water pipe leak.',
    }),
  }));

  const res = await compareDuplicateCandidates(
    {
      title: 'Streetlight out near Uppal depot',
      category: 'Streetlight & Electrical',
      description: 'Streetlight pole #12 is dark at night.',
      area: 'Uppal',
    },
    [
      {
        id: 'CP-2026-1002',
        title: 'Water leak near Uppal depot',
        category: 'Water Leakage',
        description: 'Water pipeline leaking on the footpath.',
        area: 'Uppal',
        distanceM: 20,
      },
    ],
    { client: mockClient }
  );

  assert.equal(res.isDuplicate, false);
  assert.equal(res.matchedComplaintId, null);
  assert.equal(res.matchType, 'distinct');
});

test('classifyComplaint & compareDuplicateCandidates: Malformed Gemini JSON falls back safely', async () => {
  const malformedClient = createMockClient(async () => ({
    text: 'Sorry, I cannot process this as JSON {{{ broken',
  }));

  const clsRes = await classifyComplaint('Huge pothole on MG Road', { client: malformedClient });
  assert.equal(clsRes.source, 'fallback');
  assert.equal(clsRes.category, 'Road Damage');
  assert.equal(clsRes.department, 'Roads & Infrastructure Dept');

  const dupRes = await compareDuplicateCandidates(
    { title: 'Pothole', description: 'Pothole on MG Road' },
    [{ id: 'CP-2026-1001', title: 'Pothole', description: 'Pothole on MG Road' }],
    { client: malformedClient }
  );
  assert.equal(dupRes.source, 'fallback');
  assert.equal(dupRes.isDuplicate, false);
});

test('classifyComplaint: Retries on 429 rate limit and succeeds on retry', async () => {
  let calls = 0;
  const flakyClient = createMockClient(async () => {
    calls += 1;
    if (calls === 1) {
      const err = new Error('429 RESOURCE_EXHAUSTED');
      err.status = 429;
      throw err;
    }
    return {
      text: JSON.stringify({
        category: 'Garbage & Sanitation',
        department: 'Sanitation & Waste Management Dept',
        priority: 'low',
        severity: 'low',
        keywords: ['litter'],
        extractedLocation: null,
        summary: 'Litter accumulation on side street.',
        recommendedAction: 'Schedule street sweeping.',
        confidence: 0.85,
      }),
    };
  });

  const res = await classifyComplaint('Trash scattered on side street', {
    client: flakyClient,
    retryOptions: { maxRetries: 2, baseDelayMs: 10 },
  });
  assert.equal(calls, 2);
  assert.equal(res.source, 'gemini');
  assert.equal(res.category, 'Garbage & Sanitation');
});

test('classifyComplaint: Missing GEMINI_API_KEY uses safe rule-based fallback', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const res = await classifyComplaint('Streetlight is broken near school gate');
    assert.equal(res.source, 'fallback');
    assert.equal(res.category, 'Streetlight & Electrical');
    assert.equal(res.department, 'GHMC Electrical Wing');
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});
