//! ============================================================================
//! Microservice 1: `auth-service` (Port 4001)
//! ============================================================================
//! SYNTAX: `Arc<AppState>` wraps our shared immutable config & HTTP client so
//! every Axum handler receives a cheap pointer clone across async threads.
//! BUSINESS LOGIC: Handles session identity (`/api/auth/me`) and clean logout
//! (`/api/auth/logout`) using the exact same JWT cookie/header contract as v1.
//! ============================================================================

use std::sync::Arc;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde_json::json;
use shared_domain::{auth::verify_request_auth, config::AppConfig, error::ApiError};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct AppState {
    cfg: AppConfig,
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "auth-service", "version": "2.0.0" }))
}

/// Returns the currently authenticated user's claims (role, email, institute_id).
async fn me(State(st): State<Arc<AppState>>, headers: HeaderMap) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    Ok(Json(json!({
        "user": {
            "id": claims.id,
            "email": claims.email,
            "role": claims.role,
            "institute_id": claims.institute_id,
            "candidate_id": claims.candidate_id,
            "must_change_password": claims.must_change_password.unwrap_or(false)
        }
    })))
}

/// Clears the `as_token` cookie cleanly on sign-out.
async fn logout() -> impl IntoResponse {
    let mut headers = HeaderMap::new();
    headers.insert(
        "set-cookie",
        "as_token=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax".parse().unwrap(),
    );
    (StatusCode::OK, headers, Json(json!({ "ok": true })))
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let cfg = AppConfig::from_env(4001);
    let port = cfg.port;
    let state = Arc::new(AppState { cfg });

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/auth/me", get(me))
        .route("/api/auth/logout", post(logout))
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("auth-service listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
