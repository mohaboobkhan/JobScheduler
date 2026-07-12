import { Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/db';
import { QueueCreateSchema, RetryPolicyCreateSchema } from '../dto';
import { AuthRequest } from '../middleware/auth';

export async function listQueues(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { projectId } = req.query;

  if (!projectId) {
    return res.status(400).json({ error: 'projectId is required' });
  }

  // Verify project belongs to user's org
  const project = await db.get(
    `SELECT p.id FROM projects p 
     JOIN organization_members om ON p.organization_id = om.organization_id 
     WHERE p.id = ? AND om.user_id = ?`,
    [projectId, req.user.id]
  );

  if (!project) {
    return res.status(403).json({ error: 'Access denied or project not found' });
  }

  const queues = await db.all(
    `SELECT q.*, rp.name as retry_policy_name 
     FROM queues q 
     LEFT JOIN retry_policies rp ON q.retry_policy_id = rp.id
     WHERE q.project_id = ?`,
    [projectId]
  );

  return res.status(200).json(queues);
}

export async function createQueue(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { projectId } = req.query;

  if (!projectId) {
    return res.status(400).json({ error: 'projectId is required as a query parameter' });
  }

  const parsed = QueueCreateSchema.parse(req.body);

  // Verify access
  const project = await db.get(
    `SELECT p.id FROM projects p 
     JOIN organization_members om ON p.organization_id = om.organization_id 
     WHERE p.id = ? AND om.user_id = ?`,
    [projectId, req.user.id]
  );

  if (!project) {
    return res.status(403).json({ error: 'Access denied or project not found' });
  }

  // Check unique queue name in project
  const existing = await db.get('SELECT id FROM queues WHERE project_id = ? AND name = ?', [
    projectId,
    parsed.name,
  ]);

  if (existing) {
    return res.status(400).json({ error: 'Queue name already exists in this project' });
  }

  const queueId = uuidv4();
  await db.run(
    `INSERT INTO queues (id, project_id, name, priority, concurrency_limit, retry_policy_id, is_paused) 
     VALUES (?, ?, ?, ?, ?, ?, 0)`,
    [
      queueId,
      projectId,
      parsed.name,
      parsed.priority,
      parsed.concurrencyLimit,
      parsed.retryPolicyId || null,
    ]
  );

  const newQueue = await db.get('SELECT * FROM queues WHERE id = ?', [queueId]);
  return res.status(201).json(newQueue);
}

export async function pauseQueue(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const queue = await db.get(
    `SELECT q.id FROM queues q
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE q.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!queue) {
    return res.status(404).json({ error: 'Queue not found or access denied' });
  }

  await db.run('UPDATE queues SET is_paused = 1 WHERE id = ?', [id]);
  return res.status(200).json({ message: 'Queue paused successfully' });
}

export async function resumeQueue(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const queue = await db.get(
    `SELECT q.id FROM queues q
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE q.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!queue) {
    return res.status(404).json({ error: 'Queue not found or access denied' });
  }

  await db.run('UPDATE queues SET is_paused = 0 WHERE id = ?', [id]);
  return res.status(200).json({ message: 'Queue resumed successfully' });
}

export async function getQueueStats(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const queue = await db.get(
    `SELECT q.id, q.name FROM queues q
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE q.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!queue) {
    return res.status(404).json({ error: 'Queue not found or access denied' });
  }

  // Count jobs by status
  const counts = await db.all(
    `SELECT status, COUNT(*) as count FROM jobs WHERE queue_id = ? GROUP BY status`,
    [id]
  );

  // Count DLQ entries
  const dlqCount = await db.get(
    `SELECT COUNT(*) as count FROM dead_letter_queue WHERE queue_id = ?`,
    [id]
  );

  const stats = {
    queued: 0,
    scheduled: 0,
    claimed: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    dlq: dlqCount?.count || 0,
  };

  counts.forEach((row: any) => {
    if (row.status in stats) {
      (stats as any)[row.status] = row.count;
    }
  });

  return res.status(200).json({ queueId: id, queueName: queue.name, stats });
}

export async function listRetryPolicies(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  const policies = await db.all('SELECT * FROM retry_policies ORDER BY created_at DESC');
  return res.status(200).json(policies);
}

export async function createRetryPolicy(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const parsed = RetryPolicyCreateSchema.parse(req.body);

  const policyId = uuidv4();
  await db.run(
    `INSERT INTO retry_policies (id, name, strategy, max_retries, base_delay_ms, max_delay_ms) 
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      policyId,
      parsed.name,
      parsed.strategy,
      parsed.maxRetries,
      parsed.baseDelayMs,
      parsed.maxDelayMs,
    ]
  );

  const newPolicy = await db.get('SELECT * FROM retry_policies WHERE id = ?', [policyId]);
  return res.status(201).json(newPolicy);
}
