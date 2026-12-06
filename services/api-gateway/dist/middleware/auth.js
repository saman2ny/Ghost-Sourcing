"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SESSION_COOKIE_NAME = void 0;
exports.signSessionToken = signSessionToken;
exports.verifySessionToken = verifySessionToken;
exports.parseCookies = parseCookies;
exports.createAuthMiddleware = createAuthMiddleware;
const crypto_1 = __importDefault(require("crypto"));
exports.SESSION_COOKIE_NAME = 'as_l5_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
function signSessionToken(payload, secret) {
    const full = { ...payload, exp: Date.now() + SESSION_TTL_MS };
    const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
    const sig = crypto_1.default.createHmac('sha256', secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
}
function verifySessionToken(token, secret) {
    if (!token || !token.includes('.'))
        return null;
    const [encoded, sig] = token.split('.');
    const expected = crypto_1.default.createHmac('sha256', secret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto_1.default.timingSafeEqual(sigBuf, expBuf)) {
        return null;
    }
    try {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
        if (!parsed.exp || Date.now() > parsed.exp)
            return null;
        return parsed;
    }
    catch {
        return null;
    }
}
function parseCookies(header = '') {
    const out = {};
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1)
            continue;
        out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
    return out;
}
function createAuthMiddleware(env, supabase) {
    const requireAuth = async (req, res, next) => {
        const cookies = parseCookies(req.headers.cookie);
        const session = verifySessionToken(cookies[exports.SESSION_COOKIE_NAME], env.SESSION_SECRET);
        if (!session) {
            if (req.path.startsWith('/api/'))
                return res.status(401).json({ error: 'Authentication required' });
            return res.redirect('/login');
        }
        const { data: user, error } = await supabase
            .from('platform_users')
            .select('*')
            .eq('id', session.uid)
            .single();
        if (error || !user) {
            if (req.path.startsWith('/api/'))
                return res.status(401).json({ error: 'Invalid session' });
            return res.redirect('/login');
        }
        const row = user;
        if (!row.is_active || row.is_login_revoked) {
            res.setHeader('Set-Cookie', `${exports.SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
            if (req.path.startsWith('/api/'))
                return res.status(403).json({ error: 'Account revoked or inactive' });
            return res.redirect('/login');
        }
        req.user = row;
        req.session = session;
        return next();
    };
    const requirePasswordResetCompleted = (req, res, next) => {
        if (req.user?.must_reset_password) {
            if (req.path.startsWith('/api/')) {
                return res.status(403).json({ error: 'Password reset required before accessing console', mustResetPassword: true });
            }
            return res.redirect('/change-password');
        }
        return next();
    };
    const requireRole = (...roles) => {
        return (req, res, next) => {
            if (!req.user || !roles.includes(req.user.role)) {
                return res.status(403).json({ error: 'Forbidden: insufficient role permissions' });
            }
            return next();
        };
    };
    const antiTamper = (req, res, next) => {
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
//# sourceMappingURL=auth.js.map