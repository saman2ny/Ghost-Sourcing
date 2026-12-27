import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';

const laneProxiesExplicitlySet = Object.prototype.hasOwnProperty.call(process.env, 'LANE_PROXIES');
const laneProxiesExplicitValue = process.env.LANE_PROXIES;

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

if (laneProxiesExplicitlySet && laneProxiesExplicitValue === '') {
  process.env.LANE_PROXIES = '';
}

export interface AppEnv {
  PORT: number;
  REDIS_URL: string;
  DATABASE_URL: string;
  S3_ENDPOINT: string;
  S3_PUBLIC_ENDPOINT: string;
  S3_ACCESS_KEY: string;
  S3_SECRET_KEY: string;
  S3_BUCKET: string;
  S3_REGION: string;
  DB_ENCRYPTION_SECRET: string;
  SESSION_SECRET: string;
  GROQ_API_KEY: string;
  GROQ_MODEL: string;
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_USER: string;
  SMTP_PASS: string;
  ADMIN_ALERT_EMAIL: string;
  LANE_PROXIES: string[];
  PROXY_IN_URL: string;
  PROXY_GLOBAL_URL: string;
  HEADLESS_BROWSER: boolean;
  FATHER_ADMIN_EMAIL: string;
  FATHER_ADMIN_PASS: string;
  WEB_BASE_URL: string;
}

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) {
    throw new Error(`[FATAL] Missing required environment variable: ${name}`);
  }
  return val;
}

export function loadEnv(): AppEnv {
  const dbSecret = requireEnv('DB_ENCRYPTION_SECRET');
  const sessionSecret = crypto
    .createHmac('sha256', dbSecret)
    .update('autoshortlist-l5-session')
    .digest('hex');

  return {
    PORT: Number(process.env.PORT || 3001),
    REDIS_URL: process.env.REDIS_URL || 'redis://redis:6379',
    DATABASE_URL:
      process.env.DATABASE_URL ||
      'postgresql://jobscout:jobscout_local_pass@postgres:5432/jobscout',
    S3_ENDPOINT: process.env.S3_ENDPOINT || 'http://minio:9000',
    S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY || 'jobscout_minio',
    S3_SECRET_KEY: process.env.S3_SECRET_KEY || 'jobscout_minio_secret',
    S3_BUCKET: process.env.S3_BUCKET || 'application-artifacts',
    S3_REGION: process.env.S3_REGION || 'us-east-1',
    DB_ENCRYPTION_SECRET: dbSecret,
    SESSION_SECRET: sessionSecret,
    GROQ_API_KEY: requireEnv('GROQ_API_KEY'),
    GROQ_MODEL: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    SMTP_HOST: process.env.SMTP_HOST || '',
    SMTP_PORT: Number(process.env.SMTP_PORT || 587),
    SMTP_USER: process.env.SMTP_USER || '',
    SMTP_PASS: process.env.SMTP_PASS || '',
    ADMIN_ALERT_EMAIL: process.env.ADMIN_ALERT_EMAIL || '',
    LANE_PROXIES: (process.env.LANE_PROXIES || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    PROXY_IN_URL: process.env.PROXY_IN_URL || '',
    PROXY_GLOBAL_URL: process.env.PROXY_GLOBAL_URL || '',
    HEADLESS_BROWSER: process.env.HEADLESS_BROWSER !== 'false',
    FATHER_ADMIN_EMAIL: process.env.FATHER_ADMIN_EMAIL || 'father@autoshortlist.local',
    FATHER_ADMIN_PASS: process.env.FATHER_ADMIN_PASS || 'ChangeMe@123',
    WEB_BASE_URL: process.env.WEB_BASE_URL || 'http://localhost:3001',
  };
}
