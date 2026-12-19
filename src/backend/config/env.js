import dotenv from 'dotenv';
dotenv.config();

export const env = {
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/NOVAS_Hackathon',
  jwtSecret: process.env.JWT_SECRET || 'urbansync-dev-jwt-secret-change-in-prod',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  frontendUrl: process.env.FRONTEND_URL || '*',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioVerifySid: process.env.TWILIO_VERIFY_SID || '',
  twilioMessagingSid: process.env.TWILIO_MESSAGING_SID || '',
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || '',
  escalationIntervalMs: Number(process.env.ESCALATION_INTERVAL_MS) || 15 * 60 * 1000,
  adminEscalationPhone: process.env.ADMIN_ESCALATION_PHONE || '',
  commissionerEscalationPhone: process.env.COMMISSIONER_ESCALATION_PHONE || '',
};
