import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AppEnv, PlatformUserRow, hashPassword, needsPasswordRehash, verifyPassword, verifyTotpCode } from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME, signSessionToken } from '../middleware/auth';

export function createAuthRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // Sliding-window brute-force guard: max 10 failed logins per (IP + email) per 15 min.
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const MAX_LOGIN_FAILURES = 10;
  const loginFailures = new Map<string, { count: number; resetAt: number }>();

  const getRateKey = (req: AuthedRequest, email: string) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    return `${ip}:${email}`;
  };

  router.post('/login', async (req, res) => {
    const { email, password, totpCode } = (req.body || {}) as { email?: string; password?: string; totpCode?: string };
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const normEmail = email.trim().toLowerCase();
    const rateKey = getRateKey(req as AuthedRequest, normEmail);
    const now = Date.now();
    const bucket = loginFailures.get(rateKey);
    if (bucket && bucket.resetAt > now && bucket.count >= MAX_LOGIN_FAILURES) {
      return res.status(429).json({ error: 'Too many login attempts. Please try again in 15 minutes.' });
    }

    const recordFailure = () => {
      const cur = loginFailures.get(rateKey);
      if (!cur || cur.resetAt <= now) {
        loginFailures.set(rateKey, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      } else {
        cur.count += 1;
      }
      if (loginFailures.size > 5000) loginFailures.clear();
    };

    const { data, error } = await supabase
      .from('platform_users')
      .select('*')
      .eq('email', normEmail)
      .single();

    if (error || !data) {
      recordFailure();
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = data as PlatformUserRow;
    if (user.is_login_revoked || !user.is_active) {
      return res.status(403).json({ error: 'Access revoked or account inactive' });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      recordFailure();
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    // Enforce TOTP 2FA for FATHER_ADMIN whenever FATHER_TOTP_SECRET is configured
    const fatherTotpSecret = (process.env.FATHER_TOTP_SECRET || '').trim();
    if (user.role === 'FATHER_ADMIN' && fatherTotpSecret) {
      if (!totpCode || !totpCode.trim()) {
        return res.status(200).json({ ok: false, requiresTotp: true, message: 'Enter 6-digit authenticator code' });
      }
      if (!verifyTotpCode(fatherTotpSecret, totpCode.trim())) {
        recordFailure();
        return res.status(401).json({ error: 'Invalid 2FA authenticator code' });
      }
    }

    loginFailures.delete(rateKey);

    // Transparently upgrade legacy bcrypt hashes to Argon2id on successful login
    if (needsPasswordRehash(user.password_hash)) {
      const upgraded = await hashPassword(password);
      await supabase.from('platform_users').update({ password_hash: upgraded }).eq('id', user.id);
    }

    const token = signSessionToken({ uid: user.id, role: user.role }, env.SESSION_SECRET);

    // Issue HS256 `as_token` JWT alongside `as_l5_session` so Rust microservices
    // (auth-service, portal-service, candidate-service) verify the exact same login session.
    const jwtSecret = process.env.JWT_SECRET || 'change-me-in-production';
    const b64u = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj)).toString('base64url');
    const jwtHeader = b64u({ alg: 'HS256', typ: 'JWT' });
    const jwtPayload = b64u({
      id: user.id,
      email: user.email,
      role: user.role,
      institute_id: user.institute_id ?? null,
      candidate_id: user.candidate_id ?? null,
      must_change_password: Boolean(user.must_reset_password),
      exp: Math.floor(Date.now() / 1000) + 7 * 86400,
    });
    const jwtSig = crypto
      .createHmac('sha256', jwtSecret)
      .update(`${jwtHeader}.${jwtPayload}`)
      .digest('base64url');
    const rustJwt = `${jwtHeader}.${jwtPayload}.${jwtSig}`;

    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`,
      `as_token=${rustJwt}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
    ]);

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
    res.setHeader('Set-Cookie', [
      `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
      `as_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
    ]);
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
      employerId: user.employer_id || null,
      mustResetPassword: user.must_reset_password,
    });
  });

  return router;
}
