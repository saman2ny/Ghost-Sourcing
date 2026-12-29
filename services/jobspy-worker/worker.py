"""
Secondary Discovery Worker powered by python-jobspy.

Responsibility: periodically query configured regional searches across Indeed,
Naukri, LinkedIn, Glassdoor (and opt-in regional boards), sanitize rows, and
POST chunks of up to 100 rows to API_GATEWAY_URL/api/jobs/ingest using
X-Ingest-Secret.

Failure behavior: logs structured site errors and warnings separately without
crashing the scheduler; applies exponential backoff on LinkedIn HTTP 429 and
paces Glassdoor requests at <= 2 req/s.
"""

from __future__ import annotations

import argparse
import hmac
import json
import logging
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import requests
from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger

from sanitize import sanitize_jobspy_row
from open_ats_feeds import sync_open_ats_and_remote_feeds

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [jobspy-worker] %(message)s",
)
logger = logging.getLogger("jobspy-worker")

DEFAULT_SITES = ["indeed", "naukri", "linkedin", "glassdoor"]
SUPPORTED_SITES = {
    "indeed",
    "naukri",
    "linkedin",
    "glassdoor",
    "seek",
    "bayt",
    "bdjobs",
    "hellowork",
    "zip_recruiter",
}
DEFAULT_INDIA_HUBS = [
    "Bengaluru",
    "Chennai",
    "Hyderabad",
    "Pune",
    "Mumbai",
    "Noida",
    "Gurugram",
    "Delhi",
    "Kolkata",
    "Ahmedabad",
    "Kochi",
    "Coimbatore",
]
DEFAULT_GLOBAL_HUBS: list[tuple[str, str]] = [
    ("New York, NY", "USA"),
    ("San Francisco, CA", "USA"),
    ("Austin, TX", "USA"),
    ("London", "UK"),
    ("Berlin", "Germany"),
    ("Amsterdam", "Netherlands"),
    ("Toronto", "Canada"),
    ("Dubai", "United Arab Emirates"),
    ("Singapore", "Singapore"),
    ("Sydney", "Australia"),
]
DEFAULT_GLOBAL_TERMS: list[tuple[str, str]] = [
    ("AI & Forward Deployed", "Forward Deployed Engineer"),
    ("AI & Forward Deployed", "AI Engineer"),
    ("Tech & Engineering", "Software Engineer"),
    ("Tech & Engineering", "Full Stack React"),
    ("Tech & Engineering", "Data Engineer"),
    ("Product & Design", "Product Manager"),
    ("Finance & Operations", "Finance"),
]
FRESH_24H_DOMAIN_MATRIX: list[tuple[str, str, str, str]] = [
    # (industry, term, location, country_indeed)
    ("AI & Data", "Forward Deployed Engineer", "San Francisco, CA", "USA"),
    ("AI & Data", "Forward Deployed Engineer", "London", "UK"),
    ("AI & Data", "AI Engineer", "Bengaluru", "India"),
    ("AI & Data", "GenAI Engineer", "New York, NY", "USA"),
    ("Product & Cloud SaaS", "Full Stack React", "Bengaluru", "India"),
    ("Product & Cloud SaaS", "Full Stack React", "Chennai", "India"),
    ("Product & Cloud SaaS", "Cloud Engineer", "San Francisco, CA", "USA"),
    ("Product & Cloud SaaS", "Full Stack Engineer", "London", "UK"),
    ("Enterprise GCC", "Enterprise Architect", "Bengaluru", "India"),
    ("Enterprise GCC", "Python Engineer", "Hyderabad", "India"),
    ("Enterprise GCC", "Cybersecurity Engineer", "Chennai", "India"),
    ("IT Services & Consulting", "Software Engineer", "Chennai", "India"),
    ("IT Services & Consulting", "DevOps Engineer", "Pune", "India"),
    ("FinTech & Banking", "FinTech Engineer", "Mumbai", "India"),
    ("FinTech & Banking", "Risk Analyst", "New York, NY", "USA"),
    ("Healthcare & Life Sciences", "Healthcare Data", "Hyderabad", "India"),
    ("E-Commerce & Consumer", "Supply Chain Analyst", "Dubai", "United Arab Emirates"),
]
_SWEEP_LOCK = threading.Lock()
DEFAULT_DEPARTMENT_MATRIX: dict[str, list[str]] = {
    "AI & Forward Deployed": ["Forward Deployed Engineer", "AI Engineer", "GenAI Engineer", "Data Engineer", "Data Scientist"],
    "Tech & Engineering": [
        "Software Engineer",
        "Java Developer",
        "Python Developer",
        "Full Stack Developer",
        "React",
        "Node.js",
        "DevOps",
        "Cloud Engineer",
        "QA Automation",
        ".NET Developer",
        "Cybersecurity",
        "SAP",
    ],
    "Product & Design": ["Product Manager", "UI UX Designer", "Business Analyst"],
    "HR & Recruiting": ["HR", "Talent Acquisition", "HRBP"],
    "Finance & Operations": ["Accountant", "Finance", "Chartered Accountant", "Operations", "Supply Chain"],
    "Sales & Marketing": ["Business Development", "Digital Marketing", "Sales"],
    "Healthcare & Core Engineering": ["Healthcare", "Pharma", "Mechanical Engineer"],
}
NAUKRI_DEEP_TERMS: list[tuple[str, str]] = [
    ("Tech & Engineering", "Software Engineer"),
    ("Tech & Engineering", "Java Developer"),
    ("Tech & Engineering", "Python Developer"),
    ("Tech & Engineering", "Full Stack Developer"),
    ("Tech & Engineering", "React"),
    ("Tech & Engineering", "Node.js"),
    ("Tech & Engineering", "DevOps"),
    ("Tech & Engineering", "Cloud Engineer"),
    ("Tech & Engineering", "QA Automation"),
    ("Tech & Engineering", ".NET Developer"),
    ("Tech & Engineering", "Cybersecurity"),
    ("Tech & Engineering", "SAP"),
    ("AI & Forward Deployed", "AI Engineer"),
    ("AI & Forward Deployed", "Data Engineer"),
    ("AI & Forward Deployed", "Data Scientist"),
    ("Product & Design", "Product Manager"),
    ("Product & Design", "Business Analyst"),
    ("HR & Recruiting", "HR"),
    ("HR & Recruiting", "Talent Acquisition"),
    ("Finance & Operations", "Finance"),
    ("Finance & Operations", "Accountant"),
    ("Finance & Operations", "Operations"),
    ("Sales & Marketing", "Business Development"),
    ("Sales & Marketing", "Digital Marketing"),
    ("Healthcare & Core Engineering", "Healthcare"),
    ("Healthcare & Core Engineering", "Mechanical Engineer"),
]
CHUNK_SIZE = 50


def _load_sites() -> list[str]:
    raw = os.getenv("JOBSPY_SITES", "")
    if not raw.strip():
        sites = list(DEFAULT_SITES)
    else:
        parsed = [s.strip().lower() for s in raw.split(",") if s.strip()]
        # Exclude "google" intentionally because JobSpy's Google backend is currently unavailable.
        sites = [s for s in parsed if s in SUPPORTED_SITES] or list(DEFAULT_SITES)
    # Always prioritize Indeed first (lowest rate-limit friction) ahead of stricter boards.
    if "indeed" in sites:
        sites = ["indeed"] + [s for s in sites if s != "indeed"]
    return sites


def _load_hubs() -> list[str]:
    raw = os.getenv("JOBSPY_HUBS", "").strip()
    if not raw:
        return list(DEFAULT_INDIA_HUBS)
    hubs = [h.strip() for h in raw.split(",") if h.strip()]
    return hubs or list(DEFAULT_INDIA_HUBS)


def _build_default_matrix_queries() -> list[dict[str, Any]]:
    """
    Build the structured multi-department x India-hub + Global-hub query matrix.
    Indeed covers every term/city while stricter unproxied boards stay paced on
    primary terms; non-India global hubs skip Naukri automatically.
    """
    hubs = _load_hubs()
    queries: list[dict[str, Any]] = []
    for dept, terms in DEFAULT_DEPARTMENT_MATRIX.items():
        for idx, term in enumerate(terms):
            for city in hubs:
                queries.append(
                    {
                        "department": dept,
                        "term": term,
                        "location": city,
                        "country_indeed": "India",
                        "primary_for_dept": idx == 0,
                    }
                )
    if os.getenv("JOBSPY_ENABLE_GLOBAL", "true").strip().lower() != "false":
        for city, country in DEFAULT_GLOBAL_HUBS:
            for idx, (dept, term) in enumerate(DEFAULT_GLOBAL_TERMS):
                queries.append(
                    {
                        "department": dept,
                        "term": term,
                        "location": city,
                        "country_indeed": country,
                        "primary_for_dept": idx == 0,
                    }
                )
    return queries


def _load_queries() -> list[dict[str, Any]]:
    raw = os.getenv("JOBSPY_QUERIES", "").strip()
    if not raw:
        return _build_default_matrix_queries()
    try:
        data = json.loads(raw)
        if isinstance(data, list) and data:
            out: list[dict[str, Any]] = []
            for q in data:
                if isinstance(q, dict) and q.get("term"):
                    item = dict(q)
                    item.setdefault("department", "General")
                    item.setdefault("primary_for_dept", True)
                    out.append(item)
            if out:
                return out
    except Exception:
        logger.warning("Invalid JOBSPY_QUERIES JSON; falling back to multi-department India matrix")
    return _build_default_matrix_queries()


def _load_proxies() -> list[str] | None:
    raw = os.getenv("JOBSPY_PROXIES", "").strip()
    if not raw:
        return None
    items = [p.strip() for p in raw.split(",") if p.strip()]
    return items or None


_PROXY_ROTATION_IDX = 0
_PROXY_LOCK = threading.Lock()


def _rotated_proxies(proxies: list[str] | None) -> list[str] | None:
    """Rotate proxy order across consecutive scrapes so LinkedIn/WAF boards don't burn a single IP."""
    global _PROXY_ROTATION_IDX
    if not proxies or len(proxies) <= 1:
        return proxies
    with _PROXY_LOCK:
        offset = _PROXY_ROTATION_IDX % len(proxies)
        _PROXY_ROTATION_IDX += 1
    return proxies[offset:] + proxies[:offset]


def _scrape_single_query(
    query: dict[str, str],
    sites: list[str],
    hours_old: int,
    results_wanted: int,
    proxies: list[str] | None,
) -> tuple[list[dict[str, Any]], dict[str, str], dict[str, str]]:
    from jobspy import scrape_jobs

    term = str(query.get("term", "")).strip()
    raw_location = str(query.get("location", "India")).strip()
    # Explicit country_indeed is required for accurate regional routing (especially when seek is enabled).
    country_indeed = str(query.get("country_indeed", "India")).strip()

    # Never query Naukri (India-only board) for non-India global hubs.
    if country_indeed.lower() != "india" and "naukri" in sites:
        sites = [s for s in sites if s != "naukri"] or ["indeed"]

    # Naukri treats commas in `location` as OR ("Chennai, India" returns all-India jobs).
    # Strip any trailing country/state suffix so Naukri always receives city-only (e.g. "Chennai").
    if "naukri" in sites and "," in raw_location:
        location = raw_location.split(",")[0].strip() or raw_location
    else:
        location = raw_location

    # Always disable fetch_description when LinkedIn is included to prevent burst HTTP 429 blocks.
    fetch_description = (bool(proxies) or results_wanted <= 15) and ("linkedin" not in sites)

    # Never combine mutually exclusive filters in one call (e.g., hours_old + easy_apply on LinkedIn,
    # or mixing hours_old with job_type+is_remote / easy_apply on Indeed). We only pass hours_old here.
    max_attempts = 3
    for attempt in range(1, max_attempts + 1):
        try:
            # Pace Glassdoor requests to <= 2 req/s max to reduce 429 blocks
            if "glassdoor" in sites:
                time.sleep(0.55)

            scrape_kwargs: dict[str, Any] = {
                "site_name": sites,
                "search_term": term,
                "location": location,
                "results_wanted": results_wanted,
                "hours_old": hours_old,
                "country_indeed": country_indeed,
                "proxies": _rotated_proxies(proxies),
                "description_format": "markdown",
                "verbose": 0,
            }
            if fetch_description:
                scrape_kwargs["fetch_description"] = True
            elif "linkedin" in sites:
                scrape_kwargs["linkedin_fetch_description"] = False

            df = scrape_jobs(**scrape_kwargs)

            # Log JobSpy site errors and warnings separately so blocked/429 sites are never mistaken for 0 jobs.
            attrs = getattr(df, "attrs", {}) or {}
            raw_errors = attrs.get("errors") or {}
            raw_warnings = attrs.get("warnings") or {}
            errors_by_site = {str(k): str(v)[:240] for k, v in raw_errors.items()} if isinstance(raw_errors, dict) else {}
            warnings_by_site = {str(k): str(v)[:240] for k, v in raw_warnings.items()} if isinstance(raw_warnings, dict) else {}

            if errors_by_site:
                logger.warning("Site errors for term=%s: %s", term, json.dumps(errors_by_site))
            if warnings_by_site:
                logger.info("Site warnings for term=%s: %s", term, json.dumps(warnings_by_site))

            if any("429" in msg for msg in errors_by_site.values()) and attempt < max_attempts:
                backoff = 2 ** attempt
                logger.warning("Detected HTTP 429 backoff (%ss) on attempt %s", backoff, attempt)
                time.sleep(backoff)
                continue

            if df is None or getattr(df, "empty", True):
                return [], errors_by_site, warnings_by_site

            sanitized: list[dict[str, Any]] = []
            for row in df.to_dict(orient="records"):
                clean = sanitize_jobspy_row(row, default_country=country_indeed)
                if clean:
                    if not fetch_description and len(clean.get("description", "")) > 50_000:
                        clean["description"] = clean["description"][:50_000]
                    sanitized.append(clean)

            return sanitized, errors_by_site, warnings_by_site
        except Exception as exc:
            err_msg = str(exc)
            if "429" in err_msg and attempt < max_attempts:
                backoff = 2 ** attempt
                logger.warning("Rate-limited (429) scraping term=%s; retrying in %ss", term, backoff)
                time.sleep(backoff)
                continue
            logger.error("Scrape failed for term=%s (%s)", term, type(exc).__name__)
            return [], {"worker": type(exc).__name__}, {}

    return [], {}, {}


def _post_chunks(
    api_base: str,
    secret: str,
    jobs: list[dict[str, Any]],
    counts_by_department: dict[str, int],
    errors_by_site: dict[str, str],
    warnings_by_site: dict[str, str],
    preserve_sync_status: bool = False,
    error_counts_by_site: dict[str, int] | None = None,
) -> tuple[int, int]:
    if not secret:
        logger.error("JOB_INGEST_SECRET is unset; skipping ingest POST")
        return 0, 0

    url = f"{api_base.rstrip('/')}/api/jobs/ingest"
    headers = {
        "Content-Type": "application/json",
        "X-Ingest-Secret": secret,
    }
    total_added = 0
    total_updated = 0

    for idx in range(0, len(jobs), CHUNK_SIZE):
        chunk = jobs[idx : idx + CHUNK_SIZE]
        payload: dict[str, Any] = {
            "source": "jobspy",
            "jobs": chunk,
            "countsByDepartment": counts_by_department,
            "errorCountsBySite": error_counts_by_site or {},
            "errorsBySite": errors_by_site,
            "warningsBySite": warnings_by_site,
        }
        if preserve_sync_status:
            payload["preserveSyncStatus"] = True
        posted = False
        for attempt in range(1, 4):
            try:
                resp = requests.post(url, json=payload, headers=headers, timeout=60)
                if resp.ok:
                    data = resp.json()
                    total_added += int(data.get("added", 0))
                    total_updated += int(data.get("updated", 0))
                    posted = True
                    break
                if resp.status_code >= 500 and attempt < 3:
                    time.sleep(2 * attempt)
                    continue
                logger.warning("Ingest chunk %s rejected: HTTP %s", idx // CHUNK_SIZE + 1, resp.status_code)
                posted = True
                break
            except Exception as exc:
                if attempt < 3:
                    time.sleep(2 * attempt)
                    continue
                logger.error("Ingest POST failed after retries: %s", type(exc).__name__)
        if not posted:
            logger.error("Dropped ingest chunk %s (%s rows)", idx // CHUNK_SIZE + 1, len(chunk))

    return total_added, total_updated


def run_sync_once() -> None:
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    sites = _load_sites()
    queries = _load_queries()
    proxies = _load_proxies()
    hours_old = int(os.getenv("JOBSPY_HOURS_OLD", "72") or "72")
    results_wanted = int(os.getenv("JOBSPY_RESULTS_WANTED", "50") or "50")

    # Pre-seed every configured department with 0 so any department that drops to 0 is visible in Sync Details.
    counts_by_department: dict[str, int] = {}
    for q in queries:
        dept = str(q.get("department", "General")).strip() or "General"
        counts_by_department.setdefault(dept, 0)

    all_jobs: list[dict[str, Any]] = []
    agg_errors: dict[str, str] = {}
    agg_warnings: dict[str, str] = {}
    error_counts_by_site: dict[str, int] = {}

    # Treat both Indeed and Naukri as primary boards (Naukri auto-skips non-India hubs inside _scrape_single_query).
    # Keep stricter WAF/rate-limited boards (LinkedIn / Glassdoor) in secondary_sites.
    primary_sites = [s for s in ("indeed", "naukri") if s in sites] or sites[:1]
    secondary_sites = [s for s in sites if s not in primary_sites]
    linkedin_429_streak = 0
    naukri_406_blocked = False

    for query in queries:
        dept = str(query.get("department", "General")).strip() or "General"
        # Pass 1: Primary boards (Indeed + Naukri for India; Indeed for Global) across every term and hub.
        # Stop querying Naukri for the remainder of the cycle if it returns HTTP 406 (reCAPTCHA gate).
        active_primary = [s for s in primary_sites if not (s == "naukri" and naukri_406_blocked)] or ["indeed"]
        rows, errs, warns = _scrape_single_query(query, active_primary, hours_old, results_wanted, proxies)
        all_jobs.extend(rows)
        counts_by_department[dept] = counts_by_department.get(dept, 0) + len(rows)
        agg_errors.update(errs)
        agg_warnings.update(warns)
        for site_name in errs:
            error_counts_by_site[site_name] = error_counts_by_site.get(site_name, 0) + 1
        if "406" in str(errs.get("naukri", "")) or "recaptcha" in str(errs.get("naukri", "")).lower():
            if not naukri_406_blocked:
                logger.warning("Naukri returned HTTP 406 (reCAPTCHA required); pausing Naukri for remainder of sync cycle")
            naukri_406_blocked = True

        # Pass 2: Secondary boards (LinkedIn / Glassdoor) paced with retry/backoff.
        # Without proxies, restrict secondary boards to the primary term per department/hub
        # and cool down LinkedIn after consecutive 429s to prevent IP blocks.
        if secondary_sites and (proxies or bool(query.get("primary_for_dept", False))):
            active_secondary = [
                s for s in secondary_sites if not (s == "linkedin" and linkedin_429_streak >= 2)
            ]
            if active_secondary:
                time.sleep(0.8)
                sec_rows, sec_errs, sec_warns = _scrape_single_query(
                    query,
                    active_secondary,
                    hours_old,
                    min(results_wanted, 25) if not proxies else results_wanted,
                    proxies,
                )
                all_jobs.extend(sec_rows)
                counts_by_department[dept] = counts_by_department.get(dept, 0) + len(sec_rows)
                agg_errors.update(sec_errs)
                agg_warnings.update(sec_warns)
                for site_name in sec_errs:
                    error_counts_by_site[site_name] = error_counts_by_site.get(site_name, 0) + 1
                if "429" in str(sec_errs.get("linkedin", "")):
                    linkedin_429_streak += 1
                elif "linkedin" in active_secondary:
                    linkedin_429_streak = 0

    logger.info("Per-department fetched counts: %s", json.dumps(counts_by_department))
    if error_counts_by_site:
        logger.warning("Per-site error counts: %s", json.dumps(error_counts_by_site))

    if not all_jobs:
        logger.info(
            "Sync completed with 0 scraped jobs (errors=%s, warnings=%s)",
            len(agg_errors),
            len(agg_warnings),
        )
        return

    added, updated = _post_chunks(
        api_base,
        secret,
        all_jobs,
        counts_by_department,
        agg_errors,
        agg_warnings,
        error_counts_by_site=error_counts_by_site,
    )
    logger.info(
        "Sync complete: scraped=%s added=%s updated=%s departments=%s site_errors=%s site_warnings=%s",
        len(all_jobs),
        added,
        updated,
        json.dumps(counts_by_department),
        len(agg_errors),
        len(agg_warnings),
    )


_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT_KEYS: set[str] = set()
_CACHE_KEY_RE = re.compile(r"^[a-f0-9]{16,64}$")


def _notify_ondemand_complete(api_base: str, secret: str, cache_key: str) -> None:
    if not secret or not cache_key:
        return
    try:
        requests.post(
            f"{api_base.rstrip('/')}/api/jobs/ondemand-complete",
            json={"cacheKey": cache_key},
            headers={"Content-Type": "application/json", "X-Ingest-Secret": secret},
            timeout=15,
        )
    except Exception as exc:
        logger.warning("Failed to mark on-demand cooldown for key=%s (%s)", cache_key, type(exc).__name__)


def _run_ondemand_task(
    cache_key: str,
    search_term: str,
    location: str,
    country_indeed: str,
    results_wanted: int,
    sites: list[str],
) -> None:
    """
    Executes a single filter-agnostic on-demand JobSpy enrichment in a background thread
    without blocking the 6-hour cron schedule. Prioritizes Indeed first, paces secondary
    boards with backoff, posts in 50-row chunks via /api/jobs/ingest, and flips the
    Redis key to 6-hour cooldown upon completion.
    """
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    proxies = _load_proxies()
    hours_old = int(os.getenv("JOBSPY_HOURS_OLD", "72") or "72")

    # Normalize and prioritize Indeed first (lowest rate-limit friction).
    clean_sites = [s for s in sites if s in SUPPORTED_SITES] or list(DEFAULT_SITES)
    if "indeed" in clean_sites:
        clean_sites = ["indeed"] + [s for s in clean_sites if s != "indeed"]

    primary_sites = [s for s in ("indeed", "naukri") if s in clean_sites] or clean_sites[:1]
    secondary_sites = [s for s in clean_sites if s not in primary_sites]
    query = {"term": search_term, "location": location, "country_indeed": country_indeed}

    all_jobs: list[dict[str, Any]] = []
    agg_errors: dict[str, str] = {}
    agg_warnings: dict[str, str] = {}

    try:
        rows, errs, warns = _scrape_single_query(query, primary_sites, hours_old, results_wanted, proxies)
        all_jobs.extend(rows)
        agg_errors.update(errs)
        agg_warnings.update(warns)

        if secondary_sites:
            time.sleep(0.8)
            sec_rows, sec_errs, sec_warns = _scrape_single_query(
                query,
                secondary_sites,
                hours_old,
                min(results_wanted, 25) if not proxies else results_wanted,
                proxies,
            )
            all_jobs.extend(sec_rows)
            agg_errors.update(sec_errs)
            agg_warnings.update(sec_warns)

        added, updated = (0, 0)
        if all_jobs:
            added, updated = _post_chunks(
                api_base,
                secret,
                all_jobs,
                {},
                agg_errors,
                agg_warnings,
                preserve_sync_status=True,
            )

        logger.info(
            "On-demand sync complete: key=%s term=%r location=%r scraped=%s added=%s updated=%s",
            cache_key,
            search_term,
            location,
            len(all_jobs),
            added,
            updated,
        )
    except Exception as exc:
        logger.error("On-demand task failed for key=%s (%s)", cache_key, type(exc).__name__)
    finally:
        _notify_ondemand_complete(api_base, secret, cache_key)
        with _INFLIGHT_LOCK:
            _INFLIGHT_KEYS.discard(cache_key)


def _start_internal_server() -> ThreadingHTTPServer:
    port = int(os.getenv("JOBSPY_INTERNAL_PORT", "8090") or "8090")

    class InternalHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            # Suppress noisy default HTTP access logs
            return

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if self.path == "/health":
                self._send_json(200, {"ok": True})
                return
            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:
            if self.path != "/on-demand":
                self._send_json(404, {"error": "Not found"})
                return

            expected = os.getenv("JOB_INGEST_SECRET", "").strip()
            if not expected:
                self._send_json(503, {"error": "JOB_INGEST_SECRET is not configured"})
                return
            provided = str(self.headers.get("X-Ingest-Secret", "")).strip()
            if not hmac.compare_digest(provided, expected):
                self._send_json(401, {"error": "Unauthorized"})
                return

            try:
                length = int(self.headers.get("Content-Length", "0") or "0")
                if length <= 0 or length > 65_536:
                    self._send_json(400, {"error": "Invalid payload size"})
                    return
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self._send_json(400, {"error": "Malformed JSON payload"})
                return

            cache_key = str(body.get("cacheKey", "")).strip().lower()
            search_term = str(body.get("searchTerm", "")).strip()[:120]
            location = str(body.get("location", "India")).strip()[:120] or "India"
            country_indeed = str(body.get("countryIndeed", "India")).strip()[:60] or "India"
            results_wanted = max(10, min(int(body.get("resultsWanted", 50) or 50), 100))
            raw_sites = body.get("sites")
            sites = (
                [str(s).strip().lower() for s in raw_sites if isinstance(s, str)]
                if isinstance(raw_sites, list) and raw_sites
                else _load_sites()
            )

            if not _CACHE_KEY_RE.match(cache_key) or not search_term:
                self._send_json(400, {"error": "Valid cacheKey and searchTerm are required"})
                return

            # Deduplicate in-flight requests for the same normalized filter key.
            with _INFLIGHT_LOCK:
                if cache_key in _INFLIGHT_KEYS:
                    self._send_json(202, {"ok": True, "status": "running", "cacheKey": cache_key})
                    return
                _INFLIGHT_KEYS.add(cache_key)

            t = threading.Thread(
                target=_run_ondemand_task,
                args=(cache_key, search_term, location, country_indeed, results_wanted, sites),
                daemon=True,
            )
            t.start()
            self._send_json(202, {"ok": True, "status": "queued", "cacheKey": cache_key})

    server = ThreadingHTTPServer(("0.0.0.0", port), InternalHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    logger.info("Internal on-demand HTTP server listening on port %s", port)
    return server


def run_chennai_sweep() -> None:
    """
    Dedicated Chennai volume sweep with city-only location="Chennai" (critical for Naukri
    so it never treats commas as OR), country_indeed="India", results_wanted=100 for
    Indeed & Naukri, and linkedin_fetch_description=False to avoid 429 bursts.
    """
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    proxies = _load_proxies()
    hours_old = int(os.getenv("JOBSPY_HOURS_OLD", "72") or "72")

    terms = [
        ("HR & Recruiting", "HR"),
        ("HR & Recruiting", "Recruiter"),
        ("Tech & Engineering", "Software Engineer"),
        ("Tech & Engineering", "Java"),
        ("Finance & Operations", "Finance"),
        ("Finance & Operations", "Accountant"),
        ("BPO & Support", "Voice Process"),
        ("Sales & Marketing", "Business Development"),
    ]
    all_jobs: list[dict[str, Any]] = []
    agg_errors: dict[str, str] = {}
    agg_warnings: dict[str, str] = {}
    per_source: dict[str, int] = {"indeed": 0, "naukri": 0, "linkedin": 0, "glassdoor": 0}
    linkedin_429_streak = 0

    for dept, term in terms:
        q = {"term": term, "location": "Chennai", "country_indeed": "India"}
        # Indeed + Naukri at results_wanted=100 (location="Chennai" only)
        rows, errs, warns = _scrape_single_query(q, ["indeed", "naukri"], hours_old, 100, proxies)
        all_jobs.extend(rows)
        agg_errors.update(errs)
        agg_warnings.update(warns)

        # Paced LinkedIn (description disabled) + Glassdoor at results_wanted=25
        sec_sites = ["glassdoor"] if linkedin_429_streak >= 2 else ["linkedin", "glassdoor"]
        time.sleep(0.8)
        sec_rows, sec_errs, sec_warns = _scrape_single_query(q, sec_sites, hours_old, 25, proxies)
        all_jobs.extend(sec_rows)
        agg_errors.update(sec_errs)
        agg_warnings.update(sec_warns)
        if "429" in str(sec_errs.get("linkedin", "")):
            linkedin_429_streak += 1
        elif "linkedin" in sec_sites:
            linkedin_429_streak = 0

    for r in all_jobs:
        src = str(r.get("source", "")).replace("_jobspy", "")
        if src in per_source:
            per_source[src] += 1

    added, updated = _post_chunks(
        api_base, secret, all_jobs, {}, agg_errors, agg_warnings, preserve_sync_status=True
    )
    logger.info(
        "Chennai sweep complete: scraped=%s added=%s updated=%s per_source=%s errors=%s",
        len(all_jobs),
        added,
        updated,
        json.dumps(per_source),
        json.dumps(agg_errors),
    )


def run_global_sweep() -> None:
    """
    Incremental worldwide sweep across 10 major international hubs (US, UK, EU, Canada,
    UAE, Singapore, Australia) using Indeed with per-country routing and polite pacing.
    Preserves all existing India boards/jobs and increments worldwide company coverage.
    """
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    proxies = _load_proxies()
    hours_old = int(os.getenv("JOBSPY_HOURS_OLD", "72") or "72")
    results_per_query = int(os.getenv("JOBSPY_GLOBAL_RESULTS", "35") or "35")

    all_jobs: list[dict[str, Any]] = []
    per_country: dict[str, int] = {}
    agg_errors: dict[str, str] = {}
    agg_warnings: dict[str, str] = {}

    for city, country in DEFAULT_GLOBAL_HUBS:
        for _dept, term in DEFAULT_GLOBAL_TERMS:
            q = {"term": term, "location": city, "country_indeed": country}
            rows, errs, warns = _scrape_single_query(q, ["indeed"], hours_old, results_per_query, proxies)
            all_jobs.extend(rows)
            per_country[country] = per_country.get(country, 0) + len(rows)
            agg_errors.update(errs)
            agg_warnings.update(warns)
            time.sleep(0.35)

    added, updated = _post_chunks(
        api_base, secret, all_jobs, {}, agg_errors, agg_warnings, preserve_sync_status=True
    )
    logger.info(
        "Global sweep complete: scraped=%s added=%s updated=%s per_country=%s errors=%s",
        len(all_jobs),
        added,
        updated,
        json.dumps(per_country),
        json.dumps(agg_errors),
    )


def run_fresh_24h_sweep() -> None:
    """
    Lightweight Hot <24h domain-targeted sweep scheduled every 30 minutes.
    Refreshes fresh openings across all 8 industry hubs (India + Global) with polite
    pacing and zero overlap via _SWEEP_LOCK.
    """
    if not _SWEEP_LOCK.acquire(blocking=False):
        logger.info("Skipping 30m fresh-24h sweep because another sweep is currently running")
        return
    try:
        api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
        secret = os.getenv("JOB_INGEST_SECRET", "").strip()
        proxies = _load_proxies()
        results_per_query = int(os.getenv("JOBSPY_FRESH_RESULTS", "25") or "25")

        all_jobs: list[dict[str, Any]] = []
        per_industry: dict[str, int] = {}
        agg_errors: dict[str, str] = {}
        agg_warnings: dict[str, str] = {}

        for industry, term, city, country in FRESH_24H_DOMAIN_MATRIX:
            q = {"term": term, "location": city, "country_indeed": country}
            fresh_sites = ["indeed", "naukri"] if country.lower() == "india" else ["indeed"]
            rows, errs, warns = _scrape_single_query(q, fresh_sites, 24, results_per_query, proxies)
            for r in rows:
                r["industry"] = industry
            all_jobs.extend(rows)
            per_industry[industry] = per_industry.get(industry, 0) + len(rows)
            agg_errors.update(errs)
            agg_warnings.update(warns)
            time.sleep(0.35)

        added, updated = _post_chunks(
            api_base, secret, all_jobs, {}, agg_errors, agg_warnings, preserve_sync_status=True
        )
        logger.info(
            "Fresh-24h sweep complete: scraped=%s added=%s updated=%s per_industry=%s errors=%s",
            len(all_jobs),
            added,
            updated,
            json.dumps(per_industry),
            json.dumps(agg_errors),
        )
    finally:
        _SWEEP_LOCK.release()


def run_naukri_deep_sweep() -> None:
    """
    Deep Naukri-focused sweep across all 12 major Indian hiring hubs and 26 high-volume
    Indian roles (Tech, AI, Product, HR, Finance, Sales, Healthcare, Core Engineering).
    Posts chunks incrementally after each city so live Industry Talent Markets updates
    immediately without waiting for the entire sweep to finish.
    """
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    proxies = _load_proxies()
    hubs = _load_hubs()
    hours_old = int(os.getenv("NAUKRI_DEEP_HOURS_OLD", "168") or "168")
    results_per_query = int(os.getenv("NAUKRI_DEEP_RESULTS", "60") or "60")

    total_scraped = 0
    total_added = 0
    total_updated = 0
    per_city: dict[str, int] = {}
    agg_errors: dict[str, str] = {}
    agg_warnings: dict[str, str] = {}

    for city in hubs:
        city_jobs: list[dict[str, Any]] = []
        city_depts: dict[str, int] = {}
        city_scraped = 0
        for idx, (dept, term) in enumerate(NAUKRI_DEEP_TERMS, start=1):
            q = {"term": term, "location": city, "country_indeed": "India"}
            rows, errs, warns = _scrape_single_query(q, ["naukri"], hours_old, results_per_query, proxies)
            if "406" in str(errs.get("naukri", "")) or "recaptcha" in str(errs.get("naukri", "")).lower():
                logger.warning("Naukri returned HTTP 406 (reCAPTCHA required); stopping deep sweep cleanly")
                return
            city_jobs.extend(rows)
            city_scraped += len(rows)
            city_depts[dept] = city_depts.get(dept, 0) + len(rows)
            agg_errors.update(errs)
            agg_warnings.update(warns)
            time.sleep(0.35)

            if len(city_jobs) >= 200 or idx == len(NAUKRI_DEEP_TERMS):
                if city_jobs:
                    added, updated = _post_chunks(
                        api_base,
                        secret,
                        city_jobs,
                        city_depts,
                        agg_errors,
                        agg_warnings,
                        preserve_sync_status=True,
                    )
                    total_added += added
                    total_updated += updated
                    city_jobs = []

        per_city[city] = city_scraped
        total_scraped += city_scraped
        logger.info(
            "Naukri deep city=%s done: scraped=%s cumulative_added=%s cumulative_updated=%s",
            city,
            city_scraped,
            total_added,
            total_updated,
        )

    logger.info(
        "Naukri deep sweep complete: scraped=%s added=%s updated=%s per_city=%s errors=%s",
        total_scraped,
        total_added,
        total_updated,
        json.dumps(per_city),
        json.dumps(agg_errors),
    )


def run_open_ats_sync() -> None:
    """
    Syncs Open Public ATS APIs (Greenhouse, Lever, Ashby, SmartRecruiters, Recruitee,
    Personio) plus the 5 No-Key Remote Feeds (Remotive, Himalayas, Jobicy, Arbeitnow,
    RemoteOK) with zero proxy overhead and posts chunks to /api/jobs/ingest.
    """
    api_base = os.getenv("API_GATEWAY_URL", "http://api-gateway:3001").strip()
    secret = os.getenv("JOB_INGEST_SECRET", "").strip()
    rows, counts, errors = sync_open_ats_and_remote_feeds()
    added, updated = (0, 0)
    if rows:
        added, updated = _post_chunks(
            api_base,
            secret,
            rows,
            {},
            errors,
            {},
            preserve_sync_status=True,
        )
    logger.info(
        "Open ATS & Remote feed sync complete: scraped=%s added=%s updated=%s sources=%s errors=%s",
        len(rows),
        added,
        updated,
        json.dumps(counts),
        json.dumps(errors),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Direct Career Boards JobSpy worker")
    parser.add_argument("--once", action="store_true", help="Run a single sync and exit")
    parser.add_argument("--chennai-sweep", action="store_true", help="Run dedicated Chennai volume sweep and exit")
    parser.add_argument("--global-sweep", action="store_true", help="Run incremental Global Hubs sweep and exit")
    parser.add_argument("--fresh-24h", action="store_true", help="Run Hot <24h domain sweep and exit")
    parser.add_argument("--naukri-deep", action="store_true", help="Run deep Naukri India multi-city sweep and exit")
    parser.add_argument("--open-ats-sync", action="store_true", help="Run Open Public ATS + 5 No-Key Remote Feeds sync and exit")
    args = parser.parse_args()

    if args.open_ats_sync:
        run_open_ats_sync()
        return 0

    if args.naukri_deep:
        run_naukri_deep_sweep()
        return 0
    if args.fresh_24h:
        run_fresh_24h_sweep()
        return 0
    if args.global_sweep:
        run_global_sweep()
        return 0
    if args.chennai_sweep:
        run_chennai_sweep()
        return 0
    if args.once:
        run_sync_once()
        return 0

    _start_internal_server()
    cron_expr = os.getenv("JOBSPY_CRON", "0 */2 * * *").strip()
    fresh_cron = os.getenv("JOBSPY_FRESH_CRON", "*/30 * * * *").strip()
    open_ats_cron = os.getenv("JOBSPY_OPEN_ATS_CRON", "15 */4 * * *").strip()
    scheduler = BlockingScheduler(timezone="UTC")
    scheduler.add_job(run_sync_once, CronTrigger.from_crontab(cron_expr), id="jobspy-sync")
    scheduler.add_job(run_fresh_24h_sweep, CronTrigger.from_crontab(fresh_cron), id="jobspy-fresh-24h")
    scheduler.add_job(run_open_ats_sync, CronTrigger.from_crontab(open_ats_cron), id="jobspy-open-ats")
    logger.info("Scheduled JobSpy worker: full='%s', hot-24h='%s', open-ats='%s'", cron_expr, fresh_cron, open_ats_cron)
    scheduler.start()
    return 0


if __name__ == "__main__":
    sys.exit(main())
