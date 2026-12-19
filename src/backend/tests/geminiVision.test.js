import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import app from '../server.js';
import {
  analyzeCivicImage,
  CONTROLLED_CATEGORIES,
  CONTROLLED_DEPARTMENTS,
} from '../services/geminiService.js';

// Minimal valid 1x1 PNG & JPEG magic-byte buffers
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);

let server;
let baseUrl;

function mockVisionClient(payload) {
  return {
    models: {
      generateContent: async () => ({
        text: JSON.stringify(payload),
      }),
    },
  };
}

before(() => {
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Pothole image returns Road Damage + Roads & Infrastructure Dept', async () => {
  const client = mockVisionClient({
    isCivicIssue: true,
    issueDetected: 'Road Pothole',
    category: 'Road Damage',
    description: 'Deep pothole in asphalt road posing hazard to two-wheelers.',
    recommendedDepartment: 'Roads & Infrastructure Dept',
    priority: 'high',
    confidence: 0.93,
    visualEvidence: ['Cracked asphalt', 'Deep depression in carriageway'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_PNG, mimeType: 'image/png' }, { client });
  assert.equal(res.isCivicIssue, true);
  assert.equal(res.category, 'Road Damage');
  assert.equal(res.recommendedDepartment, 'Roads & Infrastructure Dept');
  assert.equal(res.priority, 'high');
  assert.equal(res.needsHumanReview, false);
  assert.equal(res.visualEvidence.length, 2);
});

test('2. Garbage pile image returns Garbage & Sanitation', async () => {
  const client = mockVisionClient({
    isCivicIssue: true,
    issueDetected: 'Garbage Pile',
    category: 'Garbage & Sanitation',
    description: 'Uncollected municipal waste overflowing beside roadside bin.',
    recommendedDepartment: 'Sanitation & Waste Management Dept',
    priority: 'medium',
    confidence: 0.89,
    visualEvidence: ['Overflowing dustbin', 'Scattered plastic bags'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_JPEG, mimeType: 'image/jpeg' }, { client });
  assert.equal(res.isCivicIssue, true);
  assert.equal(res.category, 'Garbage & Sanitation');
  assert.equal(res.recommendedDepartment, 'Sanitation & Waste Management Dept');
});

test('3. Water leakage image returns Water Leakage', async () => {
  const client = mockVisionClient({
    isCivicIssue: true,
    issueDetected: 'Burst Water Pipe',
    category: 'Water Leakage',
    description: 'Clean water gushing from a damaged roadside pipeline.',
    recommendedDepartment: 'Water Supply & Sewerage Board',
    priority: 'high',
    confidence: 0.91,
    visualEvidence: ['Pooling water', 'Pressurized leak near curb'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_PNG, mimeType: 'image/png' }, { client });
  assert.equal(res.isCivicIssue, true);
  assert.equal(res.category, 'Water Leakage');
  assert.equal(res.recommendedDepartment, 'Water Supply & Sewerage Board');
});

test('4. Blocked drain image maps to controlled category & department', async () => {
  const client = mockVisionClient({
    isCivicIssue: true,
    issueDetected: 'Blocked Stormwater Drain',
    category: 'Water Leakage',
    description: 'Clogged roadside storm drain causing stagnant water.',
    recommendedDepartment: 'Water Supply & Sewerage Board',
    priority: 'high',
    confidence: 0.86,
    visualEvidence: ['Debris blocking grate', 'Stagnant water'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_PNG, mimeType: 'image/png' }, { client });
  assert.equal(res.isCivicIssue, true);
  assert.ok(CONTROLLED_CATEGORIES.includes(res.category));
  assert.ok(CONTROLLED_DEPARTMENTS.includes(res.recommendedDepartment));
});

test('5. Normal road image returns isCivicIssue: false', async () => {
  const client = mockVisionClient({
    isCivicIssue: false,
    issueDetected: 'Normal Road',
    category: 'Other',
    description: 'Clean paved road with no visible damage or waste.',
    recommendedDepartment: 'General Public Services Dept',
    priority: 'low',
    confidence: 0.92,
    visualEvidence: ['Intact asphalt surface'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_JPEG, mimeType: 'image/jpeg' }, { client });
  assert.equal(res.isCivicIssue, false);
  assert.equal(res.priority, 'low');
  assert.equal(res.needsHumanReview, false);
});

test('6. Unrelated image returns isCivicIssue: false', async () => {
  const client = mockVisionClient({
    isCivicIssue: false,
    issueDetected: 'Unrelated Image',
    category: 'Other',
    description: 'Indoor desk photo unrelated to municipal infrastructure.',
    recommendedDepartment: 'General Public Services Dept',
    priority: 'low',
    confidence: 0.95,
    visualEvidence: ['Indoor furniture'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_PNG, mimeType: 'image/png' }, { client });
  assert.equal(res.isCivicIssue, false);
  assert.equal(res.category, 'Other');
});

test('7. Low confidence / ambiguous image forces needsHumanReview: true', async () => {
  const client = mockVisionClient({
    isCivicIssue: true,
    issueDetected: 'Blurry Street Scene',
    category: 'Road Damage',
    description: 'Dark, blurry image; possible road defect.',
    recommendedDepartment: 'Roads & Infrastructure Dept',
    priority: 'medium',
    confidence: 0.42,
    visualEvidence: ['Low light'],
    needsHumanReview: false,
  });

  const res = await analyzeCivicImage({ buffer: TINY_PNG, mimeType: 'image/png' }, { client });
  assert.equal(res.needsHumanReview, true);
});

test('8. POST /ai/analyze-image rejects invalid, unsupported, and missing images', async () => {
  // Missing image
  const missingRes = await fetch(`${baseUrl}/ai/analyze-image`, { method: 'POST' });
  assert.equal(missingRes.status, 400);

  // Unsupported MIME type
  const fdText = new FormData();
  fdText.append('image', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
  const mimeRes = await fetch(`${baseUrl}/ai/analyze-image`, { method: 'POST', body: fdText });
  assert.equal(mimeRes.status, 400);

  // Spoofed/corrupted JPEG bytes
  const fdBad = new FormData();
  fdBad.append('image', new Blob(['not-a-jpeg'], { type: 'image/jpeg' }), 'fake.jpg');
  const badRes = await fetch(`${baseUrl}/ai/analyze-image`, { method: 'POST', body: fdBad });
  assert.equal(badRes.status, 400);

  // Valid tiny PNG -> returns structured JSON (live gemini_vision if key configured, or fallback if unset)
  const fdOk = new FormData();
  fdOk.append('image', new Blob([TINY_PNG], { type: 'image/png' }), 'tiny.png');
  const okRes = await fetch(`${baseUrl}/ai/analyze-image`, { method: 'POST', body: fdOk });
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(typeof okData.isCivicIssue, 'boolean');
  assert.equal(typeof okData.needsHumanReview, 'boolean');
  assert.ok(['gemini_vision', 'fallback'].includes(okData.source));
});
