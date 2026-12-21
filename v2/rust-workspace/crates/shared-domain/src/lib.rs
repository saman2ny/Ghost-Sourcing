//! ============================================================================
//! `shared-domain` — Common Domain Logic, Auth, Sanitization & Clients
//! ============================================================================
//! SYNTAX: `pub mod <name>;` exposes each submodule so all 5 Rust microservices
//! import the exact same types, JWT checks, and competing-stack guard.
//! BUSINESS LOGIC: Single source of truth — zero duplicated rules, zero drift.
//! ============================================================================

pub mod auth;
pub mod clients;
pub mod config;
pub mod error;
pub mod sanitize;
