import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/db';
import { config } from '../config';
import { getNextCronRunDate } from '../services/cron.service';

interface ActiveJob {
  id: string;
  name: string;
  queueId: string;
  startedAt: Date;
  promise: Promise<void>;
  cancel?: () => void;
}

export class Worker {
  public readonly id: string;
  public readonly name: string;
  private isRunning: boolean = false;
  private activeJobs: Map<string, ActiveJob> = new Map();
  private pollTimeout: NodeJS.Timeout | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor(name?: string) {
    this.id = uuidv4();
    this.name = name || `worker-${os.hostname()}-${process.pid}-${this.id.substring(0, 4)}`;
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    console.log(`Starting worker: ${this.name} (${this.id})...`);

    // 1. Connect to DB if not connected
    await db.connect();

    // 2. Register worker in DB
    await db.run(
      'INSERT INTO workers (id, name, status, last_heartbeat_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)',
      [this.id, this.name, 'active']
    );

    // 3. Start Heartbeats
    this.startHeartbeat();

    // 4. Start Polling
    this.poll();

    console.log(`Worker ${this.name} is running and polling for jobs.`);
  }

  private startHeartbeat(): void {
    const sendHeartbeat = async () => {
      try {
        const memory = process.memoryUsage();
        const load = os.loadavg();
        const metrics = {
          cpuLoad1m: load[0],
          cpuLoad5m: load[1],
          memoryUsageHeapUsedMB: Math.round(memory.heapUsed / 1024 / 1024),
          memoryUsageRssMB: Math.round(memory.rss / 1024 / 1024),
          activeJobsCount: this.activeJobs.size,
        };

        // Update heartbeat
        await db.run(
          'UPDATE workers SET last_heartbeat_at = CURRENT_TIMESTAMP, status = ? WHERE id = ?',
          ['active', this.id]
        );

        // Record heartbeat history
        await db.run(
          'INSERT INTO worker_heartbeats (id, worker_id, timestamp, metrics) VALUES (?, ?, CURRENT_TIMESTAMP, ?)',
          [uuidv4(), this.id, JSON.stringify(metrics)]
        );
      } catch (error) {
        console.error(`Error sending worker heartbeat for ${this.name}:`, error);
      }
    };

    // Run immediately and then on interval
    sendHeartbeat();
    this.heartbeatInterval = setInterval(sendHeartbeat, config.WORKER_HEARTBEAT_INTERVAL_MS);
  }

  private async poll(): Promise<void> {
    if (!this.isRunning) return;

    // Concurrency limit check
    if (this.activeJobs.size >= config.WORKER_MAX_CONCURRENT_JOBS) {
      this.pollTimeout = setTimeout(() => this.poll(), config.WORKER_POLL_INTERVAL_MS);
      return;
    }

    try {
      const job = await this.claimJobAtomically();
      if (job) {
        console.log(`[Worker ${this.name}] Claimed job: ${job.name} (ID: ${job.id})`);
        this.runJob(job);
      }
    } catch (error) {
      console.error(`[Worker ${this.name}] Polling or claiming failed:`, error);
    }

    // Schedule next poll
    this.pollTimeout = setTimeout(() => this.poll(), config.WORKER_POLL_INTERVAL_MS);
  }

  /**
   * Atomic claim of the next eligible job inside a BEGIN IMMEDIATE transaction.
   * Ensures that no two workers can claim the same job, and respects queue concurrency limits.
   */
  private async claimJobAtomically(): Promise<any | null> {
    return await db.transaction(async (tx) => {
      // 1. Find the next eligible job.
      // - Must be 'queued'
      // - Must be scheduled to run now or in the past (run_at <= CURRENT_TIMESTAMP)
      // - Queue must NOT be paused
      // - Queue must be below its concurrency limit
      const eligibleJob = await tx.get(
        `SELECT j.*, q.concurrency_limit, q.is_paused, rp.strategy, rp.base_delay_ms, rp.max_delay_ms
         FROM jobs j
         JOIN queues q ON j.queue_id = q.id
         LEFT JOIN retry_policies rp ON j.retry_policy_id = rp.id
         WHERE j.status = 'queued'
           AND q.is_paused = 0
           AND datetime(j.run_at) <= datetime('now')
           -- Concurrency check: count how many jobs in this queue are currently status = 'running'
           AND (
             SELECT COUNT(*) 
             FROM jobs 
             WHERE queue_id = j.queue_id AND status = 'running'
           ) < q.concurrency_limit
         ORDER BY q.priority DESC, j.priority DESC, j.run_at ASC
         LIMIT 1`
      );

      if (!eligibleJob) {
        return null;
      }

      // 2. Claim the job (update status to 'running' and increment retry count)
      const executionId = uuidv4();
      const newRetryCount = eligibleJob.retry_count + 1;

      await tx.run(
        `UPDATE jobs 
         SET status = 'running', retry_count = ?, updated_at = CURRENT_TIMESTAMP 
         WHERE id = ?`,
        [newRetryCount, eligibleJob.id]
      );

      // 3. Create execution entry
      await tx.run(
        `INSERT INTO job_executions (id, job_id, worker_id, status, started_at) 
         VALUES (?, ?, ?, 'running', CURRENT_TIMESTAMP)`,
        [executionId, eligibleJob.id, this.id]
      );

      await tx.run(
        `INSERT INTO job_logs (id, job_id, execution_id, log_level, message) 
         VALUES (?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          eligibleJob.id,
          executionId,
          'INFO',
          `Job claimed by worker: ${this.name} (Execution ID: ${executionId}). Attempt #${newRetryCount}`,
        ]
      );

      return {
        ...eligibleJob,
        retry_count: newRetryCount,
        executionId,
      };
    });
  }

  private runJob(job: any): void {
    const activeJobId = job.id;
    let isCancelled = false;

    const cancel = () => {
      isCancelled = true;
    };

    const promise = (async () => {
      const startTime = Date.now();
      try {
        // Log job start
        await this.logJobEvent(job.id, job.executionId, 'INFO', `Started executing task: ${job.name}`);

        // Execute task based on name
        const payload = JSON.parse(job.payload);
        await this.executeTask(job.name, payload, job.id, job.executionId, () => isCancelled);

        if (isCancelled) {
          throw new Error('Task was cancelled during execution');
        }

        const duration = Date.now() - startTime;
        await this.handleJobSuccess(job, duration);
      } catch (error: any) {
        const duration = Date.now() - startTime;
        await this.handleJobFailure(job, error.message || 'Unknown error', duration);
      } finally {
        this.activeJobs.delete(activeJobId);
      }
    })();

    this.activeJobs.set(activeJobId, {
      id: job.id,
      name: job.name,
      queueId: job.queue_id,
      startedAt: new Date(),
      promise,
      cancel,
    });
  }

  /**
   * Mock job execution tasks.
   */
  private async executeTask(
    name: string,
    payload: any,
    jobId: string,
    executionId: string,
    checkCancelled: () => boolean
  ): Promise<void> {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const duration = payload.durationMs || 1000;

    // Simulate task types
    if (name === 'calculate-fibonacci') {
      const n = payload.n || 20;
      await this.logJobEvent(jobId, executionId, 'INFO', `Calculating Fibonacci for n=${n}`);
      
      // Calculate in chunks to allow checking for cancellation
      const steps = 5;
      for (let i = 0; i < steps; i++) {
        if (checkCancelled()) return;
        await sleep(duration / steps);
      }
      
      // Fibonacci calculation
      const fib = (num: number): number => {
        if (num <= 1) return num;
        return fib(num - 1) + fib(num - 2);
      };
      const result = fib(n > 30 ? 30 : n); // Cap it to avoid freeze
      await this.logJobEvent(jobId, executionId, 'INFO', `Calculation completed. Result: ${result}`);
    } else if (name === 'send-email') {
      const to = payload.to || 'user@example.com';
      await this.logJobEvent(jobId, executionId, 'INFO', `Preparing email payload for ${to}`);
      await sleep(duration / 2);
      if (checkCancelled()) return;
      await this.logJobEvent(jobId, executionId, 'INFO', `Sending SMTP payload to mail server...`);
      await sleep(duration / 2);
      await this.logJobEvent(jobId, executionId, 'INFO', `Email successfully sent to ${to}. ID: ${uuidv4().substring(0,8)}`);
    } else if (name === 'sync-data') {
      const records = payload.records || 100;
      await this.logJobEvent(jobId, executionId, 'INFO', `Syncing ${records} records from data source...`);
      for (let i = 0; i < 4; i++) {
        if (checkCancelled()) return;
        await sleep(duration / 4);
        await this.logJobEvent(jobId, executionId, 'INFO', `Synced chunk ${i+1}/4 (${(i+1)*25}% complete)`);
      }
    } else if (name === 'random-error') {
      const errorRate = payload.errorRate !== undefined ? payload.errorRate : 1.0;
      await this.logJobEvent(jobId, executionId, 'INFO', `Running task with error potential...`);
      await sleep(duration);
      if (Math.random() <= errorRate) {
        throw new Error('SimulationError: Random failure occurred as requested by payload configuration');
      }
      await this.logJobEvent(jobId, executionId, 'INFO', `Task randomly succeeded!`);
    } else {
      // Default basic job runner
      await this.logJobEvent(jobId, executionId, 'INFO', `Executing generic job`);
      await sleep(duration);
    }
  }

  private async handleJobSuccess(job: any, durationMs: number): Promise<void> {
    console.log(`[Worker ${this.name}] Job completed successfully: ${job.name} (ID: ${job.id})`);

    await db.transaction(async (tx) => {
      // 1. Update job execution status
      await tx.run(
        `UPDATE job_executions 
         SET status = 'completed', finished_at = CURRENT_TIMESTAMP, duration_ms = ? 
         WHERE id = ?`,
        [durationMs, job.executionId]
      );

      // 2. Check if recurring cron job
      if (job.cron_expression) {
        try {
          const nextRun = getNextCronRunDate(job.cron_expression);
          await tx.run(
            `UPDATE jobs 
             SET status = 'scheduled', run_at = ?, retry_count = 0, updated_at = CURRENT_TIMESTAMP 
             WHERE id = ?`,
            [nextRun.toISOString(), job.id]
          );
          
          await tx.run(
            `INSERT INTO job_logs (id, job_id, execution_id, log_level, message) 
             VALUES (?, ?, ?, ?, ?)`,
            [
              uuidv4(),
              job.id,
              job.executionId,
              'INFO',
              `Job completed. Recurring cron scheduled for next run: ${nextRun.toISOString()}`,
            ]
          );
          return; // Skip marking completed since it rescheduled
        } catch (cronError: any) {
          console.error('Failed to reschedule cron job:', cronError);
          // If reschedule fails, mark it failed instead
          await tx.run(
            `UPDATE jobs SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [job.id]
          );
        }
      } else {
        // Standard job, mark completed
        await tx.run(
          `UPDATE jobs SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [job.id]
        );
      }

      // Log success
      await tx.run(
        `INSERT INTO job_logs (id, job_id, execution_id, log_level, message) 
         VALUES (?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          job.id,
          job.executionId,
          'INFO',
          `Job successfully finished execution. Duration: ${durationMs}ms`,
        ]
      );
    });
  }

  private async handleJobFailure(job: any, errorMessage: string, durationMs: number): Promise<void> {
    console.error(`[Worker ${this.name}] Job failed: ${job.name} (ID: ${job.id}). Error: ${errorMessage}`);

    await db.transaction(async (tx) => {
      // 1. Update job execution status
      await tx.run(
        `UPDATE job_executions 
         SET status = 'failed', finished_at = CURRENT_TIMESTAMP, duration_ms = ?, error_message = ? 
         WHERE id = ?`,
        [durationMs, errorMessage, job.executionId]
      );

      // 2. Calculate retry delay and check limits
      const isRetriable = job.retry_count < job.max_retries;

      if (isRetriable) {
        // Calculate retry backoff delay
        const delayMs = this.calculateBackoffDelay(
          job.strategy || 'fixed',
          job.retry_count,
          job.base_delay_ms || 1000,
          job.max_delay_ms || 60000
        );

        const nextRun = new Date(Date.now() + delayMs);

        // Reschedule job
        await tx.run(
          `UPDATE jobs 
           SET status = 'queued', run_at = ?, updated_at = CURRENT_TIMESTAMP 
           WHERE id = ?`,
          [nextRun.toISOString(), job.id]
        );

        // Log retry scheduling
        await tx.run(
          `INSERT INTO job_logs (id, job_id, execution_id, log_level, message) 
           VALUES (?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            job.id,
            job.executionId,
            'WARN',
            `Job failed: ${errorMessage}. Rescheduled for retry in ${Math.round(
              delayMs / 1000
            )}s (Attempt ${job.retry_count} of ${job.max_retries}).`,
          ]
        );
      } else {
        // Max retries reached, move to Dead Letter Queue (DLQ)
        await tx.run(
          `UPDATE jobs SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [job.id]
        );

        // Insert into Dead Letter Queue
        await tx.run(
          `INSERT INTO dead_letter_queue (id, job_id, queue_id, payload, error_message, failed_at) 
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          [uuidv4(), job.id, job.queue_id, job.payload, errorMessage]
        );

        // Log DLQ movement
        await tx.run(
          `INSERT INTO job_logs (id, job_id, execution_id, log_level, message) 
           VALUES (?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            job.id,
            job.executionId,
            'ERROR',
            `Job permanently failed after ${job.retry_count} attempts. Moved to Dead Letter Queue. Error: ${errorMessage}`,
          ]
        );
      }
    });
  }

  private calculateBackoffDelay(
    strategy: 'fixed' | 'linear' | 'exponential',
    attempt: number,
    baseDelayMs: number,
    maxDelayMs: number
  ): number {
    let delay = baseDelayMs;

    if (strategy === 'linear') {
      delay = baseDelayMs * attempt;
    } else if (strategy === 'exponential') {
      delay = baseDelayMs * Math.pow(2, attempt - 1);
    }

    // Bound the delay by maxDelayMs
    return Math.min(delay, maxDelayMs);
  }

  private async logJobEvent(
    jobId: string,
    executionId: string,
    level: 'INFO' | 'WARN' | 'ERROR',
    message: string
  ): Promise<void> {
    try {
      await db.run(
        'INSERT INTO job_logs (id, job_id, execution_id, log_level, message) VALUES (?, ?, ?, ?, ?)',
        [uuidv4(), jobId, executionId, level, message]
      );
    } catch (err) {
      console.error('Failed to write job log event:', err);
    }
  }

  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    this.isRunning = false;

    console.log(`Stopping worker: ${this.name}...`);

    // Clear loops
    if (this.pollTimeout) clearTimeout(this.pollTimeout);
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);

    // Update status in DB to inactive
    try {
      await db.run('UPDATE workers SET status = ? WHERE id = ?', ['inactive', this.id]);
    } catch (err) {
      console.error('Failed to update worker status to inactive:', err);
    }

    // Wait for active jobs to complete (up to 5 seconds)
    if (this.activeJobs.size > 0) {
      console.log(`Waiting for ${this.activeJobs.size} active job(s) to finish execution...`);
      
      const jobPromises = Array.from(this.activeJobs.values()).map(job => job.promise);
      
      // Wait with a timeout
      const shutdownTimeout = new Promise((resolve) => setTimeout(resolve, 5000));
      await Promise.race([Promise.all(jobPromises), shutdownTimeout]);

      // If there are still active jobs remaining, we must abort them and revert their status
      if (this.activeJobs.size > 0) {
        console.log(`Graceful shutdown timeout exceeded. Reverting ${this.activeJobs.size} unfinished job(s) to queued...`);
        for (const [jobId, job] of this.activeJobs.entries()) {
          if (job.cancel) job.cancel(); // Send cancel signal
          try {
            await db.transaction(async (tx) => {
              // Revert job status
              await tx.run(
                "UPDATE jobs SET status = 'queued', retry_count = MAX(0, retry_count - 1), updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                [jobId]
              );
              // Mark execution as failed due to worker shutdown
              await tx.run(
                `UPDATE job_executions 
                 SET status = 'failed', finished_at = CURRENT_TIMESTAMP, error_message = ? 
                 WHERE job_id = ? AND status = 'running'`,
                ['Worker shutdown prematurely during execution.', jobId]
              );
              // Log revert event
              await tx.run(
                'INSERT INTO job_logs (id, job_id, log_level, message) VALUES (?, ?, ?, ?)',
                [
                  uuidv4(),
                  jobId,
                  'WARN',
                  'Worker shut down during execution. Job execution cancelled and reverted back to queued.',
                ]
              );
            });
          } catch (revertError) {
            console.error(`Failed to revert job ${jobId} during worker shutdown:`, revertError);
          }
        }
      }
    }

    // Close database connection
    await db.close();
    console.log(`Worker ${this.name} shutdown complete.`);
  }
}
