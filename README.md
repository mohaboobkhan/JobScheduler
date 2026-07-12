# Distributed Job Scheduler

A production-inspired distributed job scheduling platform built with Node.js, TypeScript, Express, and SQLite. The system features concurrent worker polling with atomic claiming, configurable retry policies with linear and exponential backoff, Dead Letter Queue (DLQ) support, and a premium React-based monitoring dashboard.

---

## Deliverables Index
- **Setup & Running Instructions**: See [Setup Instructions](#setup-instructions) below.
- **API Documentation**: See [API Endpoints](#api-endpoints) below.
- **Design Decisions & Trade-offs**: See [Design Decisions & Trade-offs](#design-decisions--trade-offs) below.
- **System Architecture & ER Diagram**: Included below.
- **Automated Tests**: Located in `backend/src/tests/scheduler.test.ts`.

---

## System Architecture

The platform follows a decoupled client-server architecture with an independent worker pool. All entities interact via a single shared relational database.

```
                     ┌──────────────────┐
                     │  Web Dashboard   │
                     └────────┬─────────┘
                              │ HTTP REST
                              ▼
 ┌──────────┐ HTTP   ┌──────────────────┐
 │   User   ├───────►│  Backend API     │
 └──────────┘        └────────┬─────────┘
                              │ Read / Write
                              ▼
                     ┌──────────────────┐
                     │ SQLite Database  │◄────────────┐
                     └──────────────────┘             │ Read / Write
                              ▲                       │ (Atomic Claims)
                              │ Read / Write          │
                     ┌────────┴─────────┐    ┌────────┴─────────┐
                     │   Worker Pool    │    │   Worker Pool    │
                     │    (Worker 1)    │    │    (Worker 2)    │
                     └──────────────────┘    └──────────────────┘
```

1. **SQLite Database**: Relational storage for all entities. Running in **Write-Ahead Logging (WAL)** mode allows concurrent readers and a writer. Configured with a `busy_timeout = 10000` to automatically serialize write contentions.
2. **Backend API Server**: Express application exposing secure endpoints for user management, queue configuration, and job submissions.
3. **Worker Service**: Standalone process running an event-driven async polling loop. It polls the database, claims jobs atomically using transaction isolation, processes them, records execution duration and logs, and handles retries.

---

## Database Design (ER Diagram)

The relational schema is structured as follows:

```
  ┌──────────┐        ┌───────────────┐        ┌────────────┐        ┌────────────┐
  │  Users   │1:N     │ Org_Members   │N:1     │  Orgs      │1:N     │  Projects  │
  └──────────┘        └───────────────┘        └────────────┘        └─────┬──────┘
                                                                           │ 1:N
                                                                           ▼
 ┌─────────────────┐        ┌───────────────┐                        ┌────────────┐
 │  RetryPolicies  │1:N     │    Queues     │◄───────────────────────┤    Jobs    │
 └────────┬────────┘        └───────┬───────┘1:N                     └─────┬──────┘
          │                         │                                      │ 1:N
          │                         │                                      ▼
          │                         │ 1:N                            ┌────────────┐
          └─────────────────────────┼───────────────────────────────►│ Executions │
                                    │                                └─────┬──────┘
                                    ▼                                      │ 1:N
                        ┌──────────────────────┐                           ▼
                        │  Dead Letter Queue   │                     ┌────────────┐
                        └──────────────────────┘                     │  Job Logs  │
                                                                     └────────────┘
```

### Table Details & Constraints

- **`users`**: PK `id` (UUID). Tracks names and secure password hashes. Indexed on `email`.
- **`organizations`**: PK `id` (UUID). Grouping layer for billing or projects.
- **`organization_members`**: Composite PK (`organization_id`, `user_id`). Defines memberships and roles (e.g. `ADMIN`).
- **`projects`**: PK `id` (UUID). FK `organization_id` ON DELETE CASCADE.
- **`retry_policies`**: PK `id` (UUID). Holds retry limits and strategies (`fixed`, `linear`, `exponential`).
- **`queues`**: PK `id` (UUID). FK `project_id` ON DELETE CASCADE. Unique constraint on (`project_id`, `name`). Pausable via `is_paused`.
- **`jobs`**: PK `id` (UUID). FK `queue_id` ON DELETE CASCADE. Tracks payload, priorities, statuses (`queued`, `scheduled`, `running`, `completed`, `failed`, `cancelled`), and scheduling parameters (e.g., `run_at`, `cron_expression`).
- **`job_executions`**: PK `id` (UUID). FK `job_id` ON DELETE CASCADE. FK `worker_id` ON DELETE SET NULL. Logs execution timing and outcomes.
- **`workers`**: PK `id` (UUID). Tracks worker hostnames, status (`active`/`inactive`), and last heartbeats.
- **`worker_heartbeats`**: PK `id` (UUID). FK `worker_id` ON DELETE CASCADE. Stores JSON metrics (CPU load, heap size, active jobs) over time.
- **`job_logs`**: PK `id` (UUID). FK `job_id` ON DELETE CASCADE. Stores sequential execution log events.
- **`dead_letter_queue`**: PK `id` (UUID). FK `job_id` ON DELETE CASCADE (UNIQUE). Caches permanently failed jobs for inspection and retries.

---

## Design Decisions & Trade-offs

### 1. Database Choice: SQLite + WAL Mode vs. PostgreSQL
- **Decision**: SQLite was chosen as the relational backend for local development, packaged with Write-Ahead Logging (WAL) and `busy_timeout` set to 10 seconds.
- **Trade-off**: While PostgreSQL offers superior row-level locking (`SKIP LOCKED`) and raw scale, it requires docker/installation, configuration credentials, and schema initialization. SQLite provides a **zero-dependency, zero-configuration** environment. By wrapping the claiming step in a `BEGIN IMMEDIATE` transaction, SQLite locks the database file for writing before selecting the next job. This guarantees **100% atomic claims** and prevents duplicate execution, which is tested and validated in the test suite.

### 2. Worker Concurrency: Asynchronous Event-Loop vs. Multi-threading
- **Decision**: Workers execute jobs concurrently within a single process by scheduling them on the Node.js async event loop, capped by a local active jobs limit.
- **Trade-off**: This avoids the overhead of spawning operating system threads or worker pools for CPU-light tasks (I/O, network requests). However, a long-running CPU-bound task in a job can block the main thread. To mitigate this in production, workers should be scaled horizontally as independent OS processes (or Kubernetes pods), which is supported since workers register themselves independently and coordinate via the database.

### 3. Graceful Shutdown & Resiliency
- **Decision**: On `SIGINT`/`SIGTERM`, workers transition to `inactive`, stop claiming new jobs, and wait 5 seconds for running tasks to complete. If jobs remain, they are aborted, and their status is reverted to `queued` with execution records marked as failed.
- **Trade-off**: This prevents jobs from hanging in a permanent `running` status if a worker dies, allowing other workers to immediately claim them. The trade-off is that aborted tasks might run twice (non-idempotent), but this is standard for distributed systems ensuring "at-least-once" delivery.

---

## API Endpoints

All endpoints except registration and login require a bearer token in the `Authorization` header: `Authorization: Bearer <token>`.

### Authentication
- `POST /api/auth/register` - Create user, default org, and project.
- `POST /api/auth/login` - Obtain JWT token.
- `GET /api/auth/profile` - Fetch current user and linked projects.

### Projects & Queues
- `GET /api/projects` - List projects.
- `POST /api/projects` - Create a project.
- `GET /api/queues?projectId=<id>` - List queues in a project.
- `POST /api/queues?projectId=<id>` - Create a queue (with priority and concurrency limits).
- `POST /api/queues/:id/pause` - Pause polling on a queue.
- `POST /api/queues/:id/resume` - Resume polling on a queue.
- `GET /api/queues/:id/stats` - Fetch real-time job counts in queue.

### Jobs
- `POST /api/jobs` - Enqueue a job. Supports immediate, delayed (using `delayMs` or `runAt`), and recurring (using `cronExpression`).
- `GET /api/jobs` - List, filter, search, and paginate jobs.
- `GET /api/jobs/:id` - Fetch job details, executions list, and logs.
- `POST /api/jobs/:id/cancel` - Cancel a queued/scheduled job.
- `POST /api/jobs/:id/retry` - Manually retry a failed/DLQ job.

### Policies & Metrics
- `GET /api/retry-policies` - List retry policies.
- `POST /api/retry-policies` - Create a retry policy.
- `GET /api/dashboard/metrics` - Fetch aggregate metrics for charts.

---

## Setup Instructions

### Prerequisites
- **Node.js** (v18+)
- **npm** (v9+)

### Backend Setup
1. Open a terminal and navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the automated integration tests to verify database migrations, auth, and worker claiming logic:
   ```bash
   npm run test
   ```
4. Start the API server:
   ```bash
   npm run dev
   ```
   *The server starts on `http://localhost:5000` and creates the `scheduler.db` database automatically.*

### Worker Setup
To process background jobs, you must start at least one worker process:
1. In a new terminal window, navigate to the backend:
   ```bash
   cd backend
   ```
2. Start the worker process:
   ```bash
   npm run worker
   ```
   *You can open multiple terminals and start multiple worker processes to simulate a distributed worker pool.*

### Frontend Setup
1. In another terminal window, navigate to the frontend:
   ```bash
   cd frontend
   ```
2. Start the Vite dev server:
   ```bash
   npm run dev
   ```
3. Open your browser and navigate to `http://localhost:5173`.
4. Sign in with the seeded admin credentials:
   - **Email**: `admin@scheduler.com`
   - **Password**: `admin123`
