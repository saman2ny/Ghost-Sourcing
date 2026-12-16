"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadEnv = loadEnv;
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const dotenv_1 = __importDefault(require("dotenv"));
const laneProxiesExplicitlySet = Object.prototype.hasOwnProperty.call(process.env, 'LANE_PROXIES');
const laneProxiesExplicitValue = process.env.LANE_PROXIES;
dotenv_1.default.config({ path: path_1.default.resolve(process.cwd(), '.env') });
dotenv_1.default.config({ path: path_1.default.resolve(__dirname, '../../../.env') });
if (laneProxiesExplicitlySet && laneProxiesExplicitValue === '') {
    process.env.LANE_PROXIES = '';
}
function requireEnv(name) {
    const val = process.env[name];
    if (!val) {
        throw new Error(`[FATAL] Missing required environment variable: ${name}`);
    }
    return val;
}
function loadEnv() {
    const dbSecret = requireEnv('DB_ENCRYPTION_SECRET');
    const sessionSecret = crypto_1.default
        .createHmac('sha256', dbSecret)
        .update('autoshortlist-l5-session')
        .digest('hex');
    return {
        PORT: Number(process.env.PORT || 3001),
        REDIS_URL: process.env.REDIS_URL || 'redis://redis:6379',
        SUPABASE_URL: requireEnv('SUPABASE_URL'),
        SUPABASE_SERVICE_ROLE_KEY: requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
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
//# sourceMappingURL=env.js.map