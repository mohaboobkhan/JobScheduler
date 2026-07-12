import express from 'express';
import cors from 'cors';
import { authenticateToken } from './middleware/auth';
import { errorHandler } from './middleware/error';
import { register, login, getProfile } from './controllers/auth.controller';
import { createProject, listProjects } from './controllers/project.controller';
import {
  createQueue,
  listQueues,
  pauseQueue,
  resumeQueue,
  getQueueStats,
  createRetryPolicy,
  listRetryPolicies,
} from './controllers/queue.controller';
import {
  enqueueJob,
  listJobs,
  getJobDetails,
  cancelJob,
  retryJob,
} from './controllers/job.controller';
import { getDashboardStats } from './controllers/dashboard.controller';

const app = express();

// Middlewares
app.use(cors());
app.use(express.json());

// Request logger middleware
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Authentication Routes
app.post('/api/auth/register', (req, res, next) => register(req, res).catch(next));
app.post('/api/auth/login', (req, res, next) => login(req, res).catch(next));
app.get('/api/auth/profile', authenticateToken, (req, res, next) => getProfile(req, res).catch(next));

// Project Routes
app.get('/api/projects', authenticateToken, (req, res, next) => listProjects(req, res).catch(next));
app.post('/api/projects', authenticateToken, (req, res, next) => createProject(req, res).catch(next));

// Queue Routes
app.get('/api/queues', authenticateToken, (req, res, next) => listQueues(req, res).catch(next));
app.post('/api/queues', authenticateToken, (req, res, next) => createQueue(req, res).catch(next));
app.post('/api/queues/:id/pause', authenticateToken, (req, res, next) => pauseQueue(req, res).catch(next));
app.post('/api/queues/:id/resume', authenticateToken, (req, res, next) => resumeQueue(req, res).catch(next));
app.get('/api/queues/:id/stats', authenticateToken, (req, res, next) => getQueueStats(req, res).catch(next));

// Retry Policy Routes
app.get('/api/retry-policies', authenticateToken, (req, res, next) => listRetryPolicies(req, res).catch(next));
app.post('/api/retry-policies', authenticateToken, (req, res, next) => createRetryPolicy(req, res).catch(next));

// Job Routes
app.post('/api/jobs', authenticateToken, (req, res, next) => enqueueJob(req, res).catch(next));
app.get('/api/jobs', authenticateToken, (req, res, next) => listJobs(req, res).catch(next));
app.get('/api/jobs/:id', authenticateToken, (req, res, next) => getJobDetails(req, res).catch(next));
app.post('/api/jobs/:id/cancel', authenticateToken, (req, res, next) => cancelJob(req, res).catch(next));
app.post('/api/jobs/:id/retry', authenticateToken, (req, res, next) => retryJob(req, res).catch(next));

// Dashboard Routes
app.get('/api/dashboard/metrics', authenticateToken, (req, res, next) => getDashboardStats(req, res).catch(next));

// Global Error Handler
app.use(errorHandler);

export default app;
