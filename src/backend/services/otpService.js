import crypto from 'crypto';

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_VERIFY_ATTEMPTS = 5;
export const SEND_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_SEND_REQUESTS_PER_WINDOW = 5;

// In-memory stores (development OTP only; never used in production)
const devOtpStore = new Map(); // digits -> { hash, salt, expiresAt, attempts }
const sendRateStore = new Map(); // digits -> [timestampMs, ...]

export function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? digits : null;
}

/**
 * Determines which OTP provider to use.
 * Production ALWAYS uses Twilio, regardless of OTP_PROVIDER.
 */
export function resolveOtpProvider(env = process.env) {
  const nodeEnv = String(env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production') {
    return 'twilio';
  }
  const configured = String(env.OTP_PROVIDER || 'twilio').toLowerCase().trim();
  if (configured === 'development') {
    return 'development';
  }
  return 'twilio';
}

function hashOtp(otp, salt) {
  return crypto.createHmac('sha256', salt).update(String(otp)).digest();
}

function safeCompareHash(otp, salt, expectedHash) {
  const candidate = hashOtp(otp, salt);
  if (candidate.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(candidate, expectedHash);
}

export function checkAndRecordSendRateLimit(
  digits,
  { now = Date.now(), windowMs = SEND_RATE_LIMIT_WINDOW_MS, maxRequests = MAX_SEND_REQUESTS_PER_WINDOW } = {}
) {
  const history = (sendRateStore.get(digits) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    sendRateStore.set(digits, history);
    return { allowed: false, remaining: 0 };
  }
  history.push(now);
  sendRateStore.set(digits, history);
  return { allowed: true, remaining: maxRequests - history.length };
}

export function clearDevOtpStores() {
  devOtpStore.clear();
  sendRateStore.clear();
}

/**
 * Generates and stores a hashed 6-digit OTP for local development mode only.
 * Never returns the plaintext OTP in the return object.
 */
export function issueDevelopmentOtp(phone, options = {}) {
  const env = options.env || process.env;
  if (resolveOtpProvider(env) !== 'development') {
    const err = new Error('Development OTP provider is disabled.');
    err.statusCode = 403;
    throw err;
  }

  const digits = normalizePhoneDigits(phone);
  if (!digits) {
    return { ok: false, status: 400, error: 'Invalid phone number. Must be 10 digits.' };
  }

  const now = options.now ?? Date.now();
  const rate = checkAndRecordSendRateLimit(digits, {
    now,
    windowMs: options.windowMs,
    maxRequests: options.maxSendRequests,
  });
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'Too many OTP requests. Please wait before requesting another OTP.',
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashOtp(otp, salt);

  // Safely replaces and invalidates any previous OTP for this phone number
  devOtpStore.set(digits, {
    hash,
    salt,
    expiresAt: now + (options.ttlMs ?? OTP_TTL_MS),
    attempts: 0,
  });

  // Log OTP ONLY to the backend terminal in explicit development mode
  const logger = options.logger || console.log;
  logger(`[DEV OTP] +91${digits} -> ${otp} (expires in 5 minutes)`);

  return {
    ok: true,
    status: 200,
    message: `OTP sent to +91${digits}`,
  };
}

/**
 * Verifies a 6-digit development OTP using timing-safe hash comparison.
 */
export function verifyDevelopmentOtp(phone, otp, options = {}) {
  const env = options.env || process.env;
  if (resolveOtpProvider(env) !== 'development') {
    const err = new Error('Development OTP provider is disabled.');
    err.statusCode = 403;
    throw err;
  }

  const digits = normalizePhoneDigits(phone);
  if (!digits) {
    return { verified: false, status: 400, error: 'Invalid phone number. Must be 10 digits.' };
  }

  const record = devOtpStore.get(digits);
  if (!record) {
    return {
      verified: false,
      status: 400,
      error: 'No active OTP found. Please request a new OTP.',
    };
  }

  const now = options.now ?? Date.now();
  if (now > record.expiresAt) {
    devOtpStore.delete(digits);
    return {
      verified: false,
      status: 400,
      error: 'OTP has expired. Please request a new OTP.',
    };
  }

  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    devOtpStore.delete(digits);
    return {
      verified: false,
      status: 400,
      error: 'Max attempts exceeded. Request a new OTP.',
    };
  }

  record.attempts += 1;
  const code = String(otp || '').trim();
  const isMatch = /^\d{6}$/.test(code) && safeCompareHash(code, record.salt, record.hash);

  if (!isMatch) {
    if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
      devOtpStore.delete(digits);
      return {
        verified: false,
        status: 400,
        error: 'Max attempts exceeded. Request a new OTP.',
      };
    }
    return {
      verified: false,
      status: 400,
      error: 'Incorrect OTP. Please try again.',
    };
  }

  // Invalidate immediately after successful verification
  devOtpStore.delete(digits);
  return { verified: true, status: 200 };
}
