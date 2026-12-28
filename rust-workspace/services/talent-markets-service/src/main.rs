//! ============================================================================
//! Microservice 6: `talent-markets-service` (Port 4005)
//! ============================================================================
//! Responsibility: serves fast, server-side filtered & paginated industry job
//! tables (`GET /api/markets/summary`, `GET /api/markets/jobs`, `POST /api/markets/sync`)
//! backed by a 45-second in-memory cache over Redis (`ats_jobs:active_india` +
//! `jobspy_jobs:active`). Returns 25 lightweight rows (~25KB) per request in <5ms
//! instead of transferring 27k+ jobs to the browser.
//! ============================================================================

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post},
    Json, Router,
};
use redis::AsyncCommands;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};

const ATS_KEY: &str = "autoshortlist:ats_jobs:active_india";
const JOBSPY_KEY: &str = "autoshortlist:jobspy_jobs:active";
const SIGNALS_KEY: &str = "autoshortlist:market_signals:global";
const CACHE_TTL_SECS: u64 = 45;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedSignalRecord {
    id: String,
    label: String,
    #[serde(default = "default_all")]
    hub: String,
    #[serde(default)]
    country: String,
    #[serde(default)]
    city: String,
    #[serde(default)]
    department: String,
    #[serde(default)]
    seniority: String,
    #[serde(default)]
    company: String,
    #[serde(default)]
    skill: String,
    #[serde(default)]
    q: String,
    #[serde(default)]
    hide_stale: bool,
}

fn default_all() -> String {
    "all".to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawJob {
    id: Option<String>,
    #[serde(default)]
    source: String,
    ats: Option<String>,
    #[serde(default)]
    external_id: String,
    #[serde(default)]
    board_slug: String,
    #[serde(default)]
    company: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    location: String,
    country: Option<String>,
    city: Option<String>,
    #[serde(default)]
    is_remote: bool,
    industry: Option<String>,
    company_tier: Option<String>,
    department: Option<String>,
    role_category: Option<String>,
    salary_text: Option<String>,
    description_text: Option<String>,
    #[serde(default)]
    apply_url: String,
    direct_apply_url: Option<String>,
    #[serde(default)]
    hosted_url: String,
    published_at: Option<String>,
    posted_at: Option<String>,
    age_hours: Option<f64>,
    #[serde(default)]
    age_days: i64,
    applicant_window: Option<String>,
    #[serde(default)]
    is_stale_ghost_risk: bool,
    dedupe_key: Option<String>,
    salary_min_inr_lpa: Option<f64>,
    salary_max_inr_lpa: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketJobRow {
    id: String,
    source: String,
    external_id: String,
    board_slug: String,
    company: String,
    title: String,
    location: String,
    country: String,
    city: String,
    is_remote: bool,
    industry: String,
    company_tier: String,
    department: String,
    role_category: String,
    seniority: String,
    skills: Vec<String>,
    posted_at: Option<String>,
    age_hours: f64,
    age_days: i64,
    applicant_window: String,
    is_stale: bool,
    apply_url: String,
    hosted_url: String,
    salary_min_inr_lpa: Option<f64>,
    salary_max_inr_lpa: Option<f64>,
    description_text: String,
}

#[derive(Clone, Debug)]
struct CachedCatalog {
    loaded_at: Instant,
    jobs: Vec<MarketJobRow>,
}

struct AppState {
    redis_client: redis::Client,
    http: reqwest::Client,
    legacy_api_url: String,
    cache: RwLock<Option<CachedCatalog>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JobsQuery {
    industry: Option<String>,
    country: Option<String>,
    city: Option<String>,
    department: Option<String>,
    seniority: Option<String>,
    company: Option<String>,
    skill: Option<String>,
    source: Option<String>,
    exp: Option<String>,
    q: Option<String>,
    hide_stale: Option<bool>,
    early_only: Option<bool>,
    remote_only: Option<bool>,
    posted_within: Option<String>,
    has_salary: Option<bool>,
    page: Option<usize>,
    limit: Option<usize>,
}

const SKILL_LEXICON: &[(&str, &str)] = &[
    ("python", "python"),
    ("java", "java"),
    ("typescript", "typescript"),
    ("javascript", "javascript"),
    ("react", "react"),
    ("angular", "angular"),
    ("node.js", "node.js"),
    ("nodejs", "node.js"),
    ("golang", "golang"),
    ("rust", "rust"),
    ("aws", "aws"),
    ("azure", "azure"),
    ("gcp", "gcp"),
    ("kubernetes", "kubernetes"),
    ("docker", "docker"),
    ("terraform", "terraform"),
    ("devops", "devops"),
    ("sql", "sql"),
    ("spark", "spark"),
    ("databricks", "databricks"),
    ("snowflake", "snowflake"),
    ("kafka", "kafka"),
    ("etl", "etl"),
    ("data engineer", "data-engineering"),
    ("machine learning", "machine-learning"),
    ("generative ai", "generative-ai"),
    ("genai", "genai"),
    ("llm", "llm"),
    ("sap", "sap"),
    ("salesforce", "salesforce"),
    ("mulesoft", "mulesoft"),
    ("recruiter", "recruiting"),
    ("talent acquisition", "talent-acquisition"),
    ("hrbp", "hrbp"),
    ("payroll", "payroll"),
    ("record to report", "r2r"),
    ("r2r", "r2r"),
    ("finance", "finance"),
    ("audit", "audit"),
    ("voice process", "voice-process"),
    ("customer support", "customer-support"),
    ("business development", "business-dev"),
    ("cyber", "security"),
    ("security", "security"),
    ("testing", "qa-testing"),
    ("selenium", "selenium"),
    ("power bi", "power-bi"),
    ("tableau", "tableau"),
];

const INDUSTRY_HUBS: &[(&str, &str, &str)] = &[
    ("it-services", "Technology & IT Services", "IT Services & Consulting"),
    ("fintech-banking", "Banking, FinTech & BFSI", "FinTech & Banking"),
    ("enterprise-gcc", "Enterprise GCC Hubs", "Enterprise GCC"),
    ("product-saas", "Product & Cloud SaaS", "Product & Cloud SaaS"),
    ("ai-data", "AI, Data & Analytics", "AI & Data"),
    ("healthcare", "Healthcare & Life Sciences", "Healthcare & Life Sciences"),
    ("ecommerce", "E-Commerce & Consumer", "E-Commerce & Consumer"),
    ("startups-smb", "Startups & Growth SMB", "Mid-Market & Startups"),
];

fn resolve_industry_filter(raw: &str) -> String {
    let trimmed = raw.trim();
    for (slug, label, canonical) in INDUSTRY_HUBS {
        if trimmed.eq_ignore_ascii_case(slug)
            || trimmed.eq_ignore_ascii_case(label)
            || trimmed.eq_ignore_ascii_case(canonical)
        {
            return (*canonical).to_string();
        }
    }
    trimmed.to_string()
}

fn matches_experience_band(j: &MarketJobRow, band: &str) -> bool {
    let hay = format!("{} {}", j.title, j.description_text).to_lowercase();
    // Parse explicit year mention (e.g. "2-4 years", "5+ yrs", "3 years") if present
    let mut parsed_min: Option<u32> = None;
    let bytes = hay.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if let Ok(num) = hay[start..i].parse::<u32>() {
                if num <= 25 {
                    let mut end = (i + 18).min(hay.len());
                    while end > i && !hay.is_char_boundary(end) {
                        end -= 1;
                    }
                    let tail = &hay[i..end];
                    if tail.contains("year") || tail.contains("yr") || tail.starts_with("+ yr") || tail.starts_with("+ year") {
                        parsed_min = Some(num);
                        break;
                    }
                }
            }
        } else {
            i += 1;
        }
    }

    if let Some(yrs) = parsed_min {
        return match band {
            "0-1" => yrs <= 1,
            "1-3" => (1..=3).contains(&yrs),
            "3-5" => (3..=5).contains(&yrs),
            "5-8" => (5..=8).contains(&yrs),
            "8+" => yrs >= 8,
            _ => true,
        };
    }

    // Fallback cleanly to inferred seniority when JD doesn't state years explicitly
    match band {
        "0-1" => j.seniority == "Entry / Intern",
        "1-3" => j.seniority == "Mid-Level" || j.seniority == "Entry / Intern",
        "3-5" => j.seniority == "Mid-Level",
        "5-8" => j.seniority == "Senior",
        "8+" => j.seniority == "Lead / Principal" || j.seniority == "Director / VP" || j.seniority == "Senior",
        _ => true,
    }
}

fn infer_seniority(title: &str) -> &'static str {
    let t = title.to_lowercase();
    if t.contains("vp ")
        || t.contains("vice president")
        || t.contains("director")
        || t.contains("head of")
        || t.contains("chief ")
        || t.contains("cto")
        || t.contains("cfo")
    {
        return "Director / VP";
    }
    if t.contains("principal")
        || t.contains("staff ")
        || t.contains("lead")
        || t.contains("architect")
        || t.contains("manager")
    {
        return "Lead / Principal";
    }
    if t.contains("senior") || t.contains("sr.") || t.contains("sr ") || t.contains("iii") || t.contains(" ii") {
        return "Senior";
    }
    if t.contains("intern") || t.contains("fresher") || t.contains("trainee") || t.contains("graduate") || t.contains("entry") {
        return "Entry / Intern";
    }
    "Mid-Level"
}

fn extract_skills(title: &str, desc: &str) -> Vec<String> {
    let snippet_len = desc.len().min(600);
    // Avoid slicing mid-UTF8 character
    let mut end = snippet_len;
    while end > 0 && !desc.is_char_boundary(end) {
        end -= 1;
    }
    let hay = format!("{} {}", title, &desc[..end]).to_lowercase();
    let mut out = Vec::with_capacity(6);
    for (needle, tag) in SKILL_LEXICON {
        if hay.contains(needle) && !out.iter().any(|s| s == tag) {
            out.push((*tag).to_string());
            if out.len() >= 8 {
                break;
            }
        }
    }
    out
}

fn decode_html_entities(raw: &str) -> String {
    raw.replace("&hellip;", "…")
        .replace("&amp;", "&")
        .replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&ndash;", "–")
        .replace("&mdash;", "—")
}

/// Detects US Indiana locations (e.g. "Indianapolis, IN") so state code "IN" is never misclassified as India.
fn is_us_indiana_location(loc: &str) -> bool {
    let l = loc.to_lowercase();
    const US_INDIANA_CITIES: &[&str] = &[
        "indianapolis", "indiana", "fort wayne", "evansville", "south bend",
        "carmel, in", "fishers, in", "bloomington, in", "hammond, in", "lafayette, in",
    ];
    if US_INDIANA_CITIES.iter().any(|c| l.contains(c)) {
        return true;
    }
    // Match trailing ", in" without any Indian city/country keyword or 6-digit Indian PIN.
    let ends_in = l.trim().ends_with(", in") || l.contains(", in ") || l.contains(", in,");
    if ends_in && !l.contains("india") {
        const INDIA_MARKERS: &[&str] = &[
            "chennai", "bengaluru", "bangalore", "hyderabad", "pune", "mumbai",
            "delhi", "noida", "gurugram", "gurgaon", "trivandrum", "thiruvananthapuram",
            "kochi", "kolkata", "ahmedabad", "coimbatore", "ka, in", "tn, in",
            "mh, in", "ts, in", "kl, in", "up, in", "dl, in", "hr, in", "wb, in", "gj, in",
        ];
        if !INDIA_MARKERS.iter().any(|m| l.contains(m)) {
            return true;
        }
    }
    false
}

fn is_india_job(job: &MarketJobRow) -> bool {
    if is_us_indiana_location(&job.location) {
        return false;
    }
    if job.country.eq_ignore_ascii_case("india") {
        return true;
    }
    let hay = format!("{} {} {}", job.location, job.city, job.country).to_lowercase();
    const NEEDLES: &[&str] = &[
        "india", "chennai", "bengaluru", "bangalore", "hyderabad", "pune", "mumbai",
        "delhi", "noida", "gurugram", "gurgaon", "tamil nadu", "karnataka", "maharashtra",
        "telangana", "kerala", "kolkata", "ahmedabad", "kochi", "coimbatore",
    ];
    NEEDLES.iter().any(|n| hay.contains(n))
}

fn to_market_row(r: RawJob) -> MarketJobRow {
    let source = r.ats.clone().unwrap_or_else(|| r.source.clone());
    let id = r
        .id
        .clone()
        .unwrap_or_else(|| format!("{}:{}", source, r.external_id));
    let clean_company = decode_html_entities(&r.company);
    let clean_title = decode_html_entities(&r.title);
    let clean_location = decode_html_entities(&r.location);
    let desc = decode_html_entities(&r.description_text.unwrap_or_default());
    let seniority = infer_seniority(&clean_title).to_string();
    let skills = extract_skills(&clean_title, &desc);
    let age_hours = r.age_hours.unwrap_or((r.age_days as f64) * 24.0);
    let applicant_window = r.applicant_window.unwrap_or_else(|| {
        if age_hours <= 24.0 {
            "EARLY_24H".to_string()
        } else if age_hours <= 72.0 {
            "EARLY_72H".to_string()
        } else if age_hours <= 35.0 * 24.0 && !r.is_stale_ghost_risk {
            "FRESH_35D".to_string()
        } else {
            "STALE".to_string()
        }
    });
    let is_stale = applicant_window == "STALE" || r.is_stale_ghost_risk;
    let desc_preview = {
        let mut end = desc.len().min(320);
        while end > 0 && !desc.is_char_boundary(end) {
            end -= 1;
        }
        desc[..end].to_string()
    };

    let normalized_country = if is_us_indiana_location(&clean_location) {
        "United States".to_string()
    } else {
        r.country.unwrap_or_else(|| "Global".to_string())
    };

    MarketJobRow {
        id,
        source,
        external_id: r.external_id,
        board_slug: r.board_slug,
        company: clean_company,
        title: clean_title,
        location: clean_location,
        country: normalized_country,
        city: decode_html_entities(&r.city.unwrap_or_default()),
        is_remote: r.is_remote,
        industry: r.industry.unwrap_or_else(|| "Product & Cloud SaaS".to_string()),
        company_tier: r.company_tier.unwrap_or_else(|| "Tier-2 (Growth / GCC)".to_string()),
        department: r.department.unwrap_or_else(|| "General & Corporate".to_string()),
        role_category: r.role_category.unwrap_or_default(),
        seniority,
        skills,
        posted_at: r.published_at.or(r.posted_at),
        age_hours,
        age_days: r.age_days,
        applicant_window,
        is_stale,
        apply_url: r.direct_apply_url.filter(|s| !s.is_empty()).unwrap_or(r.apply_url),
        hosted_url: r.hosted_url,
        salary_min_inr_lpa: r.salary_min_inr_lpa,
        salary_max_inr_lpa: r.salary_max_inr_lpa,
        description_text: desc_preview,
    }
}

async fn load_catalog(state: &Arc<AppState>) -> Vec<MarketJobRow> {
    {
        let guard = state.cache.read().await;
        if let Some(ref cached) = *guard {
            if cached.loaded_at.elapsed() < Duration::from_secs(CACHE_TTL_SECS) {
                return cached.jobs.clone();
            }
        }
    }

    let mut merged: Vec<MarketJobRow> = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();

    if let Ok(mut conn) = state.redis_client.get_multiplexed_async_connection().await {
        for key in [ATS_KEY, JOBSPY_KEY] {
            if let Ok(Some(raw_str)) = conn.get::<_, Option<String>>(key).await {
                if let Ok(list) = serde_json::from_str::<Vec<RawJob>>(&raw_str) {
                    for item in list {
                        let dk = item
                            .dedupe_key
                            .clone()
                            .unwrap_or_else(|| format!("{}::{}::{}", item.company.to_lowercase(), item.title.to_lowercase(), item.location.to_lowercase()));
                        if seen_keys.insert(dk) {
                            merged.push(to_market_row(item));
                        }
                    }
                }
            }
        }
    }

    merged.sort_by(|a, b| {
        a.age_hours
            .partial_cmp(&b.age_hours)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut guard = state.cache.write().await;
    *guard = Some(CachedCatalog {
        loaded_at: Instant::now(),
        jobs: merged.clone(),
    });
    merged
}

async fn health() -> impl IntoResponse {
    Json(json!({ "ok": true, "service": "talent-markets-service", "version": "2.0.0" }))
}

/// Fast per-industry summary counts (<5ms from memory cache).
async fn markets_summary(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let jobs = load_catalog(&state).await;
    let mut by_industry: HashMap<String, (usize, usize)> = HashMap::new();
    let mut companies: HashSet<String> = HashSet::new();
    let mut fresh_total = 0usize;

    for j in &jobs {
        let comp = j.company.trim().to_lowercase();
        if !comp.is_empty() {
            companies.insert(comp);
        }
        if !j.is_stale {
            fresh_total += 1;
        }
        let entry = by_industry.entry(j.industry.clone()).or_insert((0, 0));
        entry.0 += 1;
        if !j.is_stale {
            entry.1 += 1;
        }
    }

    let hubs: Vec<Value> = INDUSTRY_HUBS
        .iter()
        .map(|(slug, label, canonical)| {
            let (total, fresh) = by_industry.get(*canonical).copied().unwrap_or((0, 0));
            json!({
                "slug": slug,
                "label": label,
                "industry": canonical,
                "totalJobs": total,
                "freshJobs": fresh,
            })
        })
        .collect();

    Json(json!({
        "ok": true,
        "totalJobs": jobs.len(),
        "freshJobs": fresh_total,
        "staleJobs": jobs.len().saturating_sub(fresh_total),
        "companiesCovered": companies.len(),
        "hubs": hubs,
    }))
}

/// Server-side filtered & paginated jobs endpoint (returns 25 rows / ~25KB).
async fn markets_jobs(
    State(state): State<Arc<AppState>>,
    Query(q): Query<JobsQuery>,
) -> impl IntoResponse {
    let all = load_catalog(&state).await;
    let ind_filter = q
        .industry
        .as_deref()
        .map(resolve_industry_filter)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let country_filter = q.country.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let city_filter = q.city.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let dept_filter = q.department.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let sen_filter = q.seniority.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let comp_filter = q.company.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let skill_filter = q.skill.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let src_filter = q.source.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let exp_filter = q.exp.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let text_q = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let hide_stale = q.hide_stale.unwrap_or(false);
    let early_only = q.early_only.unwrap_or(false);
    let remote_only = q.remote_only.unwrap_or(false);
    let has_salary = q.has_salary.unwrap_or(false);
    let posted_max_hours: Option<f64> = match q.posted_within.as_deref().map(str::trim) {
        Some("24h") => Some(24.0),
        Some("3d") => Some(72.0),
        Some("7d") => Some(168.0),
        _ => None,
    };

    // Collect facet pools scoped to the selected industry
    let mut country_set: HashSet<String> = HashSet::new();
    let mut city_set: HashSet<String> = HashSet::new();
    let mut dept_set: HashSet<String> = HashSet::new();
    let mut comp_set: HashSet<String> = HashSet::new();
    let mut skill_counts: HashMap<String, usize> = HashMap::new();

    let mut filtered: Vec<&MarketJobRow> = Vec::new();
    for j in &all {
        if let Some(ref ind) = ind_filter {
            if !j.industry.eq_ignore_ascii_case(ind) {
                continue;
            }
        }
        country_set.insert(j.country.clone());
        dept_set.insert(j.department.clone());

        if let Some(ref cty) = country_filter {
            if cty == "india" {
                if !is_india_job(j) {
                    continue;
                }
            } else if !j.country.to_lowercase().eq(cty) {
                continue;
            }
        }
        if !j.city.is_empty() {
            city_set.insert(j.city.clone());
        }
        if !j.company.is_empty() {
            comp_set.insert(j.company.clone());
        }
        for sk in &j.skills {
            *skill_counts.entry(sk.clone()).or_insert(0) += 1;
        }

        if hide_stale && j.is_stale {
            continue;
        }
        if early_only && j.applicant_window != "EARLY_24H" && j.applicant_window != "EARLY_72H" {
            continue;
        }
        if let Some(max_h) = posted_max_hours {
            if j.age_hours > max_h {
                continue;
            }
        }
        if remote_only {
            let loc_l = j.location.to_lowercase();
            let title_l = j.title.to_lowercase();
            let is_rem = j.is_remote
                || loc_l.contains("remote")
                || loc_l.contains("work from home")
                || loc_l.contains("wfh")
                || title_l.contains("remote")
                || title_l.contains("wfh");
            if !is_rem {
                continue;
            }
        }
        if has_salary && j.salary_min_inr_lpa.is_none() && j.salary_max_inr_lpa.is_none() {
            continue;
        }
        if let Some(ref ci) = city_filter {
            let hay = format!("{} {}", j.city, j.location).to_lowercase();
            let blr_alias = (ci == "bengaluru" && hay.contains("bangalore"))
                || (ci == "bangalore" && hay.contains("bengaluru"));
            let ggn_alias = (ci == "gurugram" && hay.contains("gurgaon"))
                || (ci == "gurgaon" && hay.contains("gurugram"));
            if !hay.contains(ci) && !blr_alias && !ggn_alias {
                continue;
            }
        }
        if let Some(ref d) = dept_filter {
            if !j.department.to_lowercase().eq(d) {
                continue;
            }
        }
        if let Some(ref s) = sen_filter {
            if !j.seniority.to_lowercase().eq(s) {
                continue;
            }
        }
        if let Some(ref c) = comp_filter {
            if !j.company.to_lowercase().contains(c) {
                continue;
            }
        }
        if let Some(ref sk) = skill_filter {
            if !j.skills.iter().any(|x| x.to_lowercase().contains(sk)) {
                continue;
            }
        }
        if let Some(ref src) = src_filter {
            if !j.source.to_lowercase().eq(src) && !j.board_slug.to_lowercase().eq(src) {
                continue;
            }
        }
        if let Some(ref exp_band) = exp_filter {
            if !matches_experience_band(j, exp_band) {
                continue;
            }
        }
        if let Some(ref needle) = text_q {
            let hay = format!(
                "{} {} {} {} {} {} {} {}",
                j.title, j.company, j.location, j.department, j.role_category, j.skills.join(" "), j.board_slug, j.source
            )
            .to_lowercase();
            if !hay.contains(needle) {
                continue;
            }
        }
        filtered.push(j);
    }

    let total = filtered.len();
    let limit = q.limit.unwrap_or(25).clamp(10, 100);
    let total_pages = (total + limit - 1).max(1) / limit;
    let page = q.page.unwrap_or(1).clamp(1, total_pages.max(1));
    let start = (page - 1) * limit;
    let end = (start + limit).min(total);
    let rows: Vec<&MarketJobRow> = if start < total {
        filtered[start..end].to_vec()
    } else {
        Vec::new()
    };

    let mut countries: Vec<String> = country_set.into_iter().collect();
    countries.sort_by(|a, b| {
        if a == "India" { std::cmp::Ordering::Less }
        else if b == "India" { std::cmp::Ordering::Greater }
        else { a.cmp(b) }
    });
    let mut cities: Vec<String> = city_set.into_iter().collect();
    cities.sort();
    let mut departments: Vec<String> = dept_set.into_iter().collect();
    departments.sort();
    let mut companies: Vec<String> = comp_set.into_iter().collect();
    companies.sort();
    let mut top_skills: Vec<(String, usize)> = skill_counts.into_iter().collect();
    top_skills.sort_by(|a, b| b.1.cmp(&a.1));
    let skills: Vec<String> = top_skills.into_iter().take(40).map(|(k, _)| k).collect();

    Json(json!({
        "ok": true,
        "page": page,
        "limit": limit,
        "total": total,
        "totalPages": total_pages.max(1),
        "rows": rows,
        "facets": {
            "countries": countries,
            "cities": cities.into_iter().take(120).collect::<Vec<_>>(),
            "departments": departments,
            "companies": companies.into_iter().take(150).collect::<Vec<_>>(),
            "skills": skills,
            "seniorities": ["Director / VP", "Lead / Principal", "Senior", "Mid-Level", "Entry / Intern"],
        }
    }))
}

/// Aggregated company hiring velocity view (`GET /api/markets/companies`).
async fn markets_companies(
    State(state): State<Arc<AppState>>,
    Query(q): Query<JobsQuery>,
) -> impl IntoResponse {
    let all = load_catalog(&state).await;
    let ind_filter = q
        .industry
        .as_deref()
        .map(resolve_industry_filter)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let country_filter = q.country.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let city_filter = q.city.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let dept_filter = q.department.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let text_q = q.q.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let hide_stale = q.hide_stale.unwrap_or(false);

    struct CoAgg {
        company: String,
        industry: String,
        tier: String,
        total: usize,
        fresh: usize,
        early72h: usize,
        cities: HashMap<String, usize>,
        depts: HashMap<String, usize>,
        sources: HashSet<String>,
    }

    let mut map: HashMap<String, CoAgg> = HashMap::new();
    for j in &all {
        if let Some(ref ind) = ind_filter {
            if !j.industry.eq_ignore_ascii_case(ind) {
                continue;
            }
        }
        if let Some(ref cty) = country_filter {
            if cty == "india" {
                if !is_india_job(j) {
                    continue;
                }
            } else if !j.country.to_lowercase().eq(cty) {
                continue;
            }
        }
        if hide_stale && j.is_stale {
            continue;
        }
        if let Some(ref ci) = city_filter {
            let hay = format!("{} {}", j.city, j.location).to_lowercase();
            if !hay.contains(ci) {
                continue;
            }
        }
        if let Some(ref d) = dept_filter {
            if !j.department.to_lowercase().eq(d) {
                continue;
            }
        }
        if let Some(ref needle) = text_q {
            let hay = format!("{} {} {} {}", j.company, j.title, j.location, j.department).to_lowercase();
            if !hay.contains(needle) {
                continue;
            }
        }

        let key = j.company.trim().to_lowercase();
        if key.is_empty() {
            continue;
        }
        let agg = map.entry(key).or_insert_with(|| CoAgg {
            company: j.company.clone(),
            industry: j.industry.clone(),
            tier: j.company_tier.clone(),
            total: 0,
            fresh: 0,
            early72h: 0,
            cities: HashMap::new(),
            depts: HashMap::new(),
            sources: HashSet::new(),
        });
        agg.total += 1;
        if !j.is_stale {
            agg.fresh += 1;
        }
        if j.applicant_window == "EARLY_24H" || j.applicant_window == "EARLY_72H" {
            agg.early72h += 1;
        }
        if !j.city.is_empty() {
            *agg.cities.entry(j.city.clone()).or_insert(0) += 1;
        }
        if !j.department.is_empty() {
            *agg.depts.entry(j.department.clone()).or_insert(0) += 1;
        }
        agg.sources.insert(j.source.clone());
    }

    let mut items: Vec<CoAgg> = map.into_values().collect();
    items.sort_by(|a, b| b.early72h.cmp(&a.early72h).then(b.fresh.cmp(&a.fresh)).then(b.total.cmp(&a.total)));
    let total_companies = items.len();

    let rows: Vec<Value> = items
        .into_iter()
        .take(100)
        .map(|a| {
            let mut top_cities: Vec<(String, usize)> = a.cities.into_iter().collect();
            top_cities.sort_by(|x, y| y.1.cmp(&x.1));
            let mut top_depts: Vec<(String, usize)> = a.depts.into_iter().collect();
            top_depts.sort_by(|x, y| y.1.cmp(&x.1));
            let mut srcs: Vec<String> = a.sources.into_iter().collect();
            srcs.sort();
            json!({
                "company": a.company,
                "industry": a.industry,
                "companyTier": a.tier,
                "totalRoles": a.total,
                "freshRoles": a.fresh,
                "early72hRoles": a.early72h,
                "topCities": top_cities.into_iter().take(3).map(|(c, _)| c).collect::<Vec<_>>(),
                "topDepartments": top_depts.into_iter().take(2).map(|(d, _)| d).collect::<Vec<_>>(),
                "sources": srcs,
            })
        })
        .collect();

    Json(json!({
        "ok": true,
        "totalCompanies": total_companies,
        "companies": rows,
    }))
}

fn count_signal_matches(jobs: &[MarketJobRow], sig: &SavedSignalRecord) -> (usize, usize) {
    let ind_filter = if sig.hub.is_empty() || sig.hub.eq_ignore_ascii_case("all") {
        None
    } else {
        Some(resolve_industry_filter(&sig.hub))
    };
    let cty_low = sig.country.trim().to_lowercase();
    let ci_low = sig.city.trim().to_lowercase();
    let dept_low = sig.department.trim().to_lowercase();
    let sen_low = sig.seniority.trim().to_lowercase();
    let co_low = sig.company.trim().to_lowercase();
    let sk_low = sig.skill.trim().to_lowercase();
    let q_low = sig.q.trim().to_lowercase();

    let mut total = 0usize;
    let mut new_24h = 0usize;
    for j in jobs {
        if let Some(ref ind) = ind_filter {
            if !j.industry.eq_ignore_ascii_case(ind) {
                continue;
            }
        }
        if !cty_low.is_empty() {
            if cty_low == "india" {
                if !is_india_job(j) { continue; }
            } else if !j.country.to_lowercase().eq(&cty_low) {
                continue;
            }
        }
        if sig.hide_stale && j.is_stale { continue; }
        if !ci_low.is_empty() && !format!("{} {}", j.city, j.location).to_lowercase().contains(&ci_low) { continue; }
        if !dept_low.is_empty() && !j.department.to_lowercase().eq(&dept_low) { continue; }
        if !sen_low.is_empty() && !j.seniority.to_lowercase().eq(&sen_low) { continue; }
        if !co_low.is_empty() && !j.company.to_lowercase().contains(&co_low) { continue; }
        if !sk_low.is_empty() && !j.skills.iter().any(|x| x.to_lowercase().contains(&sk_low)) { continue; }
        if !q_low.is_empty() && !format!("{} {} {} {}", j.title, j.company, j.location, j.department).to_lowercase().contains(&q_low) { continue; }
        total += 1;
        if j.applicant_window == "EARLY_24H" || j.age_hours <= 24.0 {
            new_24h += 1;
        }
    }
    (total, new_24h)
}

async fn load_signals_from_redis(state: &Arc<AppState>) -> Vec<SavedSignalRecord> {
    if let Ok(mut conn) = state.redis_client.get_multiplexed_async_connection().await {
        if let Ok(Some(raw)) = conn.get::<_, Option<String>>(SIGNALS_KEY).await {
            if let Ok(list) = serde_json::from_str::<Vec<SavedSignalRecord>>(&raw) {
                return list;
            }
        }
    }
    Vec::new()
}

async fn save_signals_to_redis(state: &Arc<AppState>, signals: &[SavedSignalRecord]) {
    if let Ok(mut conn) = state.redis_client.get_multiplexed_async_connection().await {
        if let Ok(payload) = serde_json::to_string(signals) {
            let _: Result<(), _> = conn.set(SIGNALS_KEY, payload).await;
        }
    }
}

fn enrich_signals_with_counts(jobs: &[MarketJobRow], signals: &[SavedSignalRecord]) -> Vec<Value> {
    signals
        .iter()
        .map(|s| {
            let (total_matches, new_24h) = count_signal_matches(jobs, s);
            json!({
                "id": s.id,
                "label": s.label,
                "hub": s.hub,
                "country": s.country,
                "city": s.city,
                "department": s.department,
                "seniority": s.seniority,
                "company": s.company,
                "skill": s.skill,
                "q": s.q,
                "hideStale": s.hide_stale,
                "totalMatches": total_matches,
                "new24hCount": new_24h,
            })
        })
        .collect()
}

async fn list_signals(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let jobs = load_catalog(&state).await;
    let signals = load_signals_from_redis(&state).await;
    Json(json!({ "ok": true, "signals": enrich_signals_with_counts(&jobs, &signals) }))
}

async fn create_signal(
    State(state): State<Arc<AppState>>,
    Json(mut payload): Json<SavedSignalRecord>,
) -> impl IntoResponse {
    payload.label = payload.label.trim().chars().take(60).collect();
    if payload.label.is_empty() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": "label is required" }))).into_response();
    }
    if payload.id.trim().is_empty() {
        payload.id = format!("sig-{}", chrono::Utc::now().timestamp_millis());
    }
    let mut list = load_signals_from_redis(&state).await;
    list.retain(|s| s.label != payload.label);
    list.insert(0, payload);
    list.truncate(12);
    save_signals_to_redis(&state, &list).await;
    let jobs = load_catalog(&state).await;
    (StatusCode::CREATED, Json(json!({ "ok": true, "signals": enrich_signals_with_counts(&jobs, &list) }))).into_response()
}

async fn delete_signal(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let mut list = load_signals_from_redis(&state).await;
    list.retain(|s| s.id != id);
    save_signals_to_redis(&state, &list).await;
    let jobs = load_catalog(&state).await;
    Json(json!({ "ok": true, "signals": enrich_signals_with_counts(&jobs, &list) }))
}

/// Invalidates in-memory cache and triggers a fresh ATS sync on api-gateway.
async fn markets_sync(State(state): State<Arc<AppState>>, headers: HeaderMap) -> impl IntoResponse {
    {
        let mut guard = state.cache.write().await;
        *guard = None;
    }
    let url = format!("{}/api/extension/ats/poll", state.legacy_api_url.trim_end_matches('/'));
    let mut req = state.http.post(&url);
    if let Some(cookie) = headers.get("cookie") {
        req = req.header("cookie", cookie);
    }
    if let Some(auth) = headers.get("authorization") {
        req = req.header("authorization", auth);
    }
    match req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let mut guard = state.cache.write().await;
            *guard = None;
            (StatusCode::OK, Json(json!({ "ok": true, "status": "synced" }))).into_response()
        }
        Ok(resp) => (
            resp.status(),
            Json(json!({ "ok": false, "error": format!("Sync upstream returned HTTP {}", resp.status().as_u16()) })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "ok": false, "error": format!("Sync failed: {e}") })),
        )
            .into_response(),
    }
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt::init();
    let port: u16 = std::env::var("PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(4005);
    let redis_url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://redis:6379".into());
    let legacy_api_url = std::env::var("LEGACY_API_URL").unwrap_or_else(|_| "http://api-gateway:3001".into());
    let redis_client = redis::Client::open(redis_url).expect("valid REDIS_URL");

    let state = Arc::new(AppState {
        redis_client,
        http: reqwest::Client::builder()
            .timeout(Duration::from_secs(90))
            .build()
            .expect("http client"),
        legacy_api_url,
        cache: RwLock::new(None),
    });

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/markets/summary", get(markets_summary))
        .route("/api/markets/jobs", get(markets_jobs))
        .route("/api/markets/companies", get(markets_companies))
        .route("/api/markets/signals", get(list_signals).post(create_signal))
        .route("/api/markets/signals/:id", delete(delete_signal))
        .route("/api/markets/sync", post(markets_sync))
        .layer(CorsLayer::new().allow_origin(Any).allow_methods(Any).allow_headers(Any))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    tracing::info!("talent-markets-service listening on {addr}");
    let listener = tokio::net::TcpListener::bind(&addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
