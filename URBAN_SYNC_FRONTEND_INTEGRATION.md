# Urban Sync — Frontend Integration Report

This document covers the integration of the Gemini Vision prototype (`POST /ai/analyze-image`) and Urban Sync complaint submission workflow into `src/pages/Submit.jsx`.

---

## 1. Files Modified & Created

| File | Change |
|---|---|
| `src/pages/Submit.jsx` | Replaced hardcoded Render URLs with `API_URL = import.meta.env.VITE_API_URL \|\| 'http://localhost:5000'`; added `analyzePhotoWithAI()` calling `POST ${API_URL}/ai/analyze-image` with `FormData` field `image`; added loading, error/retry, AI result card, `needsHumanReview` / `isCivicIssue: false` notices, non-destructive category/priority suggestion, `submitting` double-submit guard, and merged-case modal message. |
| `src/pages/Submit.css` | Added styles for `.ai-vision-status`, `.ai-vision-error`, `.ai-vision-card`, `.ai-vision-card.uncertain`, `.ai-vision-notice`, `.ai-vision-grid`, `.ai-vision-desc`, and `.ai-vision-tags` using existing CivicPulse theme variables. |
| `.env.example` | Added root frontend environment example (`VITE_API_URL=http://localhost:5000`). |

No other frontend pages (`Home.jsx`, `Track.jsx`, `Authority.jsx`, `Analytics.jsx`) or backend files were modified.

---

## 2. API Integration Details

- **Environment Variable:** `import.meta.env.VITE_API_URL` (defaults to `http://localhost:5000`). No `GEMINI_API_KEY` or backend secrets exist in frontend code.
- **Vision Analysis (`POST ${API_URL}/ai/analyze-image`):**
  - Triggered once automatically when the citizen selects their first photo (`fd.append('image', file)`).
  - Avoids duplicate Gemini calls on subsequent photo additions or re-renders; manual re-runs are only triggered via the **Retry Analysis** button on error.
  - Maps Gemini's controlled category (`Road Damage`, `Garbage & Sanitation`, `Water Leakage`, etc.) to CivicPulse's category pills (`AI_CATEGORY_TO_PILL`) only if the citizen has not already selected a category, and lets the citizen override any suggestion.
- **OTP & Complaint Submission:**
  - `POST ${API_URL}/otp/send` and `POST ${API_URL}/otp/verify` preserve Twilio OTP verification.
  - `POST ${API_URL}/complaints` sends `{ ...form, channel: 'web', category, department, priority, photos }` without client-side ID generation or client-side duplicate blocking, letting the backend's atomic `Counter`, Gemini classification, and duplicate-merging pipeline handle case creation/merging.
  - `submitting` state disables the Submit button during flight to prevent duplicate submissions.

---

## 3. Updated Interface Description

Inside the **Photo Evidence** card in `Submit.jsx`:
1. **Image Preview:** Existing compressed thumbnail grid with remove (`×`) buttons renders immediately on file selection. Removing all photos clears the AI analysis state.
2. **Loading State (`.ai-vision-status`):** Displays an inline spinner and *"Analyzing photo with Urban Sync AI Vision..."* while `POST /ai/analyze-image` is in flight.
3. **Error & Retry State (`.ai-vision-error`):** Displays the server/network error message and a **Retry Analysis** button without blocking manual submission.
4. **AI Result Card (`.ai-vision-card`):** Displays confidence percentage, **Detected Issue**, **Suggested Category**, **Recommended Dept**, **Suggested Priority**, **Description**, and **Visual Evidence** tags.
5. **Human Review / Non-Civic Notices (`.ai-vision-notice`):**
   - When `isCivicIssue === false`: informs the citizen *"No clear civic issue was identified in this photo. You can still select a category above and submit manually."*
   - When `needsHumanReview === true`: informs the citizen *"AI analysis is uncertain. Please review or correct the suggested category above before submitting."*

---

## 4. Test Results

- **Frontend Production Build (`npm run build` in `C:\Users\SRIHARI\UrbanSync2`):** **Passed** (`vite v5.4.21`, `71 modules transformed`, built `dist/assets/index-DBcH7JRP.css` and `dist/assets/index-BMSgyEz3.js` in `3.02s`).
- **Backend Vision Endpoint (`node --test tests/geminiVision.test.js`):** **8/8 passed, 0 failed** (`1.86s`), verifying `POST /ai/analyze-image` multipart handling, `400` rejections for missing/unsupported/corrupted images, and structured JSON responses.
- **Note on Interactive Browser Testing:** Automated headless browser (E2E UI click-through) tests were not executed in this environment; UI behavior was verified by code inspection and production Vite bundling.

---

## 5. Known Limitations

1. **Other Pages Still Use Legacy URL:** `src/data/data.js`, `Home.jsx`, and `Authority.jsx` still reference `https://civicpulse-yus3.onrender.com` and were left untouched per task boundaries.
2. **Single-Photo AI Analysis:** `Submit.jsx` sends the first selected photo to `/ai/analyze-image` to minimize Gemini API latency and cost.

---

## 6. Running Frontend & Backend Together

1. **Start Backend (Terminal 1):**
   ```powershell
   cd C:\Users\SRIHARI\UrbanSync2\src\backend
   # Ensure src\backend\.env has MONGO_URI, GEMINI_API_KEY, GEMINI_MODEL=gemini-3.5-flash-lite, JWT_SECRET
   npm start
   ```
2. **Start Frontend (Terminal 2):**
   ```powershell
   cd C:\Users\SRIHARI\UrbanSync2
   # Optional: create .env with VITE_API_URL=http://localhost:5000
   npm run dev
   ```
3. Open `http://localhost:5173/submit` in your browser.
