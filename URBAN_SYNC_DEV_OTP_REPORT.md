# Urban Sync — Secure Development-Only OTP Report

Project location: `C:\Users\SRIHARI\UrbanSync2\`

---

## 1. Files Inspected & Modified

### Created
- [src/backend/services/otpService.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/services/otpService.js) — Secure development-only OTP provider with `crypto.randomInt()`, salted HMAC-SHA256 hashing, timing-safe comparison (`crypto.timingSafeEqual`), 5-minute TTL, 5-attempt lockout, replacement on re-send, invalidation after success, and sliding-window rate limiting.
- [src/backend/tests/otpService.test.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/tests/otpService.test.js) — 10 automated tests covering development OTP security, production lock-out, mocked Twilio Verify v2 flow, and frontend API contract compatibility.

### Modified
- [src/backend/routes/otp.js](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/routes/otp.js) — Added `createOtpRouter()` dispatching between `development` and `twilio` providers via `resolveOtpProvider()`. Preserved the exact Twilio Verify v2 implementation and frontend API response contracts (`{ success, message }` and `{ verified, error }`).
- [src/backend/.env.example](file:///C:/Users/SRIHARI/UrbanSync2/src/backend/.env.example) — Documented `NODE_ENV` and `OTP_PROVIDER` usage for switching between local development OTP and production Twilio Verify v2.

*(The actual `src/backend/.env` file and its Gemini API key were **not** modified, overwritten, or printed. No frontend files were modified.)*

---

## 2. Implementation Details

- **Provider Selection (`resolveOtpProvider`):**
  - If `NODE_ENV=production`: **always** forces `'twilio'`, even if `OTP_PROVIDER=development` is set.
  - Otherwise: uses `'development'` only when `OTP_PROVIDER=development` is explicitly configured; defaults to `'twilio'`.
- **OTP Generation & Storage (`issueDevelopmentOtp`):**
  - Generates a 6-digit OTP using `crypto.randomInt(100000, 1000000)` (no hardcoded OTPs).
  - Generates a random 16-byte salt (`crypto.randomBytes(16).toString('hex')`) and stores only `HMAC-SHA256(salt, otp)` in memory keyed by normalized 10-digit phone number.
  - Replaces any previous OTP entry for that phone number immediately when a new OTP is requested.
  - Logs `[DEV OTP] +91<phone> -> <code> (expires in 5 minutes)` to the **backend terminal only**; never returns the OTP in any API response.
- **Verification (`verifyDevelopmentOtp`):**
  - Rejects missing/expired OTPs (`> 5 minutes`), invalid formats, and exhausted attempts (`>= 5`).
  - Uses `crypto.timingSafeEqual()` to compare hashes.
  - Deletes the OTP record immediately upon successful verification or upon hitting the 5th failed attempt.
- **Rate Limiting (`checkAndRecordSendRateLimit`):**
  - Allows up to `5` send requests per phone number per `10-minute` rolling window; returns `429` when exceeded (applied to both development and Twilio `/otp/send`).

---

## 3. Environment Configuration Required

To enable development OTP locally, add these two lines to `C:\Users\SRIHARI\UrbanSync2\src\backend\.env` (without removing your existing `GEMINI_API_KEY` or `MONGO_URI`):

```env
NODE_ENV=development
OTP_PROVIDER=development
```

To switch back to production Twilio Verify v2:

```env
NODE_ENV=production
OTP_PROVIDER=twilio
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_twilio_auth_token
TWILIO_VERIFY_SID=VAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

---

## 4. Security Safeguards

1. No hardcoded OTP (uses `crypto.randomInt()`).
2. Plaintext OTP is never stored (salted HMAC-SHA256 hash only) and never returned in HTTP responses.
3. Constant-time hash comparison (`crypto.timingSafeEqual()`).
4. 5-minute expiry, 5-attempt lockout, single-use invalidation, and previous-OTP invalidation on re-send.
5. `NODE_ENV=production` unconditionally disables development OTP and suppresses phone number/status logging in `routes/otp.js`.
6. Missing Twilio credentials in production fail securely with `503`.
7. Frontend requires zero changes (`Submit.jsx` continues calling `POST /otp/send` and `POST /otp/verify`).

---

## 5. Automated Test Results

Executed `node --test tests/otpService.test.js tests/geminiService.test.js tests/geminiVision.test.js tests/backend.integration.test.js` in `C:\Users\SRIHARI\UrbanSync2\src\backend`:

- **42/42 passed, 0 failed** (`9.72s`):
  - **10/10** in `otpService.test.js` (success + no OTP in response, incorrect OTP, 5-min expiry, >5 attempt lockout, post-success invalidation, re-send invalidates previous, rate limiting `429`, disabled in `NODE_ENV=production` with `503`, mocked Twilio Verify v2 flow with zero prod logs, frontend API contract).
  - **14/14** in `backend.integration.test.js` (all existing backend regression tests).
  - **10/10** in `geminiService.test.js`.
  - **8/8** in `geminiVision.test.js`.

---

## 6. Remaining Limitations

1. **In-Memory Store:** Development OTPs and rate-limit buckets are stored in process memory and reset on backend restart (appropriate for local single-process demos; production uses Twilio Verify v2).
2. **Live Twilio Not Executed:** Twilio flow was verified using a mocked Twilio client in `otpService.test.js`; live SMS delivery requires valid Twilio credentials in `.env`.
3. **Frontend Error Display:** `Submit.jsx` already displays `data.error` returned by `/otp/send` and `/otp/verify` via `toast.error()`, so expired, invalid, and max-attempt messages appear automatically with zero UI changes.


---

## 7. Debugging Findings (Agent 11)

### Root Cause of Missing Terminal Output
- **The OTP implementation had no code bug.**
- `NODE_ENV=development` and `OTP_PROVIDER=development` were correctly loaded from `src/backend/.env`, and `resolveOtpProvider()` resolved to `'development'`.
- The backend server (`PID 53672`) was running as an **agent-managed background daemon** (`task-559`), whose `stdout` is redirected to the background log file:
  `C:\Users\SRIHARI\.gemini\antigravity\brain\fbaedf1a-11f7-412c-980d-e456af23989d\.system_generated\tasks\task-559.log`
- Because of that, every **Send OTP** click from the browser succeeded on `PID 53672` and printed `[DEV OTP]` into `task-559.log` instead of the user's open PowerShell window.

### Verified Live Frontend-to-Backend Evidence (`task-559.log`)
```text
Server running on port 5000
[DEV OTP] +919640638889 -> 570054 (expires in 5 minutes)
[DEV OTP] +919640638889 -> 921242 (expires in 5 minutes)
[DEV OTP] +919640638889 -> 574949 (expires in 5 minutes)
[DEV OTP] +919640638889 -> 349805 (expires in 5 minutes)
```

### How to See `[DEV OTP]` in Your Own PowerShell Terminal
Stop the background backend first so port `5000` is free, then start the backend in your own PowerShell window:
```powershell
# 1. Stop the background backend on port 5000
Stop-Process -Id 53672 -Force

# 2. Start the backend in your own PowerShell window
cd C:\Users\SRIHARI\UrbanSync2\src\backend
npm start
```
*(Or simply double-click `C:\Users\SRIHARI\UrbanSync2\start_urbansync.bat` after stopping the background servers.)*
