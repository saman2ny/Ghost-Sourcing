'use strict';

/**
 * Express web server:
 * - Signed HTTP-only cookie authentication (/login, /api/login, /api/logout)
 * - Glassmorphism Operations & Queue Console (/)
 * - Live BullMQ queue inspection & retry APIs (/api/overview, /api/queues/:status)
 * - Health check endpoint (/health)
 */

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { CONFIG, redisConnection, supabase } = require('./config');
const { ghostQueue, dispatchDailyCandidates } = require('./worker');

const SESSION_COOKIE_NAME = 'as_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const ALLOWED_QUEUE_STATUSES = new Set(['active', 'waiting', 'completed', 'failed', 'delayed']);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function signSessionToken(username) {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: username, exp: expiresAt })).toString('base64url');
  const sig = crypto.createHmac('sha256', CONFIG.sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto
    .createHmac('sha256', CONFIG.sessionSecret)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (session) return next();

  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  return res.redirect('/login');
}

function createApp() {
  const app = express();
  app.use(express.json());

  // Public health check for Docker / load balancers
  app.get('/health', async (_req, res) => {
    try {
      await redisConnection.ping();
      res.status(200).json({ status: 'ok', queue: CONFIG.queueName, timestamp: new Date().toISOString() });
    } catch (err) {
      res.status(503).json({ status: 'error', error: err.message });
    }
  });

  // Login page & authentication APIs
  app.get('/login', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    if (verifySessionToken(cookies[SESSION_COOKIE_NAME])) {
      return res.redirect('/');
    }
    return res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
  });

  app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    if (username !== CONFIG.dashboardUser || password !== CONFIG.dashboardPass) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const token = signSessionToken(username);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`
    );
    return res.json({ ok: true });
  });

  app.post('/api/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  // Protected Glassmorphism Console
  app.get('/', requireAuth, (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'dashboard.html'));
  });

  // Redirect legacy /admin/queues path to the Glassmorphism Console
  app.get('/admin/queues*', requireAuth, (_req, res) => {
    res.redirect('/');
  });

  app.get('/api/overview', requireAuth, async (_req, res) => {
    try {
      const [queueCounts, candidatesRes, appsRes] = await Promise.all([
        ghostQueue.getJobCounts('active', 'waiting', 'completed', 'failed', 'delayed'),
        supabase
          .from('candidates')
          .select('id, full_name, email, current_location, status, created_at')
          .order('created_at', { ascending: false })
          .limit(20),
        supabase
          .from('applied_jobs')
          .select('id, job_title, company_name, job_url, fit_score, status, applied_at')
          .order('applied_at', { ascending: false })
          .limit(25),
      ]);

      res.json({
        queueCounts,
        candidates: candidatesRes.data || [],
        recentApplications: appsRes.data || [],
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/queues/:status', requireAuth, async (req, res) => {
    const status = String(req.params.status || '').toLowerCase();
    if (!ALLOWED_QUEUE_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid queue status filter.' });
    }

    try {
      const jobs = await ghostQueue.getJobs([status], 0, 29, true);
      const formatted = jobs.map((job) => ({
        id: job.id,
        name: job.name,
        data: job.data,
        timestamp: job.timestamp,
        processedOn: job.processedOn || null,
        finishedOn: job.finishedOn || null,
        failedReason: job.failedReason || null,
        returnvalue: job.returnvalue || null,
      }));
      return res.json({ status, jobs: formatted });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/queues/jobs/:id/retry', requireAuth, async (req, res) => {
    try {
      const job = await ghostQueue.getJob(req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found' });
      await job.retry();
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/queues/jobs/:id', requireAuth, async (req, res) => {
    try {
      const job = await ghostQueue.getJob(req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found' });
      await job.remove();
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/dispatch', requireAuth, async (_req, res) => {
    try {
      const result = await dispatchDailyCandidates();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return app;
}

module.exports = { createApp };
