# Urban Sync — Backend Architecture Specification

> [!NOTE]
> Designed for the **CivicPulse** codebase in `C:\Users\SRIHARI\UrbanSync2` (`React 18 + Vite` frontend, `Express 5 + Mongoose 9` backend in `src/backend/`). Preserves existing CivicPulse field names (`id`, `status`, `priority`, `department`, `officer`, `updates`) and routes (`/complaints`, `/otp`, `/ai`, `/notify`) so the existing frontend remains compatible while adding Urban Sync capabilities.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Channels["Intake Channels"]
        Web["Web Form (Submit.jsx)"]
        Phone["Phone Helpline (Admin/IVR)"]
        Letter["Physical Letter / Walk-in"]
        Social["Social Media Post"]
    end

    Web & Phone & Letter & Social -->|"POST /complaints"| AuthOrPublic["Express 5 Router + Validation"]
    AuthOrPublic --> Counter["Atomic Case ID (CP-2026-XXXX)"]
    Counter --> GeminiClassify["Gemini AI Service<br/>(Category, Dept, Priority, Summary)"]
    GeminiClassify --> GeoFilter["MongoDB 2dsphere<br/>Candidate Search (250m)"]
    GeoFilter --> GeminiDup["Gemini Semantic<br/>Duplicate Comparison"]

    GeminiDup -->|"score >= 0.85"| AutoMerge["Auto-Merge to Master<br/>+ Increment mergedCount"]
    GeminiDup -->|"0.60 <= score < 0.85"| ReviewFlag["Create Master Candidate<br/>(duplicateStatus: needs_review)"]
    GeminiDup -->|"score < 0.60"| NewCase["Create New Master Complaint<br/>+ Set SLA Deadline"]

    AutoMerge & ReviewFlag & NewCase --> History["ComplaintHistory Log"]
    AutoMerge & NewCase --> Notify["Twilio SMS + Notification Log"]

    Cron["SLA Sweep Worker (every 15m)"] -->|"deadline < now"| Escalate["Create Escalation + Bump Level<br/>+ Notify Dept/Admin"]
```

### Target Backend Folder Structure (`src/backend/`)
```text
src/backend/
├── server.js                  # Express app, middleware, route mounts, SLA sweep interval
├── db.js                      # Mongoose connection
├── config/
│   ├── constants.js           # Categories, departments, statuses, SLA hours, thresholds
│   └── env.js                 # Typed env config (MONGO_URI, GEMINI_API_KEY, JWT_SECRET, TWILIO_*)
├── middleware/
│   ├── auth.js                # JWT authenticate() + optionalAuth()
│   └── roleCheck.js           # requireRole('admin', 'department')
├── models/
│   ├── Complaint.js           # Extended CivicPulse complaint schema
│   ├── Department.js          # Departments, categories, officers, SLA defaults
│   ├── User.js                # Admin & Department officer accounts
│   ├── ComplaintHistory.js    # Immutable audit log
│   ├── Escalation.js          # Overdue escalation records
│   ├── Notification.js        # SMS & in-app notification log
│   └── Counter.js             # Atomic sequence for CP-2026-XXXX
├── services/
│   ├── geminiService.js       # Classification + semantic duplicate comparison + officer pick
│   ├── duplicateService.js    # 2dsphere candidate search + merge orchestration
│   ├── slaService.js          # Deadline calculation + runEscalationSweep()
│   └── notificationService.js # Twilio SMS + Notification persistence
└── routes/
    ├── auth.js                # POST /auth/login, GET /auth/me
    ├── complaints.js          # Intake, public summary/map, tracking, merge, status
    ├── departments.js         # GET /departments
    ├── escalations.js         # GET /escalations, POST /escalations/run, PATCH /:id/acknowledge
    ├── ai.js                  # POST /ai/classify, POST /ai/assign-officer
    ├── otp.js                 # Existing Twilio Verify OTP
    └── notify.js              # Existing + fixed Twilio SMS status notification
```

---

## 2. Database Design (MongoDB / Mongoose 9)

### 2.1 `Complaint` (`src/backend/models/Complaint.js` — Extended)
Reuses all existing CivicPulse fields so `Track.jsx`, `Authority.jsx`, and `Analytics.jsx` work without breaking changes, and adds GeoJSON, AI, duplicate, and SLA fields:

```js
const complaintSchema = new mongoose.Schema({
  // Existing CivicPulse fields (preserved)
  id:           { type: String, unique: true, required: true, index: true }, // e.g. "CP-2026-1001"
  name:         { type: String, default: '' },
  phone:        { type: String, default: '' },
  email:        { type: String, default: '' },
  title:        { type: String, required: true, trim: true },
  category:     { type: String, default: 'Other', index: true },
  department:   { type: String, default: 'General Public Services Dept', index: true },
  area:         { type: String, default: '' },
  landmark:     { type: String, default: '' },
  description:  { type: String, required: true },
  priority:     { type: String, enum: ['low', 'medium', 'high'], default: 'medium', index: true },
  status:       { type: String, enum: ['Pending', 'In Progress', 'Resolved', 'Rejected'], default: 'Pending', index: true },
  officer:      { type: String, default: '' },
  officerPhone: { type: String, default: '' },
  lat:          { type: String, default: '' }, // Kept for frontend backward compatibility
  lng:          { type: String, default: '' },
  photos:       [{ type: String }],
  date:         { type: Date, default: Date.now, index: true },
  resolvedDate: { type: Date, default: null },
  updates: [{
    status:   String,
    time:     Date,
    note:     String,
    done:     Boolean,
    active:   Boolean,
    rejected: Boolean
  }],

  // New Urban Sync fields
  channel: {
    type: String,
    enum: ['web', 'phone', 'letter', 'social_media'],
    default: 'web',
    index: true
  },
  channelRef: { type: String, default: '' }, // e.g. call ID, social post URL, letter ref
  location: {
    type:        { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], default: [0, 0] } // [longitude, latitude]
  },

  // Duplicate & Merge fields
  isDuplicate:       { type: Boolean, default: false, index: true },
  masterComplaintId: { type: String, default: null, index: true }, // "CP-2026-1001" if merged
  duplicateStatus: {
    type: String,
    enum: ['unique', 'auto_merged', 'needs_review', 'confirmed_duplicate', 'dismissed'],
    default: 'unique',
    index: true
  },
  duplicateConfidence: { type: Number, default: 0 },
  duplicateCandidates: [{
    complaintId: String,
    confidence:  Number,
    distanceM:   Number,
    reason:      String
  }],
  mergedCount: { type: Number, default: 1 },
  mergedReports: [{
    reportId:    String,
    channel:     String,
    reporterName:  String,
    reporterPhone: String,
    description: String,
    photos:      [String],
    receivedAt:  Date
  }],

  // AI Classification metadata
  aiAnalysis: {
    suggestedCategory:   String,
    suggestedDepartment: String,
    suggestedPriority:   String,
    summary:             String,
    confidence:          Number,
    reason:              String,
    model:               String
  },

  // SLA & Escalation
  slaHours:        { type: Number, default: 72 },
  slaDeadline:     { type: Date, default: null, index: true },
  escalated:       { type: Boolean, default: false, index: true },
  escalationLevel: { type: Number, default: 0 }, // 0 = none, 1 = dept, 2 = admin, 3 = commissioner
  escalatedAt:     { type: Date, default: null }
}, { timestamps: true });

complaintSchema.index({ location: '2dsphere' });
```

### 2.2 `Department` (New)
Replaces hardcoded `DEPT_MAP` (`src/data/data.js`) and `OFFICERS` (`src/backend/routes/ai.js`):
```js
const departmentSchema = new mongoose.Schema({
  code:        { type: String, required: true, unique: true }, // e.g. "ROADS"
  name:        { type: String, required: true, unique: true }, // e.g. "Roads & Infrastructure Dept"
  categories:  [{ type: String }],                             // e.g. ["🚧 Roads"]
  defaultSlaHours: {
    high:   { type: Number, default: 24 },
    medium: { type: Number, default: 72 },
    low:    { type: Number, default: 120 }
  },
  officers: [{
    name:  { type: String, required: true },
    phone: { type: String, required: true },
    email: { type: String, default: '' }
  }],
  escalationContactPhone: { type: String, default: '' }
}, { timestamps: true });
```

### 2.3 `User` (New)
Replaces hardcoded `admin` / `admin123` in `Authority.jsx`:
```js
const userSchema = new mongoose.Schema({
  name:         { type: String, required: true, trim: true },
  email:        { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone:        { type: String, default: '' },
  passwordHash: { type: String, required: true },
  role:         { type: String, enum: ['admin', 'department'], required: true },
  department:   { type: String, default: '' }, // Must match Department.name when role === 'department'
  isActive:     { type: Boolean, default: true }
}, { timestamps: true });
```

### 2.4 `ComplaintHistory` (New)
```js
const complaintHistorySchema = new mongoose.Schema({
  complaintId:    { type: String, required: true, index: true }, // "CP-2026-1001"
  action:         { type: String, enum: ['created', 'classified', 'assigned', 'status_changed', 'merged', 'escalated', 'review_resolved'], required: true },
  previousStatus: { type: String, default: '' },
  newStatus:      { type: String, default: '' },
  actorType:      { type: String, enum: ['system', 'citizen', 'department', 'admin', 'ai'], required: true },
  actorId:        { type: String, default: '' },
  actorName:      { type: String, default: 'System' },
  note:           { type: String, default: '' },
  metadata:       { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp:      { type: Date, default: Date.now, index: true }
});
```

### 2.5 `Escalation` (New)
```js
const escalationSchema = new mongoose.Schema({
  complaintId:    { type: String, required: true, index: true },
  department:     { type: String, required: true, index: true },
  level:          { type: Number, enum: [1, 2, 3], required: true },
  reason:         { type: String, required: true },
  overdueHours:   { type: Number, default: 0 },
  escalatedTo:    { type: String, default: '' },
  acknowledged:   { type: Boolean, default: false, index: true },
  acknowledgedBy: { type: String, default: '' },
  acknowledgedAt: { type: Date, default: null },
  escalatedAt:    { type: Date, default: Date.now }
});
```

### 2.6 `Notification` (New)
```js
const notificationSchema = new mongoose.Schema({
  complaintId:    { type: String, required: true, index: true },
  recipientPhone: { type: String, default: '' },
  recipientRole:  { type: String, enum: ['citizen', 'department', 'admin'], default: 'citizen' },
  channel:        { type: String, enum: ['sms', 'in_app'], default: 'sms' },
  event:          { type: String, enum: ['submitted', 'merged', 'status_update', 'escalated'], required: true },
  message:        { type: String, required: true },
  providerSid:    { type: String, default: '' },
  providerStatus: { type: String, enum: ['sent', 'failed', 'skipped'], default: 'sent' },
  read:           { type: Boolean, default: false },
  createdAt:      { type: Date, default: Date.now, index: true }
});
```

### 2.7 `Counter` (New)
Atomic ID generator replacing client-side `Math.random()` in `Submit.jsx`:
```js
const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // e.g. "complaint_2026"
  seq: { type: Number, default: 1000 }
});
// Usage: Counter.findByIdAndUpdate('complaint_2026', { $inc: { seq: 1 } }, { new: true, upsert: true })
// Produces "CP-2026-1001", "CP-2026-1002", ...
```

---

## 3. Duplicate Detection Architecture

```mermaid
flowchart TD
    In["New Complaint (title, description, category, lat, lng)"] --> Geo["1. MongoDB $nearSphere Query<br/>radius <= 250m, isDuplicate: false, status != Rejected"]
    Geo -->|"0 candidates"| Unique["Create New Master Complaint<br/>duplicateStatus: unique"]
    Geo -->|"1..15 candidates"| Sem["2. Gemini Semantic Comparison<br/>(compareDuplicateCandidates)"]
    Sem -->|"confidence >= 0.85"| Auto["Auto-Merge into Master<br/>- Save child with isDuplicate: true<br/>- Append to master.mergedReports[]<br/>- master.mergedCount += 1<br/>- SMS citizen with master ID"]
    Sem -->|"0.60 <= confidence < 0.85"| Review["Human Verification Queue<br/>- Create standalone complaint<br/>- duplicateStatus: needs_review<br/>- Store duplicateCandidates[]"]
    Sem -->|"confidence < 0.60"| Unique
```

1. **Geospatial Search (`2dsphere`):** Query `Complaint.find({ isDuplicate: false, status: { $ne: 'Rejected' }, location: { $nearSphere: { $geometry: { type: 'Point', coordinates: [lng, lat] }, $maxDistance: 250 } } }).limit(15)`.
2. **Candidate Filtering:** Exclude `Rejected` and already-merged (`isDuplicate: true`) complaints; optionally restrict to last 30 days for `Resolved` cases (re-opened/recurring) or all open `Pending` / `In Progress` cases.
3. **Gemini Semantic Comparison:** Send the incoming complaint + up to 10 nearest candidates to Gemini in a single structured JSON prompt so Gemini evaluates whether they describe the **same physical civic issue** (e.g., *"huge pothole near Uppal bus stop"* vs *"broken road crater opposite Uppal depot"*).
4. **Duplicate-to-Master Relationship:**
   - Master complaint holds `isDuplicate: false`, `mergedCount`, and `mergedReports[]` (preserving every channel's original text, photos, and reporter).
   - Child duplicate (if stored as a record or merged) references `masterComplaintId: "CP-2026-1001"`.
5. **Human Verification:** Matches in `[0.60, 0.85)` set `duplicateStatus: 'needs_review'`. Department/Admin users see a "Possible Duplicate" banner in `Authority.jsx` and can call `POST /complaints/:id/merge` or `POST /complaints/:id/dismiss-duplicate`.

---

## 4. API Contracts

### 4.1 Authentication
- **`POST /auth/login`** (Public, rate-limited)
  - Request: `{ "email": "roads@urbansync.gov", "password": "..." }`
  - Response `200`: `{ "token": "<jwt>", "user": { "id": "...", "name": "Roads Officer", "role": "department", "department": "Roads & Infrastructure Dept" } }`
- **`GET /auth/me`** (JWT required)
  - Response `200`: `{ "user": { ... } }`

### 4.2 Public Dashboard & Citizen Tracking
- **`GET /complaints/public/summary`** (Public)
  - Response `200`:
    ```json
    {
      "stats": { "total": 120, "pending": 32, "inProgress": 28, "resolved": 55, "rejected": 5, "overdue": 6, "escalated": 4, "avgHours": 34 },
      "byCategory": [{ "category": "🚧 Roads", "count": 44 }],
      "byDepartment": [{ "department": "Roads & Infrastructure Dept", "total": 44, "resolved": 20, "pending": 14, "inProgress": 10, "avgHours": 29 }]
    }
    ```
- **`GET /complaints/public/map`** (Public)
  - Response `200`: Array of sanitized master complaints (`id`, `title`, `category`, `department`, `priority`, `status`, `lat`, `lng`, `area`, `mergedCount`, `escalated`, `slaDeadline`, `date`) — **strips `phone`, `email`, `name`**.
- **`GET /complaints/:id`** (Public for tracking; PII masked unless valid JWT)
  - Response `200`: Full tracking object including `slaDeadline`, `escalated`, `mergedCount`, `updates[]`. If `isDuplicate === true`, also returns `masterComplaintId`.

### 4.3 Multi-Channel Complaint Intake
- **`POST /complaints`** (Public for `channel: 'web'`; JWT `admin`/`department` for `phone`, `letter`, `social_media`)
  - Request:
    ```json
    {
      "channel": "web",
      "channelRef": "",
      "name": "Aarav",
      "phone": "+91 9876543210",
      "email": "aarav@example.com",
      "title": "Deep pothole near Uppal Bus Stop",
      "category": "",
      "description": "Large crater in the middle of the road causing traffic jams.",
      "area": "Uppal, Hyderabad",
      "landmark": "Opposite Bus Depot",
      "lat": "17.4058",
      "lng": "78.5591",
      "photos": ["data:image/jpeg;base64,..."]
    }
    ```
  - Response `201`:
    ```json
    {
      "id": "CP-2026-1042",
      "merged": false,
      "masterComplaintId": "CP-2026-1042",
      "duplicateStatus": "unique",
      "category": "🚧 Roads",
      "department": "Roads & Infrastructure Dept",
      "priority": "high",
      "slaDeadline": "2026-12-20T05:20:00.000Z",
      "status": "Pending"
    }
    ```

### 4.4 Department & Admin Management (JWT Required)
- **`GET /complaints`** (`admin` sees all; `department` sees only `department === req.user.department`)
  - Query: `?status=Pending&priority=high&escalated=true&duplicateStatus=needs_review&page=1&limit=25`
- **`PATCH /complaints/:id/status`** (and backwards-compatible `PUT /complaints/:id`)
  - Request: `{ "status": "In Progress", "officer": "Ramesh Kumar", "officerPhone": "+91 9111222333", "note": "Crew dispatched" }`
  - Side effects: Validates transition, updates `resolvedDate` if `Resolved`, logs `ComplaintHistory`, triggers Twilio SMS via `notificationService`.
- **`PATCH /complaints/:id/assign`** (`admin` only)
  - Request: `{ "department": "Roads & Infrastructure Dept", "officer": "Ramesh Kumar", "officerPhone": "+91 9111222333", "slaHours": 24 }`
- **`POST /complaints/:id/merge`** (`admin` or `department`)
  - Request: `{ "masterComplaintId": "CP-2026-1001" }` → Marks `:id` as `isDuplicate: true`, appends report to master, increments `master.mergedCount`, notifies reporter.
- **`POST /complaints/:id/dismiss-duplicate`** (`admin` or `department`)
  - Sets `duplicateStatus: 'dismissed'`.
- **`GET /complaints/:id/history`** (JWT required) → Returns `ComplaintHistory` entries sorted newest first.

### 4.5 SLA, Escalations, Departments & Notifications
- **`GET /departments`** (JWT required) → List of departments & their officers.
- **`GET /escalations`** (`admin` or `department` scoped) → Active/historical escalations.
- **`POST /escalations/run`** (`admin` only) → Runs `slaService.runEscalationSweep()` on demand.
- **`PATCH /escalations/:id/acknowledge`** (`admin` or `department`) → Marks escalation acknowledged.
- **`POST /notify/status`** (Internal / JWT) → Fixed Twilio SMS sender using `TWILIO_MESSAGING_SID` (or `TWILIO_FROM_NUMBER`) instead of `VERIFY_SID`.

---

## 5. Complaint Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Pending: Created (Web / Phone / Letter / Social)
    Pending --> InProgress: Assigned & work started
    Pending --> Rejected: Invalid / spam / out-of-scope
    InProgress --> Resolved: Issue fixed
    InProgress --> Rejected: Cannot be fulfilled
    Resolved --> [*]
    Rejected --> [*]
```

### Allowed Transitions & Rules
| From | To | Allowed Roles | Validation / Side Effects |
|---|---|---|---|
| `Pending` | `In Progress` | `admin`, `department` | Requires `officer` assigned; sends SMS |
| `Pending` | `Rejected` | `admin`, `department` | Requires non-empty `note`; sends SMS |
| `In Progress` | `Resolved` | `admin`, `department` | Sets `resolvedDate = new Date()`; sends SMS |
| `In Progress` | `Rejected` | `admin`, `department` | Requires non-empty `note`; sends SMS |
| `Resolved` / `Rejected` | *(any)* | Blocked (`400`) | Terminal states (or require `admin` override) |

---

## 6. SLA & Escalation Design

1. **Deadline Calculation (`slaService.calculateDeadline`):**
   - Look up `Department.defaultSlaHours[priority]` (defaults: `high = 24h`, `medium = 72h`, `low = 120h`).
   - `slaDeadline = new Date(createdAt.getTime() + slaHours * 3600 * 1000)`.
2. **Overdue Detection:**
   - Query every 15 minutes (`setInterval` in `server.js`):
     `Complaint.find({ isDuplicate: false, status: { $in: ['Pending', 'In Progress'] }, slaDeadline: { $lt: new Date() } })`.
3. **Escalation Levels:**
   - **Level 1 (`0 < overdueHours <= 24`):** Set `escalated = true`, `escalationLevel = 1`, `escalatedAt = now`, create `Escalation` record, notify assigned officer & department.
   - **Level 2 (`24 < overdueHours <= 72`):** Upgrade `escalationLevel = 2`, auto-promote `priority` to `'high'`, notify municipal admin.
   - **Level 3 (`overdueHours > 72`):** Upgrade `escalationLevel = 3`, flag critical SLA breach in admin dashboard.
   - Idempotency: Only create a new `Escalation` / SMS when `level` increases (`newLevel > complaint.escalationLevel`).

---

## 7. Security Design

1. **Remove Hardcoded Client Auth:** Replace `user === 'admin' && pass === 'admin123'` in `Authority.jsx` with `POST /auth/login` (bcrypt password verification + signed JWT `HS256`, `7d` expiry).
2. **Middleware:**
   - `authenticate`: Parses `Authorization: Bearer <token>`, verifies JWT, attaches `req.user = { id, role, department }`.
   - `requireRole(...roles)`: Returns `403 Forbidden` if `req.user.role` is not permitted.
   - **Department Isolation:** For `role === 'department'`, all `GET /complaints`, `PATCH /complaints/:id/*`, and `GET /escalations` queries automatically enforce `filter.department = req.user.department`.
3. **PII Protection:** Public endpoints (`/complaints/public/*`, unauthenticated `GET /complaints/:id`) omit `phone`, `email`, `name`, and internal `aiAnalysis.reason`.
4. **Input & Transport Hardening:** `helmet()`, `cors({ origin: env.frontendUrl })`, `express-rate-limit` on `/auth/login` and `/otp/*`.

---

## 8. AI Integration Contract (`geminiService.js`)

Uses `@google/generative-ai` (`gemini-2.5-flash`) with `generationConfig: { responseMimeType: "application/json" }`.

### 8.1 Complaint Classification (`classifyComplaint`)
- **Input:** `{ title, description, area, categoryHint, photosBase64[] }` (attaches first photo as `inlineData` if present).
- **Expected JSON Output:**
  ```json
  {
    "category": "🚧 Roads",
    "department": "Roads & Infrastructure Dept",
    "priority": "high",
    "summary": "Deep pothole obstructing traffic near Uppal Bus Depot.",
    "confidence": 0.92,
    "reason": "Safety hazard on a busy arterial road."
  }
  ```
- **Fallback:** If `GEMINI_API_KEY` is missing or errors, fall back to `categoryHint || '📶 Other'`, `getDepartment()`, and `priority || 'medium'`.

### 8.2 Semantic Duplicate Comparison (`compareDuplicateCandidates`)
- **Input:** `{ incoming: { title, description, category, area }, candidates: [{ id, title, description, category, area, distanceM }] }`
- **Expected JSON Output:**
  ```json
  {
    "bestMatchId": "CP-2026-1001",
    "confidence": 0.89,
    "matchType": "exact_duplicate",
    "reason": "Both reports describe the same pothole at Uppal Bus Depot within 35 meters."
  }
  ```

### 8.3 Officer Assignment (`POST /ai/assign-officer`)
- Preserves the existing CivicPulse request/response shape (`{ success, officer, officerPhone, reason, estimatedHours }`), backed by Gemini instead of Anthropic Claude, validated against `Department.officers` to prevent hallucinated names.

---

## 9. Frontend Integration Contract

To connect the existing React 18 frontend (`Home.jsx`, `Submit.jsx`, `Track.jsx`, `Authority.jsx`, `Analytics.jsx`) to this backend:
1. **Centralize Base URL:** Replace `https://civicpulse-yus3.onrender.com` in `src/data/data.js`, `Home.jsx`, `Submit.jsx`, and `Authority.jsx` with `import.meta.env.VITE_API_URL`.
2. **Preserve Existing Response Keys:** Backend continues returning `id`, `title`, `category`, `department`, `priority`, `status`, `officer`, `officerPhone`, `area`, `landmark`, `lat`, `lng`, `photos`, `date`, `resolvedDate`, and `updates[]` so `Track.jsx` and `Analytics.jsx` charts work immediately.
3. **New Fields Consumed by Frontend:**
   - `Submit.jsx`: Reads `merged`, `masterComplaintId`, `department`, `slaDeadline` from `POST /complaints` response to show whether the report was auto-merged into an existing case.
   - `Authority.jsx`: Sends `Authorization: Bearer <token>` from `POST /auth/login`; displays `channel`, `mergedCount`, `duplicateStatus`, `slaDeadline`, and `escalated` badge; calls `POST /complaints/:id/merge` for `needs_review` items.
   - `Home.jsx` & `Analytics.jsx`: Switch from `GET /complaints` to `GET /complaints/public/summary` and `GET /complaints/public/map`.

---

## 10. Recommended Implementation Order

1. **Config & Models:** Add `config/env.js`, `config/constants.js`, `Counter.js`, `User.js`, `Department.js`, `ComplaintHistory.js`, `Escalation.js`, `Notification.js`, and extend `Complaint.js` (`2dsphere` + new fields) + seed script for departments/admin/officer users.
2. **Security & Auth:** Implement `middleware/auth.js`, `middleware/roleCheck.js`, and `routes/auth.js`.
3. **AI & Duplicate Services:** Implement `services/geminiService.js` (`classifyComplaint`, `compareDuplicateCandidates`, `assignOfficer`) and `services/duplicateService.js`.
4. **SLA, Notifications & Intake:** Implement `services/slaService.js`, fix `services/notificationService.js` (Twilio Messaging SID), and wire the unified pipeline into `routes/complaints.js` + `routes/escalations.js`.
5. **Frontend Wiring:** Point `src/data/data.js` and pages to `VITE_API_URL`, wire JWT login in `Authority.jsx`, and surface merge/SLA/escalation fields.
