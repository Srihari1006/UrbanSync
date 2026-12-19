import mongoose from 'mongoose';
import { env } from './config/env.js';

export async function connectDB(uri = env.mongoUri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  await mongoose.connect(uri);
  console.log('MongoDB connected');
  return mongoose.connection;
}
