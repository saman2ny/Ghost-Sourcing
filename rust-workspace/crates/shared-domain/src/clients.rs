//! ============================================================================
//! Shared PostgreSQL 16 (`sqlx::PgPool`) + Redis Async Clients (`clients.rs`)
//! ============================================================================
//! Direct pooled PostgreSQL 16 access over `DATABASE_URL` plus auto-reconnecting
//! Redis `ConnectionManager`. Zero Supabase HTTP dependencies.
//! ============================================================================

use redis::{aio::ConnectionManager, AsyncCommands};
use reqwest::Client;
use serde_json::{json, Value};
use sqlx::{postgres::PgPoolOptions, PgPool};

use crate::{config::AppConfig, error::ApiError};

fn safe_ident(raw: &str) -> Result<String, ApiError> {
    let clean = raw.trim().trim_start_matches("public.");
    if clean.is_empty()
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
        || clean.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true)
    {
        return Err(ApiError::BadRequest(format!("Invalid SQL identifier: {raw}")));
    }
    Ok(format!("\"{clean}\""))
}

struct ParsedQuery {
    select_cols: String,
    where_clauses: Vec<String>,
    bind_vals: Vec<String>,
    order_clause: String,
    limit_clause: String,
}

fn parse_query_string(query: &str, start_param: usize) -> Result<ParsedQuery, ApiError> {
    let mut select_cols = "*".to_string();
    let mut where_clauses = Vec::new();
    let mut bind_vals = Vec::new();
    let mut order_clause = String::new();
    let mut limit_clause = String::new();

    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let Some((raw_k, raw_v)) = pair.split_once('=') else {
            continue;
        };
        let k = urlencoding::decode(raw_k).unwrap_or_else(|_| raw_k.into()).to_string();
        let v = urlencoding::decode(raw_v).unwrap_or_else(|_| raw_v.into()).to_string();

        if k == "select" {
            if v.trim() != "*" {
                let cols: Result<Vec<String>, ApiError> = v
                    .split(',')
                    .map(|c| c.trim())
                    .filter(|c| !c.is_empty())
                    .map(|c| if c == "*" { Ok("*".to_string()) } else { safe_ident(c) })
                    .collect();
                let list = cols?;
                if !list.is_empty() {
                    select_cols = list.join(", ");
                }
            }
        } else if k == "order" {
            let mut parts = Vec::new();
            for item in v.split(',').filter(|s| !s.is_empty()) {
                let mut segs = item.split('.');
                let col = safe_ident(segs.next().unwrap_or(""))?;
                let dir = match segs.next() {
                    Some("desc") => "DESC",
                    _ => "ASC",
                };
                parts.push(format!("{col} {dir}"));
            }
            if !parts.is_empty() {
                order_clause = format!(" ORDER BY {}", parts.join(", "));
            }
        } else if k == "limit" {
            if let Ok(n) = v.trim().parse::<usize>() {
                limit_clause = format!(" LIMIT {n}");
            }
        } else {
            let col = safe_ident(&k)?;
            if let Some(rest) = v.strip_prefix("eq.") {
                let idx = start_param + bind_vals.len();
                bind_vals.push(rest.to_string());
                where_clauses.push(format!("{col}::text = ${idx}"));
            } else if let Some(rest) = v.strip_prefix("neq.") {
                let idx = start_param + bind_vals.len();
                bind_vals.push(rest.to_string());
                where_clauses.push(format!("{col}::text != ${idx}"));
            } else if let Some(rest) = v.strip_prefix("ilike.") {
                let idx = start_param + bind_vals.len();
                bind_vals.push(rest.replace('*', "%"));
                where_clauses.push(format!("{col}::text ILIKE ${idx}"));
            } else if v == "is.null" {
                where_clauses.push(format!("{col} IS NULL"));
            } else if v == "not.is.null" {
                where_clauses.push(format!("{col} IS NOT NULL"));
            } else if let Some(rest) = v.strip_prefix("in.(").and_then(|s| s.strip_suffix(')')) {
                let items: Vec<String> = rest
                    .split(',')
                    .map(|s| s.trim().trim_matches('"').to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                if items.is_empty() {
                    where_clauses.push("FALSE".to_string());
                } else {
                    let mut phs = Vec::new();
                    for it in items {
                        let idx = start_param + bind_vals.len();
                        bind_vals.push(it);
                        phs.push(format!("${idx}"));
                    }
                    where_clauses.push(format!("{col}::text IN ({})", phs.join(", ")));
                }
            }
        }
    }

    Ok(ParsedQuery {
        select_cols,
        where_clauses,
        bind_vals,
        order_clause,
        limit_clause,
    })
}

#[derive(Clone)]
pub struct PgStore {
    pub pool: PgPool,
    pub http: Client,
}

impl PgStore {
    pub async fn connect(cfg: &AppConfig) -> Result<Self, ApiError> {
        let pool = PgPoolOptions::new()
            .max_connections(12)
            .acquire_timeout(std::time::Duration::from_secs(10))
            .connect(&cfg.database_url)
            .await
            .map_err(|e| ApiError::Internal(format!("PostgreSQL connect failed: {e}")))?;
        let http = Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .expect("reqwest client");
        Ok(Self { pool, http })
    }

    /// Executes a parameterized SELECT returning a JSON array of rows.
    pub async fn get_json(&self, table: &str, query: &str) -> Result<Value, ApiError> {
        let tbl = safe_ident(table)?;
        let parsed = parse_query_string(query, 1)?;
        let where_sql = if parsed.where_clauses.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", parsed.where_clauses.join(" AND "))
        };
        let inner = format!(
            "SELECT {} FROM {}{}{}{}",
            parsed.select_cols, tbl, where_sql, parsed.order_clause, parsed.limit_clause
        );
        let sql = format!("SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM ({inner}) t");
        let mut q = sqlx::query_scalar::<_, Value>(&sql);
        for b in &parsed.bind_vals {
            q = q.bind(b);
        }
        q.fetch_one(&self.pool)
            .await
            .map_err(|e| ApiError::Internal(format!("PostgreSQL GET failed on {table}: {e}")))
    }

    /// Executes a parameterized INSERT returning the inserted row(s) as a JSON array.
    pub async fn post_json(&self, table: &str, body: &Value) -> Result<Value, ApiError> {
        let tbl = safe_ident(table)?;
        let obj = body
            .as_object()
            .ok_or_else(|| ApiError::BadRequest("POST body must be a JSON object".into()))?;
        if obj.is_empty() {
            return Ok(json!([]));
        }
        let cols: Result<Vec<String>, ApiError> = obj.keys().map(|k| safe_ident(k)).collect();
        let col_list = cols?.join(", ");
        let sql = format!(
            "WITH ins AS (INSERT INTO {tbl} ({col_list}) SELECT {col_list} FROM jsonb_populate_record(NULL::{tbl}, $1::jsonb) RETURNING *) \
             SELECT COALESCE(json_agg(row_to_json(ins)), '[]'::json) FROM ins"
        );
        sqlx::query_scalar::<_, Value>(&sql)
            .bind(body)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| ApiError::Internal(format!("PostgreSQL INSERT failed on {table}: {e}")))
    }

    /// Executes a parameterized UPDATE returning updated row(s) as a JSON array.
    pub async fn patch_json(&self, table: &str, query: &str, body: &Value) -> Result<Value, ApiError> {
        let tbl = safe_ident(table)?;
        let obj = body
            .as_object()
            .ok_or_else(|| ApiError::BadRequest("PATCH body must be a JSON object".into()))?;
        if obj.is_empty() {
            return Ok(json!([]));
        }
        let parsed = parse_query_string(query, 2)?;
        let set_parts: Result<Vec<String>, ApiError> = obj
            .keys()
            .map(|k| {
                let col = safe_ident(k)?;
                Ok(format!("{col} = _src.{col}"))
            })
            .collect();
        let where_sql = if parsed.where_clauses.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", parsed.where_clauses.join(" AND "))
        };
        let sql = format!(
            "WITH upd AS (UPDATE {tbl} SET {} FROM jsonb_populate_record(NULL::{tbl}, $1::jsonb) AS _src{where_sql} RETURNING {tbl}.*) \
             SELECT COALESCE(json_agg(row_to_json(upd)), '[]'::json) FROM upd",
            set_parts?.join(", ")
        );
        let mut q = sqlx::query_scalar::<_, Value>(&sql).bind(body);
        for b in &parsed.bind_vals {
            q = q.bind(b);
        }
        q.fetch_one(&self.pool)
            .await
            .map_err(|e| ApiError::Internal(format!("PostgreSQL PATCH failed on {table}: {e}")))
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
