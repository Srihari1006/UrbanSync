import twilio from 'twilio';
import Notification from '../models/Notification.js';
import { env } from '../config/env.js';

let _twilioClient = null;
function getTwilioClient() {
  if (_twilioClient) return _twilioClient;
  if (!env.twilioAccountSid || !env.twilioAuthToken) return null;
  _twilioClient = twilio(env.twilioAccountSid, env.twilioAuthToken);
  return _twilioClient;
}

export function normalizeIndianPhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) return null;
  return `+91${digits}`;
}

export async function sendSmsNotification(
  { complaintId, recipientPhone, recipientRole = 'citizen', event, message, dedupeKey = '' },
  options = {}
) {
  if (dedupeKey) {
    const existing = await Notification.findOne({ dedupeKey });
    if (existing) {
      return { skipped: true, duplicate: true, notification: existing };
    }
  }

  const formattedPhone = normalizeIndianPhone(recipientPhone);
  let providerSid = '';
  let providerStatus = 'skipped';

  if (formattedPhone) {
    const client = options.twilioClient || getTwilioClient();
    const senderSid = env.twilioMessagingSid || env.twilioVerifySid;
    const fromNumber = env.twilioFromNumber;

    if (client && (senderSid || fromNumber)) {
      try {
        const payload = { body: message, to: formattedPhone };
        if (env.twilioMessagingSid) {
          payload.messagingServiceSid = env.twilioMessagingSid;
        } else if (fromNumber) {
          payload.from = fromNumber;
        } else {
          payload.messagingServiceSid = senderSid;
        }
        const sent = await client.messages.create(payload);
        providerSid = sent?.sid || '';
        providerStatus = 'sent';
      } catch (err) {
        console.warn(`Notification SMS failed (${formattedPhone}):`, err.message);
        providerStatus = 'failed';
      }
    }
  }

  const notification = await Notification.create({
    complaintId,
    recipientPhone: formattedPhone || recipientPhone || '',
    recipientRole,
    channel: formattedPhone ? 'sms' : 'in_app',
    event,
    dedupeKey,
    message,
    providerSid,
    providerStatus,
  });

  return { skipped: false, providerStatus, notification };
}

/**
 * Notify all unique citizen phone numbers associated with a complaint
 * (the primary reporter + all merged duplicate reporters).
 */
export async function notifyComplaintCitizens(complaint, { event, message, dedupePrefix = '' }, options = {}) {
  const phones = new Set();
  if (complaint.phone) {
    const p = normalizeIndianPhone(complaint.phone);
    if (p) phones.add(p);
  }
  for (const rep of complaint.mergedReports || []) {
    if (rep.reporterPhone) {
      const p = normalizeIndianPhone(rep.reporterPhone);
      if (p) phones.add(p);
    }
  }

  const results = [];
  for (const phone of phones) {
    const dedupeKey = dedupePrefix ? `${dedupePrefix}:${phone}` : '';
    const res = await sendSmsNotification(
      {
        complaintId: complaint.id,
        recipientPhone: phone,
        recipientRole: 'citizen',
        event,
        message,
        dedupeKey,
      },
      options
    );
    results.push(res);
  }
  return results;
}
