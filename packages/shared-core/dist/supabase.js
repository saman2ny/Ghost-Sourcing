"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSupabaseAdmin = createSupabaseAdmin;
exports.createRedisClient = createRedisClient;
const supabase_js_1 = require("@supabase/supabase-js");
const ioredis_1 = __importDefault(require("ioredis"));
function createSupabaseAdmin(env) {
    return (0, supabase_js_1.createClient)(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false },
    });
}
function createRedisClient(redisUrl) {
    return new ioredis_1.default(redisUrl, { maxRetriesPerRequest: null });
}
//# sourceMappingURL=supabase.js.map