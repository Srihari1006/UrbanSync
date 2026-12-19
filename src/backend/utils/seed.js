import bcrypt from 'bcryptjs';
import Department from '../models/Department.js';
import User from '../models/User.js';
import Counter from '../models/Counter.js';
import { DEPARTMENT_SEED_DATA } from '../config/constants.js';

export async function seedDefaults() {
  const year = new Date().getFullYear();
  await Counter.findOneAndUpdate(
    { _id: `complaint_${year}` },
    { $setOnInsert: { seq: 1000 } },
    { upsert: true, returnDocument: 'after' }
  );

  for (const dept of DEPARTMENT_SEED_DATA) {
    await Department.findOneAndUpdate({ name: dept.name }, dept, { upsert: true, new: true });
  }

  const adminEmail = 'admin@urbansync.gov';
  const existingAdmin = await User.findOne({ email: adminEmail });
  if (!existingAdmin) {
    await User.create({
      name: 'Municipal Admin',
      email: adminEmail,
      phone: '+91 9000000001',
      passwordHash: await bcrypt.hash('Admin@123', 10),
      role: 'admin',
      department: '',
    });
  }

  // Seed one department officer account per department for RBAC testing
  for (const dept of DEPARTMENT_SEED_DATA) {
    const email = `${dept.code.toLowerCase()}@urbansync.gov`;
    const exists = await User.findOne({ email });
    if (!exists) {
      await User.create({
        name: `${dept.name} Officer`,
        email,
        phone: dept.escalationContactPhone || '',
        passwordHash: await bcrypt.hash('Dept@123', 10),
        role: 'department',
        department: dept.name,
      });
    }
  }
}
