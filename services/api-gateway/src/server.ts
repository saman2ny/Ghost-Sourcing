import path from 'path';
import express from 'express';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import {
  createRedisClient,
  createSupabaseAdmin,
  hashPassword,
  loadEnv,
} from '@autoshortlist/shared-core';
import { createAuthMiddleware } from './middleware/auth';
import { MailerService } from './services/mailer.service';
import { createAuthRoutes } from './routes/auth.routes';
import { createFatherRoutes } from './routes/father.routes';
import { createInstituteRoutes } from './routes/institute.routes';
import { createIndividualRoutes } from './routes/individual.routes';
import { createPortalSetupRoutes } from './routes/portalSetup.routes';
import { createInviteRoutes } from './routes/invite.routes';
import { createExtensionRoutes } from './routes/extension.routes';
import { createAtsJobsRoutes } from './routes/atsJobs.routes';
import { createBusinessRoutes } from './routes/business.routes';
import { createMultiChannelApplyRoutes } from './routes/indeedShine.routes';
import { createGeoRoutes } from './routes/geo.routes';
import { createPortalAccountsRoutes } from './routes/portalAccounts.routes';
import { createEmployerRoutes } from './routes/employer.routes';
import { createL1ScreeningRoutes } from './routes/l1Screening.routes';
import { createMcpKeyRoutes } from './routes/mcpKeys.routes';
import { createBillingRoutes } from './routes/billing.routes';
import { createRealPayRoutes } from './routes/realpay.routes';
import { createSwipeDeckRoutes } from './routes/swipeDeck.routes';
import { createNotificationRoutes } from './routes/notifications.routes';
import { createMatchesRoutes } from './routes/matches.routes';
import { createHiringImporterRoutes } from './routes/hiringImporter.routes';
import { createConciergeRoutes } from './routes/concierge.routes';
import { Pool } from 'pg';
import { ensureGeoAliasesSeeded } from './services/geoAliasSeed.service';
import { ensureEmailDomainListsSeeded } from './services/emailDomainCheck.service';
import {
  createGlobalErrorHandler,
  createRequestLoggerMiddleware,
  createSystemLogRoutes,
} from './routes/systemLogs.routes';
import { startAtsSyncScheduler } from './workers/atsSyncScheduler';
import { startScheduledRentSync } from './services/rentSync.service';
import { ensureGlobalGeoSeeded } from './services/geoSeed.service';

const WEB_CONSOLE_DIR = path.resolve(__dirname, '../../../apps/web-console');

async function seedFatherAdminIfMissing() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);

  const { data: existing } = await supabase
    .from('platform_users')
    .select('id')
    .eq('role', 'FATHER_ADMIN')
    .limit(1);

  if (!existing || existing.length === 0) {
    const passwordHash = await hashPassword(env.FATHER_ADMIN_PASS);
    await supabase.from('platform_users').insert({
      email: env.FATHER_ADMIN_EMAIL.toLowerCase(),
      password_hash: passwordHash,
      role: 'FATHER_ADMIN',
      must_reset_password: false,
      is_active: true,
    });
    console.log(`[Bootstrap] Seeded FATHER_ADMIN (${env.FATHER_ADMIN_EMAIL})`);
  }
}

async function start() {
  const env = loadEnv();
  const supabase = createSupabaseAdmin(env);
  const redis = createRedisClient(env.REDIS_URL);
  const mailer = new MailerService(env);

  await seedFatherAdminIfMissing();

  const dispatchQueue = new Queue('autoshortlist-dispatch', { connection: redis });
  const naukriQueue = new Queue('worker-naukri', { connection: redis });
  const globalQueue = new Queue('worker-global', { connection: redis });
  const fastTrackQueue = new Queue('fasttrack-apply', { connection: redis });

  // Start automated 4-hour Direct Career Boards cron sync & 24-hour daily priority refresh
  await startAtsSyncScheduler({ redisUrl: env.REDIS_URL, redis, supabase }).catch((err) => {
    console.warn('[Bootstrap] ATS sync scheduler failed to start:', err instanceof Error ? err.message : err);
  });

  const { requireAuth, requirePasswordResetCompleted, requireRole, antiTamper } =
    createAuthMiddleware(env, supabase);

  const app = express();
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-ext-token, x-extension-key, x-ingest-key, x-ingest-secret');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use(createRequestLoggerMiddleware(env, supabase));
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/') && !req.path.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });
  app.use('/assets', express.static(path.join(WEB_CONSOLE_DIR, 'assets')));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // Internal endpoint used by v2 global-service to send JD + Tailored CV email receipt
  app.post('/api/internal/global-receipt', async (req, res) => {
    const secret = String(req.headers['x-internal-secret'] || '');
    if (!secret || secret !== env.DB_ENCRYPTION_SECRET) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const b = (req.body || {}) as {
      to?: string;
      candidateName?: string;
      jobTitle?: string;
      companyName?: string;
      jobUrl?: string;
      jdSummary?: string;
      fitScore?: number;
      matchedProof?: string;
      missingGaps?: string[];
      aiPitch?: string;
      tailoredCvHtml?: string;
      filename?: string;
    };
    if (!b.to || !b.jobTitle || !b.companyName) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const result = await mailer.sendGlobalApplicationReceipt({
      to: b.to,
      candidateName: b.candidateName || 'Candidate',
      jobTitle: b.jobTitle,
      companyName: b.companyName,
      jobUrl: b.jobUrl || '',
      jdSummary: b.jdSummary || '',
      fitScore: Number(b.fitScore || 0),
      matchedProof: b.matchedProof || '',
      missingGaps: Array.isArray(b.missingGaps) ? b.missingGaps : [],
      aiPitch: b.aiPitch || '',
      tailoredCvHtml: b.tailoredCvHtml || '',
      filename: b.filename || 'Tailored_CV.html',
    });
    return res.json(result);
  });

  app.get('/health', async (_req, res) => {
    try {
      await redis.ping();
      res.json({ status: 'ok', service: 'api-gateway' });
    } catch (err) {
      res.status(503).json({ status: 'error', error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Public login & forced password reset pages
  app.get('/login', (_req, res) => res.sendFile(path.join(WEB_CONSOLE_DIR, 'login.html')));
  app.get('/invite/:token', (_req, res) => res.sendFile(path.join(WEB_CONSOLE_DIR, 'invite.html')));
  app.get('/change-password', requireAuth, (_req, res) =>
    res.sendFile(path.join(WEB_CONSOLE_DIR, 'change-password.html'))
  );

  // Explicit role-protected dashboard routes + automatic "/" router
  app.get('/father-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('FATHER_ADMIN', 'OPS_SUPPORT'), (_req, res) =>
    res.sendFile(path.join(WEB_CONSOLE_DIR, 'dashboards/father-dashboard.html'))
  );
  app.get('/institute-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('INSTITUTE_ADMIN', 'FATHER_ADMIN'), (_req, res) =>
    res.sendFile(path.join(WEB_CONSOLE_DIR, 'dashboards/institute-dashboard.html'))
  );
  app.get('/individual-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('INDIVIDUAL_USER', 'FATHER_ADMIN'), (_req, res) =>
    res.sendFile(path.join(WEB_CONSOLE_DIR, 'dashboards/individual-dashboard.html'))
  );

  app.get('/', requireAuth, requirePasswordResetCompleted, (req: express.Request & { user?: { role: string } }, res) => {
    const role = req.user?.role;
    if (role === 'FATHER_ADMIN' || role === 'OPS_SUPPORT') {
      return res.redirect('/father-dashboard');
    }
    if (role === 'INSTITUTE_ADMIN') {
      return res.redirect('/institute-dashboard');
    }
    return res.redirect('/individual-dashboard');
  });

  // Global Country -> State -> City directory (all 250 countries, 150K+ cities)
  app.use('/api/geo', createGeoRoutes());
  // Direct Career Boards, JobSpy Ingest, Lazy Detail Hydration & Candidate Apply Defaults Vault
  app.use('/api', createAtsJobsRoutes(supabase, redis, requireAuth));
  // Super Admin feature-gated Business Modules
  app.use('/api/business', createBusinessRoutes(supabase, redis, requireAuth, mailer));
  // Brand-safe Multi-Channel Apply (Co-Pilot Apply & FastTrack Apply)
  app.use('/api/apply-channels', createMultiChannelApplyRoutes(supabase, redis, requireAuth, fastTrackQueue));
  // Lifetime 3-account-per-portal quota & soft-delete audit tracker (Naukri, Indeed, Shine)
  app.use('/api/portal-accounts', createPortalAccountsRoutes(supabase, requireAuth));
  // Self-Serve Employer Portal, Direct Jobs, Interviews & Institute Verified Shortlist Links
  app.use('/api/employer', createEmployerRoutes(env, supabase, requireAuth));
  // Strict L1 Domain Screening Engine (real fail gate + proctoring)
  app.use('/api/l1-screening', createL1ScreeningRoutes(supabase, requireAuth));
  // Paid MCP API Keys & Per-Call Credit Metering
  app.use('/api/mcp-keys', createMcpKeyRoutes(env, supabase, requireAuth));
  // Phase 4 Self-Serve Billing, DB-Driven Plans (INR/USD), Entitlements, Swipe Quotas & Institute ROI
  const billingRouter = createBillingRoutes(supabase, redis, requireAuth);
  app.use('/api/billing', billingRouter);
  app.use('/api/v1/billing', billingRouter);
  app.get('/api/entitlements/me', (req, res, next) => {
    req.url = '/entitlements/me';
    billingRouter(req, res, next);
  });
  app.get('/api/v1/billing/entitlements', (req, res, next) => {
    req.url = '/entitlements/me';
    billingRouter(req, res, next);
  });
  app.post('/api/swipes/record', (req, res, next) => {
    req.url = '/swipes/record';
    billingRouter(req, res, next);
  });
  // Phase 1 RealPay Calculator & Rent Benchmarks (Public, Redis-cached + rate-limited)
  const realpayRouter = createRealPayRoutes(supabase, redis);
  app.use('/api/realpay', realpayRouter);
  app.use('/api/v1/realpay', realpayRouter);
  // Phase 2 & 3 Swipe Deck, RealPay Matching & Safe BullMQ Auto-Apply Dispatch
  const swipeRouter = createSwipeDeckRoutes(supabase, redis, globalQueue, requireAuth);
  app.use('/api/swipe', swipeRouter);
  app.use('/api/v1/swipe', swipeRouter);
  // Notifications (SSE + Email/Push Outbox) & Recruiter Swipe / Match Chat / Interview Booking (.ics)
  app.use('/api/v1/notifications', createNotificationRoutes(supabase, redis, requireAuth));
  const matchesRouter = createMatchesRoutes(supabase, redis, requireAuth);
  app.use('/api/v1/matches', matchesRouter);
  app.use('/api/v1/recruiter', matchesRouter);
  // Global Hiring-Post Importer (Text / Screenshot) & Direct-Email Co-Pilot + Public Intake/Takedown
  app.use('/api/v1', createHiringImporterRoutes(supabase, redis, requireAuth));
  // Optional Done-For-You Concierge Add-On (strictly isolated CONCIERGE_OPERATOR queue)
  app.use('/api/v1/concierge', createConciergeRoutes(requireAuth));
  // Unified Backend & Frontend System Logs (strict multi-tenant institute & employer isolation)
  app.use('/api/system-logs', createSystemLogRoutes(env, supabase, requireAuth));

  // API routes
  const authRouter = createAuthRoutes(env, supabase, requireAuth);
  app.use('/api/auth', authRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/invite', createInviteRoutes(env, supabase, redis, { naukri: naukriQueue }));
  app.use('/api/extension', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-ext-token, x-extension-key, x-ingest-key, x-ingest-secret');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  }, createExtensionRoutes(env, supabase, redis, requireAuth));
  const fatherRouter = createFatherRoutes(
    supabase,
    mailer,
    {
      dispatch: dispatchQueue,
      naukri: naukriQueue,
      global: globalQueue,
    },
    redis
  );
  const fatherMw = [requireAuth, requirePasswordResetCompleted, requireRole('FATHER_ADMIN', 'OPS_SUPPORT')] as const;
  app.use('/api/admin', ...fatherMw, fatherRouter);
  app.use('/api/v1/admin', ...fatherMw, fatherRouter);
  app.use('/api/father', ...fatherMw, fatherRouter);
  const instituteMw = [requireAuth, requirePasswordResetCompleted, antiTamper, requireRole('INSTITUTE_ADMIN')] as const;
  const instituteRoutes = createInstituteRoutes(env, supabase, { naukri: naukriQueue, global: globalQueue }, redis);
  app.use('/api/institute', ...instituteMw, instituteRoutes);
  // Alias requested by dashboard/API spec: /api/candidates/:id/(ai-keywords|keywords)
  app.use('/api/candidates', ...instituteMw, (req, _res, next) => {
    req.url = '/candidates' + (req.url || '');
    next();
  }, instituteRoutes);
  app.use(
    '/api/individual',
    requireAuth,
    requirePasswordResetCompleted,
    antiTamper,
    requireRole('INDIVIDUAL_USER'),
    createIndividualRoutes(supabase, redis, { naukri: naukriQueue })
  );
  app.use(
    '/api/portal-setup',
    requireAuth,
    requirePasswordResetCompleted,
    antiTamper,
    requireRole('INSTITUTE_ADMIN', 'INDIVIDUAL_USER'),
    createPortalSetupRoutes(env, supabase, redis, { naukri: naukriQueue })
  );

  // Global 4-arg Express Error Handler (captures uncaught 5xx into system_logs)
  app.use(createGlobalErrorHandler(env, supabase));

  startScheduledRentSync(supabase, redis);
  void ensureGlobalGeoSeeded().then(async () => {
    if (!process.env.DATABASE_URL) return;
    const seedPool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      await ensureGeoAliasesSeeded(seedPool);
      await ensureEmailDomainListsSeeded(seedPool);
    } catch (e) {
      console.warn('[Bootstrap] Optional geo-alias/domain seed warning:', (e as Error).message);
    } finally {
      await seedPool.end().catch(() => {});
    }
  });

  app.listen(env.PORT, () => {
    console.log(`[api-gateway] Listening on http://localhost:${env.PORT}`);
  });
}

start().catch((err) => {
  console.error('[FATAL] api-gateway failed to start:', err);
  process.exit(1);
});
