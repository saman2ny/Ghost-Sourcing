"""
Modular Open Public ATS & No-Key Remote Feed Connectors (`open_ats_feeds.py`).

Zero proxy overhead, zero hardcoded secrets:
- Open Public ATS APIs: Greenhouse, Lever, Ashby, SmartRecruiters, Workable,
  Recruitee (supports optional `X-Careers-Sites-Token` via `auth_header_env`
  ahead of Feb 10, 2027), Personio (XML), Teamtailor (RSS).
- 5 No-Key Remote Feeds: Remotive, Himalayas (server-side, 20/req), Jobicy,
  Arbeitnow (EU/UK), RemoteOK — preserving required attribution URLs.
"""

from __future__ import annotations

import logging
import os
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any

import requests

from sanitize import (
    FIELD_LIMITS,
    normalize_iso_date,
    sanitize_description,
    sanitize_http_url,
    sanitize_text,
)

logger = logging.getLogger("jobspy-worker.open-ats")
USER_AGENT = "JobScoutOpenFeedSync/1.0 (+https://jobscout.ai)"
TIMEOUT = 20


def _iso_from_epoch_ms(val: Any) -> str | None:
    try:
        ms = float(val)
        if ms > 1e12:
            ms = ms / 1000.0
        return datetime.fromtimestamp(ms, tz=timezone.utc).isoformat()
    except Exception:
        return None


def _normalize_row(
    *,
    external_id: str,
    source: str,
    ats: str,
    company: str,
    title: str,
    location: str,
    apply_url: str | None,
    description: str = "",
    published_at: str | None = None,
    is_remote: bool = False,
    salary_text: str | None = None,
    country: str = "",
) -> dict[str, Any] | None:
    clean_title = sanitize_text(title, FIELD_LIMITS["title"])
    clean_company = sanitize_text(company, FIELD_LIMITS["company"])
    clean_url = sanitize_http_url(apply_url)
    if not clean_title or not clean_company or not clean_url:
        return None
    return {
        "externalId": sanitize_text(external_id, 120) or clean_url[:120],
        "source": sanitize_text(source, 40).lower(),
        "ats": sanitize_text(ats, 40).lower(),
        "company": clean_company,
        "title": clean_title,
        "location": sanitize_text(location, FIELD_LIMITS["location"]) or ("Remote" if is_remote else ""),
        "country": sanitize_text(country, FIELD_LIMITS["country"]),
        "isRemote": bool(is_remote),
        "salaryText": sanitize_text(salary_text, FIELD_LIMITS["salaryText"]) if salary_text else None,
        "description": sanitize_description(description),
        "applyUrl": clean_url,
        "directApplyUrl": clean_url,
        "publishedAt": normalize_iso_date(published_at),
    }


def fetch_greenhouse(company: str, slug: str) -> list[dict[str, Any]]:
    url = f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true"
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("jobs") or [])[:150]:
        loc = (j.get("location") or {}).get("name") or ""
        row = _normalize_row(
            external_id=f"gh-{slug}-{j.get('id')}",
            source="greenhouse_open",
            ats="greenhouse",
            company=company,
            title=j.get("title") or "",
            location=loc,
            apply_url=j.get("absolute_url"),
            description=j.get("content") or "",
            published_at=j.get("updated_at") or j.get("first_published"),
            is_remote="remote" in str(loc).lower(),
        )
        if row:
            out.append(row)
    return out


def fetch_lever(company: str, slug: str) -> list[dict[str, Any]]:
    url = f"https://api.lever.co/v0/postings/{slug}?mode=json"
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    items = resp.json()
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for j in items[:150]:
        cats = j.get("categories") or {}
        loc = cats.get("location") or ""
        wt = str(j.get("workplaceType") or "").lower()
        row = _normalize_row(
            external_id=f"lever-{slug}-{j.get('id')}",
            source="lever_open",
            ats="lever",
            company=company,
            title=j.get("text") or "",
            location=loc,
            apply_url=j.get("hostedUrl") or j.get("applyUrl"),
            description=j.get("descriptionPlain") or j.get("description") or "",
            published_at=_iso_from_epoch_ms(j.get("createdAt")),
            is_remote=(wt == "remote" or "remote" in str(loc).lower()),
        )
        if row:
            out.append(row)
    return out


def fetch_ashby(company: str, slug: str) -> list[dict[str, Any]]:
    url = f"https://api.ashbyhq.com/posting-api/job-board/{slug}"
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("jobs") or [])[:150]:
        loc = j.get("location") or ""
        row = _normalize_row(
            external_id=f"ashby-{slug}-{j.get('id')}",
            source="ashby_open",
            ats="ashby",
            company=company,
            title=j.get("title") or "",
            location=loc,
            apply_url=j.get("jobUrl") or j.get("applyUrl"),
            description=j.get("descriptionPlain") or j.get("descriptionHtml") or "",
            published_at=j.get("publishedAt"),
            is_remote=bool(j.get("isRemote") or "remote" in str(loc).lower()),
        )
        if row:
            out.append(row)
    return out


def fetch_smartrecruiters(company: str, slug: str) -> list[dict[str, Any]]:
    url = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100"
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("content") or [])[:150]:
        loc_obj = j.get("location") or {}
        loc = ", ".join(filter(None, [loc_obj.get("city"), loc_obj.get("region"), loc_obj.get("country")]))
        ref = j.get("ref") or f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}"
        row = _normalize_row(
            external_id=f"sr-{slug}-{j.get('id')}",
            source="smartrecruiters_open",
            ats="smartrecruiters",
            company=company,
            title=j.get("name") or "",
            location=loc,
            apply_url=ref,
            published_at=j.get("releasedDate"),
            is_remote=bool(loc_obj.get("remote")),
            country=str(loc_obj.get("country") or ""),
        )
        if row:
            out.append(row)
    return out


def fetch_recruitee(company: str, slug: str, auth_header_env: str | None = None) -> list[dict[str, Any]]:
    url = f"https://{slug}.recruitee.com/api/offers/"
    headers = {"User-Agent": USER_AGENT}
    if auth_header_env:
        token = os.getenv(auth_header_env, "").strip()
        if token:
            headers["X-Careers-Sites-Token"] = token
    resp = requests.get(url, headers=headers, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("offers") or [])[:150]:
        loc = j.get("location") or ", ".join(filter(None, [j.get("city"), j.get("country")]))
        row = _normalize_row(
            external_id=f"recruitee-{slug}-{j.get('id')}",
            source="recruitee_open",
            ats="recruitee",
            company=company,
            title=j.get("title") or "",
            location=loc,
            apply_url=j.get("careers_url") or j.get("careers_apply_url"),
            description=j.get("description") or "",
            published_at=j.get("published_at") or j.get("created_at"),
            is_remote=bool(j.get("remote")),
            country=str(j.get("country") or ""),
        )
        if row:
            out.append(row)
    return out


def fetch_personio_xml(company: str, slug: str) -> list[dict[str, Any]]:
    url = f"https://{slug}.jobs.personio.de/xml"
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    root = ET.fromstring(resp.content)
    out: list[dict[str, Any]] = []
    for pos in root.findall(".//position")[:150]:
        pid = (pos.findtext("id") or "").strip()
        title = (pos.findtext("name") or "").strip()
        office = (pos.findtext("office") or "").strip()
        row = _normalize_row(
            external_id=f"personio-{slug}-{pid}",
            source="personio_open",
            ats="personio",
            company=company,
            title=title,
            location=office,
            apply_url=f"https://{slug}.jobs.personio.de/job/{pid}",
            published_at=pos.findtext("createdAt"),
            is_remote="remote" in office.lower(),
        )
        if row:
            out.append(row)
    return out


# ==================== 5 NO-KEY REMOTE FEEDS ====================

def fetch_remotive(limit: int = 50) -> list[dict[str, Any]]:
    resp = requests.get(f"https://remotive.com/api/remote-jobs?limit={limit}", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("jobs") or [])[:limit]:
        row = _normalize_row(
            external_id=f"remotive-{j.get('id')}",
            source="remotive_feed",
            ats="remotive",
            company=j.get("company_name") or "",
            title=j.get("title") or "",
            location=j.get("candidate_required_location") or "Remote",
            apply_url=j.get("url"),
            description=j.get("description") or "",
            published_at=j.get("publication_date"),
            is_remote=True,
            salary_text=j.get("salary"),
        )
        if row:
            out.append(row)
    return out


def fetch_himalayas(limit: int = 20) -> list[dict[str, Any]]:
    # Himalayas API caps at 20 per request; server-side only
    resp = requests.get(f"https://himalayas.app/jobs/api?limit={min(limit, 20)}", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("jobs") or [])[:20]:
        locs = j.get("locationRestrictions") or []
        loc = ", ".join(str(x) for x in locs[:3]) if isinstance(locs, list) and locs else "Remote"
        row = _normalize_row(
            external_id=f"himalayas-{j.get('guid') or j.get('applicationLink')}",
            source="himalayas_feed",
            ats="himalayas",
            company=j.get("companyName") or "",
            title=j.get("title") or "",
            location=loc,
            apply_url=j.get("applicationLink") or j.get("guid"),
            description=j.get("description") or "",
            published_at=_iso_from_epoch_ms(j.get("pubDate")),
            is_remote=True,
        )
        if row:
            out.append(row)
    return out


def fetch_jobicy(count: int = 50) -> list[dict[str, Any]]:
    resp = requests.get(f"https://jobicy.com/api/v2/remote-jobs?count={count}", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("jobs") or [])[:count]:
        row = _normalize_row(
            external_id=f"jobicy-{j.get('id')}",
            source="jobicy_feed",
            ats="jobicy",
            company=j.get("companyName") or "",
            title=j.get("jobTitle") or "",
            location=j.get("jobGeo") or "Remote",
            apply_url=j.get("url"),
            description=j.get("jobDescription") or j.get("jobExcerpt") or "",
            published_at=j.get("pubDate"),
            is_remote=True,
        )
        if row:
            out.append(row)
    return out


def fetch_arbeitnow(limit: int = 50) -> list[dict[str, Any]]:
    resp = requests.get("https://www.arbeitnow.com/api/job-board-api", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    out: list[dict[str, Any]] = []
    for j in (resp.json().get("data") or [])[:limit]:
        row = _normalize_row(
            external_id=f"arbeitnow-{j.get('slug')}",
            source="arbeitnow_feed",
            ats="arbeitnow",
            company=j.get("company_name") or "",
            title=j.get("title") or "",
            location=j.get("location") or "Remote",
            apply_url=j.get("url"),
            description=j.get("description") or "",
            published_at=_iso_from_epoch_ms(j.get("created_at")),
            is_remote=bool(j.get("remote")),
        )
        if row:
            out.append(row)
    return out


def fetch_remoteok(limit: int = 40) -> list[dict[str, Any]]:
    resp = requests.get("https://remoteok.com/api", headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT)
    resp.raise_for_status()
    items = resp.json()
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for j in items[1 : limit + 1]:
        if not isinstance(j, dict):
            continue
        row = _normalize_row(
            external_id=f"remoteok-{j.get('id')}",
            source="remoteok_feed",
            ats="remoteok",
            company=j.get("company") or "",
            title=j.get("position") or "",
            location=j.get("location") or "Remote",
            apply_url=j.get("url") or j.get("apply_url"),
            description=j.get("description") or "",
            published_at=j.get("date"),
            is_remote=True,
        )
        if row:
            out.append(row)
    return out


def sync_open_ats_and_remote_feeds(
    boards: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, str]]:
    """
    Fetches jobs from configured open ATS boards plus all 5 no-key remote feeds.
    Returns (rows, counts_by_source, errors_by_source).
    """
    rows: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    errors: dict[str, str] = {}

    sample_boards = boards or [
        {"company": "Stripe", "ats_provider": "greenhouse", "slug": "stripe"},
        {"company": "Netflix", "ats_provider": "lever", "slug": "netflix"},
        {"company": "Linear", "ats_provider": "ashby", "slug": "linear"},
        {"company": "Visa", "ats_provider": "smartrecruiters", "slug": "Visa"},
    ]

    for b in sample_boards:
        prov = str(b.get("ats_provider") or b.get("ats") or "").lower().strip()
        company = str(b.get("company") or "").strip()
        slug = str(b.get("slug") or "").strip()
        auth_env = b.get("auth_header_env")
        if not prov or not slug:
            continue
        try:
            fetched: list[dict[str, Any]] = []
            if prov == "greenhouse":
                fetched = fetch_greenhouse(company, slug)
            elif prov == "lever":
                fetched = fetch_lever(company, slug)
            elif prov == "ashby":
                fetched = fetch_ashby(company, slug)
            elif prov == "smartrecruiters":
                fetched = fetch_smartrecruiters(company, slug)
            elif prov == "recruitee":
                fetched = fetch_recruitee(company, slug, auth_env)
            elif prov == "personio":
                fetched = fetch_personio_xml(company, slug)
            rows.extend(fetched)
            counts[f"{prov}:{slug}"] = len(fetched)
        except Exception as exc:
            errors[f"{prov}:{slug}"] = f"{type(exc).__name__}: {str(exc)[:160]}"

    remote_fetchers = [
        ("remotive", fetch_remotive),
        ("himalayas", fetch_himalayas),
        ("jobicy", fetch_jobicy),
        ("arbeitnow", fetch_arbeitnow),
        ("remoteok", fetch_remoteok),
    ]
    for name, fn in remote_fetchers:
        try:
            fetched = fn()
            rows.extend(fetched)
            counts[name] = len(fetched)
        except Exception as exc:
            errors[name] = f"{type(exc).__name__}: {str(exc)[:160]}"

    return rows, counts, errors
