//! ============================================================================
//! Shared Supabase PostgREST + Redis Async Clients (`clients.rs`)
//! ============================================================================
//! SYNTAX: `SupabaseClient` wraps `reqwest::Client` (connection-pooled HTTP/2)
//! and `RedisPool` wraps `redis::aio::ConnectionManager` (auto-reconnecting).
//! BUSINESS LOGIC: Gives every Rust microservice fast, zero-overhead access to
//! the exact same Supabase tables and Redis keys (`autoshortlist:*`) used by
//! the Playwright browser sidecars (`worker-naukri` & `worker-indeed`).
//! ============================================================================

use redis::{aio::ConnectionManager, AsyncCommands};
use reqwest::Client;
use serde_json::Value;

use crate::{config::AppConfig, error::ApiError};

#[derive(Clone)]
pub struct SupabaseRest {
    pub base_url: String,
    pub service_key: String,
    pub http: Client,
}

impl SupabaseRest {
    pub fn new(cfg: &AppConfig) -> Self {
        Self {
            base_url: format!("{}/rest/v1", cfg.supabase_url),
            service_key: cfg.supabase_service_role_key.clone(),
            http: Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .expect("reqwest client"),
        }
    }

    /// Executes a `GET /rest/v1/<table>?<query>` request against Supabase.
    pub async fn get_json(&self, table: &str, query: &str) -> Result<Value, ApiError> {
        let url = if query.is_empty() {
            format!("{}/{}", self.base_url, table)
        } else {
            format!("{}/{}?{}", self.base_url, table, query)
        };
        let resp = self
            .http
            .get(&url)
            .header("apikey", &self.service_key)
            .header("Authorization", format!("Bearer {}", self.service_key))
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase GET failed: {e}")))?;

        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            return Err(ApiError::Internal(format!("Supabase error: {}", txt)));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase JSON decode failed: {e}")))
    }

    /// Executes a `POST /rest/v1/<table>` insert returning the inserted row(s).
    pub async fn post_json(&self, table: &str, body: &Value) -> Result<Value, ApiError> {
        let url = format!("{}/{}", self.base_url, table);
        let resp = self
            .http
            .post(&url)
            .header("apikey", &self.service_key)
            .header("Authorization", format!("Bearer {}", self.service_key))
            .header("Prefer", "return=representation")
            .json(body)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase POST failed: {e}")))?;

        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            return Err(ApiError::Internal(format!("Supabase insert error: {}", txt)));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase JSON decode failed: {e}")))
    }

    /// Executes a `PATCH /rest/v1/<table>?<query>` update returning updated row(s).
    pub async fn patch_json(&self, table: &str, query: &str, body: &Value) -> Result<Value, ApiError> {
        let url = format!("{}/{}?{}", self.base_url, table, query);
        let resp = self
            .http
            .patch(&url)
            .header("apikey", &self.service_key)
            .header("Authorization", format!("Bearer {}", self.service_key))
            .header("Prefer", "return=representation")
            .json(body)
            .send()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase PATCH failed: {e}")))?;

        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            return Err(ApiError::Internal(format!("Supabase update error: {}", txt)));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| ApiError::Internal(format!("Supabase JSON decode failed: {e}")))
    }
}

/// Connects to Redis with an auto-reconnecting async `ConnectionManager`.
pub async fn connect_redis(redis_url: &str) -> Result<ConnectionManager, ApiError> {
    let client = redis::Client::open(redis_url)
        .map_err(|e| ApiError::Internal(format!("Invalid REDIS_URL: {e}")))?;
    ConnectionManager::new(client)
        .await
        .map_err(|e| ApiError::Internal(format!("Redis connect failed: {e}")))
}

/// Helper: Reads a UTF-8 string key from Redis (`None` if missing).
pub async fn redis_get_opt(conn: &mut ConnectionManager, key: &str) -> Option<String> {
    conn.get::<_, Option<String>>(key).await.ok().flatten()
}

/// Helper: Sets a Redis key with TTL in seconds.
pub async fn redis_set_ex(conn: &mut ConnectionManager, key: &str, val: &str, ttl_secs: u64) {
    let _: Result<(), _> = conn.set_ex(key, val, ttl_secs).await;
}

/// Helper: Deletes a Redis key safely.
pub async fn redis_del(conn: &mut ConnectionManager, key: &str) {
    let _: Result<(), _> = conn.del(key).await;
}
