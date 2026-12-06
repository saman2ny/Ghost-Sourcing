import { Router, Response } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, PlatformUserRow, hashPassword, verifyPassword } from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME, signSessionToken } from '../middleware/auth';

export function createAuthRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  router.post('/login', async (req, res) => {
    const { email, password } = (req.body || {}) as { email?: string; password?: string };
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const { data, error } = await supabase
      .from('platform_users')
      .select('*')
      .eq('email', email.trim().toLowerCase())
      .single();

    if (error || !data) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = data as PlatformUserRow;
    if (user.is_login_revoked || !user.is_active) {
      return res.status(403).json({ error: 'Access revoked or account inactive' });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = signSessionToken({ uid: user.id, role: user.role }, env.SESSION_SECRET);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`
    );

    return res.json({
      ok: true,
      role: user.role,
      mustResetPassword: user.must_reset_password,
    });
  });

  router.post('/change-password', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.is_login_revoked || !user.is_active) {
      return res.status(403).json({ error: 'Account revoked or inactive' });
    }

    const { newPassword } = (req.body || {}) as { newPassword?: string };
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }

    const newHash = await hashPassword(newPassword);
    const { error } = await supabase
      .from('platform_users')
      .update({ password_hash: newHash, must_reset_password: false })
      .eq('id', user.id);

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, role: user.role });
  });

  router.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    return res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    return res.json({
      id: user.id,
      email: user.email,
      role: user.role,
      instituteId: user.institute_id,
      candidateId: user.candidate_id,
      mustResetPassword: user.must_reset_password,
    });
  });

  return router;
}
