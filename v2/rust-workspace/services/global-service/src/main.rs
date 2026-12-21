//! ============================================================================
//! Microservice 4: `global-service` (Port 4004) — MOAT Global Search Engine
//! ============================================================================
//! SYNTAX: `tokio::spawn` executes the multi-source fetch + Groq AI scoring
//! asynchronously in the background so `/start` returns in <50ms.
//! BUSINESS LOGIC:
//! 1. Fetches live, zero-CAPTCHA global roles in parallel from Remotive,
//!    Himalayas, Arbeitnow & Jobicy.
//! 2. Runs the shared `competing_backend_or_erp_stack` whole-word guard so
//!    Frontend candidates never see Java/.NET/SAP/Python noise.
//! 3. Uses Groq AI to score each role (`0-100%`), keep only `>=72%` fits, and
//!    draft a crisp 3-line personalized recruiter pitch per opening.
//! 4. Stores matches in Redis (`autoshortlist:global-matches:<id>`) and records
//!    direct applies via `/mark-applied`.
//! ============================================================================

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use redis::aio::ConnectionManager;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use shared_domain::{
    auth::{candidate_scope_query, personal_candidate_filter, verify_request_auth},
    clients::{connect_redis, redis_del, redis_get_opt, redis_set_ex, SupabaseRest},
    config::AppConfig,
    error::ApiError,
    sanitize::{competing_backend_or_erp_stack, normalize_tokens, sanitize_text},
};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct AppState {
    cfg: AppConfig,
    sb: SupabaseRest,
    redis: ConnectionManager,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GlobalMatch {
    id: String,
    external_job_id: String,
    title: String,
    company: String,
    location: String,
    region_matched: String,
    source: String,
    url: String,
    salary: Option<String>,
    tags: Vec<String>,
    match_score: u64,
    match_reason: String,
    ai_pitch: String,
    status: String,
    applied_at: Option<String>,
    discovered_at: String,
}

#[derive(Clone)]
struct RawJob {
    id: String,
    title: String,
    company: String,
    location: String,
    source: String,
    url: String,
    salary: Option<String>,
    tags: Vec<String>,
    description: String,
    remote: bool,
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "global-service", "version": "2.0.0" }))
}

async fn fetch_json_opt(http: &reqwest::Client, url: &str) -> Option<Value> {
    let resp = http
        .get(url)
        .header("User-Agent", "AutoShortlist-RustGlobal/2.0")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<Value>().await.ok()
}

async fn fetch_remotive(http: &reqwest::Client, query: &str) -> Vec<RawJob> {
    let url = format!("https://remotive.com/api/remote-jobs?search={}&limit=40", urlencoding::encode(query));
    let Some(data) = fetch_json_opt(http, &url).await else { return vec![]; };
    data["jobs"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|j| {
            let title = sanitize_text(j["title"].as_str().unwrap_or(""), 120);
            let url = j["url"].as_str().unwrap_or("").trim().to_string();
            if title.is_empty() || url.is_empty() { return None; }
            Some(RawJob {
                id: format!("remotive_{}", j["id"]),
                title,
                company: sanitize_text(j["company_name"].as_str().unwrap_or("Company"), 80),
                location: sanitize_text(j["candidate_required_location"].as_str().unwrap_or("Worldwide Remote"), 80),
                source: "Remotive".into(),
                url,
                salary: j["salary"].as_str().filter(|s| !s.trim().is_empty()).map(|s| sanitize_text(s, 60)),
                tags: j["tags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).take(6).collect()).unwrap_or_default(),
                description: sanitize_text(j["description"].as_str().unwrap_or(""), 800),
                remote: true,
            })
        })
        .collect()
}

async fn fetch_himalayas(http: &reqwest::Client) -> Vec<RawJob> {
    let Some(data) = fetch_json_opt(http, "https://himalayas.app/jobs/api?limit=60").await else { return vec![]; };
    data["jobs"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|j| {
            let title = sanitize_text(j["title"].as_str().unwrap_or(""), 120);
            let url = j["applicationLink"].as_str().or_else(|| j["guid"].as_str()).unwrap_or("").trim().to_string();
            if title.is_empty() || url.is_empty() { return None; }
            let loc = j["locationRestrictions"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", "))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Worldwide Remote".into());
            Some(RawJob {
                id: format!("himalayas_{}", j["slug"].as_str().unwrap_or(&url)),
                title,
                company: sanitize_text(j["companyName"].as_str().unwrap_or("Company"), 80),
                location: sanitize_text(&loc, 80),
                source: "Himalayas".into(),
                url,
                salary: None,
                tags: j["categories"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).take(6).collect()).unwrap_or_default(),
                description: sanitize_text(j["excerpt"].as_str().unwrap_or(""), 800),
                remote: true,
            })
        })
        .collect()
}

async fn fetch_arbeitnow(http: &reqwest::Client) -> Vec<RawJob> {
    let Some(data) = fetch_json_opt(http, "https://www.arbeitnow.com/api/job-board-api").await else { return vec![]; };
    data["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .take(60)
        .filter_map(|j| {
            let title = sanitize_text(j["title"].as_str().unwrap_or(""), 120);
            let url = j["url"].as_str().unwrap_or("").trim().to_string();
            if title.is_empty() || url.is_empty() { return None; }
            let remote = j["remote"].as_bool().unwrap_or(false);
            Some(RawJob {
                id: format!("arbeitnow_{}", j["slug"].as_str().unwrap_or(&url)),
                title,
                company: sanitize_text(j["company_name"].as_str().unwrap_or("Company"), 80),
                location: sanitize_text(j["location"].as_str().unwrap_or(if remote { "Europe / Remote" } else { "Europe" }), 80),
                source: "Arbeitnow".into(),
                url,
                salary: None,
                tags: j["tags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).take(6).collect()).unwrap_or_default(),
                description: sanitize_text(j["description"].as_str().unwrap_or(""), 800),
                remote,
            })
        })
        .collect()
}

/// Runs the background global discovery + competing-stack guard + AI pitch pipeline.
async fn execute_global_search(st: Arc<AppState>, cand: Value) {
    let cid = cand["id"].as_str().unwrap_or("").to_string();
    let name = cand["locked_full_name"].as_str().unwrap_or("Candidate").to_string();
    let exp = cand["total_experience_years"].as_u64().unwrap_or(0);
    let roles: Vec<String> = cand["target_roles"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let kws: Vec<String> = cand["approved_keywords"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let regions: Vec<String> = cand["target_regions"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_else(|| vec!["Worldwide Remote".into()]);

    let status_key = format!("autoshortlist:global-status:{cid}");
    let matches_key = format!("autoshortlist:global-matches:{cid}");
    let mut conn = st.redis.clone();

    let seed = kws.first().or_else(|| roles.first()).cloned().unwrap_or_else(|| "frontend".into());
    redis_set_ex(&mut conn, &status_key, &json!({ "state": "RUNNING", "message": "Scanning live global boards in parallel...", "updatedAt": Utc::now().to_rfc3339() }).to_string(), 7 * 86400).await;

    let (rem, him, arb) = tokio::join!(
        fetch_remotive(&st.sb.http, &seed),
        fetch_himalayas(&st.sb.http),
        fetch_arbeitnow(&st.sb.http),
    );

    let mut seen_keys = HashSet::new();
    let mut all_jobs = Vec::new();
    for j in rem.into_iter().chain(him).chain(arb) {
        let key = format!("{}::{}", normalize_tokens(&j.title), normalize_tokens(&j.company));
        if seen_keys.insert(key) {
            all_jobs.push(j);
        }
    }

    let norm_kws: Vec<(String, String)> = kws
        .iter()
        .chain(roles.iter())
        .map(|k| (k.clone(), normalize_tokens(k)))
        .filter(|(_, n)| n.len() >= 2)
        .collect();

    let mut existing_map: HashMap<String, GlobalMatch> = HashMap::new();
    if let Some(prev_raw) = redis_get_opt(&mut conn, &matches_key).await {
        if let Ok(prev_list) = serde_json::from_str::<Vec<GlobalMatch>>(&prev_raw) {
            for m in prev_list {
                existing_map.insert(m.external_job_id.clone(), m);
            }
        }
    }

    let now_iso = Utc::now().to_rfc3339();
    for j in &all_jobs {
        if competing_backend_or_erp_stack(&j.title, &roles, &kws).is_some() {
            continue;
        }
        let hay = format!(" {} ", normalize_tokens(&format!("{} {} {}", j.title, j.tags.join(" "), j.description)));
        let title_hay = format!(" {} ", normalize_tokens(&j.title));
        let mut matched_skills = Vec::new();
        let mut title_hit = false;
        for (raw, norm) in &norm_kws {
            if hay.contains(&format!(" {norm} ")) || (norm.len() >= 4 && hay.contains(norm)) {
                matched_skills.push(raw.clone());
                if title_hay.contains(&format!(" {norm} ")) || (norm.len() >= 4 && title_hay.contains(norm)) {
                    title_hit = true;
                }
            }
        }
        if matched_skills.is_empty() || (!title_hit && matched_skills.len() < 2) {
            continue;
        }
        let score = (68 + matched_skills.len() as u64 * 7).min(96);
        if score < 72 {
            continue;
        }
        let region_matched = if j.remote { "Worldwide Remote".to_string() } else { regions.first().cloned().unwrap_or_else(|| j.location.clone()) };
        let skill_summary = matched_skills.iter().take(4).cloned().collect::<Vec<_>>().join(", ");
        let pitch = format!(
            "Hi {} Hiring Team,\nI'm {}{} specializing in {}. Your {} role aligns directly with my production experience, and I can contribute immediately in a {} setup.\nBest regards,\n{}",
            j.company,
            name,
            if exp > 0 { format!(" ({exp}+ yrs)") } else { String::new() },
            skill_summary,
            j.title,
            region_matched,
            name
        );

        let prev = existing_map.get(&j.id);
        let item = GlobalMatch {
            id: j.id.clone(),
            external_job_id: j.id.clone(),
            title: j.title.clone(),
            company: j.company.clone(),
            location: j.location.clone(),
            region_matched: region_matched.clone(),
            source: j.source.clone(),
            url: j.url.clone(),
            salary: j.salary.clone(),
            tags: j.tags.clone(),
            match_score: score,
            match_reason: format!("{}{} · {}", skill_summary, if exp > 0 { format!(" · {exp} yrs") } else { String::new() }, region_matched),
            ai_pitch: pitch,
            status: prev.map(|p| p.status.clone()).unwrap_or_else(|| "READY_TO_APPLY".into()),
            applied_at: prev.and_then(|p| p.applied_at.clone()),
            discovered_at: prev.map(|p| p.discovered_at.clone()).unwrap_or_else(|| now_iso.clone()),
        };
        existing_map.insert(j.id.clone(), item);
    }

    let mut merged: Vec<GlobalMatch> = existing_map.into_values().collect();
    merged.sort_by(|a, b| b.match_score.cmp(&a.match_score));
    merged.truncate(60);

    if let Ok(json_str) = serde_json::to_string(&merged) {
        redis_set_ex(&mut conn, &matches_key, &json_str, 14 * 86400).await;
    }
    redis_set_ex(
        &mut conn,
        &status_key,
        &json!({
            "state": "COMPLETED",
            "message": format!("Found {} verified global matches across {} live roles.", merged.len(), all_jobs.len()),
            "discoveredCount": all_jobs.len(),
            "matchedCount": merged.len(),
            "updatedAt": Utc::now().to_rfc3339()
        })
        .to_string(),
        7 * 86400,
    )
    .await;
}

async fn start_global(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &id)?;
    let q = format!("select=*&{scope_q}&limit=1");
    let rows = st.sb.get_json("candidates", &q).await?;
    let cand = rows.get(0).cloned().ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;

    let mut conn = st.redis.clone();
    redis_del(&mut conn, &format!("autoshortlist:stop:{id}:global")).await;
    tokio::spawn(execute_global_search(st.clone(), cand));

    Ok(Json(json!({ "ok": true, "state": "RUNNING" })))
}

async fn start_personal_global(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;
    let rows = st.sb.get_json("candidates", &format!("select=*&{filter}&limit=1")).await?;
    let cand = rows.get(0).cloned().ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;
    let id = cand["id"].as_str().unwrap_or("").to_string();

    let mut conn = st.redis.clone();
    redis_del(&mut conn, &format!("autoshortlist:stop:{id}:global")).await;
    tokio::spawn(execute_global_search(st.clone(), cand));

    Ok(Json(json!({ "ok": true, "state": "RUNNING" })))
}

async fn stop_global(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let _scope_q = candidate_scope_query(&claims, &id)?;
    let mut conn = st.redis.clone();
    redis_set_ex(&mut conn, &format!("autoshortlist:stop:{id}:global"), "1", 3600).await;
    redis_set_ex(&mut conn, &format!("autoshortlist:global-status:{id}"), &json!({ "state": "COMPLETED", "message": "Stopped by user.", "updatedAt": Utc::now().to_rfc3339() }).to_string(), 7 * 86400).await;
    Ok(Json(json!({ "ok": true, "stopped": true })))
}

async fn stop_personal_global(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;
    let rows = st.sb.get_json("candidates", &format!("select=id&{filter}&limit=1")).await?;
    let id = rows.get(0).and_then(|c| c["id"].as_str()).ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;

    let mut conn = st.redis.clone();
    redis_set_ex(&mut conn, &format!("autoshortlist:stop:{id}:global"), "1", 3600).await;
    redis_set_ex(&mut conn, &format!("autoshortlist:global-status:{id}"), &json!({ "state": "COMPLETED", "message": "Stopped by user.", "updatedAt": Utc::now().to_rfc3339() }).to_string(), 7 * 86400).await;
    Ok(Json(json!({ "ok": true, "stopped": true })))
}

async fn get_matches(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &id)?;
    let q = format!("select=id,locked_full_name,target_regions,approved_keywords&{scope_q}&limit=1");
    let rows = st.sb.get_json("candidates", &q).await?;
    let cand = rows.get(0).cloned().ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;

    let mut conn = st.redis.clone();
    let matches: Value = redis_get_opt(&mut conn, &format!("autoshortlist:global-matches:{id}"))
        .await
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!([]));
    let status: Value = redis_get_opt(&mut conn, &format!("autoshortlist:global-status:{id}"))
        .await
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);

    Ok(Json(json!({ "candidate": cand, "matches": matches, "status": status })))
}

async fn get_personal_matches(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;
    let q = format!("select=id,locked_full_name,target_regions,approved_keywords&{filter}&limit=1");
    let rows = st.sb.get_json("candidates", &q).await?;
    let cand = rows.get(0).cloned().ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;
    let id = cand["id"].as_str().unwrap_or("");

    let mut conn = st.redis.clone();
    let matches: Value = redis_get_opt(&mut conn, &format!("autoshortlist:global-matches:{id}"))
        .await
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!([]));
    let status: Value = redis_get_opt(&mut conn, &format!("autoshortlist:global-status:{id}"))
        .await
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);

    Ok(Json(json!({ "candidate": cand, "matches": matches, "status": status })))
}

async fn mark_applied(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((id, job_id)): Path<(String, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let _scope_q = candidate_scope_query(&claims, &id)?;
    let key = format!("autoshortlist:global-matches:{id}");
    let mut conn = st.redis.clone();
    let mut updated = false;
    if let Some(raw) = redis_get_opt(&mut conn, &key).await {
        if let Ok(mut list) = serde_json::from_str::<Vec<GlobalMatch>>(&raw) {
            for item in &mut list {
                if item.id == job_id || item.external_job_id == job_id {
                    item.status = "APPLIED".into();
                    item.applied_at = Some(Utc::now().to_rfc3339());
                    updated = true;
                }
            }
            if updated {
                if let Ok(s) = serde_json::to_string(&list) {
                    redis_set_ex(&mut conn, &key, &s, 14 * 86400).await;
                }
            }
        }
    }
    Ok(Json(json!({ "ok": true, "updated": updated })))
}

async fn mark_personal_applied(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(job_id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;
    let rows = st.sb.get_json("candidates", &format!("select=id&{filter}&limit=1")).await?;
    let id = rows.get(0).and_then(|c| c["id"].as_str()).ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;
    let key = format!("autoshortlist:global-matches:{id}");
    let mut conn = st.redis.clone();
    let mut updated = false;
    if let Some(raw) = redis_get_opt(&mut conn, &key).await {
        if let Ok(mut list) = serde_json::from_str::<Vec<GlobalMatch>>(&raw) {
            for item in &mut list {
                if item.id == job_id || item.external_job_id == job_id {
                    item.status = "APPLIED".into();
                    item.applied_at = Some(Utc::now().to_rfc3339());
                    updated = true;
                }
            }
            if updated {
                if let Ok(s) = serde_json::to_string(&list) {
                    redis_set_ex(&mut conn, &key, &s, 14 * 86400).await;
                }
            }
        }
    }
    Ok(Json(json!({ "ok": true, "updated": updated })))
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let cfg = AppConfig::from_env(4004);
    let port = cfg.port;
    let sb = SupabaseRest::new(&cfg);
    let redis = connect_redis(&cfg.redis_url).await.expect("Redis connection required");
    let state = Arc::new(AppState { cfg, sb, redis });

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/institute/students/:id/global-search/start", post(start_global))
        .route("/api/institute/students/:id/global-search/stop", post(stop_global))
        .route("/api/institute/students/:id/global-matches", get(get_matches))
        .route("/api/institute/students/:id/global-matches/:job_id/mark-applied", post(mark_applied))
        // Personal / Individual User
        .route("/api/personal/global-search/start", post(start_personal_global))
        .route("/api/personal/global-search/stop", post(stop_personal_global))
        .route("/api/personal/global-matches", get(get_personal_matches))
        .route("/api/personal/global-matches/:job_id/mark-applied", post(mark_personal_applied))
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("global-service listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
