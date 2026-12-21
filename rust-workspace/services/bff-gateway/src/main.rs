//! ============================================================================
//! Microservice 5: `bff-gateway` (Port 4000) — Zero-Collision API Gateway
//! ============================================================================
//! SYNTAX: Axum's `fallback(proxy_handler)` inspects every incoming `/api/*`
//! request path + HTTP method and forwards it to the exact owning Rust
//! microservice (or to the Playwright-sidecar legacy gateway for browser jobs).
//! BUSINESS LOGIC: Gives our Angular Micro-Frontend Shell ONE clean origin
//! (`/api/*`) with full CORS, zero port collision, and zero coupling between MFEs.
//! ============================================================================

use std::sync::Arc;
use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::json;
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct GatewayState {
    http: reqwest::Client,
    auth_url: String,
    candidate_url: String,
    portal_url: String,
    global_url: String,
    legacy_url: String,
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "bff-gateway", "version": "2.0.0" }))
}

/// Routes each `/api/*` call to its dedicated microservice cleanly.
fn pick_upstream<'a>(st: &'a GatewayState, method: &Method, path: &str) -> &'a str {
    if path == "/api/auth/me" || path == "/api/auth/logout" || path == "/api/auth/login" {
        return &st.auth_url;
    }
    if path.contains("/global-search/") || path.contains("/global-matches") {
        return &st.global_url;
    }
    if path.starts_with("/api/portal/sessions/")
        || path.starts_with("/api/copilot/")
        || path == "/api/interviews"
        || path.starts_with("/api/interviews/")
        || path == "/api/institute/overview"
        || path == "/api/admin/overview"
        || path == "/api/father/overview"
        || path == "/api/personal/overview"
        || path == "/api/candidate/overview"
        || path == "/api/me/overview"
        || path == "/api/personal/logs"
        || path.ends_with("/logs")
        || (method == Method::PATCH
            && (path.starts_with("/api/admin/institutes/")
                || path.starts_with("/api/father/institutes/")))
    {
        return &st.portal_url;
    }
    if path.ends_with("/ai-keywords")
        || path.ends_with("/cv-readiness")
        || path == "/api/personal/profile"
        || path == "/api/institute/candidates"
        || (method == Method::PATCH && path.starts_with("/api/institute/students/"))
    {
        return &st.candidate_url;
    }
    // Browser-worker triggers (login, portal-setup, Naukri/Indeed auto-apply, scout-counts)
    // route seamlessly to the live Playwright-sidecar gateway with zero disruption.
    &st.legacy_url
}

async fn proxy_handler(State(st): State<Arc<GatewayState>>, req: Request) -> Response {
    let method = req.method().clone();
    let uri = req.uri().clone();
    let path = uri.path().to_string();
    let query = uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    let upstream = pick_upstream(&st, &method, &path);
    let target_url = format!("{}{}{}", upstream.trim_end_matches('/'), path, query);

    let req_headers = req.headers().clone();
    let body_bytes = match axum::body::to_bytes(req.into_body(), 10 * 1024 * 1024).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, Json(json!({ "error": "Payload too large" }))).into_response(),
    };

    let mut builder = st.http.request(method, &target_url);
    for (k, v) in req_headers.iter() {
        let name = k.as_str().to_lowercase();
        if name == "host" || name == "content-length" {
            continue;
        }
        builder = builder.header(k, v);
    }
    if !body_bytes.is_empty() {
        builder = builder.body(body_bytes);
    }

    match builder.send().await {
        Ok(resp) => {
            let status = resp.status();
            let mut out_headers = HeaderMap::new();
            for (k, v) in resp.headers().iter() {
                let name = k.as_str().to_lowercase();
                if name == "transfer-encoding" || name == "connection" {
                    continue;
                }
                out_headers.append(k.clone(), v.clone());
            }
            let bytes = resp.bytes().await.unwrap_or_default();
            (status, out_headers, Body::from(bytes)).into_response()
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Upstream unavailable: {e}") })),
        )
            .into_response(),
    }
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let port: u16 = std::env::var("PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(4000);
    let state = Arc::new(GatewayState {
        http: reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .expect("http client"),
        auth_url: std::env::var("AUTH_SERVICE_URL").unwrap_or_else(|_| "http://auth-service:4001".into()),
        candidate_url: std::env::var("CANDIDATE_SERVICE_URL").unwrap_or_else(|_| "http://candidate-service:4002".into()),
        portal_url: std::env::var("PORTAL_SERVICE_URL").unwrap_or_else(|_| "http://portal-service:4003".into()),
        global_url: std::env::var("GLOBAL_SERVICE_URL").unwrap_or_else(|_| "http://global-service:4004".into()),
        legacy_url: std::env::var("LEGACY_API_URL").unwrap_or_else(|_| "http://api-gateway:3001".into()),
    });

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/health", get(health))
        .fallback(proxy_handler)
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("bff-gateway listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
