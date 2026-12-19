# Urban Sync — End-to-End Integration & QA Report

> [!NOTE]
> All live end-to-end tests below were executed against the running **Express 5 backend (`http://localhost:5000`)**, **Vite frontend (`http://localhost:5173`)**, **local MongoDB**, and **live Google Gemini API (`gemini-3.5-flash-lite`)**. Twilio credentials are not configured in `src/backend/.env`, so Scenario E (OTP) is reported honestly as unverified live. All synthetic QA records created in MongoDB were deleted after verification.

---

## 1. Environment Verification

| Check | Status | Details (no secrets exposed) |
|---|---|---|
| Backend `.env` (`src/backend/.env`) | **Present** | `PORT=5000`, `MONGO_URI=SET`, `GEMINI_API_KEY=SET`, `GEMINI_MODEL=gemini-3.5-flash-lite` |
| `JWT_SECRET` | **Unset** | Falls back to dev default in `src/backend/config/env.js` (set strong secret before deployment) |
| Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID`) | **Unset** | OTP returns safe `503` instead of crashing |
| `ANTHROPIC_API_KEY` | **Unset** | Legacy `/ai/assign-officer` falls back safely |
| Frontend `.env` | **Optional / Absent** | Defaults to `http://localhost:5000` in `Submit.jsx` (see `.env.example`) |
| MongoDB Connection | **OK** | Connected cleanly to local MongoDB (`NOVAS_Hackathon`) |
| Backend Dependencies | **OK** | `express`, `mongoose`, `@google/genai`, `multer`, `bcryptjs`, `jsonwebtoken`, `twilio`, `cors`, `dotenv` |
| Frontend Dependencies | **OK** | `npm install` + `vite build` completed with 0 errors (`dist/` built in 3.02s) |

---

## 2. Startup Commands

- **Backend (`src/backend/package.json`):**
  ```powershell
  cd C:\Users\SRIHARI\UrbanSync2\src\backend
  npm start
  ```
  Verified response: `GET http://localhost:5000/` → `200 CivicPulse / Urban Sync API is running 🚀`
- **Frontend (`package.json`):**
  ```powershell
  cd C:\Users\SRIHARI\UrbanSync2
  npm run dev
  ```
  Verified response: `GET http://localhost:5173/` → `200`

---

## 3. End-to-End Test Scenarios & Results

| Scenario | Description | Mode | Result | Verified Output / Evidence |
|---|---|---|---|---|
| **A – Road Damage** | Upload `public/images/Roads.jpeg` → Gemini Vision → `POST /complaints` | **Live API + Live DB** | **PASS (with note)** | `Roads.jpeg` is actually a stock photo of a worker repairing a road; Gemini Vision honestly returned `isCivicIssue: false`, `"Road Maintenance Activity"`, `confidence: 0.95`. Manual submission stored `CP-2026-1` in MongoDB, routed to `Roads & Infrastructure Dept`, `priority: "high"`, SLA `24h` (`aiSource: "gemini"`). |
| **B – Garbage** | Upload `public/images/Garbage.jpeg` → Gemini Vision → `POST /complaints` | **Live API + Live DB** | **PASS** | Gemini Vision returned `isCivicIssue: true`, `"Garbage Pile"`, `category: "Garbage & Sanitation"`, `recommendedDepartment: "Sanitation & Waste Management Dept"`, `priority: "medium"`, `confidence: 0.95`. Stored as `CP-2026-2` in MongoDB. |
| **C – Unrelated Image** | Upload `public/images/logo.png` → Gemini Vision → manual submission | **Live API + Live DB** | **PASS** | Gemini Vision returned `isCivicIssue: false`, `"Unrelated Image"`, `confidence: 1`. Manual submission (`💡 Electricity`) succeeded and stored `CP-2026-3` under `GHMC Electrical Wing`. |
| **D – Duplicate Detection** | Submit second complaint describing same pothole ~15m from Scenario A | **Live API + Live DB** | **PASS** | Live Gemini duplicate detection matched `CP-2026-1` with **`duplicateConfidence: 0.95`**, **`merged: true`**, **`duplicateStatus: "auto_merged"`**, `reportId: "CP-2026-4"`. Subsequent `GET /complaints/CP-2026-4` returned `isMerged: true`, `masterComplaintId: "CP-2026-1"`, `mergedCount: 2`, `piiMaskedPhone: true`. |
| **E – OTP** | `POST /otp/send` with test phone `9876500001` | **Live API (Unconfigured)** | **BLOCKED (503)** | Returned `503 {"error":"Twilio OTP service not configured."}` because Twilio credentials are unset in `src/backend/.env`. Live SMS delivery was **not** verified. |
| **F – Department Authority** | Login `roads@urbansync.gov` & `admin@urbansync.gov`; verify scoping & cross-dept block | **Live API + Live DB** | **PASS** | Roads officer `GET /complaints` returned only `Roads & Infrastructure Dept` records (`roadsScoped: true`, count `1`). Cross-department `PATCH /complaints/CP-2026-2/status` returned **`403 Forbidden`**. Admin saw all 3 master complaints. |
| **G – SLA & Escalation** | Insert 30h-overdue complaint `CP-2026-QA-ESC`, run `POST /escalations/run` twice | **Live API + Live DB** | **PASS** | Sweep 1 escalated `CP-2026-QA-ESC` to **Level 2 (`Admin`, 30h overdue)**. Sweep 2 returned `[]` (no duplicate). Total `Escalation` docs in MongoDB: **`1`**. |
| **H – Public Dashboard** | `PATCH` status to `In Progress`, verify `/complaints/public/summary`, `/public/map`, PII masking | **Live API + Live DB** | **PASS** | MongoDB persisted `CP-2026-1` as `In Progress`. Public summary returned `{ total: 4, pending: 3, inProgress: 1, overdue: 1, escalated: 1 }`. Public map returned 4 markers with `phone`/`email` stripped (`piiMaskedPhone: true`, `piiMaskedEmail: true`, `piiMaskedMap: true`). |

---

## 4. Actual Live Gemini Inference Results

- **Model:** `gemini-3.5-flash-lite` (verified live, 0 `404`/`429` errors during QA).
- **`Roads.jpeg`:** `isCivicIssue: false`, `"Road Maintenance Activity"`, `confidence: 0.95`, evidence: *worker in high-visibility orange jacket and yellow hard hat, utility truck with road signs and equipment, shovel being used on the road shoulder*.
- **`Garbage.jpeg`:** `isCivicIssue: true`, `"Garbage Pile"`, `Garbage & Sanitation`, `Sanitation & Waste Management Dept`, `confidence: 0.95`, evidence: *black trash bags piled up, discarded cardboard and debris, blocked doorway*.
- **`logo.png`:** `isCivicIssue: false`, `"Unrelated Image"`, `confidence: 1`, evidence: *Abstract overlapping circles, Digital icon format*.
- **Duplicate Match (Scenario D):** `matchedComplaintId: "CP-2026-1"`, `duplicateConfidence: 0.95`, `duplicateStatus: "auto_merged"`.

---

## 5. Bugs Discovered & Fixed

| Bug | Affected File | Cause | Fix Applied |
|---|---|---|---|
| **Case IDs started at `CP-2026-1` instead of `CP-2026-1001`** | [seed.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/utils/seed.js) | MongoDB `findByIdAndUpdate(..., { $inc: { seq: 1 } }, { upsert: true })` bypasses Mongoose schema `default: 1000` when inserting a new `Counter` document. | Added `Counter.findOneAndUpdate({ _id: 'complaint_' + year }, { $setOnInsert: { seq: 1000 } }, { upsert: true })` in `seedDefaults()` so new case IDs start at `CP-2026-1001`. |

### Regression Verification
Re-ran the complete automated backend test suite after the fix:
- `node --test tests/geminiService.test.js tests/geminiVision.test.js tests/backend.integration.test.js` → **32/32 passed, 0 failed** (`9.46s`).

---

## 6. Remaining Limitations

1. **Twilio Live OTP & SMS Unverified:** Requires `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID`, and `TWILIO_MESSAGING_SID` (or `TWILIO_FROM_NUMBER`) in `src/backend/.env`.
2. **`JWT_SECRET` Missing in `.env`:** Set a strong random `JWT_SECRET` in `src/backend/.env` before any public deployment.
3. **Interactive Browser Click-Through:** Frontend build and live API calls were verified, but automated browser UI clicking (Playwright/Cypress) was not run in this environment.
4. **Legacy URLs on Other Pages:** `src/data/data.js`, `Home.jsx`, and `Authority.jsx` still point to the original Render URL (`https://civicpulse-yus3.onrender.com`); only `Submit.jsx` was migrated to `VITE_API_URL`.
