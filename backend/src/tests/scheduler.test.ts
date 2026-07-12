import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import app from '../app';
import { db } from '../db/db';
import { runMigrations } from '../db/migrate';
import { Worker } from '../worker/worker';

describe('Job Scheduler System Tests', () => {
  let authToken: string;
  let testProjectId: string;
  let testQueueId: string;
  let testPolicyId: string;

  beforeAll(async () => {
    // Connect and run migrations on a clean DB
    process.env.DATABASE_PATH = ':memory:'; // Use in-memory SQLite for tests
    await db.connect();
    await runMigrations();
  });

  afterAll(async () => {
    await db.close();
  });

  describe('Authentication API', () => {
    const testUser = {
      email: `user-${uuidv4()}@test.com`,
      password: 'password123',
      name: 'Test Engineer',
    };

    it('should register a new user and auto-create default org/project', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send(testUser);

      expect(res.status).toBe(201);
      expect(res.body.message).toContain('registered successfully');

      // Verify DB contains user
      const user = await db.get('SELECT id, email, name FROM users WHERE email = ?', [testUser.email]);
      expect(user).toBeDefined();
      expect(user.name).toBe(testUser.name);
    });

    it('should authenticate user and return token with metadata', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: testUser.password,
        });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('token');
      expect(res.body.user.email).toBe(testUser.email);
      authToken = res.body.token;
    });

    it('should retrieve user profile details and projects list', async () => {
      const res = await request(app)
        .get('/api/auth/profile')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe(testUser.email);
      expect(res.body.projects.length).toBeGreaterThan(0);
      testProjectId = res.body.projects[0].id;
    });
  });

  describe('Project & Queue API', () => {
    it('should create a custom retry policy', async () => {
      const policyData = {
        name: 'Short Backoff Policy',
        strategy: 'linear',
        maxRetries: 2,
        baseDelayMs: 200,
        maxDelayMs: 1000,
      };

      const res = await request(app)
        .post('/api/retry-policies')
        .set('Authorization', `Bearer ${authToken}`)
        .send(policyData);

      expect(res.status).toBe(201);
      expect(res.body.name).toBe(policyData.name);
      expect(res.body.strategy).toBe(policyData.strategy);
      testPolicyId = res.body.id;
    });

    it('should create a custom queue in the project', async () => {
      const queueData = {
        name: 'test-queue',
        priority: 8,
        concurrencyLimit: 2,
        retryPolicyId: testPolicyId,
      };

      const res = await request(app)
        .post(`/api/queues?projectId=${testProjectId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(queueData);

      expect(res.status).toBe(201);
      expect(res.body.name).toBe(queueData.name);
      expect(res.body.priority).toBe(queueData.priority);
      testQueueId = res.body.id;
    });

    it('should list all queues in a project', async () => {
      const res = await request(app)
        .get(`/api/queues?projectId=${testProjectId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body.some((q: any) => q.id === testQueueId)).toBe(true);
    });

    it('should pause and resume queue execution', async () => {
      // Pause
      let res = await request(app)
        .post(`/api/queues/${testQueueId}/pause`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(res.status).toBe(200);

      let queueState = await db.get('SELECT is_paused FROM queues WHERE id = ?', [testQueueId]);
      expect(queueState.is_paused).toBe(1);

      // Resume
      res = await request(app)
        .post(`/api/queues/${testQueueId}/resume`)
        .set('Authorization', `Bearer ${authToken}`);
      expect(res.status).toBe(200);

      queueState = await db.get('SELECT is_paused FROM queues WHERE id = ?', [testQueueId]);
      expect(queueState.is_paused).toBe(0);
    });
  });

  describe('Job Lifecycle & Scheduler Engine', () => {
    it('should enqueue immediate jobs', async () => {
      const jobData = {
        queueId: testQueueId,
        name: 'calculate-fibonacci',
        payload: { n: 10 },
        priority: 5,
      };

      const res = await request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send(jobData);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('queued');
      expect(res.body.name).toBe(jobData.name);
    });

    it('should enqueue delayed jobs in scheduled state', async () => {
      const jobData = {
        queueId: testQueueId,
        name: 'send-email',
        payload: { to: 'bob@example.com' },
        delayMs: 5000,
      };

      const res = await request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send(jobData);

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('scheduled');
      const runAt = new Date(res.body.run_at).getTime();
      expect(runAt).toBeGreaterThan(Date.now() + 4000);
    });

    it('should claim jobs atomically with concurrency limit verification', async () => {
      // Clear existing jobs to do a clean test
      await db.run('DELETE FROM jobs');
      await db.run('DELETE FROM job_executions');

      // Create 3 jobs in queue (concurrency limit is 2)
      for (let i = 0; i < 3; i++) {
        await request(app)
          .post('/api/jobs')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            queueId: testQueueId,
            name: 'sync-data',
            payload: { durationMs: 50 },
            priority: 1,
          });
      }

      // Instantiate a test worker
      const worker = new Worker('test-claiming-worker');
      await db.run('INSERT INTO workers (id, name, status, last_heartbeat_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)', [worker.id, worker.name, 'active']);

      // Claim first job
      // @ts-ignore (accessing private method for testing purpose)
      const claim1 = await worker.claimJobAtomically();
      expect(claim1).not.toBeNull();
      expect(claim1.retry_count).toBe(1);

      // Claim second job
      // @ts-ignore
      const claim2 = await worker.claimJobAtomically();
      expect(claim2).not.toBeNull();
      
      // Third claim should be NULL because queue concurrency limit is 2 and both are running
      // @ts-ignore
      const claim3 = await worker.claimJobAtomically();
      expect(claim3).toBeNull();

      // Complete one execution
      await db.run("UPDATE jobs SET status = 'completed' WHERE id = ?", [claim1.id]);
      
      // Now a third job should be claimable
      // @ts-ignore
      const claim4 = await worker.claimJobAtomically();
      expect(claim4).not.toBeNull();
    });

    it('should retry failed jobs with backoff strategy and route to DLQ on max retries', async () => {
      await db.run('DELETE FROM jobs');
      await db.run('DELETE FROM dead_letter_queue');

      // Create retry policy (maxRetries: 2, strategy: linear, baseDelay: 200ms)
      const policyId = uuidv4();
      await db.run(
        `INSERT INTO retry_policies (id, name, strategy, max_retries, base_delay_ms, max_delay_ms) 
         VALUES (?, 'Retry test policy', 'linear', 2, 200, 1000)`,
        [policyId]
      );

      // Create queue with policy
      const queueId = uuidv4();
      await db.run(
        `INSERT INTO queues (id, project_id, name, priority, concurrency_limit, retry_policy_id) 
         VALUES (?, ?, 'retry-test-queue', 5, 5, ?)`,
        [queueId, testProjectId, policyId]
      );

      // Enqueue job that always fails
      const jobRes = await request(app)
        .post('/api/jobs')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          queueId: queueId,
          name: 'random-error',
          payload: { errorRate: 1.0, durationMs: 1 },
          priority: 5,
        });
      
      const jobId = jobRes.body.id;
      const worker = new Worker('retry-test-worker');
      await db.run('INSERT INTO workers (id, name, status, last_heartbeat_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)', [worker.id, worker.name, 'active']);

      // Attempt 1: Poll, Claim and execute
      // @ts-ignore
      const claim = await worker.claimJobAtomically();
      expect(claim).not.toBeNull();
      // @ts-ignore
      await worker.handleJobFailure(claim, 'Mocked failure #1', 10);

      // Status should be queued (linear retry rescheduled)
      let jobState = await db.get('SELECT status, retry_count, run_at FROM jobs WHERE id = ?', [jobId]);
      expect(jobState.status).toBe('queued');
      expect(jobState.retry_count).toBe(1);
      
      // Wait for retry run_at delay (200ms)
      await new Promise(resolve => setTimeout(resolve, 250));

      // Attempt 2: Claim & execute
      // @ts-ignore
      const claim2 = await worker.claimJobAtomically();
      expect(claim2).not.toBeNull();
      expect(claim2.retry_count).toBe(2);
      // @ts-ignore
      await worker.handleJobFailure(claim2, 'Mocked failure #2', 10);

      // Status should now be 'failed' because max_retries = 2 has been reached, and it should be in DLQ
      jobState = await db.get('SELECT status, retry_count FROM jobs WHERE id = ?', [jobId]);
      expect(jobState.status).toBe('failed');
      expect(jobState.retry_count).toBe(2);

      const dlqRecord = await db.get('SELECT * FROM dead_letter_queue WHERE job_id = ?', [jobId]);
      expect(dlqRecord).toBeDefined();
      expect(dlqRecord.error_message).toBe('Mocked failure #2');
    });
  });
});
