import mongoose from 'mongoose';

const departmentSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, unique: true, trim: true },
    categories: [{ type: String }],
    defaultSlaHours: {
      high: { type: Number, default: 24 },
      medium: { type: Number, default: 72 },
      low: { type: Number, default: 120 },
    },
    officers: [
      {
        name: { type: String, required: true },
        phone: { type: String, required: true },
        email: { type: String, default: '' },
      },
    ],
    escalationContactPhone: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model('Department', departmentSchema);
