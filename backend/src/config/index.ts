import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

export const config = {
  PORT: process.env.PORT ? parseInt(process.env.PORT, 10) : 5000,
  JWT_SECRET: process.env.JWT_SECRET || 'super-secret-key-for-job-scheduler-123!',
  DATABASE_PATH: process.env.DATABASE_PATH || path.join(__dirname, '../../../scheduler.db'),
  WORKER_POLL_INTERVAL_MS: process.env.WORKER_POLL_INTERVAL_MS ? parseInt(process.env.WORKER_POLL_INTERVAL_MS, 10) : 1000,
  WORKER_HEARTBEAT_INTERVAL_MS: process.env.WORKER_HEARTBEAT_INTERVAL_MS ? parseInt(process.env.WORKER_HEARTBEAT_INTERVAL_MS, 10) : 5000,
  WORKER_MAX_CONCURRENT_JOBS: process.env.WORKER_MAX_CONCURRENT_JOBS ? parseInt(process.env.WORKER_MAX_CONCURRENT_JOBS, 10) : 10,
};
