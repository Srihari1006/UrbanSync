import mongoose from 'mongoose';
import { CHANNELS, COMPLAINT_STATUSES, PRIORITY_LEVELS } from '../config/constants.js';

const complaintSchema = new mongoose.Schema(
  {
    // Existing CivicPulse fields (preserved for backward compatibility)
    id: { type: String, unique: true, required: true, index: true },
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    title: { type: String, required: true, trim: true },
    category: { type: String, default: 'Other', index: true },
    department: { type: String, default: 'General Public Services Dept', index: true },
    area: { type: String, default: '' },
    landmark: { type: String, default: '' },
    description: { type: String, required: true },
    priority: { type: String, enum: PRIORITY_LEVELS, default: 'medium', index: true },
    status: { type: String, enum: COMPLAINT_STATUSES, default: 'Pending', index: true },
    officer: { type: String, default: '' },
    officerPhone: { type: String, default: '' },
    lat: { type: String, default: '' },
    lng: { type: String, default: '' },
    photos: [{ type: String }],
    date: { type: Date, default: Date.now, index: true },
    resolvedDate: { type: Date, default: null },
    updates: [
      {
        status: String,
        time: Date,
        note: String,
        done: Boolean,
        active: Boolean,
        rejected: Boolean,
      },
    ],

    // Urban Sync extensions
    channel: {
      type: String,
      enum: CHANNELS,
      default: 'web',
      index: true,
    },
    channelRef: { type: String, default: '' },
    location: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
      },
    },

    // Duplicate & Merge fields
    isDuplicate: { type: Boolean, default: false, index: true },
    masterComplaintId: { type: String, default: null, index: true },
    duplicateStatus: {
      type: String,
      enum: ['unique', 'auto_merged', 'needs_review', 'confirmed_duplicate', 'dismissed'],
      default: 'unique',
      index: true,
    },
    duplicateConfidence: { type: Number, default: 0 },
    duplicateCandidates: [
      {
        complaintId: String,
        confidence: Number,
        distanceM: Number,
        reason: String,
      },
    ],
    mergedCount: { type: Number, default: 1 },
    mergedReports: [
      {
        reportId: String,
        channel: String,
        channelRef: String,
        reporterName: String,
        reporterPhone: String,
        reporterEmail: String,
        title: String,
        description: String,
        photos: [String],
        lat: String,
        lng: String,
        receivedAt: Date,
      },
    ],

    // AI Classification metadata
    aiAnalysis: {
      category: String,
      department: String,
      priority: String,
      severity: String,
      keywords: [String],
      extractedLocation: String,
      summary: String,
      recommendedAction: String,
      confidence: Number,
      source: String,
    },

    // SLA & Escalation
    slaHours: { type: Number, default: 72 },
    slaDeadline: { type: Date, default: null, index: true },
    escalated: { type: Boolean, default: false, index: true },
    escalationLevel: { type: Number, default: 0 }, // 0=none, 1=Department, 2=Admin, 3=Commissioner
    escalatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Sparse 2dsphere index so complaints without valid coordinates do not fail or collide at [0,0]
complaintSchema.index({ location: '2dsphere' }, { sparse: true });
complaintSchema.index({ 'mergedReports.reportId': 1 });

export default mongoose.model('Complaint', complaintSchema);
