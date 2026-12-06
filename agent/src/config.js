'use strict';

/**
 * Central configuration and shared infrastructure clients.
 * Validates required environment variables at startup so failures are immediate and explicit.
 */

const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const Redis = require('ioredis');
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');

// Load .env from project root first, then fallback to current working directory
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const REQUIRED_ENV = [
  'REDIS_URL',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DB_ENCRYPTION_SECRET',
  'GROQ_API_KEY',
];

for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`[FATAL] Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const CONFIG = {
  port: Number(process.env.PORT || 3001),
  queueName: 'naukri-ghost-lanes',
  schedulerId: 'daily-naukri-ghost-dispatch',
  maxJdsPerCandidate: 25,
  minDelayMs: 85000,
  maxDelayMs: 105000,
  minFitScore: 70,
  groqApiUrl: 'https://api.groq.com/openai/v1/chat/completions',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  defaultCvTemplatePath: path.resolve(__dirname, '../templates/base_cv.html'),
  dbSecret: process.env.DB_ENCRYPTION_SECRET,
  groqApiKey: process.env.GROQ_API_KEY,
  adminAlertEmail: process.env.ADMIN_ALERT_EMAIL || '',
  dashboardUser: process.env.DASHBOARD_USER || 'admin',
  dashboardPass: process.env.DASHBOARD_PASS || 'admin',
  // Derive a dedicated HMAC signing key for session cookies from DB_ENCRYPTION_SECRET
  sessionSecret: crypto
    .createHmac('sha256', process.env.DB_ENCRYPTION_SECRET)
    .update('autoshortlist-session-v1')
    .digest('hex'),
  laneProxies: (process.env.LANE_PROXIES || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean),
};

// BullMQ requires maxRetriesPerRequest: null for blocking Redis commands
const redisConnection = new Redis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

const mailTransporter = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    })
  : null;

/**
 * Returns today's date in Asia/Kolkata (YYYY-MM-DD) for idempotent daily job IDs.
 */
function getIstDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Deterministically maps a job ID to a sticky proxy index so retries reuse the same lane IP.
 */
function pickStickyProxy(jobId) {
  if (!CONFIG.laneProxies.length) return undefined;
  const digest = crypto.createHash('sha256').update(String(jobId)).digest();
  const proxyUrl = CONFIG.laneProxies[digest.readUInt32BE(0) % CONFIG.laneProxies.length];
  try {
    const parsed = new URL(proxyUrl);
    const proxy = {
      server: `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`,
    };
    if (parsed.username) proxy.username = decodeURIComponent(parsed.username);
    if (parsed.password) proxy.password = decodeURIComponent(parsed.password);
    return proxy;
  } catch (err) {
    console.warn(`[Proxy] Invalid proxy URL skipped: ${err.message}`);
    return undefined;
  }
}

module.exports = {
  CONFIG,
  redisConnection,
  supabase,
  mailTransporter,
  getIstDateString,
  pickStickyProxy,
};
