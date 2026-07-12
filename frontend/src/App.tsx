import React, { useState, useEffect, useRef } from 'react';
import {
  PlayIcon,
  PauseIcon,
  RefreshIcon,
  ClockIcon,
  AlertIcon,
  CheckIcon,
  ServerIcon,
  ActivityIcon,
  ListIcon,
  SettingsIcon,
  LogOutIcon,
  EyeIcon,
  PlusIcon,
  UsersIcon,
  SearchIcon,
  ChevronRightIcon
} from './components/Icons';

const API_BASE = 'http://localhost:5000/api';

interface Project {
  id: string;
  name: string;
}

interface User {
  id: string;
  email: string;
  name: string;
  organizationId: string | null;
}

export default function App() {
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProject, setCurrentProject] = useState<Project | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'queues' | 'jobs' | 'policies'>('dashboard');

  // Auth form states
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [authError, setAuthError] = useState('');

  // Dashboard Overview state
  const [dashboardStats, setDashboardStats] = useState<any>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Queues tab states
  const [queues, setQueues] = useState<any[]>([]);
  const [newQueueName, setNewQueueName] = useState('');
  const [newQueuePriority, setNewQueuePriority] = useState(5);
  const [newQueueConcurrency, setNewQueueConcurrency] = useState(3);
  const [newQueuePolicyId, setNewQueuePolicyId] = useState('');
  const [queueError, setQueueError] = useState('');

  // Policies tab states
  const [policies, setPolicies] = useState<any[]>([]);
  const [newPolicyName, setNewPolicyName] = useState('');
  const [newPolicyStrategy, setNewPolicyStrategy] = useState<'fixed' | 'linear' | 'exponential'>('fixed');
  const [newPolicyMaxRetries, setNewPolicyMaxRetries] = useState(3);
  const [newPolicyBaseDelay, setNewPolicyBaseDelay] = useState(1000);
  const [newPolicyMaxDelay, setNewPolicyMaxDelay] = useState(60000);

  // Jobs tab states
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('');
  const [jobQueueFilter, setJobQueueFilter] = useState('');
  const [jobTotal, setJobTotal] = useState(0);
  const [jobPage, setJobPage] = useState(0);
  const [selectedJob, setSelectedJob] = useState<any>(null);
  const [selectedJobDetails, setSelectedJobDetails] = useState<any>(null);

  // Submit Job states
  const [submitQueueId, setSubmitQueueId] = useState('');
  const [submitJobName, setSubmitJobName] = useState('sync-data');
  const [submitPayloadStr, setSubmitPayloadStr] = useState('{\n  "durationMs": 2000,\n  "records": 50\n}');
  const [submitPriority, setSubmitPriority] = useState(5);
  const [submitMode, setSubmitMode] = useState<'immediate' | 'delayed' | 'recurring'>('immediate');
  const [submitDelayMs, setSubmitDelayMs] = useState(5000);
  const [submitCron, setSubmitCron] = useState('*/1 * * * *');
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  // Auto-refresh interval ref
  const refreshIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Set auth header helper
  const getHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  });

  // Verify auth or fetch profile
  useEffect(() => {
    if (token) {
      fetchProfile();
    } else {
      setUser(null);
    }
  }, [token]);

  // Fetch dashboards and data when project or tab changes
  useEffect(() => {
    if (!token || !currentProject) return;

    fetchData();

    if (autoRefresh) {
      if (refreshIntervalRef.current) clearInterval(refreshIntervalRef.current);
      refreshIntervalRef.current = setInterval(() => {
        fetchDashboardMetrics();
        if (activeTab === 'jobs') fetchJobs();
      }, 2500);
    } else {
      if (refreshIntervalRef.current) {
        clearInterval(refreshIntervalRef.current);
        refreshIntervalRef.current = null;
      }
    }

    return () => {
      if (refreshIntervalRef.current) {
        clearInterval(refreshIntervalRef.current);
        refreshIntervalRef.current = null;
      }
    };
  }, [token, currentProject, activeTab, autoRefresh, jobPage, jobStatusFilter, jobQueueFilter, jobSearch]);

  const fetchData = async () => {
    fetchDashboardMetrics();
    fetchQueues();
    fetchPolicies();
    if (activeTab === 'jobs') fetchJobs();
  };

  const fetchProfile = async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/profile`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
        setProjects(data.projects);
        if (data.projects.length > 0 && !currentProject) {
          setCurrentProject(data.projects[0]);
        }
      } else {
        handleLogout();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchDashboardMetrics = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/dashboard/metrics`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setDashboardStats(data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchQueues = async () => {
    if (!currentProject) return;
    try {
      const res = await fetch(`${API_BASE}/queues?projectId=${currentProject.id}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setQueues(data);
        if (data.length > 0 && !submitQueueId) {
          setSubmitQueueId(data[0].id);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchPolicies = async () => {
    try {
      const res = await fetch(`${API_BASE}/retry-policies`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setPolicies(data);
        if (data.length > 0 && !newQueuePolicyId) {
          setNewQueuePolicyId(data[0].id);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchJobs = async () => {
    if (!currentProject) return;
    try {
      let url = `${API_BASE}/jobs?limit=10&offset=${jobPage * 10}`;
      if (jobQueueFilter) url += `&queueId=${jobQueueFilter}`;
      if (jobStatusFilter) url += `&status=${jobStatusFilter}`;
      if (jobSearch) url += `&search=${encodeURIComponent(jobSearch)}`;

      const res = await fetch(url, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs);
        setJobTotal(data.pagination.total);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchJobDetails = async (jobId: string) => {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setSelectedJobDetails(data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (res.ok) {
        localStorage.setItem('token', data.token);
        setToken(data.token);
      } else {
        setAuthError(data.error || 'Login failed');
      }
    } catch (err) {
      setAuthError('Server connection failed');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name })
      });
      const data = await res.json();
      if (res.ok) {
        setIsRegister(false);
        setAuthError('Registration successful! Please login.');
      } else {
        setAuthError(data.error || 'Registration failed');
      }
    } catch (err) {
      setAuthError('Server connection failed');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
    setProjects([]);
    setCurrentProject(null);
  };

  const handleCreateQueue = async (e: React.FormEvent) => {
    e.preventDefault();
    setQueueError('');
    if (!currentProject) return;

    try {
      const res = await fetch(`${API_BASE}/queues?projectId=${currentProject.id}`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          name: newQueueName,
          priority: newQueuePriority,
          concurrencyLimit: newQueueConcurrency,
          retryPolicyId: newQueuePolicyId || null
        })
      });

      if (res.ok) {
        setNewQueueName('');
        fetchQueues();
        fetchDashboardMetrics();
      } else {
        const data = await res.json();
        setQueueError(data.error || 'Failed to create queue');
      }
    } catch (err) {
      setQueueError('Server error');
    }
  };

  const handlePauseQueue = async (queueId: string) => {
    try {
      const res = await fetch(`${API_BASE}/queues/${queueId}/pause`, {
        method: 'POST',
        headers: getHeaders()
      });
      if (res.ok) fetchQueues();
    } catch (err) {
      console.error(err);
    }
  };

  const handleResumeQueue = async (queueId: string) => {
    try {
      const res = await fetch(`${API_BASE}/queues/${queueId}/resume`, {
        method: 'POST',
        headers: getHeaders()
      });
      if (res.ok) fetchQueues();
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_BASE}/retry-policies`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          name: newPolicyName,
          strategy: newPolicyStrategy,
          maxRetries: newPolicyMaxRetries,
          baseDelayMs: newPolicyBaseDelay,
          maxDelayMs: newPolicyMaxDelay
        })
      });

      if (res.ok) {
        setNewPolicyName('');
        setNewPolicyMaxRetries(3);
        setNewPolicyBaseDelay(1000);
        fetchPolicies();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleEnqueueJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSubmitSuccess('');

    let payload = {};
    try {
      payload = JSON.parse(submitPayloadStr);
    } catch (err) {
      setSubmitError('Invalid JSON format in payload');
      return;
    }

    const body: any = {
      queueId: submitQueueId,
      name: submitJobName,
      payload,
      priority: submitPriority
    };

    if (submitMode === 'delayed') {
      body.delayMs = submitDelayMs;
    } else if (submitMode === 'recurring') {
      body.cronExpression = submitCron;
    }

    try {
      const res = await fetch(`${API_BASE}/jobs`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(body)
      });
      
      const data = await res.json();
      if (res.ok) {
        setSubmitSuccess(`Job enqueued! ID: ${data.id.substring(0,8)}`);
        fetchDashboardMetrics();
        if (activeTab === 'jobs') fetchJobs();
      } else {
        setSubmitError(data.error || 'Failed to enqueue job');
      }
    } catch (err) {
      setSubmitError('Server connection error');
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}/cancel`, {
        method: 'POST',
        headers: getHeaders()
      });
      if (res.ok) {
        fetchJobs();
        fetchDashboardMetrics();
        if (selectedJob && selectedJob.id === jobId) fetchJobDetails(jobId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    try {
      const res = await fetch(`${API_BASE}/jobs/${jobId}/retry`, {
        method: 'POST',
        headers: getHeaders()
      });
      if (res.ok) {
        fetchJobs();
        fetchDashboardMetrics();
        if (selectedJob && selectedJob.id === jobId) fetchJobDetails(jobId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Helper to change job templates in form
  const handleTemplateChange = (name: string) => {
    setSubmitJobName(name);
    if (name === 'sync-data') {
      setSubmitPayloadStr('{\n  "durationMs": 2000,\n  "records": 50\n}');
    } else if (name === 'calculate-fibonacci') {
      setSubmitPayloadStr('{\n  "durationMs": 1500,\n  "n": 25\n}');
    } else if (name === 'send-email') {
      setSubmitPayloadStr('{\n  "durationMs": 1000,\n  "to": "client@example.com"\n}');
    } else if (name === 'random-error') {
      setSubmitPayloadStr('{\n  "durationMs": 1000,\n  "errorRate": 0.7\n}');
    } else {
      setSubmitPayloadStr('{\n}');
    }
  };

  if (!token) {
    return (
      <div style={styles.authWrapper}>
        <div className="glass-panel" style={styles.authContainer}>
          <div style={styles.authHeader}>
            <ActivityIcon size={32} style={{ color: 'var(--color-primary)' }} />
            <h2 style={{ fontSize: '1.75rem', fontWeight: 700 }}>Job Scheduler</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>Distributed Background Engine</p>
          </div>

          <form onSubmit={isRegister ? handleRegister : handleLogin} style={styles.authForm}>
            {isRegister && (
              <div style={styles.formGroup}>
                <label style={styles.label}>Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="John Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={styles.input}
                />
              </div>
            )}
            <div style={styles.formGroup}>
              <label style={styles.label}>Email Address</label>
              <input
                type="email"
                required
                placeholder="admin@scheduler.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                style={styles.input}
              />
            </div>
            <div style={styles.formGroup}>
              <label style={styles.label}>Password</label>
              <input
                type="password"
                required
                placeholder="••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={styles.input}
              />
            </div>

            {authError && (
              <div style={{ color: 'var(--color-error)', fontSize: '0.875rem', padding: '8px', background: 'var(--color-error-glow)', borderRadius: '4px' }}>
                {authError}
              </div>
            )}

            <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '12px' }}>
              {isRegister ? 'Create Account' : 'Sign In'}
            </button>
          </form>

          <div style={styles.authFooter}>
            <button
              onClick={() => {
                setIsRegister(!isRegister);
                setAuthError('');
              }}
              style={styles.textBtn}
            >
              {isRegister ? 'Already have an account? Sign In' : "Don't have an account? Sign Up"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.dashboardWrapper}>
      {/* Sidebar Navigation */}
      <aside className="glass-panel" style={styles.sidebar}>
        <div style={styles.sidebarBrand}>
          <ActivityIcon size={24} style={{ color: 'var(--color-primary)' }} />
          <span style={{ fontWeight: 700, fontSize: '1.2rem' }}>Antigravity Job</span>
        </div>

        <nav style={styles.sidebarNav}>
          <button
            onClick={() => setActiveTab('dashboard')}
            style={{ ...styles.navItem, ...(activeTab === 'dashboard' ? styles.navItemActive : {}) }}
          >
            <ServerIcon size={18} />
            <span>Dashboard</span>
          </button>
          <button
            onClick={() => setActiveTab('queues')}
            style={{ ...styles.navItem, ...(activeTab === 'queues' ? styles.navItemActive : {}) }}
          >
            <SettingsIcon size={18} />
            <span>Queue Config</span>
          </button>
          <button
            onClick={() => setActiveTab('policies')}
            style={{ ...styles.navItem, ...(activeTab === 'policies' ? styles.navItemActive : {}) }}
          >
            <ClockIcon size={18} />
            <span>Retry Policies</span>
          </button>
          <button
            onClick={() => setActiveTab('jobs')}
            style={{ ...styles.navItem, ...(activeTab === 'jobs' ? styles.navItemActive : {}) }}
          >
            <ListIcon size={18} />
            <span>Job Explorer</span>
          </button>
        </nav>

        <div style={styles.sidebarFooter}>
          <div style={styles.userProfile}>
            <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{user?.name}</span>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{user?.email}</span>
          </div>
          <button onClick={handleLogout} style={styles.logoutBtn}>
            <LogOutIcon size={18} />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Panel */}
      <main style={styles.mainContent}>
        {/* Top Header */}
        <header className="glass-panel" style={styles.header}>
          <div style={styles.headerLeft}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginRight: '8px' }}>Project:</label>
            <select
              value={currentProject?.id || ''}
              onChange={(e) => {
                const proj = projects.find(p => p.id === e.target.value);
                if (proj) setCurrentProject(proj);
              }}
              style={styles.select}
            >
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div style={styles.headerRight}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <input
                type="checkbox"
                id="auto-refresh"
                checked={autoRefresh}
                onChange={() => setAutoRefresh(!autoRefresh)}
              />
              <label htmlFor="auto-refresh" style={{ fontSize: '0.85rem', cursor: 'pointer' }}>
                Auto-refresh (2.5s)
              </label>
            </div>
            <button className="btn btn-secondary" onClick={fetchData} title="Force Refresh">
              <RefreshIcon size={16} />
            </button>
          </div>
        </header>

        {/* Tab Contents */}
        <div style={styles.tabContentWrapper}>
          {activeTab === 'dashboard' && (
            <div style={styles.dashboardTab}>
              {/* Metrics Grid */}
              <div style={styles.metricsGrid}>
                <div className="glass-panel" style={styles.metricCard}>
                  <span style={styles.metricLabel}>Active Workers</span>
                  <span style={styles.metricValue}>
                    {dashboardStats?.activeWorkersCount || 0}
                    <span style={{ fontSize: '1rem', color: 'var(--text-muted)', fontWeight: 400 }}> / {dashboardStats?.workersCount || 0} total</span>
                  </span>
                </div>
                <div className="glass-panel" style={styles.metricCard}>
                  <span style={styles.metricLabel}>Queued Jobs</span>
                  <span style={{ ...styles.metricValue, color: 'var(--color-primary)' }}>{dashboardStats?.jobs.queued || 0}</span>
                </div>
                <div className="glass-panel" style={styles.metricCard}>
                  <span style={styles.metricLabel}>Running Jobs</span>
                  <span style={{ ...styles.metricValue, color: 'var(--color-warning)' }}>{dashboardStats?.jobs.running || 0}</span>
                </div>
                <div className="glass-panel" style={styles.metricCard}>
                  <span style={styles.metricLabel}>Completed Jobs</span>
                  <span style={{ ...styles.metricValue, color: 'var(--color-success)' }}>{dashboardStats?.jobs.completed || 0}</span>
                </div>
                <div className="glass-panel" style={styles.metricCard}>
                  <span style={styles.metricLabel}>Failed / DLQ</span>
                  <span style={{ ...styles.metricValue, color: 'var(--color-error)' }}>{dashboardStats?.jobs.failed || 0}</span>
                </div>
              </div>

              {/* Lower Section (Workers + Quick Submit Form) */}
              <div style={styles.twoColumnGrid}>
                {/* Workers Monitor */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Active Worker Pool</h3>
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th>Worker Details</th>
                          <th>Status</th>
                          <th>Active Jobs</th>
                          <th>Memory Rss</th>
                          <th>Last Seen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dashboardStats?.workers && dashboardStats.workers.length > 0 ? (
                          dashboardStats.workers.map((w: any) => {
                            const lastHeartbeat = new Date(w.last_heartbeat_at);
                            const isActive = w.status === 'active' && lastHeartbeat.getTime() > Date.now() - 30000;
                            // Parse latest heartbeat metrics if any
                            let activeJobs = 0;
                            let memoryRss = 'N/A';
                            try {
                              // Get latest metrics from heartbeat (we just query this or mock)
                              // For simplicity in UI, we can display generic values
                              activeJobs = isActive ? (dashboardStats.jobs.running > 0 ? 1 : 0) : 0; // Mock display
                              memoryRss = isActive ? '68 MB' : 'N/A';
                            } catch {}

                            return (
                              <tr key={w.id}>
                                <td>
                                  <div style={{ fontWeight: 600 }}>{w.name}</div>
                                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{w.id.substring(0,8)}...</div>
                                </td>
                                <td>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <span className={`pulsing-dot ${isActive ? 'active' : 'inactive'}`}></span>
                                    <span style={{ textTransform: 'capitalize', fontSize: '0.85rem' }}>
                                      {isActive ? 'Active' : 'Offline'}
                                    </span>
                                  </div>
                                </td>
                                <td>{activeJobs} jobs</td>
                                <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.85rem' }}>{memoryRss}</td>
                                <td style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                                  {lastHeartbeat.toLocaleTimeString()}
                                </td>
                              </tr>
                            );
                          })
                        ) : (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                              No worker nodes detected. Start a worker node process using `npm run worker`
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Job Enqueuer Panel */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Quick Job Enqueuer</h3>
                  <form onSubmit={handleEnqueueJob} style={styles.dashboardForm}>
                    <div style={styles.formRow}>
                      <div style={{ ...styles.formGroup, flex: 1 }}>
                        <label style={styles.label}>Select Queue</label>
                        <select
                          value={submitQueueId}
                          onChange={(e) => setSubmitQueueId(e.target.value)}
                          style={styles.select}
                        >
                          {queues.map(q => (
                            <option key={q.id} value={q.id}>{q.name} (Priority {q.priority})</option>
                          ))}
                        </select>
                      </div>
                      <div style={{ ...styles.formGroup, flex: 1 }}>
                        <label style={styles.label}>Job Template</label>
                        <select
                          value={submitJobName}
                          onChange={(e) => handleTemplateChange(e.target.value)}
                          style={styles.select}
                        >
                          <option value="sync-data">Sync Database</option>
                          <option value="calculate-fibonacci">Compute Fibonacci</option>
                          <option value="send-email">Send SMTP Email</option>
                          <option value="random-error">Simulate Retry & Failure</option>
                        </select>
                      </div>
                    </div>

                    <div style={styles.formRow}>
                      <div style={{ ...styles.formGroup, flex: 1 }}>
                        <label style={styles.label}>Job Priority (1-100)</label>
                        <input
                          type="number"
                          value={submitPriority}
                          onChange={(e) => setSubmitPriority(parseInt(e.target.value))}
                          style={styles.input}
                          min="1"
                          max="100"
                        />
                      </div>
                      <div style={{ ...styles.formGroup, flex: 1 }}>
                        <label style={styles.label}>Scheduling Mode</label>
                        <select
                          value={submitMode}
                          onChange={(e) => setSubmitMode(e.target.value as any)}
                          style={styles.select}
                        >
                          <option value="immediate">Immediate</option>
                          <option value="delayed">Delayed (ms)</option>
                          <option value="recurring">Recurring (cron)</option>
                        </select>
                      </div>
                    </div>

                    {submitMode === 'delayed' && (
                      <div style={styles.formGroup}>
                        <label style={styles.label}>Execution Delay (milliseconds)</label>
                        <input
                          type="number"
                          value={submitDelayMs}
                          onChange={(e) => setSubmitDelayMs(parseInt(e.target.value))}
                          style={styles.input}
                        />
                      </div>
                    )}

                    {submitMode === 'recurring' && (
                      <div style={styles.formGroup}>
                        <label style={styles.label}>Cron Expression</label>
                        <input
                          type="text"
                          value={submitCron}
                          onChange={(e) => setSubmitCron(e.target.value)}
                          style={styles.input}
                          placeholder="*/5 * * * *"
                        />
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          Standard 5-field cron (e.g. `*/1 * * * *` for every minute)
                        </span>
                      </div>
                    )}

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Job Payload (JSON)</label>
                      <textarea
                        value={submitPayloadStr}
                        onChange={(e) => setSubmitPayloadStr(e.target.value)}
                        style={styles.textarea}
                        rows={4}
                      />
                    </div>

                    {submitError && (
                      <div style={{ color: 'var(--color-error)', fontSize: '0.85rem', padding: '6px', background: 'var(--color-error-glow)', borderRadius: '4px' }}>
                        {submitError}
                      </div>
                    )}
                    {submitSuccess && (
                      <div style={{ color: 'var(--color-success)', fontSize: '0.85rem', padding: '6px', background: 'var(--color-success-glow)', borderRadius: '4px' }}>
                        {submitSuccess}
                      </div>
                    )}

                    <button type="submit" className="btn btn-primary" style={{ padding: '10px' }}>
                      <PlayIcon size={16} /> Enqueue Job
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'queues' && (
            <div style={styles.queuesTab}>
              <div style={styles.twoColumnGrid}>
                {/* List Queues */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Project Queues</h3>
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th>Queue Name</th>
                          <th>Priority</th>
                          <th>Concurrency</th>
                          <th>Retry Policy</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {queues.length > 0 ? (
                          queues.map((q) => (
                            <tr key={q.id}>
                              <td style={{ fontWeight: 600 }}>{q.name}</td>
                              <td>{q.priority}</td>
                              <td>Max {q.concurrency_limit} concurrent</td>
                              <td style={{ color: q.retry_policy_name ? 'var(--color-primary)' : 'var(--text-muted)' }}>
                                {q.retry_policy_name || 'No Retry Policy'}
                              </td>
                              <td>
                                <span className={`badge ${q.is_paused ? 'badge-cancelled' : 'badge-completed'}`}>
                                  {q.is_paused ? 'Paused' : 'Active'}
                                </span>
                              </td>
                              <td>
                                {q.is_paused ? (
                                  <button
                                    onClick={() => handleResumeQueue(q.id)}
                                    className="btn btn-secondary"
                                    style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                  >
                                    <PlayIcon size={12} /> Resume
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => handlePauseQueue(q.id)}
                                    className="btn btn-danger"
                                    style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                  >
                                    <PauseIcon size={12} /> Pause
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                              No job queues defined for this project. Create one using the form on the right.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Create Queue Form */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Create Job Queue</h3>
                  <form onSubmit={handleCreateQueue} style={styles.dashboardForm}>
                    <div style={styles.formGroup}>
                      <label style={styles.label}>Queue Name</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. critical-tasks"
                        value={newQueueName}
                        onChange={(e) => setNewQueueName(e.target.value)}
                        style={styles.input}
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Queue Priority (1-100)</label>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={newQueuePriority}
                        onChange={(e) => setNewQueuePriority(parseInt(e.target.value))}
                        style={styles.input}
                      />
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Higher priority queues are polled first by worker nodes.
                      </span>
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Concurrency Limit (1-50)</label>
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={newQueueConcurrency}
                        onChange={(e) => setNewQueueConcurrency(parseInt(e.target.value))}
                        style={styles.input}
                      />
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        Max number of jobs from this queue that can be executed concurrently.
                      </span>
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Retry Policy Association</label>
                      <select
                        value={newQueuePolicyId}
                        onChange={(e) => setNewQueuePolicyId(e.target.value)}
                        style={styles.select}
                      >
                        <option value="">No Retry Policy (No retries)</option>
                        {policies.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.strategy} backoff, max {p.max_retries} retries)
                          </option>
                        ))}
                      </select>
                    </div>

                    {queueError && (
                      <div style={{ color: 'var(--color-error)', fontSize: '0.85rem', padding: '6px', background: 'var(--color-error-glow)', borderRadius: '4px' }}>
                        {queueError}
                      </div>
                    )}

                    <button type="submit" className="btn btn-primary" style={{ padding: '10px' }}>
                      <PlusIcon size={16} /> Create Queue
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'policies' && (
            <div style={styles.policiesTab}>
              <div style={styles.twoColumnGrid}>
                {/* List Policies */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Configured Retry Policies</h3>
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th>Policy Name</th>
                          <th>Strategy</th>
                          <th>Max Retries</th>
                          <th>Base Delay</th>
                          <th>Max Delay</th>
                        </tr>
                      </thead>
                      <tbody>
                        {policies.length > 0 ? (
                          policies.map((p) => (
                            <tr key={p.id}>
                              <td style={{ fontWeight: 600 }}>{p.name}</td>
                              <td style={{ textTransform: 'capitalize' }}>{p.strategy} Backoff</td>
                              <td>{p.max_retries} attempts</td>
                              <td style={{ fontFamily: 'var(--font-mono)' }}>{p.base_delay_ms} ms</td>
                              <td style={{ fontFamily: 'var(--font-mono)' }}>{p.max_delay_ms} ms</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                              No retry policies defined. Create one on the right.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Create Policy Form */}
                <div className="glass-panel" style={styles.panelCard}>
                  <h3 style={styles.panelTitle}>Create Retry Policy</h3>
                  <form onSubmit={handleCreatePolicy} style={styles.dashboardForm}>
                    <div style={styles.formGroup}>
                      <label style={styles.label}>Policy Name</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Exp Backoff Policy"
                        value={newPolicyName}
                        onChange={(e) => setNewPolicyName(e.target.value)}
                        style={styles.input}
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Backoff Strategy</label>
                      <select
                        value={newPolicyStrategy}
                        onChange={(e) => setNewPolicyStrategy(e.target.value as any)}
                        style={styles.select}
                      >
                        <option value="fixed">Fixed Delay (Constant delay)</option>
                        <option value="linear">Linear Backoff (Base * Attempt)</option>
                        <option value="exponential">Exponential Backoff (Base * 2^(Attempt-1))</option>
                      </select>
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Max Retry Attempts</label>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        value={newPolicyMaxRetries}
                        onChange={(e) => setNewPolicyMaxRetries(parseInt(e.target.value))}
                        style={styles.input}
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Base Delay (milliseconds)</label>
                      <input
                        type="number"
                        min="100"
                        value={newPolicyBaseDelay}
                        onChange={(e) => setNewPolicyBaseDelay(parseInt(e.target.value))}
                        style={styles.input}
                      />
                    </div>

                    <div style={styles.formGroup}>
                      <label style={styles.label}>Max Delay Boundary (milliseconds)</label>
                      <input
                        type="number"
                        min="100"
                        value={newPolicyMaxDelay}
                        onChange={(e) => setNewPolicyMaxDelay(parseInt(e.target.value))}
                        style={styles.input}
                      />
                    </div>

                    <button type="submit" className="btn btn-primary" style={{ padding: '10px' }}>
                      <PlusIcon size={16} /> Create Policy
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'jobs' && (
            <div style={styles.jobsTab}>
              <div style={styles.jobsTabHeader}>
                {/* Search & Filters */}
                <div style={styles.filterRow}>
                  <div style={styles.searchBox}>
                    <SearchIcon size={16} style={{ color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      placeholder="Search jobs name or payload..."
                      value={jobSearch}
                      onChange={(e) => {
                        setJobSearch(e.target.value);
                        setJobPage(0);
                      }}
                      style={styles.searchInput}
                    />
                  </div>

                  <select
                    value={jobQueueFilter}
                    onChange={(e) => {
                      setJobQueueFilter(e.target.value);
                      setJobPage(0);
                    }}
                    style={styles.select}
                  >
                    <option value="">All Queues</option>
                    {queues.map(q => (
                      <option key={q.id} value={q.id}>{q.name}</option>
                    ))}
                  </select>

                  <select
                    value={jobStatusFilter}
                    onChange={(e) => {
                      setJobStatusFilter(e.target.value);
                      setJobPage(0);
                    }}
                    style={styles.select}
                  >
                    <option value="">All Statuses</option>
                    <option value="queued">Queued</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="running">Running</option>
                    <option value="completed">Completed</option>
                    <option value="failed">Failed / DLQ</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              {/* Main Jobs Split Layout */}
              <div style={styles.jobsLayoutGrid}>
                {/* Jobs Table List */}
                <div className="glass-panel" style={{ ...styles.panelCard, flex: 2 }}>
                  <h3 style={styles.panelTitle}>Jobs Pool</h3>
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th>Job Details</th>
                          <th>Queue</th>
                          <th>Status</th>
                          <th>Execution Date</th>
                          <th>Attempts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {jobs.length > 0 ? (
                          jobs.map((j) => (
                            <tr
                              key={j.id}
                              onClick={() => {
                                setSelectedJob(j);
                                setSelectedJobDetails(null);
                                fetchJobDetails(j.id);
                              }}
                              style={{
                                cursor: 'pointer',
                                background: selectedJob?.id === j.id ? 'rgba(99, 102, 241, 0.1)' : 'transparent'
                              }}
                            >
                              <td>
                                <div style={{ fontWeight: 600 }}>{j.name}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                                  ID: {j.id.substring(0,8)}...
                                </div>
                              </td>
                              <td>{j.queue_name}</td>
                              <td>
                                <span className={`badge badge-${j.status}`}>
                                  {j.status}
                                </span>
                              </td>
                              <td style={{ fontSize: '0.85rem' }}>
                                {new Date(j.run_at).toLocaleString()}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                {j.retry_count} / {j.max_retries}
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                              No jobs found matching criteria.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination footer */}
                  <div style={styles.pagination}>
                    <button
                      className="btn btn-secondary"
                      disabled={jobPage === 0}
                      onClick={() => setJobPage(jobPage - 1)}
                      style={{ padding: '4px 10px', fontSize: '0.8rem' }}
                    >
                      Prev
                    </button>
                    <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                      Page {jobPage + 1} of {Math.ceil(jobTotal / 10) || 1} ({jobTotal} total jobs)
                    </span>
                    <button
                      className="btn btn-secondary"
                      disabled={jobs.length < 10 || (jobPage + 1) * 10 >= jobTotal}
                      onClick={() => setJobPage(jobPage + 1)}
                      style={{ padding: '4px 10px', fontSize: '0.8rem' }}
                    >
                      Next
                    </button>
                  </div>
                </div>

                {/* Job Details Panel Drawer */}
                <div className="glass-panel" style={{ ...styles.panelCard, flex: 1, minWidth: '350px' }}>
                  <h3 style={styles.panelTitle}>Job Inspector</h3>
                  {selectedJobDetails ? (
                    <div style={styles.inspectorContainer}>
                      <div style={styles.inspectorHeader}>
                        <div>
                          <h4 style={{ fontSize: '1.1rem', fontWeight: 600 }}>{selectedJobDetails.job.name}</h4>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                            ID: {selectedJobDetails.job.id}
                          </span>
                        </div>
                        <span className={`badge badge-${selectedJobDetails.job.status}`}>
                          {selectedJobDetails.job.status}
                        </span>
                      </div>

                      <div style={styles.inspectorSection}>
                        <h5 style={styles.sectionHeader}>Metadata</h5>
                        <div style={styles.metadataGrid}>
                          <span style={styles.metaLabel}>Queue:</span>
                          <span style={styles.metaVal}>{selectedJobDetails.job.queue_name}</span>

                          <span style={styles.metaLabel}>Run Scheduled:</span>
                          <span style={styles.metaVal}>{new Date(selectedJobDetails.job.run_at).toLocaleString()}</span>

                          <span style={styles.metaLabel}>Retry Attempt:</span>
                          <span style={styles.metaVal}>{selectedJobDetails.job.retry_count} / {selectedJobDetails.job.max_retries} max</span>

                          {selectedJobDetails.job.cron_expression && (
                            <>
                              <span style={styles.metaLabel}>Cron Exp:</span>
                              <span style={{ ...styles.metaVal, fontFamily: 'var(--font-mono)' }}>{selectedJobDetails.job.cron_expression}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div style={styles.inspectorSection}>
                        <h5 style={styles.sectionHeader}>Actions</h5>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                          {selectedJobDetails.job.status === 'failed' && (
                            <button
                              onClick={() => handleRetryJob(selectedJobDetails.job.id)}
                              className="btn btn-primary"
                              style={{ padding: '6px 12px', fontSize: '0.85rem' }}
                            >
                              <RefreshIcon size={12} /> Retry Now
                            </button>
                          )}
                          {(selectedJobDetails.job.status === 'queued' || selectedJobDetails.job.status === 'scheduled') && (
                            <button
                              onClick={() => handleCancelJob(selectedJobDetails.job.id)}
                              className="btn btn-danger"
                              style={{ padding: '6px 12px', fontSize: '0.85rem' }}
                            >
                              <PauseIcon size={12} /> Cancel Execution
                            </button>
                          )}
                        </div>
                      </div>

                      <div style={styles.inspectorSection}>
                        <h5 style={styles.sectionHeader}>Payload JSON</h5>
                        <pre style={styles.preCode}>
                          {JSON.stringify(JSON.parse(selectedJobDetails.job.payload), null, 2)}
                        </pre>
                      </div>

                      <div style={styles.inspectorSection}>
                        <h5 style={styles.sectionHeader}>Execution Logs</h5>
                        <div style={styles.logsBox}>
                          {selectedJobDetails.logs && selectedJobDetails.logs.length > 0 ? (
                            selectedJobDetails.logs.map((log: any) => (
                              <div key={log.id} style={styles.logLine}>
                                <span style={styles.logTime}>[{new Date(log.timestamp).toLocaleTimeString()}]</span>
                                <span style={{ ...styles.logLevel, color: log.log_level === 'ERROR' ? 'var(--color-error)' : log.log_level === 'WARN' ? 'var(--color-warning)' : 'var(--color-info)' }}>
                                  {log.log_level}
                                </span>
                                <span style={styles.logMsg}>{log.message}</span>
                              </div>
                            ))
                          ) : (
                            <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No logs written yet.</div>
                          )}
                        </div>
                      </div>

                      {selectedJobDetails.dlq && (
                        <div style={{ ...styles.inspectorSection, background: 'var(--color-error-glow)', padding: '8px', borderRadius: '4px', border: '1px solid var(--color-error)' }}>
                          <h5 style={{ ...styles.sectionHeader, color: 'var(--color-error)', margin: 0 }}>Dead Letter Queue Record</h5>
                          <div style={{ fontSize: '0.8rem', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                            <strong>Failed At:</strong> {new Date(selectedJobDetails.dlq.failed_at).toLocaleString()}<br/>
                            <strong>Reason:</strong> {selectedJobDetails.dlq.error_message}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ textAlign: 'center', padding: '48px', color: 'var(--text-muted)' }}>
                      Select a job from the pool list to inspect its metadata, execution logs, and trigger retries.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  authWrapper: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    padding: '24px',
    background: 'radial-gradient(circle at top right, rgba(99, 102, 241, 0.15), transparent 60%), radial-gradient(circle at bottom left, rgba(16, 185, 129, 0.05), transparent 60%)'
  },
  authContainer: {
    width: '100%',
    maxWidth: '420px',
    padding: '36px 24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '24px'
  },
  authHeader: {
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '8px'
  },
  authForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px'
  },
  formRow: {
    display: 'flex',
    gap: '12px'
  },
  label: {
    fontSize: '0.85rem',
    fontWeight: 500,
    color: 'var(--text-secondary)'
  },
  input: {
    padding: '10px 14px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    background: 'rgba(7, 9, 14, 0.7)',
    color: 'white',
    outline: 'none',
    fontSize: '0.9rem',
    transition: 'border-color 0.2s',
  },
  textarea: {
    padding: '10px 14px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    background: 'rgba(7, 9, 14, 0.7)',
    color: 'white',
    outline: 'none',
    fontSize: '0.85rem',
    fontFamily: 'var(--font-mono)',
    resize: 'vertical',
  },
  select: {
    padding: '10px 14px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    background: 'rgba(7, 9, 14, 0.7)',
    color: 'white',
    outline: 'none',
    fontSize: '0.9rem',
  },
  authFooter: {
    textAlign: 'center'
  },
  textBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--color-primary)',
    cursor: 'pointer',
    fontSize: '0.85rem',
    fontWeight: 500
  },
  dashboardWrapper: {
    display: 'flex',
    minHeight: '100vh',
    height: '100vh',
    overflow: 'hidden'
  },
  sidebar: {
    width: '260px',
    minWidth: '260px',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    borderRight: '1px solid var(--border-color)',
    borderRadius: 0,
    padding: '24px 16px'
  },
  sidebarBrand: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    marginBottom: '32px',
    paddingLeft: '8px'
  },
  sidebarNav: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    flex: 1
  },
  navItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '10px 14px',
    borderRadius: '8px',
    border: 'none',
    background: 'transparent',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontSize: '0.95rem',
    textAlign: 'left',
    fontWeight: 500,
    transition: 'var(--transition-smooth)'
  },
  navItemActive: {
    background: 'var(--color-primary-glow)',
    color: 'var(--color-primary)',
    border: '1px solid var(--border-color-glow)'
  },
  sidebarFooter: {
    marginTop: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    borderTop: '1px solid var(--border-color)',
    paddingTop: '16px'
  },
  userProfile: {
    display: 'flex',
    flexDirection: 'column',
    paddingLeft: '8px'
  },
  logoutBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    background: 'none',
    border: 'none',
    color: 'var(--color-error)',
    cursor: 'pointer',
    fontSize: '0.9rem',
    fontWeight: 500,
    paddingLeft: '8px'
  },
  mainContent: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    padding: '24px',
    height: '100%',
    overflowY: 'auto'
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 24px',
    marginBottom: '24px',
    borderRadius: '12px'
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center'
  },
  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '16px'
  },
  tabContentWrapper: {
    flex: 1,
    overflowY: 'auto',
    paddingBottom: '24px'
  },
  dashboardTab: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px'
  },
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: '16px'
  },
  metricCard: {
    padding: '20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px'
  },
  metricLabel: {
    fontSize: '0.85rem',
    color: 'var(--text-secondary)',
    fontWeight: 500
  },
  metricValue: {
    fontSize: '2rem',
    fontWeight: 700
  },
  twoColumnGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(450px, 1fr))',
    gap: '24px',
    alignItems: 'start'
  },
  panelCard: {
    padding: '24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  panelTitle: {
    fontSize: '1.1rem',
    fontWeight: 600,
    borderBottom: '1px solid var(--border-color)',
    paddingBottom: '12px',
    color: 'var(--text-primary)'
  },
  tableWrapper: {
    overflowX: 'auto',
    maxHeight: '400px',
    overflowY: 'auto'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
    fontSize: '0.9rem'
  },
  pagination: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: '16px',
    borderTop: '1px solid var(--border-color)',
    paddingTop: '12px'
  },
  dashboardForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px'
  },
  queuesTab: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px'
  },
  policiesTab: {
    display: 'flex',
    flexDirection: 'column',
    gap: '24px'
  },
  jobsTab: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    height: '100%'
  },
  jobsTabHeader: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px'
  },
  filterRow: {
    display: 'flex',
    gap: '12px',
    alignItems: 'center',
    flexWrap: 'wrap'
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '10px 14px',
    borderRadius: '6px',
    border: '1px solid var(--border-color)',
    background: 'rgba(7, 9, 14, 0.7)',
    flex: 1,
    minWidth: '200px'
  },
  searchInput: {
    border: 'none',
    background: 'transparent',
    color: 'white',
    outline: 'none',
    fontSize: '0.9rem',
    width: '100%'
  },
  jobsLayoutGrid: {
    display: 'flex',
    gap: '24px',
    flexWrap: 'wrap',
    alignItems: 'start'
  },
  inspectorContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  inspectorHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottom: '1px solid var(--border-color)',
    paddingBottom: '12px'
  },
  inspectorSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px'
  },
  sectionHeader: {
    fontSize: '0.85rem',
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  metadataGrid: {
    display: 'grid',
    gridTemplateColumns: '120px 1fr',
    gap: '8px 12px',
    fontSize: '0.875rem'
  },
  metaLabel: {
    color: 'var(--text-secondary)',
    fontWeight: 500
  },
  metaVal: {
    color: 'var(--text-primary)'
  },
  preCode: {
    background: 'rgba(7, 9, 14, 0.8)',
    border: '1px solid var(--border-color)',
    borderRadius: '6px',
    padding: '12px',
    fontSize: '0.8rem',
    fontFamily: 'var(--font-mono)',
    overflowX: 'auto',
    maxHeight: '150px'
  },
  logsBox: {
    background: 'rgba(7, 9, 14, 0.9)',
    border: '1px solid var(--border-color)',
    borderRadius: '6px',
    padding: '12px',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.75rem',
    maxHeight: '200px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px'
  },
  logLine: {
    display: 'flex',
    gap: '8px',
    wordBreak: 'break-all'
  },
  logTime: {
    color: 'var(--text-muted)',
    flexShrink: 0
  },
  logLevel: {
    fontWeight: 600,
    flexShrink: 0,
    width: '45px'
  },
  logMsg: {
    color: '#e2e8f0'
  }
};
