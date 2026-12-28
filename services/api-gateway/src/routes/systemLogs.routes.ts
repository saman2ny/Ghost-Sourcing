/**
 * ============================================================================
 * Multi-Tenant Backend & Frontend System Logs (`systemLogs.routes.ts`)
 * ============================================================================
 * Stamps EVERY backend HTTP/5xx log and frontend client error with:
 *   - `institute_id` (for every Organization Admin & Institute Candidate)
 *   - `employer_id`  (for every provisioned Employer)
 *   - `user_id` & `user_role`
 *
 * Strict Multi-Tenant Read Isolation (`GET /api/system-logs`):
 *   - `FATHER_ADMIN`    -> All institutes & employers, filterable by `instituteId` / `employerId`
 *   - `INSTITUTE_ADMIN` -> Strictly `institute_id = req.user.institute_id`
 *   - `EMPLOYER_USER`   -> Strictly `employer_id  = req.user.employer_id`
 * ============================================================================
 */

import { Router, Request, Response, NextFunction } from 'express';
import { AppEnv, SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME, parseCookies, verifySessionToken } from '../middleware/auth';

function safeTrunc(val: unknown, max: number): string {
  const s = String(val || '').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

async function resolveTenantContext(
  req: AuthedRequest,
  env: AppEnv,
  supabase: SupabaseClient
): Promise<{ userId: string | null; role: string | null; instituteId: string | null; employerId: string | null }> {
  if (req.user) {
    return {
      userId: req.user.id || null,
      role: req.user.role || null,
      instituteId: req.user.institute_id || null,
      employerId: req.user.employer_id || null,
    };
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME], env.SESSION_SECRET);
  if (!session?.uid) {
    return { userId: null, role: null, instituteId: null, employerId: null };
  }
  const { data: u } = await supabase
    .from('platform_users')
    .select('id, role, institute_id, employer_id')
    .eq('id', session.uid)
    .single();
  return {
    userId: u?.id || session.uid,
    role: u?.role || session.role || null,
    instituteId: u?.institute_id || null,
    employerId: u?.employer_id || null,
  };
}

export function createRequestLoggerMiddleware(env: AppEnv, supabase: SupabaseClient) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      if (!req.originalUrl.startsWith('/api/')) return;
      if (req.originalUrl.startsWith('/api/system-logs/client')) return;

      const status = res.statusCode;
      const latencyMs = Date.now() - start;

      // Ignore expected unauthenticated session-check 401s on initial page load
      if (status === 401 && req.originalUrl.startsWith('/api/auth/me')) return;

      const isError = status >= 500;
      const isWarn = (status >= 400 && status < 500) || latencyMs >= 2000;
      if (!isError && !isWarn) return;

      const level = isError ? 'ERROR' : 'WARN';
      const pathOnly = safeTrunc(req.originalUrl.split('?')[0], 240);
      const message = isError
        ? `Server error ${status} on ${req.method} ${pathOnly}`
        : status >= 400
          ? `Client error ${status} on ${req.method} ${pathOnly}`
          : `Slow API response (${latencyMs}ms) on ${req.method} ${pathOnly}`;

      void resolveTenantContext(req, env, supabase)
        .then((ctx) => {
          console.log(
            JSON.stringify({
              ts: new Date().toISOString(),
              source: 'BACKEND_API',
              level,
              method: req.method,
              path: pathOnly,
              status,
              latencyMs,
              instituteId: ctx.instituteId,
              employerId: ctx.employerId,
            })
          );
          return supabase.from('system_logs').insert({
            source: 'BACKEND_API',
            level,
            method: req.method,
            path: pathOnly,
            status_code: status,
            latency_ms: latencyMs,
            user_id: ctx.userId,
            user_role: ctx.role,
            institute_id: ctx.instituteId,
            employer_id: ctx.employerId,
            message,
            user_agent: safeTrunc(req.headers['user-agent'], 200) || null,
          });
        })
        .catch(() => {});
    });
    next();
  };
}

export function createGlobalErrorHandler(env: AppEnv, supabase: SupabaseClient) {
  return (err: unknown, req: AuthedRequest, res: Response, _next: NextFunction) => {
    const msg = err instanceof Error ? err.message : String(err || 'Unhandled server error');
    const stack = err instanceof Error ? safeTrunc(err.stack, 2000) : null;
    const pathOnly = safeTrunc(req.originalUrl.split('?')[0], 240);

    console.error('[BACKEND_API ERROR]', req.method, pathOnly, msg);
    void resolveTenantContext(req, env, supabase)
      .then((ctx) =>
        supabase.from('system_logs').insert({
          source: 'BACKEND_API',
          level: 'ERROR',
          method: req.method,
          path: pathOnly,
          status_code: 500,
          user_id: ctx.userId,
          user_role: ctx.role,
          institute_id: ctx.instituteId,
          employer_id: ctx.employerId,
          message: safeTrunc(msg, 500),
          stack,
          user_agent: safeTrunc(req.headers['user-agent'], 200) || null,
        })
      )
      .catch(() => {});

    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  };
}

export function createSystemLogRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // Frontend Global Error Telemetry Ingest (automatically tags institute_id / employer_id from session)
  router.post('/client', async (req: AuthedRequest, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const rawSource = String(b.source || 'FRONTEND_CONSOLE');
    const source = rawSource === 'FRONTEND_WEBSITE' ? 'FRONTEND_WEBSITE' : 'FRONTEND_CONSOLE';
    const rawLevel = String(b.level || 'ERROR').toUpperCase();
    const level = rawLevel === 'WARN' || rawLevel === 'INFO' ? rawLevel : 'ERROR';
    const message = safeTrunc(b.message, 500);
    if (!message) return res.status(400).json({ error: 'message required' });

    const ctx = await resolveTenantContext(req, env, supabase);
    const { error } = await supabase.from('system_logs').insert({
      source,
      level,
      method: 'CLIENT',
      path: safeTrunc(b.path, 240) || '/',
      user_id: ctx.userId,
      user_role: ctx.role,
      institute_id: ctx.instituteId,
      employer_id: ctx.employerId,
      message,
      stack: safeTrunc(b.stack, 2000) || null,
      user_agent: safeTrunc(req.headers['user-agent'], 200) || null,
    });
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true });
  });

  // Multi-Tenant System Logs Query (`GET /api/system-logs`)
  // - FATHER_ADMIN: all institutes & employers (filterable by instituteId / employerId)
  // - INSTITUTE_ADMIN: strictly own institute_id
  // - EMPLOYER_USER: strictly own employer_id
  router.get('/', requireAuth, async (req: AuthedRequest, res: Response) => {
    const role = req.user?.role;
    if (!['FATHER_ADMIN', 'INSTITUTE_ADMIN', 'EMPLOYER_USER'].includes(role || '')) {
      return res.status(403).json({ error: 'Super Admin, Institute Admin, or Employer access required.' });
    }

    const source = String(req.query.source || '').trim();
    const level = String(req.query.level || '').trim();
    const limit = Math.max(10, Math.min(200, Number(req.query.limit || 100)));

    let q = supabase.from('system_logs').select('*').order('created_at', { ascending: false }).limit(limit);

    if (role === 'INSTITUTE_ADMIN') {
      if (!req.user?.institute_id) return res.status(403).json({ error: 'Institute scope missing.' });
      q = q.eq('institute_id', req.user.institute_id);
    } else if (role === 'EMPLOYER_USER') {
      if (!req.user?.employer_id) return res.status(403).json({ error: 'Employer scope missing.' });
      q = q.eq('employer_id', req.user.employer_id);
    } else {
      // Super Admin optional tenant filters
      const instFilter = String(req.query.instituteId || '').trim();
      const empFilter = String(req.query.employerId || '').trim();
      if (instFilter) q = q.eq('institute_id', instFilter);
      if (empFilter) q = q.eq('employer_id', empFilter);
    }

    if (source && ['BACKEND_API', 'FRONTEND_CONSOLE', 'FRONTEND_WEBSITE'].includes(source)) {
      q = q.eq('source', source);
    }
    if (level && ['INFO', 'WARN', 'ERROR'].includes(level)) {
      q = q.eq('level', level);
    }

    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, scope: role, logs: data || [] });
  });

  return router;
}
