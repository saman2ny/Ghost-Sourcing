//! ============================================================================
//! Environment Configuration Loader (`config.rs`)
//! ============================================================================
//! SYNTAX: `#[derive(Clone, Debug)]` lets Axum share `AppConfig` across async
//! tasks cheaply. `std::env::var` reads runtime environment variables safely.
//! BUSINESS LOGIC: Reads the exact same `.env` variables as the live Node stack
//! (Supabase, Redis, JWT, Groq) so v2 connects to the live DB without changes.
//! ============================================================================

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub supabase_url: String,
    pub supabase_service_role_key: String,
    pub redis_url: String,
    pub jwt_secret: String,
    pub groq_api_key: String,
    pub groq_model: String,
    pub port: u16,
}

impl AppConfig {
    /// Loads required configuration from environment variables with safe defaults.
    pub fn from_env(default_port: u16) -> Self {
        let port = std::env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(default_port);

        Self {
            supabase_url: std::env::var("SUPABASE_URL")
                .unwrap_or_default()
                .trim_end_matches('/')
                .to_string(),
            supabase_service_role_key: std::env::var("SUPABASE_SERVICE_ROLE_KEY")
                .unwrap_or_default(),
            redis_url: std::env::var("REDIS_URL")
                .unwrap_or_else(|_| "redis://redis:6379".to_string()),
            jwt_secret: std::env::var("JWT_SECRET")
                .unwrap_or_else(|_| "change-me-in-production".to_string()),
            groq_api_key: std::env::var("GROQ_API_KEY").unwrap_or_default(),
            groq_model: std::env::var("GROQ_MODEL")
                .unwrap_or_else(|_| "llama-3.1-8b-instant".to_string()),
            port,
        }
    }
}
