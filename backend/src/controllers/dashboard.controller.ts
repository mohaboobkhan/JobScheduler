import { Response } from 'express';
import { db } from '../db/db';
import { AuthRequest } from '../middleware/auth';

export async function getDashboardStats(req: AuthRequest, res: Response): Promise<Response> {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

  // Get user's projects
  const projects = await db.all(
    `SELECT p.id FROM projects p 
     JOIN organization_members om ON p.organization_id = om.organization_id 
     WHERE om.user_id = ?`,
    [req.user.id]
  );

  const projectIds = projects.map(p => p.id);
  if (projectIds.length === 0) {
    return res.status(200).json({
      queuesCount: 0,
      workersCount: 0,
      activeWorkersCount: 0,
      jobs: { queued: 0, scheduled: 0, running: 0, completed: 0, failed: 0, cancelled: 0 },
      throughput: [],
      workers: []
    });
  }

  // Get all queues in these projects
  const queues = await db.all(
    `SELECT id, name FROM queues WHERE project_id IN (${projectIds.map(() => '?').join(',')})`,
    projectIds
  );

  const queueIds = queues.map(q => q.id);
  if (queueIds.length === 0) {
    // Return empty stats since there are no queues
    const workers = await db.all('SELECT * FROM workers ORDER BY last_heartbeat_at DESC');
    const activeWorkersCount = workers.filter(w => w.status === 'active' && new Date(w.last_heartbeat_at).getTime() > Date.now() - 30000).length;
    return res.status(200).json({
      queuesCount: 0,
      workersCount: workers.length,
      activeWorkersCount,
      jobs: { queued: 0, scheduled: 0, running: 0, completed: 0, failed: 0, cancelled: 0 },
      throughput: [],
      workers
    });
  }

  // Count jobs by status
  const jobCounts = await db.all(
    `SELECT status, COUNT(*) as count 
     FROM jobs 
     WHERE queue_id IN (${queueIds.map(() => '?').join(',')}) 
     GROUP BY status`,
    queueIds
  );

  const jobs = {
    queued: 0,
    scheduled: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };
  jobCounts.forEach((row: any) => {
    if (row.status in jobs) {
      (jobs as any)[row.status] = row.count;
    }
  });

  // Get active workers (heartbeat within last 30s)
  const workers = await db.all('SELECT * FROM workers ORDER BY last_heartbeat_at DESC');
  const activeWorkersCount = workers.filter(w => w.status === 'active' && new Date(w.last_heartbeat_at).getTime() > Date.now() - 30000).length;

  // Retrieve throughput (number of executions completed/failed in the last 6 hours, grouped by hour)
  const throughput = await db.all(
    `SELECT 
       strftime('%Y-%m-%dT%H:00:00Z', finished_at) as hour,
       status,
       COUNT(*) as count
     FROM job_executions
     WHERE finished_at >= datetime('now', '-6 hours')
       AND status IN ('completed', 'failed')
       AND job_id IN (SELECT id FROM jobs WHERE queue_id IN (${queueIds.map(() => '?').join(',')}))
     GROUP BY hour, status
     ORDER BY hour ASC`,
    [...queueIds]
  );

  return res.status(200).json({
    queuesCount: queueIds.length,
    workersCount: workers.length,
    activeWorkersCount,
    jobs,
    throughput,
    workers
  });
}
