import { GoogleGenAI } from '@google/genai';

export const CONTROLLED_CATEGORIES = [
  'Road Damage',
  'Water Leakage',
  'Garbage & Sanitation',
  'Streetlight & Electrical',
  'Parks & Horticulture',
  'Pest Control',
  'Traffic & Signals',
  'Illegal Construction',
  'Other',
];

export const CONTROLLED_DEPARTMENTS = [
  'Roads & Infrastructure Dept',
  'Water Supply & Sewerage Board',
  'Sanitation & Waste Management Dept',
  'GHMC Electrical Wing',
  'Parks & Horticulture Dept',
  'Public Health & Pest Control Dept',
  'Traffic Police & Transport Dept',
  'Town Planning & Enforcement Dept',
  'General Public Services Dept',
];

export const CATEGORY_TO_DEPARTMENT = {
  'Road Damage': 'Roads & Infrastructure Dept',
  'Water Leakage': 'Water Supply & Sewerage Board',
  'Garbage & Sanitation': 'Sanitation & Waste Management Dept',
  'Streetlight & Electrical': 'GHMC Electrical Wing',
  'Parks & Horticulture': 'Parks & Horticulture Dept',
  'Pest Control': 'Public Health & Pest Control Dept',
  'Traffic & Signals': 'Traffic Police & Transport Dept',
  'Illegal Construction': 'Town Planning & Enforcement Dept',
  'Other': 'General Public Services Dept',
};

const VALID_PRIORITIES = ['low', 'medium', 'high'];
const VALID_SEVERITIES = ['low', 'medium', 'high', 'critical'];
const VALID_MATCH_TYPES = ['exact_duplicate', 'possible_duplicate', 'distinct'];

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function getClient(customClient) {
  if (customClient) return customClient;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) return null;
  return new GoogleGenAI({ apiKey: apiKey.trim() });
}

function isRateLimitOrTransientError(err) {
  const status = err?.status || err?.code;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota')
  );
}

async function generateWithRetry(client, params, { maxRetries = 2, baseDelayMs = 600 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await client.models.generateContent(params);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRateLimitOrTransientError(err)) {
        const delay = baseDelayMs * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function parseJsonResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Empty response from Gemini');
  }
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

function clampConfidence(val, fallback = 0.5) {
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return Number(Math.max(0, Math.min(1, n)).toFixed(2));
}

function extractInlineImagePart(photo) {
  if (!photo || typeof photo !== 'string') return null;
  const match = photo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    inlineData: {
      mimeType: match[1],
      data: match[2],
    },
  };
}

function inferFallbackCategory(text = '', categoryHint = '') {
  const combined = `${categoryHint} ${text}`.toLowerCase();
  if (/pothole|road|asphalt|pavement|footpath|crater/.test(combined)) return 'Road Damage';
  if (/water|pipe|leak|sewage|drain|manhole|flood/.test(combined)) return 'Water Leakage';
  if (/garbage|trash|waste|litter|dump|sanitation|bin/.test(combined)) return 'Garbage & Sanitation';
  if (/streetlight|street light|lamp|electric|wire|power|pole/.test(combined)) return 'Streetlight & Electrical';
  if (/park|tree|bench|garden/.test(combined)) return 'Parks & Horticulture';
  if (/mosquito|pest|rat|dog/.test(combined)) return 'Pest Control';
  if (/traffic|signal|congestion/.test(combined)) return 'Traffic & Signals';
  if (/illegal|construction|encroach/.test(combined)) return 'Illegal Construction';
  return 'Other';
}

function buildClassificationFallback(input, reason) {
  const text = `${input.title || ''} ${input.description || ''}`.trim();
  const category = inferFallbackCategory(text, input.categoryHint);
  return {
    category,
    department: CATEGORY_TO_DEPARTMENT[category] || 'General Public Services Dept',
    priority: 'medium',
    severity: 'medium',
    keywords: [],
    extractedLocation: input.area || input.landmark || null,
    summary: (input.title || input.description || 'Civic complaint reported').slice(0, 140),
    recommendedAction: 'Assign a field officer to inspect and resolve the reported issue.',
    confidence: 0.35,
    source: 'fallback',
    fallbackReason: reason,
  };
}

function validateClassificationPayload(parsed, input) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed classification JSON: expected object');
  }

  const category = CONTROLLED_CATEGORIES.includes(parsed.category)
    ? parsed.category
    : inferFallbackCategory(`${input.title || ''} ${input.description || ''}`, input.categoryHint);

  const department = CONTROLLED_DEPARTMENTS.includes(parsed.department)
    ? parsed.department
    : CATEGORY_TO_DEPARTMENT[category] || 'General Public Services Dept';

  const priority = VALID_PRIORITIES.includes(String(parsed.priority || '').toLowerCase())
    ? String(parsed.priority).toLowerCase()
    : 'medium';

  const severity = VALID_SEVERITIES.includes(String(parsed.severity || '').toLowerCase())
    ? String(parsed.severity).toLowerCase()
    : priority;

  const keywords = Array.isArray(parsed.keywords)
    ? parsed.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
    : [];

  const extractedLocation =
    typeof parsed.extractedLocation === 'string' && parsed.extractedLocation.trim()
      ? parsed.extractedLocation.trim()
      : null;

  const summary =
    typeof parsed.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : (input.title || input.description || '').slice(0, 140);

  const recommendedAction =
    typeof parsed.recommendedAction === 'string' && parsed.recommendedAction.trim()
      ? parsed.recommendedAction.trim()
      : 'Dispatch department inspection team.';

  return {
    category,
    department,
    priority,
    severity,
    keywords,
    extractedLocation,
    summary,
    recommendedAction,
    confidence: clampConfidence(parsed.confidence, 0.75),
    source: 'gemini',
  };
}

/**
 * Classify a citizen civic complaint using Google Gemini.
 * Does not touch MongoDB or mutate complaint records.
 */
export async function classifyComplaint(rawInput, options = {}) {
  const input = typeof rawInput === 'string' ? { description: rawInput } : rawInput || {};
  const description = String(input.description || input.title || '').trim();
  if (!description) {
    throw new Error('Complaint description or title is required for classification.');
  }

  const client = getClient(options.client);
  if (!client) {
    return buildClassificationFallback(input, 'GEMINI_API_KEY not configured');
  }

  const prompt = `You are an AI civic complaint triage analyst for Urban Sync (municipal governance platform).
Analyze the citizen complaint below and return ONLY a valid JSON object matching the schema.

Complaint Title: ${JSON.stringify(input.title || '')}
Complaint Description: ${JSON.stringify(description)}
Citizen Category Hint: ${JSON.stringify(input.categoryHint || '')}
Provided Area/Landmark: ${JSON.stringify([input.area, input.landmark].filter(Boolean).join(', '))}

Controlled Categories (choose EXACTLY ONE):
${CONTROLLED_CATEGORIES.map((c) => `- ${c}`).join('\n')}

Controlled Departments (choose EXACTLY ONE):
${CONTROLLED_DEPARTMENTS.map((d) => `- ${d}`).join('\n')}

Allowed priority values: "low", "medium", "high"
Allowed severity values: "low", "medium", "high", "critical"

Rules:
- Choose the most accurate controlled category and its corresponding department.
- Set "extractedLocation" ONLY if a specific street, landmark, junction, or area is explicitly mentioned in the complaint text; otherwise return null.
- Keep "summary" to 1 concise sentence.
- Keep "recommendedAction" practical and specific to the department.
- "confidence" must be a number between 0 and 1.

Return JSON with exact keys:
{
  "category": "<controlled category>",
  "department": "<controlled department>",
  "priority": "<low|medium|high>",
  "severity": "<low|medium|high|critical>",
  "keywords": ["<keyword1>", "<keyword2>"],
  "extractedLocation": "<string or null>",
  "summary": "<1-sentence summary>",
  "recommendedAction": "<actionable municipal step>",
  "confidence": 0.90
}`;

  const contents = [prompt];
  if (Array.isArray(input.photos) && input.photos.length > 0) {
    const imgPart = extractInlineImagePart(input.photos[0]);
    if (imgPart) contents.push(imgPart);
  }

  try {
    const response = await generateWithRetry(
      client,
      {
        model: options.model || DEFAULT_MODEL,
        contents,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      },
      options.retryOptions
    );

    const parsed = parseJsonResponse(response.text);
    return validateClassificationPayload(parsed, input);
  } catch (err) {
    console.warn('Gemini classification error:', err.message);
    return buildClassificationFallback(input, err.message);
  }
}

function validateDuplicatePayload(parsed, existingComplaints) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed duplicate comparison JSON: expected object');
  }

  const validIds = new Set(existingComplaints.map((c) => String(c.id || c._id)));
  const isDuplicate = Boolean(parsed.isDuplicate);
  const rawMatchId = parsed.matchedComplaintId ? String(parsed.matchedComplaintId) : null;
  const matchedComplaintId = isDuplicate && rawMatchId && validIds.has(rawMatchId) ? rawMatchId : null;

  const matchType = VALID_MATCH_TYPES.includes(parsed.matchType)
    ? parsed.matchType
    : isDuplicate
    ? 'exact_duplicate'
    : 'distinct';

  const reason =
    typeof parsed.reason === 'string' && parsed.reason.trim()
      ? parsed.reason.trim()
      : isDuplicate
      ? 'Reports appear to describe the same civic issue.'
      : 'Reports appear to describe distinct issues.';

  return {
    isDuplicate: Boolean(isDuplicate && matchedComplaintId),
    matchedComplaintId,
    confidence: clampConfidence(parsed.confidence, isDuplicate ? 0.8 : 0.2),
    matchType: matchedComplaintId ? matchType : 'distinct',
    reason,
    source: 'gemini',
  };
}

/**
 * Compare a new complaint against nearby candidate complaints supplied by the backend.
 * Distinguishes between the same real-world issue vs. merely similar nearby issues.
 * Does NOT query MongoDB or merge records.
 */
export async function compareDuplicateCandidates(newComplaint, existingComplaints = [], options = {}) {
  if (!newComplaint || (!newComplaint.description && !newComplaint.title)) {
    throw new Error('newComplaint with description or title is required.');
  }

  if (!Array.isArray(existingComplaints) || existingComplaints.length === 0) {
    return {
      isDuplicate: false,
      matchedComplaintId: null,
      confidence: 0,
      matchType: 'distinct',
      reason: 'No nearby candidate complaints provided for comparison.',
      source: 'rule',
    };
  }

  const client = getClient(options.client);
  if (!client) {
    return {
      isDuplicate: false,
      matchedComplaintId: null,
      confidence: 0,
      matchType: 'distinct',
      reason: 'GEMINI_API_KEY not configured; manual review required for nearby candidates.',
      source: 'fallback',
    };
  }

  const candidatesPayload = existingComplaints.slice(0, 10).map((c) => ({
    id: String(c.id || c._id),
    title: c.title || '',
    category: c.category || '',
    description: c.description || '',
    area: c.area || '',
    landmark: c.landmark || '',
    distanceMeters: c.distanceM ?? c.distanceMeters ?? null,
    status: c.status || 'Pending',
  }));

  const prompt = `You are a civic complaint deduplication analyst for Urban Sync.
Determine whether the NEW complaint describes the EXACT SAME real-world physical issue as one of the NEARBY CANDIDATES.

Important rules:
- Do NOT mark two complaints as duplicates merely because they share the same category or are in the same neighborhood.
- Two different potholes on different streets, or a streetlight issue vs. a garbage pile at the same junction, are DISTINCT issues (isDuplicate: false).
- Mark isDuplicate: true ONLY when descriptions, landmarks/locations, and issue details strongly indicate the same physical incident.

NEW COMPLAINT:
${JSON.stringify({
  title: newComplaint.title || '',
  category: newComplaint.category || '',
  description: newComplaint.description || '',
  area: newComplaint.area || '',
  landmark: newComplaint.landmark || '',
}, null, 2)}

NEARBY CANDIDATES:
${JSON.stringify(candidatesPayload, null, 2)}

Return ONLY valid JSON with exact keys:
{
  "isDuplicate": <true|false>,
  "matchedComplaintId": "<id of best matching candidate or null>",
  "confidence": <number 0.0 to 1.0>,
  "matchType": "<exact_duplicate|possible_duplicate|distinct>",
  "reason": "<1-sentence explanation comparing issue and location>"
}`;

  try {
    const response = await generateWithRetry(
      client,
      {
        model: options.model || DEFAULT_MODEL,
        contents: [prompt],
        config: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      },
      options.retryOptions
    );

    const parsed = parseJsonResponse(response.text);
    return validateDuplicatePayload(parsed, candidatesPayload);
  } catch (err) {
    console.warn('Gemini duplicate comparison error:', err.message);
    return {
      isDuplicate: false,
      matchedComplaintId: null,
      confidence: 0,
      matchType: 'distinct',
      reason: `Duplicate comparison unavailable (${err.message}); flagged as distinct for manual review.`,
      source: 'fallback',
    };
  }
}

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateImageBuffer(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Uploaded image is empty.');
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Image exceeds maximum allowed size of 5 MB.');
    err.statusCode = 400;
    throw err;
  }
  const normalizedMime = String(mimeType || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime)) {
    const err = new Error('Unsupported image type. Allowed: image/jpeg, image/png, image/webp.');
    err.statusCode = 400;
    throw err;
  }

  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (
    (normalizedMime === 'image/jpeg' && !isJpeg) ||
    (normalizedMime === 'image/png' && !isPng) ||
    (normalizedMime === 'image/webp' && !isWebp)
  ) {
    const err = new Error('Invalid or corrupted image file contents.');
    err.statusCode = 400;
    throw err;
  }
}

function buildVisionFallback(reason) {
  return {
    isCivicIssue: false,
    issueDetected: 'Uncertain (AI vision unavailable)',
    category: 'Other',
    description: 'Unable to automatically verify civic issue from image; manual review required.',
    recommendedDepartment: 'General Public Services Dept',
    priority: 'medium',
    confidence: 0.0,
    visualEvidence: [],
    needsHumanReview: true,
    source: 'fallback',
    fallbackReason: reason,
  };
}

function validateVisionPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed Gemini Vision JSON: expected object');
  }

  const isCivicIssue = Boolean(parsed.isCivicIssue);
  const confidence = clampConfidence(parsed.confidence, 0.4);
  const visualEvidence = Array.isArray(parsed.visualEvidence)
    ? parsed.visualEvidence.map((v) => String(v).trim()).filter(Boolean).slice(0, 6)
    : [];

  if (!isCivicIssue) {
    const uncertain = confidence < 0.6;
    return {
      isCivicIssue: false,
      issueDetected:
        typeof parsed.issueDetected === 'string' && parsed.issueDetected.trim()
          ? parsed.issueDetected.trim()
          : 'No civic issue detected',
      category: 'Other',
      description:
        typeof parsed.description === 'string' && parsed.description.trim()
          ? parsed.description.trim()
          : 'Image does not show a clear municipal civic issue.',
      recommendedDepartment: 'General Public Services Dept',
      priority: 'low',
      confidence,
      visualEvidence,
      needsHumanReview: Boolean(parsed.needsHumanReview) || uncertain,
      source: 'gemini_vision',
    };
  }

  const category = CONTROLLED_CATEGORIES.includes(parsed.category) ? parsed.category : 'Other';
  const recommendedDepartment = CONTROLLED_DEPARTMENTS.includes(parsed.recommendedDepartment)
    ? parsed.recommendedDepartment
    : CATEGORY_TO_DEPARTMENT[category] || 'General Public Services Dept';
  const priority = VALID_PRIORITIES.includes(String(parsed.priority || '').toLowerCase())
    ? String(parsed.priority).toLowerCase()
    : 'medium';

  const needsHumanReview = Boolean(parsed.needsHumanReview) || confidence < 0.6 || category === 'Other';

  return {
    isCivicIssue: true,
    issueDetected:
      typeof parsed.issueDetected === 'string' && parsed.issueDetected.trim()
        ? parsed.issueDetected.trim()
        : category,
    category,
    description:
      typeof parsed.description === 'string' && parsed.description.trim()
        ? parsed.description.trim()
        : `Detected ${category} issue in uploaded image.`,
    recommendedDepartment,
    priority,
    confidence,
    visualEvidence,
    needsHumanReview,
    source: 'gemini_vision',
  };
}

/**
 * Analyzes an uploaded image using Google Gemini multimodal input (in-memory, no PII).
 */
export async function analyzeCivicImage({ buffer, mimeType }, options = {}) {
  validateImageBuffer(buffer, mimeType);

  const client = getClient(options.client);
  if (!client) {
    return buildVisionFallback('GEMINI_API_KEY not configured');
  }

  const prompt = `You are a municipal civic issue vision inspector for Urban Sync.
Inspect the image carefully and determine whether it shows a real civic infrastructure or sanitation problem (such as potholes/road damage, garbage/waste accumulation, overflowing dustbins, water leakage, drainage blockage, damaged streetlights, or illegal construction).

Important rules:
- Do NOT assume every image contains a civic issue. Normal roads, indoor scenes, selfies, or unrelated objects must return "isCivicIssue": false.
- If the image is blurry, dark, or ambiguous, set "confidence" below 0.6 and "needsHumanReview": true.
- Do not invent certainty.

Controlled Categories (choose EXACTLY ONE if isCivicIssue is true, else "Other"):
${CONTROLLED_CATEGORIES.map((c) => `- ${c}`).join('\n')}

Controlled Departments (choose EXACTLY ONE):
${CONTROLLED_DEPARTMENTS.map((d) => `- ${d}`).join('\n')}

Allowed priorities: "low", "medium", "high"

Return ONLY valid JSON with exact keys:
{
  "isCivicIssue": <true|false>,
  "issueDetected": "<short label e.g. Road Pothole, Garbage Pile, Normal Road, Unrelated Image>",
  "category": "<controlled category>",
  "description": "<1 concise sentence describing what is visible>",
  "recommendedDepartment": "<controlled department>",
  "priority": "<low|medium|high>",
  "confidence": <number 0.0 to 1.0>,
  "visualEvidence": ["<visible clue 1>", "<visible clue 2>"],
  "needsHumanReview": <true|false>
}`;

  try {
    const response = await generateWithRetry(
      client,
      {
        model: options.model || DEFAULT_MODEL,
        contents: [
          prompt,
          {
            inlineData: {
              data: buffer.toString('base64'),
              mimeType,
            },
          },
        ],
        config: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      },
      options.retryOptions
    );

    const parsed = parseJsonResponse(response.text);
    return validateVisionPayload(parsed);
  } catch (err) {
    console.warn('Gemini vision error:', err.message);
    return buildVisionFallback(err.message);
  }
}
