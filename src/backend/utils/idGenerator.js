import Counter from '../models/Counter.js';

/**
 * Generates an atomic unique case ID in the CivicPulse format: CP-YYYY-XXXX.
 */
export async function generateCaseId(year = new Date().getFullYear()) {
  const counterKey = `complaint_${year}`;
  const doc = await Counter.findByIdAndUpdate(
    counterKey,
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return `CP-${year}-${doc.seq}`;
}
