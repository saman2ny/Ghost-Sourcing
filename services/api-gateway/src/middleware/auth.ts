import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AppEnv, PlatformRole, PlatformUserRow } from '@autoshortlist/shared-core';

export const SESSION_COOKIE_NAME = 'as_l5_session';
export const JWT_COOKIE_NAME = 'as_token';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Verifies an HS256 JWT (issued by auth-service in `as_token` cookie or Bearer header)
 * using Node's built-in `crypto` with zero extra dependencies.
 */
function verifyHs256Jwt(token: string | undefined, secret: string): { id: string; role: PlatformRole } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      id?: string;
      role?: PlatformRole;
      exp?: number;
    };
    if (!payload.id) return null;
    if (payload.exp && Date.now() / 1000 > payload.exp) return null;
    return { id: payload.id, role: payload.role || 'INDIVIDUAL_USER' };
  } catch {
    return null;
  }
}

export interface SessionPayload {
  uid: string;
  role: PlatformRole;
  exp: number;
}

export interface AuthedRequest extends Request {
  user?: PlatformUserRow;
  session?: SessionPayload;
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, secret: string): string {
  const full: SessionPayload = { ...payload, exp: Date.now() + SESSION_TTL_MS };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined, secret: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(header = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function createAuthMiddleware(env: AppEnv, supabase: SupabaseClient) {
  const isApiReq = (req: Request): boolean =>
    (req.originalUrl || '').startsWith('/api/') ||
    (req.baseUrl || '').startsWith('/api/') ||
    req.path.startsWith('/api/');

  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const cookies = parseCookies(req.headers.cookie);
    const jwtSecret = process.env.JWT_SECRET || 'change-me-in-production';
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

    let session = verifySessionToken(cookies[SESSION_COOKIE_NAME], env.SESSION_SECRET);
    if (!session) {
      const jwtClaims =
        verifyHs256Jwt(cookies[JWT_COOKIE_NAME], jwtSecret) ||
        verifyHs256Jwt(bearer, jwtSecret) ||
        verifyHs256Jwt(cookies[JWT_COOKIE_NAME], env.SESSION_SECRET) ||
        verifyHs256Jwt(bearer, env.SESSION_SECRET);
      if (jwtClaims) {
        session = { uid: jwtClaims.id, role: jwtClaims.role, exp: Date.now() + SESSION_TTL_MS };
      }
    }

    if (!session) {
      if (isApiReq(req)) return res.status(401).json({ error: 'Authentication required' });
      return res.redirect('/login');
    }

    const { data: user, error } = await supabase
      .from('platform_users')
      .select('*')
      .eq('id', session.uid)
      .single();

    if (error || !user) {
      if (isApiReq(req)) return res.status(401).json({ error: 'Invalid session' });
      return res.redirect('/login');
    }

    const row = user as PlatformUserRow;
    if (!row.is_active || row.is_login_revoked) {
      res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
      if (isApiReq(req)) return res.status(403).json({ error: 'Account revoked or inactive' });
      return res.redirect('/login');
    }

    req.user = row;
    req.session = session;
    return next();
  };

  const requirePasswordResetCompleted = (req: AuthedRequest, res: Response, next: NextFunction) => {
    // Modern Angular SPA handles account passwords inside workspace settings;
    // never 302-redirect /api/* calls to legacy /change-password HTML.
    if (isApiReq(req)) {
      return next();
    }
    if (req.user?.must_reset_password) {
      return res.redirect('/change-password');
    }
    return next();
  };

  const requireRole = (...roles: PlatformRole[]) => {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.user || !roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Forbidden: insufficient role permissions' });
      }
      return next();
    };
  };

  const antiTamper = (req: AuthedRequest, res: Response, next: NextFunction) => {
    // Prevent non-FATHER_ADMIN users from injecting institute_id or candidate_id overrides
    if (req.user && req.user.role !== 'FATHER_ADMIN' && req.body && typeof req.body === 'object') {
      if ('role' in req.body || 'is_login_revoked' in req.body || 'granted_modules' in req.body) {
        return res.status(403).json({ error: 'Tamper protection: restricted fields cannot be modified' });
      }
    }
    return next();
  };

  return { requireAuth, requirePasswordResetCompleted, requireRole, antiTamper };
}
