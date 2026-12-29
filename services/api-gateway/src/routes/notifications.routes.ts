/**
 * ============================================================================
 * Notifications, SSE Stream, Preferences & Web Push API (`notifications.routes.ts`)
 * ============================================================================
 * Mounted at `/api/v1/notifications`.
 * - Strict tenant & user scoping from verified JWT/session claims.
 * - Real-time SSE stream via Redis pub/sub (`notif:user:<userId>`).
 * - Never logs raw push `p256dh`/`auth` keys.
 * ============================================================================
 */

import { Router, Response } from 'express';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createNotificationRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();
  router.use(requireAuth);

  // 1. List notifications + unread count
  router.get('/', async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 25) || 25));
    const unreadOnly = req.query.unreadOnly === 'true';

    let q = supabase
      .from('notifications')
      .select('id, audience, event_type, title, body, action_url, entity_type, entity_id, is_read, read_at, created_at')
      .eq('recipient_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (unreadOnly) q = q.eq('is_read', false);

    const [{ data, error }, { data: unreadRows }] = await Promise.all([
      q,
      supabase
        .from('notifications')
        .select('id')
        .eq('recipient_user_id', userId)
        .eq('is_read', false)
        .limit(200),
    ]);

    if (error) return res.status(500).json({ error: error.message });
    return res.json({
      ok: true,
      unreadCount: (unreadRows || []).length,
      notifications: data || [],
    });
  });

  // 2. Real-time SSE stream backed by Redis pub/sub
  router.get('/stream', async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const sub = redis.duplicate();
    const channel = `notif:user:${userId}`;
    const onMessage = (_ch: string, msg: string) => {
      try {
        res.write(`event: notification\ndata: ${msg}\n\n`);
      } catch { /* connection closed */ }
    };

    try {
      await sub.subscribe(channel);
      sub.on('message', onMessage);
    } catch { /* fall back to heartbeat */ }

    const pingTimer = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { /* ignore */ }
    }, 25_000);

    req.on('close', () => {
      clearInterval(pingTimer);
      sub.off('message', onMessage);
      sub.unsubscribe(channel).catch(() => {});
      sub.quit().catch(() => {});
    });
  });

  // 3. Mark single notification read
  router.post('/:id/read', async (req: AuthedRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid notification id.' });

    const { data, error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', id)
      .eq('recipient_user_id', req.user!.id)
      .select('id, is_read, read_at')
      .single();

    if (error || !data) return res.status(404).json({ error: 'Notification not found.' });
    return res.json({ ok: true, notification: data });
  });

  // 4. Mark all read
  router.post('/read-all', async (req: AuthedRequest, res: Response) => {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('recipient_user_id', req.user!.id)
      .eq('is_read', false);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  // 5. Notification preferences
  router.get('/preferences', async (req: AuthedRequest, res: Response) => {
    const { data } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', req.user!.id)
      .single();

    return res.json({
      ok: true,
      preferences: data || {
        user_id: req.user!.id,
        in_app_enabled: true,
        email_enabled: true,
        push_enabled: false,
        challenge_alerts: true,
        submission_alerts: true,
        match_alerts: true,
        interview_alerts: true,
      },
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    });
  });

  router.patch('/preferences', async (req: AuthedRequest, res: Response) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const row = {
      user_id: req.user!.id,
      in_app_enabled: b.in_app_enabled !== undefined ? Boolean(b.in_app_enabled) : true,
      email_enabled: b.email_enabled !== undefined ? Boolean(b.email_enabled) : true,
      push_enabled: b.push_enabled !== undefined ? Boolean(b.push_enabled) : false,
      challenge_alerts: b.challenge_alerts !== undefined ? Boolean(b.challenge_alerts) : true,
      submission_alerts: b.submission_alerts !== undefined ? Boolean(b.submission_alerts) : true,
      match_alerts: b.match_alerts !== undefined ? Boolean(b.match_alerts) : true,
      interview_alerts: b.interview_alerts !== undefined ? Boolean(b.interview_alerts) : true,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await supabase
      .from('notification_preferences')
      .upsert(row, { onConflict: 'user_id' })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, preferences: data });
  });

  // 6. Optional Web Push subscriptions (rate-limited, zero raw key logging)
  router.post('/push-subscriptions', async (req: AuthedRequest, res: Response) => {
    const rlKey = `notif:rl:push:${req.user!.id}`;
    try {
      const hits = await redis.incr(rlKey);
      if (hits === 1) await redis.expire(rlKey, 3600);
      if (hits > 10) return res.status(429).json({ error: 'Too many push subscription updates. Try again later.' });
    } catch { /* non-fatal */ }

    const b = (req.body || {}) as Record<string, unknown>;
    const endpoint = String(b.endpoint || '').trim();
    const p256dh = String(b.p256dh || '').trim();
    const auth = String(b.auth || '').trim();
    if (!endpoint.startsWith('https://') || endpoint.length > 500 || !p256dh || !auth || p256dh.length > 200 || auth.length > 200) {
      return res.status(400).json({ error: 'Valid https endpoint, p256dh, and auth keys are required.' });
    }

    const tenantId = req.user!.institute_id || req.user!.employer_id || req.user!.id;
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: req.user!.id,
        tenant_id: tenantId,
        endpoint,
        p256dh,
        auth,
        user_agent: String(req.headers['user-agent'] || '').slice(0, 160),
        is_active: true,
      },
      { onConflict: 'endpoint' }
    );
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ ok: true });
  });

  router.delete('/push-subscriptions', async (req: AuthedRequest, res: Response) => {
    const endpoint = String((req.body as Record<string, unknown>)?.endpoint || req.query.endpoint || '').trim();
    if (!endpoint) return res.status(400).json({ error: 'endpoint is required.' });
    await supabase
      .from('push_subscriptions')
      .update({ is_active: false })
      .eq('user_id', req.user!.id)
      .eq('endpoint', endpoint);
    return res.json({ ok: true });
  });

  return router;
}
