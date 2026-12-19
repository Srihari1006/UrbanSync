# Urban Sync — Backend Implementation Report

This document describes the **actual implemented backend** in `C:\Users\SRIHARI\UrbanSync2\src\backend\`, built by extending the CivicPulse Express 5 + Mongoose 9 backend while preserving existing CivicPulse routes, schemas, and frontend compatibility.

---

## 1. Files Created

| File | Purpose |
|---|---|
| `src/backend/config/constants.js` | Controlled categories, departments, legacy emoji-category map, status lifecycle & transition rules, SLA defaults, duplicate thresholds, and department seed data |
| `src/backend/config/env.js` | Centralized environment variable configuration |
| `src/backend/models/Department.js` | Department schema with categories, officers, SLA defaults, and escalation phone |
| `src/backend/models/User.js` | Authority user schema (`admin` and `department` roles) |
| `src/backend/models/ComplaintHistory.js` | Immutable complaint audit log schema |
| `src/backend/models/Escalation.js` | Overdue escalation records with unique `(complaintId, level)` index |
| `src/backend/models/Notification.js` | SMS & in-app notification log with `dedupeKey` |
| `src/backend/models/Counter.js` | Atomic sequence counter for `CP-YYYY-XXXX` case IDs |
| `src/backend/middleware/auth.js` | JWT `authenticate` and `optionalAuth` middleware |
| `src/backend/middleware/roleCheck.js` | `requireRole()` and `canAccessDepartmentRecord()` RBAC helpers |
| `src/backend/services/notificationService.js` | Twilio SMS wrapper + `notifyComplaintCitizens()` across master + merged reports |
| `src/backend/services/slaService.js` | SLA deadline calculation + idempotent 3-level `runEscalationSweep()` |
| `src/backend/services/duplicateService.js` | Coordinate validation, `$nearSphere` candidate lookup, Gemini threshold routing, and `mergeReportIntoMaster()` |
| `src/backend/services/complaintService.js` | Unified intake (`createIncomingComplaint`), category/department validation, and `transitionComplaintStatus()` |
| `src/backend/routes/auth.js` | `POST /auth/login`, `GET /auth/me` |
| `src/backend/routes/departments.js` | `GET /departments` |
| `src/backend/routes/escalations.js` | `GET /escalations`, `POST /escalations/run`, `PATCH /escalations/:id/acknowledge` |
| `src/backend/utils/idGenerator.js` | Atomic `generateCaseId()` (`CP-2026-1001`, ...) |
| `src/backend/utils/seed.js` | Idempotent `seedDefaults()` for 9 departments, 1 admin, and 9 department officer accounts |
| `src/backend/tests/backend.integration.test.js` | 10-test integration & regression suite against MongoDB |

---

## 2. Files Modified

| File | Changes |
|---|---|
| `src/backend/package.json` | Added `bcryptjs` and `jsonwebtoken` |
| `src/backend/db.js` | Exported `connectDB(uri)` without top-level side-effect auto-connect |
| `src/backend/server.js` | Mounted `/auth`, `/departments`, `/escalations`; added `startServer()` with `seedDefaults()` and 15-minute SLA escalation interval |
| `src/backend/models/Complaint.js` | Extended existing schema with `channel`, `channelRef`, sparse `2dsphere` `location`, duplicate/merge fields, `aiAnalysis`, `slaHours`, `slaDeadline`, `escalated`, `escalationLevel`, `escalatedAt` |
| `src/backend/routes/complaints.js` | Added `/public/summary`, `/public/map`, RBAC-scoped `GET /`, PII-masked `GET /:id`, multi-channel `POST /`, `PATCH /:id/status`, `PATCH /:id/assign`, `POST /:id/merge`, `POST /:id/dismiss-duplicate`, `GET /:id/history`, and preserved `PUT /:id` |
| `src/backend/routes/otp.js` | Made Twilio client initialization lazy so the server boots cleanly when Twilio env vars are unset |
| `src/backend/routes/notify.js` | Made Twilio client initialization lazy while preserving `/notify/status` |
| `src/backend/.env.example` | Added `JWT_SECRET`, `SLA_HOURS_*`, `DUPLICATE_*`, and `TWILIO_MESSAGING_SID` |

---

## 3. Database Schemas Implemented

- **`Complaint` (`models/Complaint.js`):** Preserves all CivicPulse fields (`id`, `name`, `phone`, `email`, `title`, `category`, `department`, `area`, `landmark`, `description`, `priority`, `status`, `officer`, `officerPhone`, `lat`, `lng`, `photos`, `date`, `resolvedDate`, `updates`) and adds `channel`, `channelRef`, `location` (sparse `2dsphere`), `isDuplicate`, `masterComplaintId`, `duplicateStatus`, `duplicateConfidence`, `duplicateCandidates[]`, `mergedCount`, `mergedReports[]`, `aiAnalysis`, `slaHours`, `slaDeadline`, `escalated`, `escalationLevel`, `escalatedAt`.
- **`Department` (`models/Department.js`):** `code`, `name`, `categories[]`, `defaultSlaHours { high, medium, low }`, `officers[]`, `escalationContactPhone`.
- **`User` (`models/User.js`):** `name`, `email`, `phone`, `passwordHash`, `role ('admin' | 'department')`, `department`, `isActive`.
- **`ComplaintHistory` (`models/ComplaintHistory.js`):** `complaintId`, `action`, `previousStatus`, `newStatus`, `actorType`, `actorId`, `actorName`, `note`, `metadata`, `timestamp`.
- **`Escalation` (`models/Escalation.js`):** `complaintId`, `department`, `level (1|2|3)`, `levelLabel`, `reason`, `overdueHours`, `escalatedTo`, `acknowledged`, `acknowledgedBy`, `acknowledgedAt`, `escalatedAt` with unique index `{ complaintId: 1, level: 1 }`.
- **`Notification` (`models/Notification.js`):** `complaintId`, `recipientPhone`, `recipientRole`, `channel`, `event`, `dedupeKey`, `message`, `providerSid`, `providerStatus`, `read`, `createdAt`.
- **`Counter` (`models/Counter.js`):** `_id`, `seq` (starts at `1000`, increments atomically via `findOneAndUpdate`).

---

## 4. API Endpoints Implemented

| Method & Path | Auth | Description |
|---|---|---|
| `POST /auth/login` | Public | Authenticates `admin` or `department` user and returns JWT |
| `GET /auth/me` | JWT | Returns current authenticated user |
| `GET /departments` | JWT | Lists all departments and officers |
| `GET /complaints/public/summary` | Public | Aggregated KPI counts (`total`, `pending`, `pendingReview`, `inProgress`, `resolved`, `rejected`, `reopened`, `overdue`, `escalated`, `avgHours`) + category/department breakdowns |
| `GET /complaints/public/map` | Public | Sanitized map markers (no `phone`/`email`) |
| `GET /complaints` | Optional JWT | Department-scoped for `department` role; all for `admin`; PII-masked when unauthenticated |
| `GET /complaints/:id` | Optional JWT | Complaint details (PII masked unless authenticated with access) |
| `POST /complaints` | Optional JWT | Multi-channel intake (`web` public; `phone`/`letter`/`social_media` require JWT) |
| `PUT /complaints/:id` | Optional JWT | Backward-compatible status/officer update (enforces RBAC if JWT present) |
| `PATCH /complaints/:id/status` | JWT (`admin`/`department`) | Strict lifecycle status transition + `ComplaintHistory` + citizen SMS |
| `PATCH /complaints/:id/assign` | JWT (`admin`) | Validates department against `Department` collection, updates officer/SLA, notifies |
| `POST /complaints/:id/merge` | JWT (`admin`/`department`) | Merges candidate complaint into `masterComplaintId`, preserves original report |
| `POST /complaints/:id/dismiss-duplicate` | JWT (`admin`/`department`) | Dismisses duplicate flag and moves `Pending Review` → `Pending` |
| `GET /complaints/:id/history` | JWT (`admin`/`department`) | Returns immutable `ComplaintHistory` entries |
| `GET /escalations` | JWT (`admin`/`department`) | Lists escalations (scoped by department for `department` role) |
| `POST /escalations/run` | JWT (`admin`) | Manually triggers `runEscalationSweep()` |
| `PATCH /escalations/:id/acknowledge` | JWT (`admin`/`department`) | Marks an escalation acknowledged |
| `POST /ai/classify`, `POST /ai/compare-duplicates`, `POST /ai/assign-officer` | Public | Gemini classification/duplicate comparison + existing Claude officer picker |
| `POST /otp/send`, `POST /otp/verify`, `POST /notify/status` | Public | Preserved Twilio OTP & SMS endpoints |

---

## 5. Complaint Lifecycle Implementation

Supported statuses: `Pending`, `Pending Review`, `In Progress`, `Resolved`, `Rejected`, `Reopened`.
Enforced transitions in `ALLOWED_STATUS_TRANSITIONS`:
- `Pending` → `Pending Review`, `In Progress`, `Resolved`, `Rejected`
- `Pending Review` → `Pending`, `In Progress`, `Resolved`, `Rejected`
- `In Progress` → `Resolved`, `Rejected`, `Pending`
- `Resolved` → `Reopened` (recalculates SLA deadline and clears `resolvedDate`)
- `Reopened` → `In Progress`, `Resolved`, `Rejected`
- `Rejected` → `Reopened`

Every transition writes a `ComplaintHistory` record and triggers `notifyComplaintCitizens()`.

---

## 6. Duplicate Detection & Merging

1. `parseValidCoordinates()` validates `lat`/`lng` (rejecting missing, `NaN`, out-of-range, or `0,0`).
2. `evaluateDuplicates()` queries `Complaint.find({ isDuplicate: false, status: { $nin: ['Rejected'] }, location: { $nearSphere: ... } }).limit(10)` within `250m`.
3. Candidates are passed to `compareDuplicateCandidates()` (`geminiService.js`).
4. **Thresholds:**
   - `>= 0.85`: Auto-merged into master complaint via `mergeReportIntoMaster()`; original report preserved in `master.mergedReports[]`, `mergedCount` incremented, and citizen notified with the master ID.
   - `0.60 – 0.84`: Created with `status: 'Pending Review'` and `duplicateStatus: 'needs_review'` for human verification (`/merge` or `/dismiss-duplicate`).
   - `< 0.60`: Created as a new master complaint.
5. **Concurrency & Atomicity Fixes:**
   - `mergeReportIntoMaster()` uses an atomic conditional `Complaint.findOneAndUpdate({ id: masterComplaintId, isDuplicate: false, 'mergedReports.reportId': { $ne: reportId } }, { $push: { mergedReports, updates }, $inc: { mergedCount: 1 } })` so concurrent merges into the same master cannot overwrite each other and the same `reportId` can never be merged twice.
   - **Post-Insert Reconciliation (`complaintService.js`):** If two simultaneous complaints for the same issue both pass the initial `$nearSphere` check before either is written, the newer complaint (`onlyEarlierThanId: complaint.id` within a 60-second window) re-checks nearby masters after insert and atomically reconciles into the earlier master complaint.
6. **Original ID Tracking (`GET /complaints/:id`):**
   - Preserves master lookup (`id: requestedId`), resolves manually merged child complaints (`isDuplicate && masterComplaintId`) to their master, and falls back to `Complaint.findOne({ 'mergedReports.reportId': requestedId })` for auto-merged report IDs.
   - Returns the master complaint with `requestedId`, `isMerged`, and `masterComplaintId`, while preserving `sanitizePublicComplaint()` PII masking and department RBAC.

---

## 7. SLA & Escalation Implementation

- **SLA Calculation (`calculateSlaDeadline`):** Uses `Department.defaultSlaHours[priority]` or `DEFAULT_SLA_HOURS` (`high: 24h`, `medium: 72h`, `low: 120h`).
- **Startup Recovery & Overlap Prevention (`startSlaScheduler` in `slaService.js`):**
  - Runs an initial `runEscalationSweep()` immediately when `startServer()` boots, then repeats every `15` minutes (`ESCALATION_INTERVAL_MS=900000`).
  - Uses an in-process `_sweepInProgress` lock so overlapping sweeps (including concurrent `POST /escalations/run` calls) immediately return `{ skipped: true }` instead of running concurrently.
  - Wraps sweeps in `try/catch` so transient errors are logged without crashing the Express server.
- **Levels:** Level 1 `Department` (`0 < overdue <= 24h`), Level 2 `Admin` (`24 < overdue <= 72h`, promotes priority to `high`), Level 3 `Commissioner` (`> 72h`).
- **Restart & Duplicate Safety:** `Escalation` has a unique compound index `{ complaintId: 1, level: 1 }`, and `Complaint.escalationLevel` is checked before escalating; `Resolved` and `Rejected` complaints are excluded.

---

## 8. Authentication & Authorization

- JWT Bearer authentication (`auth.js`) with `bcryptjs` password hashing (`User.js`).
- Seeded accounts in `utils/seed.js`:
  - Admin: `admin@urbansync.gov` / `Admin@123`
  - Department officers: `roads@urbansync.gov`, `water@urbansync.gov`, `sanitation@urbansync.gov`, `electrical@urbansync.gov`, `parks@urbansync.gov`, `pest@urbansync.gov`, `traffic@urbansync.gov`, `construction@urbansync.gov`, `general@urbansync.gov` (password: `Dept@123`).
- `canAccessDepartmentRecord()` restricts `department` users to complaints and escalations belonging to their own department.

---

## 9. Test Results

Executed `node --test tests/geminiService.test.js tests/backend.integration.test.js` against local MongoDB (`NOVAS_Hackathon_Test`) with mocked Gemini and Twilio clients:
- **24/24 passed, 0 failed** (`2.27s`):
  - 10 unit tests in `geminiService.test.js` (classification categories, duplicate comparison, malformed JSON, `429` retry, missing-key fallback).
  - 14 integration tests in `backend.integration.test.js`:
    - Concurrent atomic IDs, invalid coordinates, mocked Gemini classification + 24h SLA.
    - `>= 0.85` auto-merge, `0.60–0.84` human review queue + manual merge/dismiss.
    - Lifecycle transitions + `403` department RBAC, 3-level overdue escalation without duplicates.
    - Twilio failure handling + dedupe, public PII masking + multi-channel auth, `/otp/*` & `/ai/assign-officer` regression.
    - Simultaneous complaints describing the same issue reconciled into one master, simultaneous merges into the same master without overwriting, duplicate merge prevention, retrieving auto-merged & manually merged IDs with PII masking, and immediate startup SLA sweep + overlap prevention + restart idempotency.

---

## 10. Commands to Run the Backend

```powershell
cd C:\Users\SRIHARI\UrbanSync2\src\backend
npm start
# Or development watch mode:
npm run dev
# Run all tests:
node --test tests/geminiService.test.js tests/backend.integration.test.js
```

---

## 11. Required Environment Variables

See `src/backend/.env.example`:
- `PORT` (default `5000`), `MONGO_URI` (default `mongodb://127.0.0.1:27017/NOVAS_Hackathon`), `FRONTEND_URL`
- `JWT_SECRET`, `JWT_EXPIRES_IN`
- `GEMINI_API_KEY`, `GEMINI_MODEL` (`gemini-2.5-flash`)
- `SLA_HOURS_HIGH` (`24`), `SLA_HOURS_MEDIUM` (`72`), `SLA_HOURS_LOW` (`120`), `ESCALATION_INTERVAL_MS` (`900000`)
- `DUPLICATE_RADIUS_METERS` (`250`), `DUPLICATE_AUTO_MERGE_THRESHOLD` (`0.85`), `DUPLICATE_REVIEW_THRESHOLD` (`0.60`)
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID`, `TWILIO_MESSAGING_SID` (or `TWILIO_FROM_NUMBER`), `ANTHROPIC_API_KEY`

---

## 12. Known Issues & Remaining Limitations

1. **Live External APIs Not Executed:** Automated tests mocked Gemini and Twilio; live API calls require valid `GEMINI_API_KEY`, `TWILIO_*`, and `ANTHROPIC_API_KEY` values in `src/backend/.env`.
2. **Legacy `PUT /complaints/:id` Compatibility:** `PUT /complaints/:id` uses `optionalAuth` so the existing CivicPulse `Authority.jsx` (which does not yet send a JWT) continues functioning until the frontend agent wires `POST /auth/login`.
3. **Standalone MongoDB & Multi-Instance Limits:**
   - Merging uses atomic single-document conditional updates (`findOneAndUpdate`) rather than multi-document replica-set transactions so it works on standalone `mongod`.
   - Post-insert reconciliation reduces the concurrent master creation race window to milliseconds, but does not guarantee 100% duplicate elimination across multiple horizontally scaled Node.js instances without a distributed lock or external queue.
   - `_sweepInProgress` prevents overlapping SLA sweeps within a single Node.js process; multi-instance deployments would need a distributed lock (e.g., MongoDB/Redis lease).
