import express from 'express';
import cors from 'cors';
import { pathToFileURL } from 'url';
import { connectDB } from './db.js';
import { env } from './config/env.js';
import { seedDefaults } from './utils/seed.js';
import { startSlaScheduler } from './services/slaService.js';
import complaintRoutes from './routes/complaints.js';
import otpRoutes from './routes/otp.js';
import aiRoutes from './routes/ai.js';
import notifyRoutes from './routes/notify.js';
import authRoutes from './routes/auth.js';
import departmentRoutes from './routes/departments.js';
import escalationRoutes from './routes/escalations.js';

const app = express();

app.use(cors({ origin: env.frontendUrl }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

app.use('/auth', authRoutes);
app.use('/departments', departmentRoutes);
app.use('/escalations', escalationRoutes);
app.use('/complaints', complaintRoutes);
app.use('/otp', otpRoutes);
app.use('/ai', aiRoutes);
app.use('/notify', notifyRoutes);

app.get('/', (req, res) => {
  res.send('CivicPulse / Urban Sync API is running 🚀');
});

export async function startServer() {
  await connectDB();
  await seedDefaults();

  // Run initial SLA sweep on startup + repeat every 15 minutes
  const scheduler = startSlaScheduler({ intervalMs: env.escalationIntervalMs });

  const server = app.listen(env.port, () => {
    console.log(`Server running on port ${env.port}`);
  });
  return { app, server, timer: scheduler.timer, scheduler };
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
