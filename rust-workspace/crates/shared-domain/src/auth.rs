//! ============================================================================
//! JWT Authentication & Role-Based Access Control (`auth.rs`)
//! ============================================================================
//! SYNTAX: `Claims` is a `serde` struct decoded by `jsonwebtoken::decode`.
//! `extract_bearer_token` reads either the `Authorization: Bearer <token>` header
//! or the `as_token=<token>` cookie so browser & API clients both work cleanly.
//! BUSINESS LOGIC: Enforces strict tenant isolation (Father Admin, Institute Admin,
//! Individual User) using the exact same JWT secret and claims as the live stack.
//! ============================================================================

use axum::http::HeaderMap;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use crate::error::ApiError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthClaims {
    pub id: String,
    pub email: String,
    pub role: String,
    #[serde(default)]
    pub institute_id: Option<String>,
    #[serde(default)]
    pub candidate_id: Option<String>,
    #[serde(default)]
    pub must_change_password: Option<bool>,
    pub exp: usize,
}

/// Extracts JWT from `Authorization: Bearer ...` header or `as_token` cookie.
pub fn extract_token(headers: &HeaderMap) -> Option<String> {
    if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(cookie_hdr) = headers.get("cookie").and_then(|v| v.to_str().ok()) {
        for part in cookie_hdr.split(';') {
            let trimmed = part.trim();
            if let Some(val) = trimmed.strip_prefix("as_token=") {
                let tok = val.trim();
                if !tok.is_empty() {
                    return Some(tok.to_string());
                }
            }
        }
    }
    None
}

/// Verifies the JWT signature & expiry and returns strongly-typed `AuthClaims`.
pub fn verify_request_auth(headers: &HeaderMap, jwt_secret: &str) -> Result<AuthClaims, ApiError> {
    let token = extract_token(headers)
        .ok_or_else(|| ApiError::Unauthorized("Authentication required".to_string()))?;

    let decoded = decode::<AuthClaims>(
        &token,
        &DecodingKey::from_secret(jwt_secret.as_bytes()),
        &Validation::default(),
    )
    .map_err(|_| ApiError::Unauthorized("Invalid or expired session token".to_string()))?;

    Ok(decoded.claims)
}

/// Signs a new 7-day JWT for a logged-in user.
pub fn sign_token(claims: &AuthClaims, jwt_secret: &str) -> Result<String, ApiError> {
    encode(
        &Header::default(),
        claims,
        &EncodingKey::from_secret(jwt_secret.as_bytes()),
    )
    .map_err(|e| ApiError::Internal(format!("JWT signing failed: {e}")))
}

/// Helper: Ensures the caller is a Father Admin (`FATHER_ADMIN`).
pub fn require_father_admin(claims: &AuthClaims) -> Result<(), ApiError> {
    if claims.role != "FATHER_ADMIN" {
        return Err(ApiError::Forbidden("Father Admin access required".to_string()));
    }
    Ok(())
}

/// Helper: Returns true if the caller is a Father Admin.
pub fn is_father_admin(claims: &AuthClaims) -> bool {
    claims.role == "FATHER_ADMIN"
}

/// Helper: Returns true if the caller is a Personal / Individual (non-admin) user.
pub fn is_personal_user(claims: &AuthClaims) -> bool {
    claims.role != "FATHER_ADMIN" && claims.role != "INSTITUTE_ADMIN"
}

/// Helper: Ensures the caller is an Institute Admin (or Father Admin with an institute) and returns `institute_id`.
pub fn require_institute_id(claims: &AuthClaims) -> Result<String, ApiError> {
    if claims.role != "INSTITUTE_ADMIN" && claims.role != "FATHER_ADMIN" {
        return Err(ApiError::Forbidden("Institute Admin access required".to_string()));
    }
    claims
        .institute_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| ApiError::BadRequest("No institute linked to user".to_string()))
}

/// Helper: Builds the Supabase PostgREST filter query for accessing a specific candidate `id`
/// according to the caller's role:
/// - `FATHER_ADMIN`: any candidate by `id`
/// - `INSTITUTE_ADMIN`: candidate by `id` scoped to caller's `institute_id`
/// - Personal / Individual user: only their own `candidate_id` (or matching `email`)
pub fn candidate_scope_query(claims: &AuthClaims, candidate_id: &str) -> Result<String, ApiError> {
    let enc_id = urlencoding::encode(candidate_id);
    if claims.role == "FATHER_ADMIN" {
        return Ok(format!("id=eq.{enc_id}"));
    }
    if claims.role == "INSTITUTE_ADMIN" {
        let inst_id = require_institute_id(claims)?;
        return Ok(format!("id=eq.{enc_id}&institute_id=eq.{}", urlencoding::encode(&inst_id)));
    }
    if let Some(cid) = claims.candidate_id.as_deref().filter(|s| !s.trim().is_empty()) {
        if cid != candidate_id {
            return Err(ApiError::Forbidden("You can only access your own profile".to_string()));
        }
        return Ok(format!("id=eq.{enc_id}"));
    }
    // Fallback for personal users whose JWT only carries email
    if !claims.email.trim().is_empty() {
        return Ok(format!("id=eq.{enc_id}&email=eq.{}", urlencoding::encode(&claims.email)));
    }
    Err(ApiError::Forbidden("Candidate profile not linked to user".to_string()))
}

/// Helper: Builds the Supabase filter to locate the logged-in Personal/Individual user's candidate row.
pub fn personal_candidate_filter(claims: &AuthClaims) -> Result<String, ApiError> {
    if let Some(cid) = claims.candidate_id.as_deref().filter(|s| !s.trim().is_empty()) {
        return Ok(format!("id=eq.{}", urlencoding::encode(cid)));
    }
    if !claims.email.trim().is_empty() {
        return Ok(format!("email=eq.{}", urlencoding::encode(&claims.email)));
    }
    Err(ApiError::BadRequest("No candidate profile linked to this account".to_string()))
}
