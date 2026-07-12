import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { db } from './db';

export async function runMigrations(): Promise<void> {
  console.log('Running database migrations...');

  // Create Users Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  `);

  // Create Organizations Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Create Organization Members Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS organization_members (
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (organization_id, user_id),
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Create Projects Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
    );
  `);

  // Create Retry Policies Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS retry_policies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      strategy TEXT NOT NULL CHECK (strategy IN ('fixed', 'linear', 'exponential')),
      max_retries INTEGER NOT NULL DEFAULT 3,
      base_delay_ms INTEGER NOT NULL DEFAULT 1000,
      max_delay_ms INTEGER NOT NULL DEFAULT 60000,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Create Queues Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS queues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 1,
      concurrency_limit INTEGER NOT NULL DEFAULT 5,
      retry_policy_id TEXT,
      is_paused INTEGER NOT NULL DEFAULT 0 CHECK (is_paused IN (0, 1)),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (retry_policy_id) REFERENCES retry_policies(id) ON DELETE SET NULL,
      UNIQUE(project_id, name)
    );
  `);

  // Create Jobs Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      queue_id TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'scheduled', 'claimed', 'running', 'completed', 'failed', 'cancelled')),
      priority INTEGER NOT NULL DEFAULT 1,
      run_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      retry_policy_id TEXT,
      cron_expression TEXT,
      batch_id TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (queue_id) REFERENCES queues(id) ON DELETE CASCADE,
      FOREIGN KEY (retry_policy_id) REFERENCES retry_policies(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_status_run_at ON jobs(status, run_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_queue_status ON jobs(queue_id, status);
  `);

  // Create Workers Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
      last_heartbeat_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Create Worker Heartbeats Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS worker_heartbeats (
      id TEXT PRIMARY KEY,
      worker_id TEXT NOT NULL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      metrics TEXT NOT NULL,
      FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_heartbeats_worker_time ON worker_heartbeats(worker_id, timestamp);
  `);

  // Create Job Executions Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS job_executions (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      worker_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
      error_message TEXT,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      finished_at DATETIME,
      duration_ms INTEGER,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_executions_job ON job_executions(job_id);
  `);

  // Create Job Logs Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS job_logs (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      execution_id TEXT,
      log_level TEXT NOT NULL CHECK (log_level IN ('INFO', 'WARN', 'ERROR')),
      message TEXT NOT NULL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (execution_id) REFERENCES job_executions(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_logs_job ON job_logs(job_id);
  `);

  // Create Dead Letter Queue Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS dead_letter_queue (
      id TEXT PRIMARY KEY,
      job_id TEXT UNIQUE NOT NULL,
      queue_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      error_message TEXT NOT NULL,
      failed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );
  `);

  console.log('Migrations complete. Seeding default data...');
  await seedDefaultData();
}

async function seedDefaultData(): Promise<void> {
  // Check if admin user exists
  const adminEmail = 'admin@scheduler.com';
  const existingUser = await db.get('SELECT id FROM users WHERE email = ?', [adminEmail]);

  if (!existingUser) {
    const userId = uuidv4();
    const passwordHash = await bcrypt.hash('admin123', 10);
    
    // Insert User
    await db.run(
      'INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)',
      [userId, adminEmail, passwordHash, 'System Admin']
    );

    // Insert Organization
    const orgId = uuidv4();
    await db.run('INSERT INTO organizations (id, name) VALUES (?, ?)', [orgId, 'Default Org']);

    // Insert Org Membership
    await db.run(
      'INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, ?)',
      [orgId, userId, 'ADMIN']
    );

    // Insert Project
    const projectId = uuidv4();
    await db.run(
      'INSERT INTO projects (id, organization_id, name) VALUES (?, ?, ?)',
      [projectId, orgId, 'Default Project']
    );

    // Insert Default Retry Policies
    const policyFixedId = uuidv4();
    await db.run(
      'INSERT INTO retry_policies (id, name, strategy, max_retries, base_delay_ms, max_delay_ms) VALUES (?, ?, ?, ?, ?, ?)',
      [policyFixedId, 'Fixed Policy (3x, 2s)', 'fixed', 3, 2000, 2000]
    );

    const policyLinearId = uuidv4();
    await db.run(
      'INSERT INTO retry_policies (id, name, strategy, max_retries, base_delay_ms, max_delay_ms) VALUES (?, ?, ?, ?, ?, ?)',
      [policyLinearId, 'Linear Backoff', 'linear', 4, 1000, 10000]
    );

    const policyExpoId = uuidv4();
    await db.run(
      'INSERT INTO retry_policies (id, name, strategy, max_retries, base_delay_ms, max_delay_ms) VALUES (?, ?, ?, ?, ?, ?)',
      [policyExpoId, 'Exponential Backoff', 'exponential', 5, 1000, 30000]
    );

    // Insert Queues
    await db.run(
      'INSERT INTO queues (id, project_id, name, priority, concurrency_limit, retry_policy_id) VALUES (?, ?, ?, ?, ?, ?)',
      [uuidv4(), projectId, 'critical-queue', 10, 5, policyFixedId]
    );

    await db.run(
      'INSERT INTO queues (id, project_id, name, priority, concurrency_limit, retry_policy_id) VALUES (?, ?, ?, ?, ?, ?)',
      [uuidv4(), projectId, 'default-queue', 5, 3, policyLinearId]
    );

    await db.run(
      'INSERT INTO queues (id, project_id, name, priority, concurrency_limit, retry_policy_id) VALUES (?, ?, ?, ?, ?, ?)',
      [uuidv4(), projectId, 'low-priority-queue', 1, 2, policyExpoId]
    );

    console.log('Seeding default data complete. Admin login: admin@scheduler.com / admin123');
  } else {
    console.log('Database already seeded.');
  }
}
