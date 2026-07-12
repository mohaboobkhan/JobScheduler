import { z } from 'zod';

export const RegisterSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters long'),
  name: z.string().min(2, 'Name must be at least 2 characters long'),
});

export const LoginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const ProjectCreateSchema = z.object({
  name: z.string().min(1, 'Project name is required'),
});

export const QueueCreateSchema = z.object({
  name: z.string().min(1, 'Queue name is required').regex(/^[a-zA-Z0-9-_]+$/, 'Queue name can only contain letters, numbers, hyphens, and underscores'),
  priority: z.number().int().min(1).max(100).default(1),
  concurrencyLimit: z.number().int().min(1).max(100).default(5),
  retryPolicyId: z.string().uuid().nullable().optional(),
});

export const RetryPolicyCreateSchema = z.object({
  name: z.string().min(1, 'Policy name is required'),
  strategy: z.enum(['fixed', 'linear', 'exponential']),
  maxRetries: z.number().int().min(0).max(50).default(3),
  baseDelayMs: z.number().int().min(0).default(1000),
  maxDelayMs: z.number().int().min(0).default(60000),
});

export const JobCreateSchema = z.object({
  queueId: z.string().uuid('Invalid Queue ID'),
  name: z.string().min(1, 'Job name is required'),
  payload: z.record(z.any()), // JSON payload
  priority: z.number().int().min(1).max(100).optional(),
  runAt: z.string().datetime({ message: 'Invalid ISO datetime string' }).optional(),
  delayMs: z.number().int().min(0).optional(), // Alternative to specify a delay in ms
  cronExpression: z.string().min(5).optional(), // For recurring cron jobs
  batchId: z.string().optional(),
});
