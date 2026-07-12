import { Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/db';
import { JobCreateSchema } from '../dto';
import { AuthRequest } from '../middleware/auth';
import { getNextCronRunDate, isValidCronExpression } from '../services/cron.service';

export async function enqueueJob(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const parsed = JobCreateSchema.parse(req.body);

  // Verify access to the queue
  const queue = await db.get(
    `SELECT q.id, q.retry_policy_id, rp.max_retries 
     FROM queues q
     LEFT JOIN retry_policies rp ON q.retry_policy_id = rp.id
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE q.id = ? AND om.user_id = ?`,
    [parsed.queueId, req.user.id]
  );

  if (!queue) {
    return res.status(404).json({ error: 'Queue not found or access denied' });
  }

  const jobId = uuidv4();
  const now = new Date();
  let runAt = now;
  let status = 'queued';

  // Determine run_at based on parameters
  if (parsed.cronExpression) {
    if (!isValidCronExpression(parsed.cronExpression)) {
      return res.status(400).json({ error: 'Invalid cron expression format' });
    }
    runAt = getNextCronRunDate(parsed.cronExpression);
    status = 'scheduled';
  } else if (parsed.delayMs) {
    runAt = new Date(now.getTime() + parsed.delayMs);
    status = 'scheduled';
  } else if (parsed.runAt) {
    const runAtDate = new Date(parsed.runAt);
    if (runAtDate > now) {
      runAt = runAtDate;
      status = 'scheduled';
    }
  }

  const maxRetries = queue.max_retries ?? 3;
  const retryPolicyId = queue.retry_policy_id || null;
  const payloadStr = JSON.stringify(parsed.payload);

  await db.transaction(async (tx) => {
    // Insert Job
    await tx.run(
      `INSERT INTO jobs (id, queue_id, name, payload, status, priority, run_at, retry_count, max_retries, retry_policy_id, cron_expression, batch_id) 
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        jobId,
        parsed.queueId,
        parsed.name,
        payloadStr,
        status,
        parsed.priority ?? 1,
        runAt.toISOString(),
        maxRetries,
        retryPolicyId,
        parsed.cronExpression || null,
        parsed.batchId || null,
      ]
    );

    // Write log entry
    await tx.run(
      'INSERT INTO job_logs (id, job_id, log_level, message) VALUES (?, ?, ?, ?)',
      [uuidv4(), jobId, 'INFO', `Job enqueued with status: ${status}. Run scheduled for: ${runAt.toISOString()}`]
    );
  });

  const job = await db.get('SELECT * FROM jobs WHERE id = ?', [jobId]);
  return res.status(201).json(job);
}

export async function listJobs(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { queueId, status, search, limit = '20', offset = '0' } = req.query;

  const parsedLimit = parseInt(limit as string, 10);
  const parsedOffset = parseInt(offset as string, 10);

  let query = `
    SELECT j.*, q.name as queue_name 
    FROM jobs j
    JOIN queues q ON j.queue_id = q.id
    JOIN projects p ON q.project_id = p.id
    JOIN organization_members om ON p.organization_id = om.organization_id
    WHERE om.user_id = ?
  `;
  const params: any[] = [req.user.id];

  if (queueId) {
    query += ' AND j.queue_id = ?';
    params.push(queueId);
  }

  if (status) {
    query += ' AND j.status = ?';
    params.push(status);
  }

  if (search) {
    query += ' AND (j.name LIKE ? OR j.payload LIKE ?)';
    params.push(`%${search}%`, `%${search}%`);
  }

  // Count total for pagination
  const countQuery = `SELECT COUNT(*) as count FROM (${query})`;
  const totalCount = await db.get(countQuery, params);

  // Add order and pagination
  query += ' ORDER BY j.created_at DESC LIMIT ? OFFSET ?';
  params.push(parsedLimit, parsedOffset);

  const jobs = await db.all(query, params);
  
  return res.status(200).json({
    jobs,
    pagination: {
      total: totalCount?.count || 0,
      limit: parsedLimit,
      offset: parsedOffset,
    },
  });
}

export async function getJobDetails(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const job = await db.get(
    `SELECT j.*, q.name as queue_name, q.project_id
     FROM jobs j
     JOIN queues q ON j.queue_id = q.id
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE j.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!job) {
    return res.status(404).json({ error: 'Job not found or access denied' });
  }

  // Fetch executions
  const executions = await db.all(
    'SELECT * FROM job_executions WHERE job_id = ? ORDER BY started_at DESC',
    [id]
  );

  // Fetch logs
  const logs = await db.all(
    'SELECT * FROM job_logs WHERE job_id = ? ORDER BY timestamp ASC',
    [id]
  );

  // Check if in DLQ
  const dlq = await db.get('SELECT * FROM dead_letter_queue WHERE job_id = ?', [id]);

  return res.status(200).json({
    job,
    executions,
    logs,
    dlq: dlq || null,
  });
}

export async function cancelJob(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const job = await db.get(
    `SELECT j.id, j.status FROM jobs j
     JOIN queues q ON j.queue_id = q.id
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE j.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!job) {
    return res.status(404).json({ error: 'Job not found or access denied' });
  }

  if (job.status !== 'queued' && job.status !== 'scheduled') {
    return res.status(400).json({ error: `Cannot cancel a job in '${job.status}' status` });
  }

  await db.transaction(async (tx) => {
    await tx.run("UPDATE jobs SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
    await tx.run(
      'INSERT INTO job_logs (id, job_id, log_level, message) VALUES (?, ?, ?, ?)',
      [uuidv4(), id, 'WARN', 'Job manually cancelled by user']
    );
  });

  return res.status(200).json({ message: 'Job cancelled successfully' });
}

export async function retryJob(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const { id } = req.params;

  const job = await db.get(
    `SELECT j.* FROM jobs j
     JOIN queues q ON j.queue_id = q.id
     JOIN projects p ON q.project_id = p.id
     JOIN organization_members om ON p.organization_id = om.organization_id
     WHERE j.id = ? AND om.user_id = ?`,
    [id, req.user.id]
  );

  if (!job) {
    return res.status(404).json({ error: 'Job not found or access denied' });
  }

  if (job.status !== 'failed') {
    return res.status(400).json({ error: 'Only failed jobs can be manually retried' });
  }

  await db.transaction(async (tx) => {
    // Reset status to queued, run_at to now, reset retry count to 0 so it has a full quota again
    await tx.run(
      `UPDATE jobs 
       SET status = 'queued', retry_count = 0, run_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP 
       WHERE id = ?`,
      [id]
    );

    // Delete from Dead Letter Queue if exists
    await tx.run('DELETE FROM dead_letter_queue WHERE job_id = ?', [id]);

    // Log the manual retry
    await tx.run(
      'INSERT INTO job_logs (id, job_id, log_level, message) VALUES (?, ?, ?, ?)',
      [uuidv4(), id, 'INFO', 'Job manually queued for retry by user. Dead Letter Queue record cleared (if present).']
    );
  });

  return res.status(200).json({ message: 'Job retry initiated' });
}
