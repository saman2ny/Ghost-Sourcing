//! ============================================================================
//! Microservice 3: `portal-service` (Port 4003)
//! ============================================================================
//! SYNTAX: `tokio::try_join!` runs Supabase & Redis queries concurrently so
//! overview endpoints respond in milliseconds even with 50+ candidates.
//! BUSINESS LOGIC:
//! - Institute Admin: `/api/institute/overview` (scoped to caller's institute).
//! - Father Admin: `/api/admin/overview` & `/api/father/overview` (all institutes,
//!   all candidates, individual/personal users, platform summary) + institute
//!   status/quota management (`PATCH /api/admin/institutes/:id`).
//! - Personal / Individual User: `/api/personal/overview` & `/api/personal/logs`
//!   (self-service candidate profile, portal status, global summary, and logs).
//! - Enforces the `resumeAtMs` auto-unlock rule for Naukri 50/day `DAILY_LIMIT`.
//! ============================================================================

use std::collections::HashMap;
use std::sync::Arc;
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    response::IntoResponse,
    routing::{delete, get, patch, post},
    Json, Router,
};
use chrono::Utc;
use redis::{aio::ConnectionManager, AsyncCommands};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use shared_domain::{
    auth::{
        candidate_scope_query, personal_candidate_filter, require_father_admin,
        require_institute_id, verify_request_auth,
    },
    clients::{connect_redis, redis_del, redis_get_opt, SupabaseRest},
    config::AppConfig,
    error::ApiError,
    sanitize::{dedupe_clean_list, sanitize_text},
};
use tower_http::cors::{Any, CorsLayer};

#[derive(Clone)]
struct AppState {
    cfg: AppConfig,
    sb: SupabaseRest,
    redis: ConnectionManager,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatchInstituteBody {
    name: Option<String>,
    status: Option<String>,
    token_limit: Option<u64>,
    max_candidates: Option<u64>,
    granted_modules: Option<Vec<String>>,
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "portal-service", "version": "2.0.0" }))
}

/// Checks if a Naukri `DAILY_LIMIT` Redis flag has already passed its resume timestamp.
fn is_quota_flag_expired(flag: &Value) -> bool {
    if flag.get("code").and_then(|v| v.as_str()) != Some("DAILY_LIMIT") {
        return false;
    }
    let now_ms = Utc::now().timestamp_millis();
    if let Some(resume_ms) = flag.get("resumeAtMs").and_then(|v| v.as_i64()) {
        return now_ms > resume_ms + 120_000;
    }
    if let Some(det) = flag.get("detectedAt").and_then(|v| v.as_str()) {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(det) {
            return now_ms > dt.timestamp_millis() + 2 * 3_600_000 + 120_000;
        }
    }
    false
}

/// Enriches a list of candidate rows with applied_jobs stats and live Redis state.
async fn enrich_candidates(
    st: &AppState,
    students: Vec<Value>,
    app_limit: usize,
) -> (Vec<Value>, Vec<Value>) {
    let ids: Vec<String> = students
        .iter()
        .filter_map(|s| s.get("id").and_then(|v| v.as_str()).map(String::from))
        .collect();

    let mut applied_by_cand: HashMap<(String, String), (u64, u64, u64, Option<String>)> =
        HashMap::new();
    let mut applications: Vec<Value> = Vec::new();
    let mut latest_naukri_log_by_cand: HashMap<String, Value> = HashMap::new();
    if !ids.is_empty() {
        let in_list = ids.join(",");
        let app_q = format!(
            "select=id,candidate_id,module,title,company,status,url,location,applied_at&candidate_id=in.({})&order=applied_at.desc&limit={}",
            urlencoding::encode(&in_list),
            app_limit
        );
        let run_log_q = format!(
            "select=candidate_id,status,current_step,scout_stats,steps,updated_at,created_at&candidate_id=in.({})&module=eq.naukri&order=created_at.desc&limit=30",
            urlencoding::encode(&in_list)
        );
        let (app_res, log_res) = tokio::join!(
            st.sb.get_json("applied_jobs", &app_q),
            st.sb.get_json("candidate_run_logs", &run_log_q),
        );
        if let Ok(rows) = app_res {
            if let Some(arr) = rows.as_array() {
                applications = arr.clone();
                for row in arr {
                    let cid = row["candidate_id"].as_str().unwrap_or("").to_string();
                    let module = row["module"].as_str().unwrap_or("naukri").to_lowercase();
                    let status = row["status"].as_str().unwrap_or("");
                    let applied_at = row["applied_at"].as_str().map(String::from);
                    let entry = applied_by_cand
                        .entry((cid, module))
                        .or_insert((0, 0, 0, None));
                    match status {
                        "APPLIED" => entry.0 += 1,
                        "EXTERNAL_REDIRECT" => entry.1 += 1,
                        "FAILED" => entry.2 += 1,
                        _ => {}
                    }
                    if entry.3.is_none() && applied_at.is_some() {
                        entry.3 = applied_at;
                    }
                }
            }
        }
        if let Ok(log_rows) = log_res {
            if let Some(arr) = log_rows.as_array() {
                for row in arr {
                    let cid = row["candidate_id"].as_str().unwrap_or("").to_string();
                    if !cid.is_empty() && !latest_naukri_log_by_cand.contains_key(&cid) {
                        latest_naukri_log_by_cand.insert(cid, row.clone());
                    }
                }
            }
        }
    }

    let mut conn = st.redis.clone();
    let mut enriched = Vec::with_capacity(students.len());
    for mut s in students {
        let sid = s["id"].as_str().unwrap_or("").to_string();
        let lock_nk =
            redis_get_opt(&mut conn, &format!("autoshortlist:active-lock:{sid}:naukri")).await;
        let lock_in =
            redis_get_opt(&mut conn, &format!("autoshortlist:active-lock:{sid}:indeed")).await;
        let flag_raw =
            redis_get_opt(&mut conn, &format!("autoshortlist:naukri-flag:{sid}")).await;
        let scout_raw =
            redis_get_opt(&mut conn, &format!("autoshortlist:scout_counts:{sid}")).await;
        let g_stat_raw =
            redis_get_opt(&mut conn, &format!("autoshortlist:global-status:{sid}")).await;
        let g_match_raw =
            redis_get_opt(&mut conn, &format!("autoshortlist:global-matches:{sid}")).await;

        let mut naukri_flag: Value = Value::Null;
        if let Some(raw) = flag_raw {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                if is_quota_flag_expired(&parsed) {
                    redis_del(&mut conn, &format!("autoshortlist:naukri-flag:{sid}")).await;
                } else {
                    naukri_flag = parsed;
                }
            }
        }

        let nk_stats = applied_by_cand
            .get(&(sid.clone(), "naukri".into()))
            .cloned()
            .unwrap_or((0, 0, 0, None));
        let in_stats = applied_by_cand
            .get(&(sid.clone(), "indeed".into()))
            .cloned()
            .unwrap_or((0, 0, 0, None));

        let latest_nk = latest_naukri_log_by_cand.get(&sid);
        let log_running = latest_nk
            .and_then(|l| {
                let st_str = l["status"].as_str().unwrap_or("");
                if st_str != "RUNNING" && st_str != "IN_PROGRESS" {
                    return Some(false);
                }
                let ts = l["updated_at"].as_str().or_else(|| l["created_at"].as_str())?;
                let dt = chrono::DateTime::parse_from_rfc3339(ts).ok()?;
                Some((Utc::now().timestamp() - dt.timestamp()) < 180)
            })
            .unwrap_or(false);

        let nk_state = if lock_nk.is_some() || log_running {
            "RUNNING"
        } else if naukri_flag.get("code").and_then(|v| v.as_str()) == Some("DAILY_LIMIT") {
            "QUOTA_PAUSED"
        } else {
            "IDLE"
        };
        let in_state = if lock_in.is_some() { "RUNNING" } else { "IDLE" };

        let scout = latest_nk.and_then(|l| l.get("scout_stats"));
        let active_query_key = scout
            .and_then(|sc| {
                sc["activeKeyword"]
                    .as_str()
                    .or_else(|| sc["activeQueryKey"].as_str())
                    .map(|k| k.split("__").next().unwrap_or(k).to_string())
            });
        let current_page = scout.and_then(|sc| {
            sc["startPage"]
                .as_u64()
                .or_else(|| sc["nextPage"].as_u64().map(|n| n.saturating_sub(1).max(1)))
        });
        let total_jobs_avail = scout.and_then(|sc| {
            sc["totalJobsAvailable"]
                .as_u64()
                .or_else(|| sc["locationTotal"].as_u64())
        });
        let total_scanned = scout.and_then(|sc| sc["totalScannedSoFar"].as_u64());
        let native_ready = scout.and_then(|sc| sc["nativeReady"].as_u64());
        let query_cursors = scout
            .and_then(|sc| sc.get("query_cursors"))
            .cloned()
            .unwrap_or(Value::Null);
        let current_step = latest_nk
            .and_then(|l| l["current_step"].as_str())
            .map(String::from);

        let mut recent_attempts: Vec<Value> = Vec::new();
        if let Some(steps) = latest_nk.and_then(|l| l["steps"].as_array()) {
            for step in steps.iter().rev() {
                if step["step"].as_str() != Some("apply_attempt") {
                    continue;
                }
                let det = &step["detail"];
                recent_attempts.push(json!({
                    "at": step["at"].as_str().unwrap_or(""),
                    "title": det["title"].as_str().unwrap_or("Role"),
                    "company": det["company"].as_str().unwrap_or(""),
                    "outcome": det["outcome"].as_str().unwrap_or("SKIPPED"),
                    "reason": det["failedBadge"].as_str().map(|b| format!("Failed: {b}"))
                        .unwrap_or_else(|| det["reason"].as_str().unwrap_or("").to_string()),
                    "message": det["message"].as_str().unwrap_or(""),
                    "url": det["url"].as_str().unwrap_or(""),
                }));
                if recent_attempts.len() >= 12 {
                    break;
                }
            }
        }

        let mut global_summary = json!({ "total": 0, "applied": 0, "topScore": 0 });
        if let Some(raw) = g_match_raw {
            if let Ok(Value::Array(list)) = serde_json::from_str::<Value>(&raw) {
                let total = list.len();
                let applied = list
                    .iter()
                    .filter(|x| x["status"].as_str() == Some("APPLIED"))
                    .count();
                let top_score = list
                    .iter()
                    .filter_map(|x| x["matchScore"].as_u64())
                    .max()
                    .unwrap_or(0);
                global_summary =
                    json!({ "total": total, "applied": applied, "topScore": top_score });
            }
        }

        if let Some(obj) = s.as_object_mut() {
            obj.insert("naukriFlag".into(), naukri_flag);
            obj.insert(
                "scoutCounts".into(),
                scout_raw
                    .and_then(|r| serde_json::from_str(&r).ok())
                    .unwrap_or(Value::Null),
            );
            obj.insert(
                "globalStatus".into(),
                g_stat_raw
                    .and_then(|r| serde_json::from_str(&r).ok())
                    .unwrap_or(Value::Null),
            );
            obj.insert("globalSummary".into(), global_summary);
            obj.insert(
                "portalRuns".into(),
                json!({
                    "naukri": {
                        "state": nk_state,
                        "applied": nk_stats.0,
                        "external": nk_stats.1,
                        "failed": nk_stats.2,
                        "lastRunAt": nk_stats.3,
                        "activeQueryKey": active_query_key,
                        "currentPage": current_page,
                        "totalJobsAvailable": total_jobs_avail,
                        "totalScannedSoFar": total_scanned,
                        "nativeReady": native_ready,
                        "queryCursors": query_cursors,
                        "currentStep": current_step,
                        "recentAttempts": recent_attempts,
                    },
                    "indeed": {
                        "state": in_state,
                        "applied": in_stats.0,
                        "external": in_stats.1,
                        "failed": in_stats.2,
                        "lastRunAt": in_stats.3,
                    }
                }),
            );
        }
        enriched.push(s);
    }

    (enriched, applications)
}

/// Institute Admin Dashboard overview (candidates + live Redis flags + logs).
async fn overview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let inst_id = require_institute_id(&claims)?;
    let enc_inst = urlencoding::encode(&inst_id);

    let inst_q = format!(
        "select=id,name,status,tokens_used,token_limit,max_candidates,candidates_created_count,granted_modules&id=eq.{enc_inst}"
    );
    let cand_q = format!(
        "select=id,institute_id,locked_full_name,email,phone,current_location,total_experience_years,granted_modules,target_roles,target_regions,approved_keywords,status,naukri_status,indeed_status,global_status,auto_apply_paused,created_at&institute_id=eq.{enc_inst}&order=created_at.desc"
    );

    let (inst_rows, cand_rows) = tokio::try_join!(
        st.sb.get_json("institutes", &inst_q),
        st.sb.get_json("candidates", &cand_q),
    )?;

    let institute = inst_rows.get(0).cloned().unwrap_or(Value::Null);
    let students = cand_rows.as_array().cloned().unwrap_or_default();
    let (enriched, applications) = enrich_candidates(&st, students, 300).await;

    Ok(Json(json!({
        "institute": institute,
        "students": enriched,
        "applications": applications,
    })))
}

/// Father Admin Platform-wide overview (all institutes, all candidates, personal users, KPIs).
async fn father_overview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    require_father_admin(&claims)?;

    let inst_q = "select=id,name,status,tokens_used,token_limit,max_candidates,candidates_created_count,granted_modules,created_at&order=created_at.desc";
    let cand_q = "select=id,institute_id,locked_full_name,email,phone,current_location,total_experience_years,granted_modules,target_roles,target_regions,approved_keywords,status,naukri_status,indeed_status,global_status,auto_apply_paused,created_at&order=created_at.desc&limit=500";

    let (inst_rows, cand_rows) = tokio::try_join!(
        st.sb.get_json("institutes", inst_q),
        st.sb.get_json("candidates", cand_q),
    )?;

    let institutes = inst_rows.as_array().cloned().unwrap_or_default();
    let students = cand_rows.as_array().cloned().unwrap_or_default();
    let (enriched, applications) = enrich_candidates(&st, students, 500).await;

    let active_institutes = institutes
        .iter()
        .filter(|i| i["status"].as_str() == Some("ACTIVE"))
        .count();
    let total_tokens_used: u64 = institutes
        .iter()
        .filter_map(|i| i["tokens_used"].as_u64())
        .sum();
    let total_token_limit: u64 = institutes
        .iter()
        .filter_map(|i| i["token_limit"].as_u64())
        .sum();
    let individual_candidates = enriched
        .iter()
        .filter(|s| s["institute_id"].is_null() || s["institute_id"].as_str() == Some(""))
        .count();
    let active_runs = enriched
        .iter()
        .filter(|s| {
            s["portalRuns"]["naukri"]["state"].as_str() == Some("RUNNING")
                || s["portalRuns"]["indeed"]["state"].as_str() == Some("RUNNING")
                || s["globalStatus"]["state"].as_str() == Some("RUNNING")
        })
        .count();

    let mut r_conn = st.redis.clone();
    let raw_recharge = redis_get_opt(&mut r_conn, "autoshortlist:token_recharge_requests").await;
    let raw_seat = redis_get_opt(&mut r_conn, "autoshortlist:seat_topup_requests").await;
    let recharge_requests: Vec<Value> = raw_recharge
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r["status"].as_str() == Some("PENDING"))
        .collect();
    let seat_topup_requests: Vec<Value> = raw_seat
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r["status"].as_str() == Some("PENDING"))
        .collect();

    Ok(Json(json!({
        "summary": {
            "totalInstitutes": institutes.len(),
            "activeInstitutes": active_institutes,
            "totalCandidates": enriched.len(),
            "individualCandidates": individual_candidates,
            "totalApplications": applications.len(),
            "activeRuns": active_runs,
            "totalTokensUsed": total_tokens_used,
            "totalTokenLimit": total_token_limit,
        },
        "institutes": institutes,
        "students": enriched,
        "applications": applications,
        "rechargeRequests": recharge_requests,
        "seatTopupRequests": seat_topup_requests,
    })))
}

/// Father Admin: updates an institute's status, seat limit, token limit, or granted modules.
async fn patch_institute(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<PatchInstituteBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    require_father_admin(&claims)?;

    let mut patch = serde_json::Map::new();
    if let Some(v) = body.name {
        let clean = sanitize_text(&v, 120);
        if !clean.is_empty() {
            patch.insert("name".into(), json!(clean));
        }
    }
    if let Some(v) = body.status {
        let upper = v.trim().to_uppercase();
        if !matches!(upper.as_str(), "ACTIVE" | "SUSPENDED" | "PAUSED" | "INACTIVE") {
            return Err(ApiError::BadRequest("Invalid institute status".into()));
        }
        patch.insert("status".into(), json!(upper));
    }
    if let Some(v) = body.token_limit {
        patch.insert("token_limit".into(), json!(v));
    }
    if let Some(v) = body.max_candidates {
        patch.insert("max_candidates".into(), json!(v));
    }
    if let Some(v) = body.granted_modules {
        patch.insert("granted_modules".into(), json!(dedupe_clean_list(&v, 10)));
    }
    if patch.is_empty() {
        return Err(ApiError::BadRequest("No valid fields to update".into()));
    }

    let q = format!("id=eq.{}", urlencoding::encode(&id));
    let updated = st.sb.patch_json("institutes", &q, &Value::Object(patch)).await?;
    Ok(Json(json!({
        "ok": true,
        "institute": updated.get(0).cloned().unwrap_or(Value::Null)
    })))
}

/// Personal / Individual (Layman) User self-service overview.
async fn personal_overview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;

    let cand_q = format!(
        "select=id,institute_id,locked_full_name,email,phone,current_location,total_experience_years,granted_modules,target_roles,target_regions,approved_keywords,status,naukri_status,indeed_status,global_status,auto_apply_paused,created_at&{filter}&limit=1"
    );
    let cand_rows = st.sb.get_json("candidates", &cand_q).await?;
    let students = cand_rows.as_array().cloned().unwrap_or_default();
    if students.is_empty() {
        return Err(ApiError::NotFound("Candidate profile not found for this account".into()));
    }
    let (mut enriched, applications) = enrich_candidates(&st, students, 200).await;
    let candidate = enriched.pop().unwrap_or(Value::Null);
    let cid = candidate["id"].as_str().unwrap_or("");
    let mut r_conn = st.redis.clone();
    let used: u64 = if !cid.is_empty() {
        redis_get_opt(&mut r_conn, &format!("autoshortlist:personal_tokens:{cid}"))
            .await
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0)
    } else {
        0
    };
    let limit: u64 = if !cid.is_empty() {
        redis_get_opt(&mut r_conn, &format!("autoshortlist:personal_token_limit:{cid}"))
            .await
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(250_000)
    } else {
        250_000
    };

    Ok(Json(json!({
        "candidate": candidate,
        "applications": applications,
        "tokenUsage": { "used": used, "limit": limit },
    })))
}

/// Personal / Individual User: returns recent application logs for their own profile.
async fn personal_logs(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let filter = personal_candidate_filter(&claims)?;
    let cand_rows = st
        .sb
        .get_json("candidates", &format!("select=id&{filter}&limit=1"))
        .await?;
    let cid = cand_rows
        .get(0)
        .and_then(|c| c["id"].as_str())
        .ok_or_else(|| ApiError::NotFound("Candidate profile not found".into()))?;

    let q = format!(
        "select=id,candidate_id,module,title,company,status,url,location,applied_at&candidate_id=eq.{}&order=applied_at.desc&limit=200",
        urlencoding::encode(cid)
    );
    let rows = st.sb.get_json("applied_jobs", &q).await?;
    Ok(Json(json!({ "applications": rows })))
}

/// Returns recent application logs for a single candidate (Father Admin, Institute Admin, or owner).
async fn candidate_logs(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &id)?;
    let check = st
        .sb
        .get_json("candidates", &format!("select=id&{scope_q}&limit=1"))
        .await?;
    if check.as_array().map(|a| a.is_empty()).unwrap_or(true) {
        return Err(ApiError::NotFound("Candidate not found".into()));
    }
    let q = format!(
        "select=id,candidate_id,module,title,company,status,url,location,applied_at&candidate_id=eq.{}&order=applied_at.desc&limit=200",
        urlencoding::encode(&id)
    );
    let rows = st.sb.get_json("applied_jobs", &q).await?;
    Ok(Json(json!({ "applications": rows })))
}

/// Phase 1: Resumes a paused portal session (`PAUSED_FOR_VERIFICATION` / `COOLDOWN`)
/// after native verification, clearing Redis pause keys so the worker can resume cleanly.
async fn resume_portal_session(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path((portal, candidate_id)): Path<(String, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let scope_q = candidate_scope_query(&claims, &candidate_id)?;
    let check = st
        .sb
        .get_json("candidates", &format!("select=id&{scope_q}&limit=1"))
        .await?;
    if check.as_array().map(|a| a.is_empty()).unwrap_or(true) {
        return Err(ApiError::NotFound("Candidate not found".into()));
    }
    let clean_portal = sanitize_text(&portal, 24).to_lowercase();
    if !matches!(clean_portal.as_str(), "naukri" | "indeed" | "linkedin" | "global") {
        return Err(ApiError::BadRequest("Unsupported portal".into()));
    }

    let mut conn = st.redis.clone();
    redis_del(&mut conn, &format!("portal:paused:{clean_portal}:{candidate_id}")).await;
    redis_del(&mut conn, &format!("autoshortlist:{clean_portal}-flag:{candidate_id}")).await;

    // Best-effort update portal_sessions table (safe even before migration 006 runs)
    let _ = st
        .sb
        .patch_json(
            "portal_sessions",
            &format!(
                "candidate_id=eq.{}&portal=eq.{}",
                urlencoding::encode(&candidate_id),
                urlencoding::encode(&clean_portal)
            ),
            &json!({
                "status": "ACTIVE",
                "pause_reason": Value::Null,
                "paused_at": Value::Null,
                "last_verified_at": Utc::now().to_rfc3339(),
                "updated_at": Utc::now().to_rfc3339(),
            }),
        )
        .await;

    Ok(Json(json!({
        "ok": true,
        "resumed": true,
        "portal": clean_portal,
        "candidateId": candidate_id
    })))
}

/// Phase 1 Co-Pilot: lists `PENDING_REVIEW` jobs scoped to the caller's candidates.
async fn list_copilot_pending(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let cand_q = if claims.role == "FATHER_ADMIN" {
        "select=id,locked_full_name&limit=500".to_string()
    } else if let Ok(inst_id) = require_institute_id(&claims) {
        format!(
            "select=id,locked_full_name&institute_id=eq.{}&limit=500",
            urlencoding::encode(&inst_id)
        )
    } else {
        let f = personal_candidate_filter(&claims)?;
        format!("select=id,locked_full_name&{f}&limit=1")
    };

    let cands = st.sb.get_json("candidates", &cand_q).await?;
    let mut name_by_id: HashMap<String, String> = HashMap::new();
    let mut ids: Vec<String> = Vec::new();
    if let Some(arr) = cands.as_array() {
        for c in arr {
            if let Some(id) = c["id"].as_str() {
                ids.push(id.to_string());
                name_by_id.insert(
                    id.to_string(),
                    c["locked_full_name"].as_str().unwrap_or("Candidate").to_string(),
                );
            }
        }
    }
    if ids.is_empty() {
        return Ok(Json(json!({ "items": [] })));
    }
    let in_list = ids.join(",");
    let q = format!(
        "select=id,candidate_id,module,title,company,url,status,fit_score,ats_platform,signed_pdf_url,suggested_answers,applied_at&candidate_id=in.({})&status=eq.PENDING_REVIEW&order=applied_at.desc&limit=100",
        urlencoding::encode(&in_list)
    );
    let rows = st.sb.get_json("applied_jobs", &q).await.unwrap_or_else(|_| json!([]));
    let mut out = Vec::new();
    if let Some(arr) = rows.as_array() {
        for r in arr {
            let mut obj = r.clone();
            if let Some(m) = obj.as_object_mut() {
                let cid = r["candidate_id"].as_str().unwrap_or("");
                m.insert(
                    "candidate_name".into(),
                    json!(name_by_id.get(cid).cloned().unwrap_or_else(|| "Candidate".into())),
                );
            }
            out.push(obj);
        }
    }
    Ok(Json(json!({ "items": out })))
}

/// Phase 1 Co-Pilot: marks a `PENDING_REVIEW` job as manually submitted (`APPLIED`).
async fn mark_copilot_submitted(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let rows = st
        .sb
        .get_json(
            "applied_jobs",
            &format!("select=id,candidate_id&id=eq.{}&limit=1", urlencoding::encode(&id)),
        )
        .await?;
    let cand_id = rows
        .get(0)
        .and_then(|r| r["candidate_id"].as_str())
        .ok_or_else(|| ApiError::NotFound("Co-Pilot item not found".into()))?;
    let _scope = candidate_scope_query(&claims, cand_id)?;

    let _ = st
        .sb
        .patch_json(
            "applied_jobs",
            &format!("id=eq.{}", urlencoding::encode(&id)),
            &json!({
                "status": "APPLIED",
                "pipeline_stage": "APPLIED",
                "updated_at": Utc::now().to_rfc3339(),
            }),
        )
        .await?;

    Ok(Json(json!({ "ok": true, "id": id, "status": "APPLIED" })))
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct InterviewRecord {
    id: String,
    institute_id: Option<String>,
    institute_name: Option<String>,
    candidate_id: String,
    candidate_name: String,
    company: String,
    role: String,
    source: String,
    round: String,
    status: String,
    interview_date: Option<String>,
    ctc_offered: Option<String>,
    notes: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateInterviewBody {
    candidate_id: String,
    company: String,
    role: String,
    source: Option<String>,
    round: Option<String>,
    status: Option<String>,
    interview_date: Option<String>,
    ctc_offered: Option<String>,
    notes: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInterviewBody {
    company: Option<String>,
    role: Option<String>,
    source: Option<String>,
    round: Option<String>,
    status: Option<String>,
    interview_date: Option<String>,
    ctc_offered: Option<String>,
    notes: Option<String>,
}

fn interview_bucket_key(inst_id: Option<&str>) -> String {
    match inst_id.filter(|s| !s.is_empty()) {
        Some(id) => format!("autoshortlist:interviews:{id}"),
        None => "autoshortlist:interviews:direct".to_string(),
    }
}

async fn load_interview_bucket(conn: &mut ConnectionManager, key: &str) -> Vec<InterviewRecord> {
    redis_get_opt(conn, key)
        .await
        .and_then(|s| serde_json::from_str::<Vec<InterviewRecord>>(&s).ok())
        .unwrap_or_default()
}

async fn save_interview_bucket(
    conn: &mut ConnectionManager,
    key: &str,
    items: &[InterviewRecord],
) -> Result<(), ApiError> {
    let serialized = serde_json::to_string(items)
        .map_err(|e| ApiError::Internal(format!("Serialize interviews failed: {e}")))?;
    let _: () = conn
        .set(key, serialized)
        .await
        .map_err(|e| ApiError::Internal(format!("Redis save failed: {e}")))?;
    let _: Result<usize, _> = conn.sadd("autoshortlist:interviews:buckets", key).await;
    Ok(())
}

/// Lists interview tracker records scoped strictly to caller's institute (or all for Super Admin).
async fn list_interviews(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let mut r_conn = st.redis.clone();

    if claims.role == "FATHER_ADMIN" {
        let keys: Vec<String> = r_conn
            .smembers("autoshortlist:interviews:buckets")
            .await
            .unwrap_or_default();
        let mut all: Vec<InterviewRecord> = Vec::new();
        for k in keys {
            all.extend(load_interview_bucket(&mut r_conn, &k).await);
        }
        all.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        return Ok(Json(json!({ "interviews": all })));
    }

    if claims.role == "INSTITUTE_ADMIN" {
        let inst_id = require_institute_id(&claims)?;
        let key = interview_bucket_key(Some(&inst_id));
        let mut items = load_interview_bucket(&mut r_conn, &key).await;
        items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        return Ok(Json(json!({ "interviews": items })));
    }

    // Direct / Candidate Member: return only their own records
    let filter = personal_candidate_filter(&claims)?;
    let rows = st
        .sb
        .get_json("candidates", &format!("select=id,institute_id&{filter}&limit=1"))
        .await?;
    let cand = rows.get(0).cloned().unwrap_or(Value::Null);
    let cid = cand["id"].as_str().unwrap_or("").to_string();
    let key = interview_bucket_key(cand["institute_id"].as_str());
    let mut items: Vec<InterviewRecord> = load_interview_bucket(&mut r_conn, &key)
        .await
        .into_iter()
        .filter(|i| i.candidate_id == cid)
        .collect();
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(Json(json!({ "interviews": items })))
}

/// Creates a new interview round tracking record for a candidate inside caller's institute.
async fn create_interview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<CreateInterviewBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let company = sanitize_text(&body.company, 120);
    let role = sanitize_text(&body.role, 120);
    if company.is_empty() || role.is_empty() {
        return Err(ApiError::BadRequest("Company and Role are required".into()));
    }

    let scope_q = candidate_scope_query(&claims, &body.candidate_id)?;
    let crows = st
        .sb
        .get_json(
            "candidates",
            &format!("select=id,institute_id,locked_full_name&{scope_q}&limit=1"),
        )
        .await?;
    let cand = crows
        .get(0)
        .ok_or_else(|| ApiError::NotFound("Candidate not found in your organization".into()))?;

    let cand_id = cand["id"].as_str().unwrap_or(&body.candidate_id).to_string();
    let cand_name = cand["locked_full_name"]
        .as_str()
        .unwrap_or("Candidate")
        .to_string();
    let inst_id = cand["institute_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(String::from);

    let inst_name = if let Some(ref iid) = inst_id {
        st.sb
            .get_json(
                "institutes",
                &format!("select=name&id=eq.{}&limit=1", urlencoding::encode(iid)),
            )
            .await
            .ok()
            .and_then(|v| v.get(0)?.get("name")?.as_str().map(String::from))
    } else {
        Some("Direct Candidate".to_string())
    };

    let now = Utc::now();
    let rec = InterviewRecord {
        id: format!("intv_{}_{}", now.timestamp_millis(), cand_id.chars().take(6).collect::<String>()),
        institute_id: inst_id.clone(),
        institute_name: inst_name,
        candidate_id: cand_id,
        candidate_name: cand_name,
        company,
        role,
        source: sanitize_text(body.source.as_deref().unwrap_or("Naukri"), 40),
        round: sanitize_text(body.round.as_deref().unwrap_or("Screening"), 60),
        status: sanitize_text(body.status.as_deref().unwrap_or("SCHEDULED"), 40).to_uppercase(),
        interview_date: body
            .interview_date
            .as_deref()
            .map(|s| sanitize_text(s, 40))
            .filter(|s| !s.is_empty()),
        ctc_offered: body
            .ctc_offered
            .as_deref()
            .map(|s| sanitize_text(s, 60))
            .filter(|s| !s.is_empty()),
        notes: body
            .notes
            .as_deref()
            .map(|s| sanitize_text(s, 400))
            .filter(|s| !s.is_empty()),
        created_at: now.to_rfc3339(),
        updated_at: now.to_rfc3339(),
    };

    let key = interview_bucket_key(inst_id.as_deref());
    let mut r_conn = st.redis.clone();
    let mut list = load_interview_bucket(&mut r_conn, &key).await;
    list.insert(0, rec.clone());
    save_interview_bucket(&mut r_conn, &key, &list).await?;

    Ok(Json(json!({ "ok": true, "interview": rec })))
}

/// Updates an existing interview record (round, status, date, CTC, notes).
async fn update_interview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<UpdateInterviewBody>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let mut r_conn = st.redis.clone();

    let candidate_buckets: Vec<String> = if claims.role == "FATHER_ADMIN" {
        r_conn
            .smembers("autoshortlist:interviews:buckets")
            .await
            .unwrap_or_default()
    } else if claims.role == "INSTITUTE_ADMIN" {
        vec![interview_bucket_key(Some(&require_institute_id(&claims)?))]
    } else {
        let filter = personal_candidate_filter(&claims)?;
        let rows = st
            .sb
            .get_json("candidates", &format!("select=institute_id&{filter}&limit=1"))
            .await?;
        vec![interview_bucket_key(
            rows.get(0).and_then(|r| r["institute_id"].as_str()),
        )]
    };

    for key in candidate_buckets {
        let mut list = load_interview_bucket(&mut r_conn, &key).await;
        if let Some(item) = list.iter_mut().find(|x| x.id == id) {
            let _scope = candidate_scope_query(&claims, &item.candidate_id)?;
            if let Some(v) = body.company.as_deref() {
                let c = sanitize_text(v, 120);
                if !c.is_empty() {
                    item.company = c;
                }
            }
            if let Some(v) = body.role.as_deref() {
                let r = sanitize_text(v, 120);
                if !r.is_empty() {
                    item.role = r;
                }
            }
            if let Some(v) = body.source.as_deref() {
                item.source = sanitize_text(v, 40);
            }
            if let Some(v) = body.round.as_deref() {
                item.round = sanitize_text(v, 60);
            }
            if let Some(v) = body.status.as_deref() {
                item.status = sanitize_text(v, 40).to_uppercase();
            }
            if let Some(v) = body.interview_date.as_deref() {
                let s = sanitize_text(v, 40);
                item.interview_date = if s.is_empty() { None } else { Some(s) };
            }
            if let Some(v) = body.ctc_offered.as_deref() {
                let s = sanitize_text(v, 60);
                item.ctc_offered = if s.is_empty() { None } else { Some(s) };
            }
            if let Some(v) = body.notes.as_deref() {
                let s = sanitize_text(v, 400);
                item.notes = if s.is_empty() { None } else { Some(s) };
            }
            item.updated_at = Utc::now().to_rfc3339();
            let updated = item.clone();
            save_interview_bucket(&mut r_conn, &key, &list).await?;
            return Ok(Json(json!({ "ok": true, "interview": updated })));
        }
    }

    Err(ApiError::NotFound("Interview record not found".into()))
}

/// Deletes an interview tracker record within caller's scope.
async fn delete_interview(
    State(st): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let claims = verify_request_auth(&headers, &st.cfg.jwt_secret)?;
    let mut r_conn = st.redis.clone();

    let candidate_buckets: Vec<String> = if claims.role == "FATHER_ADMIN" {
        r_conn
            .smembers("autoshortlist:interviews:buckets")
            .await
            .unwrap_or_default()
    } else if claims.role == "INSTITUTE_ADMIN" {
        vec![interview_bucket_key(Some(&require_institute_id(&claims)?))]
    } else {
        let filter = personal_candidate_filter(&claims)?;
        let rows = st
            .sb
            .get_json("candidates", &format!("select=institute_id&{filter}&limit=1"))
            .await?;
        vec![interview_bucket_key(
            rows.get(0).and_then(|r| r["institute_id"].as_str()),
        )]
    };

    for key in candidate_buckets {
        let mut list = load_interview_bucket(&mut r_conn, &key).await;
        if let Some(pos) = list.iter().position(|x| x.id == id) {
            let _scope = candidate_scope_query(&claims, &list[pos].candidate_id)?;
            list.remove(pos);
            save_interview_bucket(&mut r_conn, &key, &list).await?;
            return Ok(Json(json!({ "ok": true, "id": id })));
        }
    }

    Err(ApiError::NotFound("Interview record not found".into()))
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let cfg = AppConfig::from_env(4003);
    let port = cfg.port;
    let sb = SupabaseRest::new(&cfg);
    let redis = connect_redis(&cfg.redis_url)
        .await
        .expect("Redis connection required");
    let state = Arc::new(AppState { cfg, sb, redis });

    let app = Router::new()
        .route("/health", get(health))
        // Institute Admin
        .route("/api/institute/overview", get(overview))
        .route("/api/institute/students/:id/logs", get(candidate_logs))
        // Father Admin
        .route("/api/admin/overview", get(father_overview))
        .route("/api/father/overview", get(father_overview))
        .route("/api/admin/institutes/:id", patch(patch_institute))
        .route("/api/father/institutes/:id", patch(patch_institute))
        // Personal / Individual User
        .route("/api/personal/overview", get(personal_overview))
        .route("/api/candidate/overview", get(personal_overview))
        .route("/api/me/overview", get(personal_overview))
        .route("/api/personal/logs", get(personal_logs))
        // Phase 1: Safety State Machine Resume & Co-Pilot Review Queue
        .route("/api/portal/sessions/:portal/:candidate_id/resume", post(resume_portal_session))
        .route("/api/copilot/pending", get(list_copilot_pending))
        .route("/api/copilot/:id/mark-submitted", post(mark_copilot_submitted))
        // Per-Institute Candidate Interview & Round Tracker
        .route("/api/interviews", get(list_interviews).post(create_interview))
        .route("/api/interviews/:id", patch(update_interview).delete(delete_interview))
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        )
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("portal-service listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
