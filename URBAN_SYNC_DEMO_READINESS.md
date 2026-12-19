# Urban Sync — Final Demo Readiness & Browser QA Report

Project location: `C:\Users\SRIHARI\UrbanSync2\`

---

## 1. Local Startup & One-Click Windows Scripts

All remaining hardcoded `https://civicpulse-yus3.onrender.com` URLs were replaced with `import.meta.env.VITE_API_URL || 'http://localhost:5000'` so **every** page now communicates with your local backend:
- [data.js](file:///C:/Users/SRIHARI/UrbanSync2/src/data/data.js)
- [Home.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Home.jsx)
- [Authority.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Authority.jsx)
- [Submit.jsx](file:///C:/Users/SRIHARI/UrbanSync2/src/pages/Submit.jsx) *(previously updated)*

### Windows 11 Startup Script
- **Double-click:** [start_urbansync.bat](file:///C:/Users/SRIHARI/UrbanSync2/start_urbansync.bat)
- **Or PowerShell:** [start_urbansync.ps1](file:///C:/Users/SRIHARI/UrbanSync2/start_urbansync.ps1)

Launches **two separate terminal windows**:
1. Backend API: `http://localhost:5000`
2. Frontend Vite App: `http://localhost:5173`

*(Ensure MongoDB is running locally before starting.)*

---

## 2. Demo Data & Safe Cleanup Scripts

Synthetic, clearly fictional complaints tagged with `channelRef: 'DEMO-SEED'` have been seeded into MongoDB (`NOVAS_Hackathon`):

| Case ID | Category | Status | Highlight |
|---|---|---|---|
| `CP-DEMO-2001` | Road Damage | `Pending` | Has 1 auto-merged phone report (`CP-DEMO-2001-R2`, `mergedCount: 2`) |
| `CP-DEMO-2002` | Garbage & Sanitation | `In Progress` | Assigned to `Govind Singh` |
| `CP-DEMO-2003` | Water Leakage | `Pending` | Intentionally **overdue (16h past SLA)** for live escalation demo |
| `CP-DEMO-2004` | Water Leakage (Drainage) | `In Progress` | Phone-channel report assigned to `Anil Sharma` |
| `CP-DEMO-2005` | Streetlight & Electrical | `Resolved` | Completed case with full timeline |
| `CP-DEMO-2006` | Road Damage | `Pending` | Walk-in letter channel |

### Commands
```powershell
cd C:\Users\SRIHARI\UrbanSync2\src\backend

# Reset & remove ONLY synthetic DEMO-SEED records (safe for real complaints)
node utils/cleanupDemoData.js

# Re-seed the 6 demo complaints
node utils/seedDemoData.js
```
Both scripts were executed and verified (`Seeded 6` → `Removed 6` → `Seeded 6`).

---

## 3. Demo Credentials (Backend JWT Accounts)

- **Admin:** `admin@urbansync.gov` / `Admin@123`
- **Roads Officer:** `roads@urbansync.gov` / `Dept@123`
- **Water Officer:** `water@urbansync.gov` / `Dept@123`
- **Sanitation Officer:** `sanitation@urbansync.gov` / `Dept@123`

*(Note: `Authority.jsx` UI still displays the legacy CivicPulse client-side login screen `admin` / `admin123` until JWT login is wired into the frontend.)*

---

## 4. Browser QA Status (Honest Report)

- **Playwright Availability:** Neither Node `playwright` nor Python `playwright` is installed in this environment (`NODE_PW_MISSING`, `PY_PW_MISSING`). To avoid disrupting dependencies, Playwright was **not** installed.
- **Automated Browser Click-Through:** **NOT EXECUTED** in this environment.
- **Verified Automatically Instead:**
  - `npm run build` in `C:\Users\SRIHARI\UrbanSync2` → **PASS** (`vite v5.4.21`, `71 modules`, `3.07s`).
  - Live API E2E suite (documented in [URBAN_SYNC_END_TO_END_QA.md](file:///C:/Users/SRIHARI/UrbanSync2/URBAN_SYNC_END_TO_END_QA.md)) → **PASS** on live Gemini Vision (`Garbage.jpeg`, `Roads.jpeg`, `logo.png`), live duplicate merge (`0.95`), RBAC (`403`), escalation idempotency, and PII masking.
  - Automated Node test suite → **32/32 passed**.

---

## 5. Manual 2-Minute Laptop Demo Script

1. Run `start_urbansync.bat` (wait ~3s for both windows).
2. **Citizen AI Vision Flow (`http://localhost:5173/submit`):**
   - Upload `public\images\Garbage.jpeg` → watch AI Vision spinner → see `"Garbage Pile"`, `"Garbage & Sanitation"`, `"Sanitation & Waste Management Dept"`, `95%` confidence.
   - Show manual category override remains enabled.
3. **Merged Report Tracking (`http://localhost:5173/track`):**
   - Search `CP-DEMO-2001-R2` → resolves cleanly to master case `CP-DEMO-2001` (`mergedCount: 2`, PII masked).
4. **Public Analytics Dashboard (`http://localhost:5173/analytics`):**
   - Shows live Chart.js KPIs, category donut, department table, and recent demo complaints from local MongoDB.
5. **Authority Portal (`http://localhost:5173/authority`):**
   - Sign in (`admin` / `admin123`), inspect **Map View** and **All Complaints**, open `CP-DEMO-2003` (overdue demo case).
6. **Note on Twilio OTP:** Since Twilio credentials are not set in `src/backend/.env`, `POST /otp/send` returns `503`. Set valid Twilio keys before attempting live SMS OTP during the presentation.

---

## 6. Known Limitations & Remaining Checks

1. **Automated Browser E2E (Playwright):** Not run here; run through the 2-minute manual script above once in Chrome/Edge before presenting.
2. **Twilio OTP / SMS:** Requires `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SID`, and `TWILIO_MESSAGING_SID` in `src/backend/.env`.
3. **`JWT_SECRET`:** Set a strong `JWT_SECRET` in `src/backend/.env` before any public hosting.
