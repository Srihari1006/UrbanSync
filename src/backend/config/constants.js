import {
  CONTROLLED_CATEGORIES,
  CONTROLLED_DEPARTMENTS,
  CATEGORY_TO_DEPARTMENT,
} from '../services/geminiService.js';

export { CONTROLLED_CATEGORIES, CONTROLLED_DEPARTMENTS, CATEGORY_TO_DEPARTMENT };

export const LEGACY_TO_CONTROLLED_CATEGORY = {
  '🚧 Roads': 'Road Damage',
  '💧 Water Supply': 'Water Leakage',
  '🗑️ Sanitation': 'Garbage & Sanitation',
  '💡 Electricity': 'Streetlight & Electrical',
  '🌳 Parks': 'Parks & Horticulture',
  '🐀 Pest Control': 'Pest Control',
  '🚦 Traffic': 'Traffic & Signals',
  '🏗️ Construction': 'Illegal Construction',
  '📶 Other': 'Other',
};

export const COMPLAINT_STATUSES = [
  'Pending',
  'Pending Review',
  'In Progress',
  'Resolved',
  'Rejected',
  'Reopened',
];

export const ALLOWED_STATUS_TRANSITIONS = {
  Pending: ['Pending Review', 'In Progress', 'Resolved', 'Rejected'],
  'Pending Review': ['Pending', 'In Progress', 'Resolved', 'Rejected'],
  'In Progress': ['Resolved', 'Rejected', 'Pending'],
  Resolved: ['Reopened'],
  Reopened: ['In Progress', 'Resolved', 'Rejected'],
  Rejected: ['Reopened'],
};

export const PRIORITY_LEVELS = ['low', 'medium', 'high'];

export const CHANNELS = ['web', 'phone', 'letter', 'social_media'];

export const DEFAULT_SLA_HOURS = {
  high: Number(process.env.SLA_HOURS_HIGH) || 24,
  medium: Number(process.env.SLA_HOURS_MEDIUM) || 72,
  low: Number(process.env.SLA_HOURS_LOW) || 120,
};

export const DUPLICATE_THRESHOLDS = {
  radiusMeters: Number(process.env.DUPLICATE_RADIUS_METERS) || 250,
  autoMerge: Number(process.env.DUPLICATE_AUTO_MERGE_THRESHOLD) || 0.85,
  humanReview: Number(process.env.DUPLICATE_REVIEW_THRESHOLD) || 0.60,
  maxCandidates: 10,
};

export const DEPARTMENT_SEED_DATA = [
  {
    code: 'ROADS',
    name: 'Roads & Infrastructure Dept',
    categories: ['Road Damage', '🚧 Roads'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Ramesh Kumar', phone: '+91 9111222333', email: 'ramesh.roads@urbansync.gov' },
      { name: 'Suresh Verma', phone: '+91 9444555666', email: 'suresh.roads@urbansync.gov' },
      { name: 'Prakash Reddy', phone: '+91 9777888999', email: 'prakash.roads@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9111222333',
  },
  {
    code: 'WATER',
    name: 'Water Supply & Sewerage Board',
    categories: ['Water Leakage', '💧 Water Supply'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Anil Sharma', phone: '+91 9222333444', email: 'anil.water@urbansync.gov' },
      { name: 'Vijay Patel', phone: '+91 9555666777', email: 'vijay.water@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9222333444',
  },
  {
    code: 'SANITATION',
    name: 'Sanitation & Waste Management Dept',
    categories: ['Garbage & Sanitation', '🗑️ Sanitation'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Govind Singh', phone: '+91 9333444555', email: 'govind.sanitation@urbansync.gov' },
      { name: 'Raju Nair', phone: '+91 9666777888', email: 'raju.sanitation@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9333444555',
  },
  {
    code: 'ELECTRICAL',
    name: 'GHMC Electrical Wing',
    categories: ['Streetlight & Electrical', '💡 Electricity'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Suresh Babu', phone: '+91 9222333445', email: 'suresh.electrical@urbansync.gov' },
      { name: 'Kiran Kumar', phone: '+91 9555666778', email: 'kiran.electrical@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9222333445',
  },
  {
    code: 'PARKS',
    name: 'Parks & Horticulture Dept',
    categories: ['Parks & Horticulture', '🌳 Parks'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Mohan Das', phone: '+91 9111222334', email: 'mohan.parks@urbansync.gov' },
      { name: 'Lakshmi Rao', phone: '+91 9444555667', email: 'lakshmi.parks@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9111222334',
  },
  {
    code: 'PEST',
    name: 'Public Health & Pest Control Dept',
    categories: ['Pest Control', '🐀 Pest Control'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Sanjay Gupta', phone: '+91 9333444556', email: 'sanjay.pest@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9333444556',
  },
  {
    code: 'TRAFFIC',
    name: 'Traffic Police & Transport Dept',
    categories: ['Traffic & Signals', '🚦 Traffic'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Inspector Rao', phone: '+91 9777888000', email: 'rao.traffic@urbansync.gov' },
      { name: 'SI Reddy', phone: '+91 9888999111', email: 'reddy.traffic@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9777888000',
  },
  {
    code: 'CONSTRUCTION',
    name: 'Town Planning & Enforcement Dept',
    categories: ['Illegal Construction', '🏗️ Construction'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Prasad Kumar', phone: '+91 9666777889', email: 'prasad.planning@urbansync.gov' },
      { name: 'Arjun Singh', phone: '+91 9555666779', email: 'arjun.planning@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9666777889',
  },
  {
    code: 'GENERAL',
    name: 'General Public Services Dept',
    categories: ['Other', '📶 Other'],
    defaultSlaHours: { high: 24, medium: 72, low: 120 },
    officers: [
      { name: 'Venkat Rao', phone: '+91 9999000111', email: 'venkat.general@urbansync.gov' },
    ],
    escalationContactPhone: '+91 9999000111',
  },
];
