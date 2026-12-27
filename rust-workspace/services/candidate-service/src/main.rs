//! ============================================================================
//! Microservice 2: `candidate-service` (Port 4002)
//! ============================================================================
//! SYNTAX: Axum `Path(id)` extracts `:id` from the URL; `Json(body)` parses and
//! validates typed Rust structs automatically (rejecting malformed JSON with 400).
//! BUSINESS LOGIC:
//! - Role-aware candidate updates (Father Admin: any candidate; Institute Admin:
//!   scoped to `institute_id`; Personal/Individual User: own profile via
//!   `PATCH /api/personal/profile` or `/api/institute/students/:id`).
//! - Runs sanitized Groq AI Keyword generation with automatic non-JSON-mode
//!   fallback if Groq ever returns `400 json_validate_failed`.
//! ============================================================================

use std::sync::Arc;
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use shared_domain::{
    auth::{
        candidate_scope_query, is_father_admin, personal_candidate_filter, require_institute_id,
        verify_request_auth,
    },
    clients::PgStore,
    config::AppConfig,
    error::ApiError,
    sanitize::{dedupe_clean_list, sanitize_text},
};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct AppState {
    cfg: AppConfig,
    sb: PgStore,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatchCandidateBody {
    email: Option<String>,
    phone: Option<String>,
    current_location: Option<String>,
    target_roles: Option<Vec<String>>,
    target_regions: Option<Vec<String>>,
    approved_keywords: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiKeywordsBody {
    role_prompt: Option<String>,
    replace_existing: Option<bool>,
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "candidate-service", "version": "2.0.0" }))
}

/// Lists candidates (Father Admin sees all; Institute Admin sees their institute).
async fn list_candidates(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let q = if is_father_admin(&claims) {
        "select=id,institute_id,locked_full_name,email,phone,current_location,total_experience_years,target_roles,target_regions,approved_keywords,naukri_status,status,created_at&order=created_at.desc&limit=500".to_string()
    } else {
        let inst_id = require_institute_id(&claims)?;
        format!(
            "select=id,institute_id,locked_full_name,email,phone,current_location,total_experience_years,target_roles,target_regions,approved_keywords,naukri_status,status,created_at&institute_id=eq.{}&order=created_at.desc",
            urlencoding::encode(&inst_id)
        )
    };
    let rows = st.sb.get_json("candidates", &q).await?;
    Ok(Json(json!({ "candidates": rows })))
}

fn build_candidate_patch(body: PatchCandidateBody) -> Result<Value, ApiError> {
    let mut patch = serde_json::Map::new();
    if let Some(v) = body.email {
        patch.insert("email".into(), json!(sanitize_text(&v, 140)));
    }
    if let Some(v) = body.phone {
        patch.insert("phone".into(), json!(sanitize_text(&v, 40)));
    }
    if let Some(v) = body.current_location {
        patch.insert("current_location".into(), json!(sanitize_text(&v, 80)));
    }
    if let Some(v) = body.target_roles {
        patch.insert("target_roles".into(), json!(dedupe_clean_list(&v, 15)));
    }
    if let Some(v) = body.target_regions {
        patch.insert("target_regions".into(), json!(dedupe_clean_list(&v, 12)));
    }
    if let Some(v) = body.approved_keywords {
        patch.insert("approved_keywords".into(), json!(dedupe_clean_list(&v, 30)));
    }
    if patch.is_empty() {
        return Err(ApiError::BadRequest("No valid fields to update".into()));
    }
    Ok(Value::Object(patch))
}

/// Updates sanitized candidate fields (Father Admin, Institute Admin, or owning Personal user).
async fn patch_candidate(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<PatchCandidateBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let q = candidate_scope_query(&claims, &id)?;
    let patch = build_candidate_patch(body)?;
    let updated = st.sb.patch_json("candidates", &q, &patch).await?;
    Ok(Json(json!({ "ok": true, "student": updated.get(0).cloned().unwrap_or(Value::Null) })))
}

/// Personal / Individual User: updates their own candidate profile.
async fn patch_personal_profile(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<PatchCandidateBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let q = personal_candidate_filter(&claims)?;
    let patch = build_candidate_patch(body)?;
    let updated = st.sb.patch_json("candidates", &q, &patch).await?;
    Ok(Json(json!({ "ok": true, "candidate": updated.get(0).cloned().unwrap_or(Value::Null) })))
}

async fn run_ai_keywords_for_scope(
    st: &AppState,
    scope_q: &str,
    body: AiKeywordsBody,
) -> Result<Value, ApiError> {
    if st.cfg.groq_api_key.trim().is_empty() {
        return Err(ApiError::Internal("GROQ_API_KEY is not configured".into()));
    }

    let role_prompt = sanitize_text(body.role_prompt.as_deref().unwrap_or(""), 240);
    if role_prompt.is_empty() {
        return Err(ApiError::BadRequest("rolePrompt is required".into()));
    }

    let system = "You generate job-search keywords for a candidate. Return ONLY a valid JSON object {\"target_roles\": string[], \"approved_keywords\": string[]} with 12-20 crisp technical keywords covering ALL roles/stacks explicitly mentioned in roleInput. Never invent unrequested backend/ERP stacks.";
    let user = format!(
        "roleInput: {}\nOutput JSON: {{\"target_roles\":[\"...\"],\"approved_keywords\":[\"...\"]}}",
        role_prompt
    );

    let call_groq = |json_mode: bool| {
        let mut payload = json!({
            "model": st.cfg.groq_model,
            "temperature": 0.2,
            "max_tokens": 1024,
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        });
        if json_mode {
            payload["response_format"] = json!({ "type": "json_object" });
        }
        st.sb
            .http
            .post("https://api.groq.com/openai/v1/chat/completions")
            .header("Authorization", format!("Bearer {}", st.cfg.groq_api_key))
            .json(&payload)
            .send()
    };

    let mut resp = call_groq(true)
        .await
        .map_err(|e| ApiError::Internal(format!("Groq request error: {e}")))?;
    if resp.status().as_u16() == 400 {
        resp = call_groq(false)
            .await
            .map_err(|e| ApiError::Internal(format!("Groq fallback error: {e}")))?;
    }
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(ApiError::Internal(format!(
            "Groq failed: {}",
            &txt[..txt.len().min(240)]
        )));
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| ApiError::Internal(format!("Groq decode failed: {e}")))?;

    let used_tokens = data["usage"]["total_tokens"].as_u64().unwrap_or(0);
    if used_tokens > 0 {
        let cq = format!("select=institute_id&{scope_q}");
        if let Ok(crows) = st.sb.get_json("candidates", &cq).await {
            if let Some(inst_id) = crows.get(0).and_then(|r| r["institute_id"].as_str()).filter(|s| !s.is_empty()) {
                let iq = format!("select=tokens_used&id=eq.{}", urlencoding::encode(inst_id));
                if let Ok(rows) = st.sb.get_json("institutes", &iq).await {
                    if let Some(cur) = rows.get(0).and_then(|r| r["tokens_used"].as_u64()) {
                        let _ = st
                            .sb
                            .patch_json(
                                "institutes",
                                &format!("id=eq.{}", urlencoding::encode(inst_id)),
                                &json!({ "tokens_used": cur.saturating_add(used_tokens) }),
                            )
                            .await;
                    }
                }
            }
        }
    }

    let content = data["choices"][0]["message"]["content"].as_str().unwrap_or("");
    let parsed: Value = serde_json::from_str(content).unwrap_or_else(|_| {
        if let (Some(s), Some(e)) = (content.find('{'), content.rfind('}')) {
            serde_json::from_str(&content[s..=e]).unwrap_or_else(|_| json!({}))
        } else {
            json!({})
        }
    });

    let ai_roles: Vec<String> = parsed["target_roles"]
        .as_array()
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_else(|| vec![role_prompt.clone()]);
    let ai_kws: Vec<String> = parsed["approved_keywords"]
        .as_array()
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_default();

    let clean_roles = dedupe_clean_list(&ai_roles, 10);
    let mut final_kws = dedupe_clean_list(&ai_kws, 25);

    if !body.replace_existing.unwrap_or(true) {
        let q = format!("select=approved_keywords&{scope_q}");
        if let Ok(rows) = st.sb.get_json("candidates", &q).await {
            if let Some(existing) = rows.get(0).and_then(|r| r["approved_keywords"].as_array()) {
                let mut merged: Vec<String> = existing
                    .iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect();
                merged.extend(final_kws);
                final_kws = dedupe_clean_list(&merged, 25);
            }
        }
    }

    st.sb
        .patch_json(
            "candidates",
            scope_q,
            &json!({ "target_roles": clean_roles, "approved_keywords": final_kws }),
        )
        .await?;

    Ok(json!({
        "ok": true,
        "target_roles": clean_roles,
        "approved_keywords": final_kws
    }))
}

/// Generates Naukri/Global keywords via Groq AI for any authorized caller.
async fn generate_ai_keywords(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<AiKeywordsBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &id)?;
    let out = run_ai_keywords_for_scope(&st, &scope_q, body).await?;
    Ok(Json(out))
}

/// Personal / Individual User: generates AI keywords for their own profile.
async fn generate_personal_ai_keywords(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<AiKeywordsBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = personal_candidate_filter(&claims)?;
    let out = run_ai_keywords_for_scope(&st, &scope_q, body).await?;
    Ok(Json(out))
}

/// Phase 2: Thin-CV Onboarding Gate + Deterministic 6-Template Assignment.
/// Requires at least 2 concrete outcome bullets per work role before enabling auto-tailoring.
fn evaluate_thin_cv_gate(cand: &Value) -> Value {
    let cid = cand["id"].as_str().unwrap_or("default");
    let templates = [
        "executive-classic",
        "modern-split",
        "compact-tech",
        "clean-minimal",
        "structured-grid",
        "senior-chronological",
    ];
    let mut hash: u64 = 5381;
    for b in cid.bytes() {
        hash = hash.wrapping_mul(33).wrapping_add(b as u64);
    }
    let template_id = templates[(hash as usize) % templates.len()];

    let mut thin_roles: Vec<String> = Vec::new();
    let mut roles_count: usize = 0;

    if let Some(roles) = cand
        .get("master_resume_json")
        .and_then(|m| m.get("roles"))
        .and_then(|r| r.as_array())
        .filter(|a| !a.is_empty())
    {
        roles_count = roles.len();
        for r in roles {
            let bullets = r["bullets"]
                .as_array()
                .map(|b| {
                    b.iter()
                        .filter_map(|v| v.as_str())
                        .filter(|s| s.trim().len() >= 20)
                        .count()
                })
                .unwrap_or(0);
            if bullets < 2 {
                let title = r["role"].as_str().unwrap_or("Role");
                let comp = r["company"].as_str().unwrap_or("Company");
                thin_roles.push(format!("{title} @ {comp} ({bullets}/2 bullets)"));
            }
        }
    } else if let Some(emps) = cand
        .get("cv_rating_breakdown")
        .and_then(|b| b.get("naukriProfile"))
        .and_then(|n| n.get("employments"))
        .and_then(|e| e.as_array())
        .filter(|a| !a.is_empty())
    {
        roles_count = emps.len();
        for e in emps {
            let desc = e["description"].as_str().unwrap_or("");
            let bullets = desc
                .split(|c| c == '\n' || c == '•')
                .map(str::trim)
                .filter(|s| s.len() >= 20)
                .count();
            if bullets < 2 {
                let title = e["designation"].as_str().unwrap_or("Role");
                let comp = e["company"].as_str().unwrap_or("Company");
                thin_roles.push(format!("{title} @ {comp} ({bullets}/2 bullets)"));
            }
        }
    }

    if roles_count == 0 {
        return json!({
            "ok": false,
            "code": "PROFILE_NEEDS_DETAIL",
            "templateId": template_id,
            "rolesCount": 0,
            "thinRoles": ["Work Experience / Projects"],
            "message": "Add at least 1 work role or project with 2–3 concrete outcome bullets before enabling AI tailoring."
        });
    }
    if !thin_roles.is_empty() {
        return json!({
            "ok": false,
            "code": "PROFILE_NEEDS_DETAIL",
            "templateId": template_id,
            "rolesCount": roles_count,
            "thinRoles": thin_roles,
            "message": "Some roles have fewer than 2 concrete project/outcome bullets. Add short differentiating details to unlock fact-locked tailoring."
        });
    }
    json!({
        "ok": true,
        "templateId": template_id,
        "rolesCount": roles_count,
        "thinRoles": [],
        "message": "Profile meets fact-locked tailoring completeness requirements."
    })
}

async fn get_cv_readiness(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &id)?;
    let rows = st
        .sb
        .get_json("candidates", &format!("select=*&{scope_q}&limit=1"))
        .await?;
    let cand = rows
        .get(0)
        .ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;
    Ok(Json(evaluate_thin_cv_gate(cand)))
}

async fn get_personal_cv_readiness(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = personal_candidate_filter(&claims)?;
    let rows = st
        .sb
        .get_json("candidates", &format!("select=*&{scope_q}&limit=1"))
        .await?;
    let cand = rows
        .get(0)
        .ok_or_else(|| ApiError::NotFound("Candidate not found".into()))?;
    Ok(Json(evaluate_thin_cv_gate(cand)))
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let cfg = AppConfig::from_env(4002);
    let port = cfg.port;
    let sb = PgStore::connect(&cfg).await.expect("PostgreSQL pool connection failed");
    let state = Arc::new(AppState { cfg, sb });

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/institute/candidates", get(list_candidates))
        .route("/api/institute/students/:id", patch(patch_candidate))
        .route("/api/institute/students/:id/ai-keywords", post(generate_ai_keywords))
        .route("/api/candidates/:id/ai-keywords", post(generate_ai_keywords))
        .route("/api/institute/students/:id/cv-readiness", get(get_cv_readiness))
        // Personal / Individual User
        .route("/api/personal/profile", patch(patch_personal_profile))
        .route("/api/personal/ai-keywords", post(generate_personal_ai_keywords))
        .route("/api/personal/cv-readiness", get(get_personal_cv_readiness))
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        )
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("candidate-service listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
