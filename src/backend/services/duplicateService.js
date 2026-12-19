import Complaint from '../models/Complaint.js';
import ComplaintHistory from '../models/ComplaintHistory.js';
import { DUPLICATE_THRESHOLDS } from '../config/constants.js';
import { compareDuplicateCandidates } from './geminiService.js';

export function parseValidCoordinates(latRaw, lngRaw) {
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    latRaw === undefined ||
    latRaw === null ||
    latRaw === '' ||
    lngRaw === undefined ||
    lngRaw === null ||
    lngRaw === '' ||
    Number.isNaN(lat) ||
    Number.isNaN(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  return [lng, lat]; // GeoJSON [longitude, latitude]
}

export function haversineMeters(coordsA, coordsB) {
  const [lon1, lat1] = coordsA;
  const [lon2, lat2] = coordsB;
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/**
 * Finds up to 10 nearby master complaints using MongoDB $nearSphere
 * and delegates semantic duplicate comparison to Gemini.
 */
export async function evaluateDuplicates(incoming, options = {}) {
  const coords = parseValidCoordinates(incoming.lat, incoming.lng);
  if (!coords) {
    return {
      hasValidCoords: false,
      coordinates: null,
      decision: 'unique',
      masterComplaint: null,
      confidence: 0,
      reason: 'No valid GPS coordinates provided; skipped geospatial duplicate search.',
      candidates: [],
    };
  }

  const queryFilter = {
    isDuplicate: false,
    status: { $nin: ['Rejected'] },
    location: {
      $nearSphere: {
        $geometry: { type: 'Point', coordinates: coords },
        $maxDistance: DUPLICATE_THRESHOLDS.radiusMeters,
      },
    },
  };

  if (options.excludeComplaintId) {
    queryFilter.id = { $ne: options.excludeComplaintId };
  }
  if (options.onlyEarlierThanId) {
    queryFilter.id = { $lt: options.onlyEarlierThanId };
  }
  if (options.createdAfter) {
    queryFilter.createdAt = { $gte: options.createdAfter };
  }

  const nearby = await Complaint.find(queryFilter)
    .limit(DUPLICATE_THRESHOLDS.maxCandidates)
    .lean();

  if (nearby.length === 0) {
    return {
      hasValidCoords: true,
      coordinates: coords,
      decision: 'unique',
      masterComplaint: null,
      confidence: 0,
      reason: 'No nearby complaints found within geospatial radius.',
      candidates: [],
    };
  }

  const candidatesWithDist = nearby.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    description: c.description,
    area: c.area,
    landmark: c.landmark,
    status: c.status,
    distanceM: c.location?.coordinates ? haversineMeters(coords, c.location.coordinates) : null,
  }));

  const aiResult = await compareDuplicateCandidates(
    {
      title: incoming.title,
      category: incoming.category,
      description: incoming.description,
      area: incoming.area,
      landmark: incoming.landmark,
    },
    candidatesWithDist,
    options.geminiOptions
  );

  const matchedCandidate = aiResult.matchedComplaintId
    ? nearby.find((c) => c.id === aiResult.matchedComplaintId)
    : null;

  const candidateRecords = matchedCandidate
    ? [
        {
          complaintId: matchedCandidate.id,
          confidence: aiResult.confidence,
          distanceM: candidatesWithDist.find((x) => x.id === matchedCandidate.id)?.distanceM ?? 0,
          reason: aiResult.reason,
        },
      ]
    : [];

  // Safeguard: never auto-merge if matchedCandidate is missing or confidence < autoMerge threshold
  if (
    aiResult.isDuplicate &&
    matchedCandidate &&
    aiResult.confidence >= DUPLICATE_THRESHOLDS.autoMerge
  ) {
    return {
      hasValidCoords: true,
      coordinates: coords,
      decision: 'auto_merged',
      masterComplaint: matchedCandidate,
      confidence: aiResult.confidence,
      reason: aiResult.reason,
      candidates: candidateRecords,
    };
  }

  if (matchedCandidate && aiResult.confidence >= DUPLICATE_THRESHOLDS.humanReview) {
    return {
      hasValidCoords: true,
      coordinates: coords,
      decision: 'needs_review',
      masterComplaint: matchedCandidate,
      confidence: aiResult.confidence,
      reason: aiResult.reason,
      candidates: candidateRecords,
    };
  }

  return {
    hasValidCoords: true,
    coordinates: coords,
    decision: 'unique',
    masterComplaint: null,
    confidence: aiResult.confidence,
    reason: aiResult.reason,
    candidates: candidateRecords,
  };
}

/**
 * Atomically merges a report payload into a master complaint using conditional
 * MongoDB update ($ne on mergedReports.reportId + $push + $inc) to prevent
 * lost updates or duplicate merges under concurrent requests.
 */
export async function mergeReportIntoMaster({
  masterComplaintId,
  reportId,
  incomingReport,
  confidence = 1,
  reason = 'Duplicate report merged into master case',
  actorType = 'system',
  actorId = '',
  actorName = 'Duplicate Engine',
}) {
  const reportEntry = {
    reportId,
    channel: incomingReport.channel || 'web',
    channelRef: incomingReport.channelRef || '',
    reporterName: incomingReport.name || '',
    reporterPhone: incomingReport.phone || '',
    reporterEmail: incomingReport.email || '',
    title: incomingReport.title || '',
    description: incomingReport.description || '',
    photos: Array.isArray(incomingReport.photos) ? incomingReport.photos : [],
    lat: incomingReport.lat ? String(incomingReport.lat) : '',
    lng: incomingReport.lng ? String(incomingReport.lng) : '',
    receivedAt: incomingReport.date ? new Date(incomingReport.date) : new Date(),
  };

  const updateNote = `Duplicate report ${reportId} (${reportEntry.channel}) merged (${Math.round(
    confidence * 100
  )}% match).`;

  const updatedMaster = await Complaint.findOneAndUpdate(
    {
      id: masterComplaintId,
      isDuplicate: false,
      'mergedReports.reportId': { $ne: reportId },
    },
    {
      $push: {
        mergedReports: reportEntry,
        updates: {
          status: 'Merged',
          time: new Date(),
          note: updateNote,
          done: true,
        },
      },
      $inc: { mergedCount: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updatedMaster) {
    const existingMaster = await Complaint.findOne({ id: masterComplaintId, isDuplicate: false });
    if (!existingMaster) {
      throw new Error(`Master complaint ${masterComplaintId} not found or is itself a duplicate.`);
    }
    // Report was already merged (idempotent return)
    return { master: existingMaster, alreadyMerged: true };
  }

  await ComplaintHistory.create({
    complaintId: updatedMaster.id,
    action: 'merged',
    previousStatus: updatedMaster.status,
    newStatus: updatedMaster.status,
    actorType,
    actorId,
    actorName,
    note: `${reason}. Preserved report ${reportId}. Total consolidated reports: ${updatedMaster.mergedCount}.`,
    metadata: { reportId, confidence, channel: reportEntry.channel },
  });

  return { master: updatedMaster, alreadyMerged: false };
}
