//! ============================================================================
//! Environment Configuration Loader (`config.rs`)
//! ============================================================================
//! Reads runtime configuration for PostgreSQL 16 (`DATABASE_URL`), Redis,
//! JWT signing, and Groq AI — zero external Supabase dependencies.
//! ============================================================================

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub database_url: String,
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
            database_url: std::env::var("DATABASE_URL").unwrap_or_else(|_| {
                "postgresql://jobscout:jobscout_local_pass@postgres:5432/jobscout".to_string()
            }),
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
