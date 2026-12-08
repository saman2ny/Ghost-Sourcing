"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const path_1 = __importDefault(require("path"));
const express_1 = __importDefault(require("express"));
const bullmq_1 = require("bullmq");
const shared_core_1 = require("@autoshortlist/shared-core");
const auth_1 = require("./middleware/auth");
const mailer_service_1 = require("./services/mailer.service");
const auth_routes_1 = require("./routes/auth.routes");
const father_routes_1 = require("./routes/father.routes");
const institute_routes_1 = require("./routes/institute.routes");
const individual_routes_1 = require("./routes/individual.routes");
const cv_routes_1 = require("./routes/cv.routes");
const portalSetup_routes_1 = require("./routes/portalSetup.routes");
const invite_routes_1 = require("./routes/invite.routes");
const extension_routes_1 = require("./routes/extension.routes");
const WEB_CONSOLE_DIR = path_1.default.resolve(__dirname, '../../../apps/web-console');
async function seedFatherAdminIfMissing() {
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const { data: existing } = await supabase
        .from('platform_users')
        .select('id')
        .eq('role', 'FATHER_ADMIN')
        .limit(1);
    if (!existing || existing.length === 0) {
        const passwordHash = await (0, shared_core_1.hashPassword)(env.FATHER_ADMIN_PASS);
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
    const env = (0, shared_core_1.loadEnv)();
    const supabase = (0, shared_core_1.createSupabaseAdmin)(env);
    const redis = (0, shared_core_1.createRedisClient)(env.REDIS_URL);
    const mailer = new mailer_service_1.MailerService(env);
    await seedFatherAdminIfMissing();
    const dispatchQueue = new bullmq_1.Queue('autoshortlist-dispatch', { connection: redis });
    const naukriQueue = new bullmq_1.Queue('worker-naukri', { connection: redis });
    const indeedQueue = new bullmq_1.Queue('worker-indeed', { connection: redis });
    const globalQueue = new bullmq_1.Queue('worker-global', { connection: redis });
    const { requireAuth, requirePasswordResetCompleted, requireRole, antiTamper } = (0, auth_1.createAuthMiddleware)(env, supabase);
    const app = (0, express_1.default)();
    app.use((req, res, next) => {
        const origin = req.headers.origin;
        res.setHeader('Access-Control-Allow-Origin', origin || '*');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-ext-token');
        if (req.method === 'OPTIONS') {
            return res.sendStatus(204);
        }
        return next();
    });
    app.use(express_1.default.json({ limit: '2mb' }));
    app.use((req, res, next) => {
        if (!req.path.startsWith('/api/') && !req.path.startsWith('/assets/')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        }
        next();
    });
    app.use('/assets', express_1.default.static(path_1.default.join(WEB_CONSOLE_DIR, 'assets')));
    app.get('/api/health', (_req, res) => res.json({ ok: true }));
    app.get('/health', async (_req, res) => {
        try {
            await redis.ping();
            res.json({ status: 'ok', service: 'api-gateway' });
        }
        catch (err) {
            res.status(503).json({ status: 'error', error: err instanceof Error ? err.message : String(err) });
        }
    });
    // Public login & forced password reset pages
    app.get('/login', (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'login.html')));
    app.get('/invite/:token', (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'invite.html')));
    app.get('/change-password', requireAuth, (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'change-password.html')));
    // Explicit role-protected dashboard routes + automatic "/" router
    app.get('/father-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('FATHER_ADMIN', 'OPS_SUPPORT'), (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'dashboards/father-dashboard.html')));
    app.get('/institute-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('INSTITUTE_ADMIN', 'FATHER_ADMIN'), (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'dashboards/institute-dashboard.html')));
    app.get('/individual-dashboard', requireAuth, requirePasswordResetCompleted, requireRole('INDIVIDUAL_USER', 'FATHER_ADMIN'), (_req, res) => res.sendFile(path_1.default.join(WEB_CONSOLE_DIR, 'dashboards/individual-dashboard.html')));
    app.get('/', requireAuth, requirePasswordResetCompleted, (req, res) => {
        const role = req.user?.role;
        if (role === 'FATHER_ADMIN' || role === 'OPS_SUPPORT') {
            return res.redirect('/father-dashboard');
        }
        if (role === 'INSTITUTE_ADMIN') {
            return res.redirect('/institute-dashboard');
        }
        return res.redirect('/individual-dashboard');
    });
    // API routes
    app.use('/api/auth', (0, auth_routes_1.createAuthRoutes)(env, supabase, requireAuth));
    app.use('/api/invite', (0, invite_routes_1.createInviteRoutes)(env, supabase, redis, { naukri: naukriQueue, indeed: indeedQueue }));
    app.use('/api/extension', (req, res, next) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-ext-token');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        if (req.method === 'OPTIONS')
            return res.sendStatus(204);
        return next();
    }, (0, extension_routes_1.createExtensionRoutes)(env, supabase, redis, requireAuth));
    app.use('/api/admin', requireAuth, requirePasswordResetCompleted, requireRole('FATHER_ADMIN', 'OPS_SUPPORT'), (0, father_routes_1.createFatherRoutes)(supabase, mailer, {
        dispatch: dispatchQueue,
        naukri: naukriQueue,
        indeed: indeedQueue,
        global: globalQueue,
    }, redis));
    const instituteMw = [requireAuth, requirePasswordResetCompleted, antiTamper, requireRole('INSTITUTE_ADMIN')];
    const instituteRoutes = (0, institute_routes_1.createInstituteRoutes)(env, supabase, { naukri: naukriQueue, indeed: indeedQueue }, redis);
    app.use('/api/institute', ...instituteMw, instituteRoutes);
    // Alias requested by dashboard/API spec: /api/candidates/:id/(ai-keywords|keywords)
    app.use('/api/candidates', ...instituteMw, (req, _res, next) => {
        req.url = '/candidates' + (req.url || '');
        next();
    }, instituteRoutes);
    app.use('/api/individual', requireAuth, requirePasswordResetCompleted, antiTamper, requireRole('INDIVIDUAL_USER'), (0, individual_routes_1.createIndividualRoutes)(supabase, redis, { naukri: naukriQueue, indeed: indeedQueue }));
    app.use('/api/cv', requireAuth, requirePasswordResetCompleted, antiTamper, (0, cv_routes_1.createCvRoutes)(env, supabase, { naukri: naukriQueue, indeed: indeedQueue }));
    app.use('/api/portal-setup', requireAuth, requirePasswordResetCompleted, antiTamper, requireRole('INSTITUTE_ADMIN', 'INDIVIDUAL_USER'), (0, portalSetup_routes_1.createPortalSetupRoutes)(env, supabase, redis, { naukri: naukriQueue, indeed: indeedQueue }));
    app.listen(env.PORT, () => {
        console.log(`[api-gateway] Listening on http://localhost:${env.PORT}`);
    });
}
start().catch((err) => {
    console.error('[FATAL] api-gateway failed to start:', err);
    process.exit(1);
});
//# sourceMappingURL=server.js.map