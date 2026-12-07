export interface AppEnv {
    PORT: number;
    REDIS_URL: string;
    SUPABASE_URL: string;
    SUPABASE_SERVICE_ROLE_KEY: string;
    DB_ENCRYPTION_SECRET: string;
    SESSION_SECRET: string;
    GROQ_API_KEY: string;
    GROQ_MODEL: string;
    SMTP_HOST: string;
    SMTP_PORT: number;
    SMTP_USER: string;
    SMTP_PASS: string;
    ADMIN_ALERT_EMAIL: string;
    LANE_PROXIES: string[];
    PROXY_IN_URL: string;
    PROXY_GLOBAL_URL: string;
    HEADLESS_BROWSER: boolean;
    FATHER_ADMIN_EMAIL: string;
    FATHER_ADMIN_PASS: string;
    WEB_BASE_URL: string;
}
export declare function loadEnv(): AppEnv;
