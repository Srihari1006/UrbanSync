import express from "express";
import dotenv from "dotenv";
import twilio from "twilio";
import {
  checkAndRecordSendRateLimit,
  issueDevelopmentOtp,
  normalizePhoneDigits,
  resolveOtpProvider,
  verifyDevelopmentOtp,
} from "../services/otpService.js";
dotenv.config();

function defaultTwilioClientFactory() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return null;
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

function getVerifySid() {
  return process.env.TWILIO_VERIFY_SID || "";
}

function isProduction() {
  return String(process.env.NODE_ENV || "").toLowerCase() === "production";
}

export function createOtpRouter({
  twilioClientFactory = defaultTwilioClientFactory,
  verifySidGetter = getVerifySid,
  logger = console.log,
} = {}) {
  const router = express.Router();

  /* ── Send OTP ── */
  router.post("/send", async (req, res) => {
    try {
      const { phone } = req.body || {};
      if (!phone) return res.status(400).json({ error: "Phone number required" });

      const digits = normalizePhoneDigits(phone);
      if (!digits) {
        return res.status(400).json({ error: "Invalid phone number. Must be 10 digits." });
      }

      const provider = resolveOtpProvider(process.env);

      if (provider === "development") {
        const result = issueDevelopmentOtp(digits, { logger });
        if (!result.ok) {
          return res.status(result.status).json({ error: result.error });
        }
        // Never return the OTP in the API response
        return res.json({ success: true, message: result.message });
      }

      // Production / Twilio Verify v2 provider
      const rate = checkAndRecordSendRateLimit(digits);
      if (!rate.allowed) {
        return res.status(429).json({
          error: "Too many OTP requests. Please wait before requesting another OTP.",
        });
      }

      const client = twilioClientFactory();
      const verifySid = verifySidGetter();
      if (!client || !verifySid) {
        return res.status(503).json({ error: "Twilio OTP service not configured." });
      }

      const verification = await client.verify.v2
        .services(verifySid)
        .verifications.create({
          to: `+91${digits}`,
          channel: "sms",
        });

      if (!isProduction()) {
        logger(`OTP sent via Twilio | Status: ${verification.status}`);
      }
      return res.json({ success: true, message: `OTP sent to +91${digits}` });
    } catch (err) {
      console.error("OTP send error:", err.message);
      if (err.code === 60200) return res.status(400).json({ error: "Invalid phone number." });
      if (err.code === 60203) {
        return res.status(429).json({ error: "Max OTP attempts reached. Wait 10 minutes." });
      }
      return res.status(500).json({ error: "Failed to send OTP.", detail: err.message });
    }
  });

  /* ── Verify OTP ── */
  router.post("/verify", async (req, res) => {
    try {
      const { phone, otp } = req.body || {};
      if (!phone || !otp) {
        return res.status(400).json({ verified: false, error: "Phone and OTP required" });
      }

      const digits = normalizePhoneDigits(phone);
      if (!digits) {
        return res
          .status(400)
          .json({ verified: false, error: "Invalid phone number. Must be 10 digits." });
      }

      const provider = resolveOtpProvider(process.env);

      if (provider === "development") {
        const result = verifyDevelopmentOtp(digits, otp);
        if (!result.verified) {
          return res.status(result.status).json({ verified: false, error: result.error });
        }
        return res.json({ verified: true });
      }

      // Production / Twilio Verify v2 provider
      const client = twilioClientFactory();
      const verifySid = verifySidGetter();
      if (!client || !verifySid) {
        return res
          .status(503)
          .json({ verified: false, error: "Twilio OTP service not configured." });
      }

      const check = await client.verify.v2
        .services(verifySid)
        .verificationChecks.create({
          to: `+91${digits}`,
          code: String(otp).trim(),
        });

      if (!isProduction()) {
        logger(`OTP verification check completed | Status: ${check.status}`);
      }

      if (check.status === "approved") {
        return res.json({ verified: true });
      }
      return res.status(400).json({ verified: false, error: "Incorrect OTP. Please try again." });
    } catch (err) {
      console.error("OTP verify error:", err.message);
      if (err.code === 60202) {
        return res
          .status(400)
          .json({ verified: false, error: "Max attempts exceeded. Request a new OTP." });
      }
      return res
        .status(500)
        .json({ verified: false, error: "Verification failed. Please try again." });
    }
  });

  return router;
}

const router = createOtpRouter();
export default router;
