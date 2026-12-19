# Urban Sync — Project Audit & Architecture Report (CivicPulse Codebase)

> [!NOTE]
> This audit was performed directly against the **CivicPulse** repository cloned into `C:\Users\SRIHARI\UrbanSync2` (`https://github.com/SuryaDeepAkkinapelli/CivicPulse`). Every file path, symbol, dependency, and behavior reported below is verified from the inspected source code.

---

## 1. Existing Project Architecture

CivicPulse is a two-part JavaScript/MERN application (React + Vite frontend and Express + MongoDB backend located inside `src/backend/`):

```text
UrbanSync2/
├── index.html                  # Loads Leaflet & Chart.js (plus Google Fonts)
├── package.json                # React 18 + Vite 5 frontend dependencies
├── public/images/              # Static category showcase images & logo.png
└── src/
    ├── App.jsx                 # 5-route React Router v6 setup
    ├── components/Navbar.jsx   # Responsive navbar, theme toggle, 6-lang switcher
    ├── data/data.js            # DEPT_MAP + fetch wrappers to Render backend URL
    ├── i18n/translations.js    # 6-language dictionary (en, hi, te, ta, kn, mr)
    ├── pages/                  # Home, Submit, Track, Authority, Analytics
    └── backend/                # Express 5 + Mongoose 9 API server
        ├── server.js           # Express app & route mounting
        ├── db.js               # MongoDB connection (NOVAS_Hackathon)
        ├── models/Complaint.js # Single Mongoose schema
        └── routes/             # complaints.js, otp.js, ai.js, notify.js
```

### Runtime & External Integrations

```mermaid
flowchart LR
    Browser["Citizen / Authority Browser<br/>(React 18 + Vite)"] -->|"fetch (hardcoded Render URL)"| API["Express 5 API<br/>(src/backend/server.js :5000)"]
    API -->|Mongoose 9| MongoDB[("MongoDB<br/>NOVAS_Hackathon")]
    API -->|"/otp & /notify"| Twilio["Twilio Verify & SMS"]
    API -->|"/ai/assign-officer"| Claude["Anthropic Claude API<br/>(claude-sonnet-4-20250514)"]
    Browser -->|"Reverse Geocode"| Nominatim["OpenStreetMap Nominatim"]
```

---

## 2. Frontend Audit

### Framework & Tooling ([package.json](file:///C:/Users/SRIHARI/UrbanSync2/package.json))
- **React** `^18.3.1`, **React Router DOM** `^6.26.2`, **Vite** `^5.4.8`
- **UI & Icons:** Custom CSS (`src/styles/global.css` + per-page CSS files; no Tailwind), `react-icons` `^5.3.0`, `react-toastify` `^11.0.5`
- **Maps & Charts:** `leaflet` `^1.9.4` (accessed via `window.L` in `Submit.jsx` and `Authority.jsx`), `chart.js` `^4.4.0` (accessed via `window.Chart` in `Analytics.jsx`)
- **Note:** `@anthropic-ai/sdk` and `twilio` are also listed in root `package.json`, though they are used in `src/backend/`.

### Pages, Routes & Components ([src/App.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/App.jsx))

| Route | Component | Access | Verified Functionality |
|---|---|---|---|
| `/` | [Home.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Home.jsx) | Public | Hero, live stats from `GET /complaints`, portal cards, 6 feature cards, 7-category showcase slider, 4-step workflow |
| `/submit` | [Submit.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Submit.jsx) | Public (OTP-gated phone) | 4-step progress form, Twilio SMS OTP verification, category pills, priority selector, Leaflet click-to-pin + GPS + Nominatim reverse-geocoding, client-side image compression (max 4 Base64 JPEGs), naive duplicate check, generates `CP-2026-XXXX` ID |
| `/track` | [Track.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Track.jsx) | Public | Search by Complaint ID (`CP-2026-XXXX`), progress bar (20%/60%/100%), department & assigned officer (`tel:` link), status timeline, submitted photos |
| `/authority` | [Authority.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Authority.jsx) | Hardcoded login (`admin` / `admin123`) | KPI cards, Overview table, filterable All Complaints table, Leaflet Map View, `DetailModal` with AI officer assignment (`/ai/assign-officer`), status update, and SMS trigger (`/notify/status`) |
| `/analytics` | [Analytics.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Analytics.jsx) | Public | Time filter (`all`, `7`, `30` days), 5 KPI cards, 5 Chart.js charts (14-day volume, category donut, dept speed, status bar, priority donut), department performance table, recent complaints table |

### Reusable Frontend Assets
- [Navbar.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/components/Navbar.jsx): Responsive header, mobile drawer, dark/light theme toggle, 6-language switcher (`en`, `hi`, `te`, `ta`, `kn`, `mr` via [translations.js](file:///C:/Users/SRIHARI/UrbanSync2/src/i18n/translations.js)).
- [data.js](file:///C:/Users/SRIHARI/UrbanSync2/src/data/data.js): `DEPT_MAP`, `getDepartment()`, `STATUS_CLASS`, theme helpers, and API fetch wrappers.

### Frontend Issues & Gaps for Urban Sync
1. **Hardcoded Production Backend URL:** `data.js`, `Home.jsx`, `Submit.jsx`, and `Authority.jsx` hardcode `https://civicpulse-yus3.onrender.com/...` instead of using `import.meta.env.VITE_API_URL`.
2. **Insecure Authority Auth:** `Authority.jsx` checks `user === 'admin' && pass === 'admin123'` purely in React state—no JWT, no session persistence, no department-level login.
3. **No Multi-Channel Intake UI:** Only web complaint submission exists; no phone helpline or social media intake views.
4. **No SLA / Escalation UI:** No resolution deadlines, countdowns, or overdue/escalated badges anywhere in `Authority.jsx`, `Track.jsx`, or `Analytics.jsx`.
5. **Client-Side ID & Duplicate Logic:** `Submit.jsx` generates `CP-2026-XXXX` in the browser and fetches *all* complaints to check a `0.001` lat/lng bounding box, blocking the user instead of merging into a master case.

---

## 3. Backend Audit

### Framework & Structure ([src/backend/package.json](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/package.json))
- **Express** `^5.2.1`, **Mongoose** `^9.3.0`, **@anthropic-ai/sdk** `^0.37.0`, **twilio** `^5.0.0`, **cors** `^2.8.6`, **dotenv** `^17.3.1`.
- Mounted in [server.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/server.js) with `express.json({ limit: "50mb" })` (needed because Base64 photos are embedded in JSON bodies).

### Existing API Endpoints

| Route | Method | File | Behavior & Auth |
|---|---|---|---|
| `/` | `GET` | [server.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/server.js) | Returns `"CivicPulse API is running 🚀"` (Public) |
| `/complaints` | `GET` | [complaints.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/complaints.js) | Returns all complaints sorted by `date: -1` (Public, no auth/pagination) |
| `/complaints/:id` | `GET` | [complaints.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/complaints.js) | Finds by `id` string (Public) |
| `/complaints` | `POST` | [complaints.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/complaints.js) | Saves `req.body` directly to `Complaint` (Public, no validation) |
| `/complaints/:id` | `PUT` | [complaints.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/complaints.js) | Updates complaint by `id` (Public, no auth) |
| `/otp/send` | `POST` | [otp.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/otp.js) | Sends Twilio Verify v2 SMS OTP to `+91<10-digits>` |
| `/otp/verify` | `POST` | [otp.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/otp.js) | Verifies OTP via Twilio Verify v2 |
| `/ai/assign-officer` | `POST` | [ai.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/ai.js) | Calls Anthropic `claude-sonnet-4-20250514` to pick an officer from a hardcoded `OFFICERS` map |
| `/notify/status` | `POST` | [notify.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/notify.js) | Sends Twilio SMS for `In Progress`, `Resolved`, `Rejected` (uses `messagingServiceSid: VERIFY_SID`) |

### Backend Gaps Identified
1. **No Authentication / Authorization:** All `/complaints` and `/ai` endpoints are completely unauthenticated.
2. **No Gemini AI Integration:** Currently uses Anthropic Claude *only* for officer selection (`ai.js`).
3. **No Duplicate Detection or Merging Engine:** No semantic text similarity, no geospatial query, no image similarity, and no master-case / sub-report linking.
4. **No SLA Management or Automatic Escalation:** No deadlines, no overdue queries, no background scheduler.
5. **No File Upload Middleware (Multer/Cloud):** Images are stored as Base64 strings inside MongoDB documents (`50mb` JSON limit).
6. **Twilio SID Reuse Risk:** `notify.js` passes `VERIFY_SID` as `messagingServiceSid` to `client.messages.create(...)`, which will fail unless `TWILIO_VERIFY_SID` is actually a Messaging Service SID (separate from a Verify Service SID).

---

## 4. Database Audit

MongoDB via Mongoose ([db.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/db.js)): `MONGO_URI || "mongodb://127.0.0.1:27017/NOVAS_Hackathon"`.

### Existing Collection: `Complaint` ([models/Complaint.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/models/Complaint.js))
- **Fields:** `id` (String, unique, required), `name`, `phone`, `email`, `title`, `category`, `department`, `area`, `landmark`, `description`, `priority` (`['low', 'medium', 'high']`), `status` (`['Pending', 'In Progress', 'Resolved', 'Rejected']`), `officer`, `officerPhone`, `lat` (String), `lng` (String), `photos` (`[String]` Base64), `date`, `resolvedDate`, `updates: [{ status, time, note, done, active, rejected }]`.
- **Missing Collections:** `User`, `Department`, `ComplaintReport` (for preserved merged/multi-channel reports), `Notification`, `Counter` (atomic case IDs).
- **Missing Indexes:** No `2dsphere` geospatial index (`lat`/`lng` are plain strings).

---

## 5. Existing Functionality & Reusable Components

- **Keep & Reuse:**
  - `Home.jsx`, `Analytics.jsx` (public transparency dashboard & Chart.js visualizations), `Track.jsx` (ID-based tracking + timeline), `Navbar.jsx` (dark/light theme + 6-language `translations.js`).
  - `Submit.jsx` Leaflet map pinning, browser geolocation, Nominatim reverse-geocoding, and client-side image compression.
  - `otp.js` (Twilio Verify SMS OTP) and `notify.js` (Twilio SMS notifications, after fixing the Messaging Service SID env var).
  - `DEPT_MAP` in `data.js` and `OFFICERS` in `ai.js` as seed data for a `Department` collection.

---

## 6. Urban Sync Feature Gap Analysis

| Feature | Existing Implementation | Reusable? | Required Changes |
|---|---|---|---|
| Complaint submission | `Submit.jsx` + `POST /complaints` | Yes | Move ID generation to backend; route through AI classification + duplicate pipeline; support multi-channel sources |
| Image upload | Client-side Canvas Base64 compression (max 4) in `Submit.jsx` stored in `Complaint.photos` | Partial | Add Multer (`multipart/form-data`) or object storage so images can be passed to YOLO/Gemini Vision without bloating MongoDB |
| GPS/location detection | Browser `navigator.geolocation` + Leaflet click-to-pin + Nominatim reverse-geocoding | Yes | Store GeoJSON `Point` (`[lng, lat]`) with MongoDB `2dsphere` index instead of string `lat`/`lng` |
| AI complaint classification | None (citizen manually picks category pill; `ai.js` uses Claude only for officer assignment) | No (replace/add) | Integrate **Gemini API** (`@google/generative-ai`) to classify category, severity, summary, and recommended department from text + photo |
| Department assignment | `getDepartment(category)` keyword lookup in `data.js` + AI officer picker in `ai.js` | Partial | Use Gemini department recommendation + `Department` model; auto-assign on intake/verification |
| Duplicate detection and merging | Client-side `0.001` lat/lng + exact category check in `Submit.jsx` that blocks submission | No | Replace with backend semantic + geo (`2dsphere`) + category/image similarity engine; merge duplicates into a single master `Complaint` while preserving `ComplaintReport` records |
| Unique case IDs | Client-side `CP-2026-` + 4 random digits in `Submit.jsx` | Partial | Generate atomically on the backend using a `Counter` collection |
| Complaint tracking | `Track.jsx` (`/track`) with progress bar, officer phone, timeline, photos | Yes | Add SLA deadline/countdown, merged report count, and escalation indicator |
| SLA deadline management | None (`date` and `resolvedDate` only) | No | Add `slaHours` & `deadline` to `Complaint`; auto-compute from priority/category on creation/assignment |
| Automatic escalation | None | No | Add `escalated`, `escalatedAt`, `escalationLevel` fields + scheduled backend sweep (`node-cron`/`setInterval`) to flag overdue complaints and notify |
| Citizen notifications | Twilio SMS via `POST /notify/status` on status change | Partial | Fix `TWILIO_MESSAGING_SID` vs `VERIFY_SID`; add in-app `Notification` model + escalation/duplicate-merge alerts |
| Public dashboard | `Analytics.jsx` (`/analytics`) & `Home.jsx` (`/`) are already public | Yes | Add public map of active/resolved issues and overdue/SLA metrics |
| Department dashboard | `Authority.jsx` (`/authority`) shows all complaints behind hardcoded `admin`/`admin123` | Partial | Replace hardcoded login with JWT auth + `User` roles (`admin`, `department`) and scope queries to `req.user.department` |
| Multi-channel complaint intake | Web form (`Submit.jsx`) only | No | Add channel field (`web`, `phone`, `letter`, `social_media`) and admin/webhook intake endpoints feeding the same AI + duplicate pipeline |

---

## 7. Recommended Architecture

### Frontend Architecture
- Replace hardcoded `https://civicpulse-yus3.onrender.com` URLs in `data.js`, `Home.jsx`, `Submit.jsx`, and `Authority.jsx` with a centralized `API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000'`.
- Keep existing routes (`/`, `/submit`, `/track`, `/analytics`) and add JWT login + role-based routing for `/authority` (`admin`) and `/department` (`department` officer).
- Add SLA countdown badges, `Escalated` indicators, and a multi-channel intake tab (Phone / Letter / Social Media) inside `Authority.jsx`.

### Backend Architecture
- Introduce a `services/` layer in `src/backend/`:
  - `geminiService.js`: Multimodal Gemini classification (`category`, `department`, `severity`, `summary`).
  - `duplicateService.js`: Geo (`2dsphere`) + text similarity/embedding + category matching + auto-merge into master `Complaint`.
  - `slaService.js`: Priority-based deadline calculator + `runEscalationSweep()` scheduled via `setInterval` / `node-cron` in `server.js`.
- Add `middleware/auth.js` (JWT verification + role check) to protect `/complaints/:id` updates, `/ai/*`, and `/authority/*`.

### Database Changes
- **`Complaint.js`:** Convert `lat`/`lng` strings to GeoJSON `location: { type: 'Point', coordinates: [lng, lat] }` with `2dsphere` index; add `channel`, `deadline`, `slaHours`, `escalated`, `escalatedAt`, `mergedReportCount`, `aiAnalysis`, `textEmbedding`.
- **New Models:**
  - `ComplaintReport.js`: Preserves each individual citizen/phone/letter/social report linked to a master `Complaint`.
  - `User.js`: Authority & department officer accounts (`email`, `passwordHash`, `role: 'admin' | 'department'`, `department`).
  - `Department.js`: Migrated from `DEPT_MAP` + `OFFICERS` in `ai.js`, with default SLA hours.
  - `Counter.js`: Atomic sequence for `CP-2026-XXXX` IDs.

### Gemini Integration Location
- Add `src/backend/services/geminiService.js` using `@google/generative-ai` (replacing or augmenting `src/backend/routes/ai.js`).
- Invoke inside `POST /complaints` (before saving) to return structured JSON: `{ category, department, severity, summary, confidence }`.

### Duplicate Detection & Merging Workflow
1. New report arrives (web, phone, letter, or social media) → Gemini classifies `category`, `department`, `severity`.
2. Backend queries open `Complaint` records within e.g. `250m` (`$nearSphere`) and computes combined text + geo + category similarity.
3. **If match ≥ threshold (e.g. `0.80`):** Attach as a `ComplaintReport` under the existing master `Complaint`, increment `mergedReportCount`, recalculate priority if needed, and send SMS/notification to the new reporter with the master `CP-2026-XXXX` ID.
4. **If no match:** Create a new master `Complaint` with an atomic ID and SLA `deadline`, plus its initial `ComplaintReport`.

### Complaint Lifecycle, Assignment & Escalation Workflow
- **Lifecycle:** `Pending` → `In Progress` → `Resolved` / `Rejected` (with `updates[]` audit trail).
- **Department Assignment:** Gemini recommends `department` → backend maps to `Department` & assigns officer + SLA `deadline` (`high: 24h`, `medium: 72h`, `low: 120h`).
- **Notification & Escalation:** Twilio SMS on status change & duplicate merge; background job flags `deadline < now` (not `Resolved`/`Rejected`) as `escalated: true`, bumps priority to `high`, and notifies department/admin.

---

## 8. Proposed API Contracts

1. **`POST /auth/login`** — `{ email, password }` → `{ token, user: { id, name, role, department } }`
2. **`POST /ai/classify`** (or internal in `POST /complaints`) — `{ title, description, photos?, area? }` → `{ category, department, severity, summary, confidence }`
3. **`POST /complaints`** — Unified multi-channel intake (`channel`, `title`, `description`, `lat`, `lng`, `area`, `photos`, `phone`, `name`) → `{ id, merged: boolean, masterComplaintId, department, deadline, aiAnalysis }`
4. **`GET /complaints/public/summary`** — Public stats (`pending`, `inProgress`, `resolved`, `overdue`, `escalated`) + sanitized map markers for `Analytics.jsx` / `Home.jsx`.
5. **`POST /admin/escalation/run`** (JWT `admin`) — Triggers `runEscalationSweep()` and returns `{ escalatedCount, complaintIds }`.

---

## 9. AI & Dataset Integration Recommendations

### Planned Datasets Evaluation

| Dataset | Link | What It Actually Contains | Fit for Urban Sync |
|---|---|---|---|
| **RDD2022 YOLO** | `ashmeera/rdd2022-yolo` | Road damage images with YOLO bounding-box labels (cracks, potholes) | **High Fit (Agent 3).** Use to train/evaluate a YOLOv8 road-damage & pothole detector (`Roads` category). |
| **CLICK Trash Dataset** | `manjt/click_trash_dataset` | Trash / waste / litter images | **Medium-High Fit (Agent 3).** Use to train/evaluate garbage/overflow detection (`Sanitation` category); verify annotation format (classification vs. detection) before YOLO training. |
| **LeakDB** | `KIOSCoE/LeakDB` | Water distribution network **hydraulic time-series** (EPANET pipe flow & pressure telemetry, not photos) | **Not Suitable for Image/Vision.** Cannot train a camera-based water-leak detector. Only applicable if Urban Sync adds IoT pipe-sensor anomaly detection; use Gemini Vision or a visual water-leak photo dataset for citizen photo analysis. |

> [!WARNING]
> None of these datasets are pre-trained drop-in models. Agent 3 must inspect label schemas, train/evaluate models (or benchmark against Gemini Vision), and expose a clean inference endpoint (e.g., Python FastAPI microservice) if custom CV models are used alongside Gemini.

---

## 10. Agent-Wise Task Allocation

| Agent | Role | Independent Tasks | Target Files |
|---|---|---|---|
| **Agent 2** | Gemini AI Integration | 1. Install `@google/generative-ai` in `src/backend/`.<br>2. Create `services/geminiService.js` for category, department, severity & multimodal photo analysis.<br>3. Expose `POST /ai/classify` and keep/upgrade officer assignment in `routes/ai.js`. | `src/backend/services/geminiService.js`, `src/backend/routes/ai.js` |
| **Agent 3** | CV & Dataset Evaluation | 1. Inspect **RDD2022 YOLO** and **CLICK Trash** schemas; train/evaluate YOLOv8 prototype for potholes & garbage.<br>2. Document **LeakDB** mismatch (time-series vs. imagery).<br>3. Optional: expose `/vision/detect` microservice for backend integration. | Standalone `ai-service/` or evaluation scripts |
| **Agent 4** | Backend Lifecycle & APIs | 1. Update `Complaint.js` (GeoJSON `2dsphere`, `channel`, `deadline`, `escalated`, `mergedReportCount`).<br>2. Add `User.js`, `Department.js`, `ComplaintReport.js`, `Counter.js`.<br>3. Build `duplicateService.js`, `slaService.js` (cron escalation), JWT auth middleware, and fix `notify.js` Messaging SID. | `src/backend/models/*`, `src/backend/routes/*`, `src/backend/server.js` |
| **Agent 5** | Frontend Modifications | 1. Replace hardcoded Render URLs with `VITE_API_URL` in `data.js`, `Home.jsx`, `Submit.jsx`, `Authority.jsx`.<br>2. Add JWT login & department view in `Authority.jsx` + multi-channel intake form.<br>3. Add SLA countdowns, `Escalated` badges, and merged-report counts in `Authority.jsx`, `Track.jsx`, `Analytics.jsx`. | `src/data/data.js`, `src/pages/Submit.jsx`, `src/pages/Track.jsx`, `src/pages/Authority.jsx`, `src/pages/Analytics.jsx` |
| **Agent 6** | Integration & Testing | 1. Configure `.env` for MongoDB, Gemini, Twilio, JWT.<br>2. Test end-to-end: submission → Gemini classification → duplicate merge → SLA deadline → escalation sweep → SMS notification.<br>3. Verify `npm run build` and API error handling. | `.env`, integration test scripts |

### Shared-File Dependencies
- `src/backend/routes/complaints.js`: **Agent 4** owns CRUD/lifecycle; **Agent 2** hooks in `geminiService.classifyComplaint()`. Agree on the `{ category, department, severity, summary }` contract first.
- `src/data/data.js`: **Agent 5** centralizes `VITE_API_URL` and new auth/API helpers; **Agent 4** ensures matching response shapes.

---

## 11. Risks, Dependencies & Implementation Order

### Key Risks
1. **Hardcoded Render URL:** Frontend currently points to `https://civicpulse-yus3.onrender.com`, so local backend changes will not be reflected until `VITE_API_URL` is wired.
2. **Base64 Image Bloat:** Storing 4 compressed Base64 images inside `Complaint` documents will slow down `GET /complaints` (especially `Home.jsx`, `Track.jsx`, and `Analytics.jsx` which fetch *all* complaints).
3. **Twilio `VERIFY_SID` Bug in `notify.js`:** Sending SMS via `messagingServiceSid: VERIFY_SID` will fail unless a valid Twilio Messaging Service SID or `from` number is configured.
4. **LeakDB Misalignment:** Treating LeakDB as an image dataset would waste Agent 3's sprint time.

### Recommended Implementation Order
1. **Step 1 (Foundation):** Agent 4 updates `Complaint.js` + adds `Counter`/`User`/`ComplaintReport`; Agent 2 builds `geminiService.js`; Agent 5 replaces hardcoded Render URLs with `VITE_API_URL`.
2. **Step 2 (Core Intelligence):** Agent 4 integrates `geminiService` + `duplicateService` + `slaService` into `POST /complaints`; Agent 3 benchmarks RDD2022/CLICK Trash.
3. **Step 3 (UI & Dashboards):** Agent 5 adds JWT authority/department login, SLA/escalation UI, and multi-channel intake.
4. **Step 4 (E2E Verification):** Agent 6 tests full lifecycle, escalation sweep, and Twilio/Gemini fallbacks.
