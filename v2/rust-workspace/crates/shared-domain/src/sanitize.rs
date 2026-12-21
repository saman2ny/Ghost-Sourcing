//! ============================================================================
//! Input Sanitization & Dynamic Competing-Stack Guard (`sanitize.rs`)
//! ============================================================================
//! SYNTAX: Pure Rust functions with zero side effects — easy to read and test.
//! `regex::Regex` uses `\b` whole-word boundaries so `"javascript"` NEVER matches `"java"`.
//! BUSINESS LOGIC:
//! 1. Strips HTML tags / control chars / excess whitespace from user inputs.
//! 2. Deduplicates keywords & regions case-insensitively (max cap enforced).
//! 3. Blocks competing backend/ERP job titles (`Java`, `.NET`, `SAP`, `JDE`,
//!    `Salesforce`, `PHP`, `Python`, etc.) unless the candidate explicitly has
//!    that stack in their own `approved_keywords` or `target_roles`.
//! ============================================================================

use regex::Regex;
use std::collections::HashSet;

/// Strips HTML tags, trims whitespace, and caps length for safe storage/display.
pub fn sanitize_text(raw: &str, max_len: usize) -> String {
    let mut out = String::with_capacity(raw.len().min(max_len));
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag && !c.is_control() => out.push(c),
            ' ' | '\n' | '\t' if !in_tag => out.push(' '),
            _ => {}
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max_len).collect()
}

/// Normalizes text to lowercase alphanumeric tokens for exact whole-word matching.
pub fn normalize_tokens(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '.' || ch == '+' || ch == '#' {
            out.push(ch);
        } else {
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Deduplicates a list of strings case-insensitively while preserving original casing.
pub fn dedupe_clean_list(items: &[String], max_items: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let clean = sanitize_text(item, 80);
        if clean.is_empty() {
            continue;
        }
        let key = clean.to_lowercase();
        if seen.insert(key) {
            out.push(clean);
            if out.len() >= max_items {
                break;
            }
        }
    }
    out
}

/// Dynamic Competing Backend/ERP Stack Title Guard.
/// Returns `Some(stack_label)` if the job title explicitly names a competing
/// backend/ERP stack that the candidate does NOT list in their own keywords/roles.
/// Returns `None` if the job is safe within the candidate's domain.
pub fn competing_backend_or_erp_stack(
    job_title: &str,
    candidate_roles: &[String],
    candidate_keywords: &[String],
) -> Option<&'static str> {
    let title = job_title.trim();
    if title.is_empty() {
        return None;
    }

    let combined = candidate_roles
        .iter()
        .chain(candidate_keywords.iter())
        .map(|s| normalize_tokens(s))
        .collect::<Vec<_>>()
        .join(" ");
    let hay = format!(" {} ", combined);
    let has_any = |terms: &[&str]| -> bool {
        terms
            .iter()
            .any(|t| hay.contains(&format!(" {} ", normalize_tokens(t))))
    };

    let guards: &[(&str, &str, &[&str])] = &[
        ("java", r"(?i)\bjava\b", &["java", "j2ee", "core java", "java full stack", "java developer"]),
        ("spring", r"(?i)\bspring(\s*boot)?\b", &["spring", "spring boot", "springboot", "java"]),
        ("dotnet", r"(?i)(\.net\b|\bdot\s*net\b|\basp\.net\b|\bc#\b|\bdotnet\b)", &[".net", "dotnet", "c#", "asp.net"]),
        ("sap", r"(?i)\b(sap|abap|s/4\s*hana|s4hana)\b", &["sap", "abap", "s4hana"]),
        ("jde", r"(?i)\b(jde|jd\s*edwards)\b", &["jde", "jd edwards"]),
        ("salesforce", r"(?i)\b(salesforce|sfcc|sfdc|apex)\b", &["salesforce", "sfcc", "sfdc", "apex"]),
        ("oracle_erp", r"(?i)\b(oracle\s*(ebs|fusion|apps)|peoplesoft|siebel|workday)\b", &["oracle ebs", "oracle fusion", "peoplesoft", "siebel", "workday"]),
        ("php", r"(?i)\b(php|laravel|symfony|drupal|magento|wordpress)\b", &["php", "laravel", "symfony", "drupal", "magento", "wordpress"]),
        ("python", r"(?i)\b(python|django|flask|fastapi)\b", &["python", "django", "flask", "fastapi"]),
        ("golang", r"(?i)\bgolang\b", &["golang", "go"]),
        ("ruby", r"(?i)\b(ruby\s+on\s+rails|ror)\b", &["ruby", "ruby on rails", "ror"]),
        ("mainframe", r"(?i)\b(mainframe|cobol|as400)\b", &["mainframe", "cobol", "as400"]),
        ("servicenow", r"(?i)\bservicenow\b", &["servicenow"]),
        ("mulesoft", r"(?i)\bmulesoft\b", &["mulesoft"]),
        ("snowflake", r"(?i)\bsnowflake\b", &["snowflake"]),
    ];

    for (label, pattern, allow_if) in guards {
        if let Ok(re) = Regex::new(pattern) {
            if re.is_match(title) && !has_any(allow_if) {
                return Some(*label);
            }
        }
    }
    None
}
