import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  clearDevOtpStores,
  issueDevelopmentOtp,
  resolveOtpProvider,
  verifyDevelopmentOtp,
  OTP_TTL_MS,
  MAX_VERIFY_ATTEMPTS,
  MAX_SEND_REQUESTS_PER_WINDOW,
} from '../services/otpService.js';
import { createOtpRouter } from '../routes/otp.js';

const origEnv = { ...process.env };

beforeEach(() => {
  clearDevOtpStores();
  process.env.NODE_ENV = 'development';
  process.env.OTP_PROVIDER = 'development';
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_AUTH_TOKEN;
  delete process.env.TWILIO_VERIFY_SID;
});

afterEach(() => {
  process.env.NODE_ENV = origEnv.NODE_ENV;
  process.env.OTP_PROVIDER = origEnv.OTP_PROVIDER;
  if (origEnv.TWILIO_ACCOUNT_SID !== undefined) process.env.TWILIO_ACCOUNT_SID = origEnv.TWILIO_ACCOUNT_SID;
  if (origEnv.TWILIO_AUTH_TOKEN !== undefined) process.env.TWILIO_AUTH_TOKEN = origEnv.TWILIO_AUTH_TOKEN;
  if (origEnv.TWILIO_VERIFY_SID !== undefined) process.env.TWILIO_VERIFY_SID = origEnv.TWILIO_VERIFY_SID;
});

function captureOtp(fn) {
  let logged = '';
  const logger = (msg) => {
    logged = msg;
  };
  const result = fn(logger);
  const match = logged.match(/-> (\d{6})/);
  return { result, logged, otp: match ? match[1] : null };
}

async function withServer(router, fn) {
  const app = express();
  app.use(express.json());
  app.use('/otp', router);
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('1. Successful development OTP verification & no OTP in response', () => {
  const { result, otp } = captureOtp((logger) =>
    issueDevelopmentOtp('9876543210', { logger })
  );
  assert.equal(result.ok, true);
  assert.equal(result.message, 'OTP sent to +919876543210');
  assert.match(otp, /^\d{6}$/);
  // Must never leak OTP in return payload
  assert.equal(JSON.stringify(result).includes(otp), false);

  const verify = verifyDevelopmentOtp('+91 9876543210', otp);
  assert.equal(verify.verified, true);
  assert.equal(verify.status, 200);
});

test('2. Incorrect OTP is rejected', () => {
  const { otp } = captureOtp((logger) => issueDevelopmentOtp('9876543211', { logger }));
  const wrong = otp === '000000' ? '111111' : '000000';
  const verify = verifyDevelopmentOtp('9876543211', wrong);
  assert.equal(verify.verified, false);
  assert.equal(verify.status, 400);
  assert.match(verify.error, /incorrect/i);
});

test('3. Expired OTP is rejected after 5 minutes', () => {
  const t0 = 1_700_000_000_000;
  const { otp } = captureOtp((logger) => issueDevelopmentOtp('9876543212', { logger, now: t0 }));
  const verify = verifyDevelopmentOtp('9876543212', otp, { now: t0 + OTP_TTL_MS + 1000 });
  assert.equal(verify.verified, false);
  assert.match(verify.error, /expired/i);
});

test('4. More than 5 verification attempts locks/invalidates OTP', () => {
  const { otp } = captureOtp((logger) => issueDevelopmentOtp('9876543213', { logger }));
  const wrong = otp === '000000' ? '111111' : '000000';

  for (let i = 1; i < MAX_VERIFY_ATTEMPTS; i++) {
    const res = verifyDevelopmentOtp('9876543213', wrong);
    assert.equal(res.verified, false);
    assert.match(res.error, /incorrect/i);
  }

  // 5th wrong attempt invalidates the OTP
  const fifth = verifyDevelopmentOtp('9876543213', wrong);
  assert.equal(fifth.verified, false);
  assert.match(fifth.error, /max attempts/i);

  // Even the real OTP must now fail
  const afterMax = verifyDevelopmentOtp('9876543213', otp);
  assert.equal(afterMax.verified, false);
});

test('5. OTP is invalidated immediately after successful verification', () => {
  const { otp } = captureOtp((logger) => issueDevelopmentOtp('9876543214', { logger }));
  assert.equal(verifyDevelopmentOtp('9876543214', otp).verified, true);
  const replay = verifyDevelopmentOtp('9876543214', otp);
  assert.equal(replay.verified, false);
  assert.match(replay.error, /no active otp/i);
});

test('6. Requesting a new OTP invalidates the previous OTP', () => {
  const first = captureOtp((logger) => issueDevelopmentOtp('9876543215', { logger }));
  const second = captureOtp((logger) => issueDevelopmentOtp('9876543215', { logger }));
  assert.ok(first.otp && second.otp);

  if (first.otp !== second.otp) {
    assert.equal(verifyDevelopmentOtp('9876543215', first.otp).verified, false);
  }
  assert.equal(verifyDevelopmentOtp('9876543215', second.otp).verified, true);
});

test('7. Rate limiting blocks repeated OTP send requests', () => {
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < MAX_SEND_REQUESTS_PER_WINDOW; i++) {
    const res = issueDevelopmentOtp('9876543216', { logger: () => {}, now: t0 + i * 1000 });
    assert.equal(res.ok, true);
  }
  const blocked = issueDevelopmentOtp('9876543216', {
    logger: () => {},
    now: t0 + 10_000,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 429);
  assert.match(blocked.error, /too many/i);
});

test('8. Development OTP is disabled in production (always forces Twilio)', async () => {
  process.env.NODE_ENV = 'production';
  process.env.OTP_PROVIDER = 'development';
  assert.equal(resolveOtpProvider(process.env), 'twilio');
  assert.throws(() => issueDevelopmentOtp('9876543217'), /disabled/i);

  const router = createOtpRouter({ logger: () => {} });
  await withServer(router, async (baseUrl) => {
    const sendRes = await fetch(`${baseUrl}/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543217' }),
    });
    assert.equal(sendRes.status, 503);
    const sendJson = await sendRes.json();
    assert.match(sendJson.error, /twilio/i);
  });
});

test('9. Existing Twilio Verify v2 flow works with mocked client & no PII logged in prod', async () => {
  process.env.NODE_ENV = 'production';
  process.env.OTP_PROVIDER = 'twilio';
  const logs = [];

  const mockTwilioClient = {
    verify: {
      v2: {
        services: (sid) => {
          assert.equal(sid, 'VA_TEST_SID');
          return {
            verifications: {
              create: async ({ to, channel }) => {
                assert.equal(to, '+919876543218');
                assert.equal(channel, 'sms');
                return { status: 'pending' };
              },
            },
            verificationChecks: {
              create: async ({ to, code }) => {
                assert.equal(to, '+919876543218');
                return { status: code === '654321' ? 'approved' : 'pending' };
              },
            },
          };
        },
      },
    },
  };

  const router = createOtpRouter({
    twilioClientFactory: () => mockTwilioClient,
    verifySidGetter: () => 'VA_TEST_SID',
    logger: (msg) => logs.push(msg),
  });

  await withServer(router, async (baseUrl) => {
    const sendRes = await fetch(`${baseUrl}/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543218' }),
    });
    assert.equal(sendRes.status, 200);
    const sendData = await sendRes.json();
    assert.equal(sendData.success, true);

    const badVerify = await fetch(`${baseUrl}/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543218', otp: '111111' }),
    });
    assert.equal(badVerify.status, 400);
    assert.equal((await badVerify.json()).verified, false);

    const okVerify = await fetch(`${baseUrl}/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543218', otp: '654321' }),
    });
    assert.equal(okVerify.status, 200);
    assert.equal((await okVerify.json()).verified, true);
  });

  // In production, no phone numbers or OTPs may be logged
  assert.equal(logs.length, 0);
});

test('10. Frontend API contract compatible on /otp/send and /otp/verify (dev mode)', async () => {
  let capturedOtp = null;
  const router = createOtpRouter({
    logger: (msg) => {
      const m = msg.match(/-> (\d{6})/);
      if (m) capturedOtp = m[1];
    },
  });

  await withServer(router, async (baseUrl) => {
    const sendRes = await fetch(`${baseUrl}/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543219' }),
    });
    assert.equal(sendRes.status, 200);
    const sendJson = await sendRes.json();
    assert.equal(sendJson.success, true);
    assert.equal(typeof sendJson.message, 'string');
    assert.equal(sendJson.otp, undefined);
    assert.ok(capturedOtp);
    assert.equal(JSON.stringify(sendJson).includes(capturedOtp), false);

    const verifyRes = await fetch(`${baseUrl}/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9876543219', otp: capturedOtp }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.deepEqual(verifyJson, { verified: true });
  });
});
