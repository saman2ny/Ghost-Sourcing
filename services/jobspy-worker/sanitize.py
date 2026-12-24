"""
Sanitization helpers for the JobSpy secondary discovery worker.

Responsibility: coerce pandas NaN/Inf/NA values to None before JSON encoding,
strip null bytes / control characters / unsafe HTML from text fields, enforce
http(s)-only URL allowlisting, and normalize dates and salary ranges.
Failure behavior: invalid URLs become None; malformed dates become None;
rows missing required company or title fields return None so callers skip them.
"""

from __future__ import annotations

import html
import math
import re
from datetime import date, datetime, timezone
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

FIELD_LIMITS = {
    "title": 250,
    "company": 200,
    "location": 300,
    "city": 120,
    "country": 120,
    "department": 120,
    "industry": 120,
    "salaryText": 160,
    "description": 50_000,
}

_CTRL_SINGLE_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_CTRL_MULTI_RE = re.compile(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")
_DANGEROUS_BLOCK_RE = re.compile(
    r"<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?</\1>", re.IGNORECASE
)
_DANGEROUS_SELF_RE = re.compile(
    r"<(script|style|iframe|object|embed)\b[^>]*?/?>", re.IGNORECASE
)
_BLOCK_BREAK_RE = re.compile(r"<(br|/p|/div|/li|/h[1-6]|/tr)\b[^>]*>", re.IGNORECASE)
_ANY_TAG_RE = re.compile(r"<[^>]+>")
_TRACKING_PARAM_RE = re.compile(r"^(utm_[a-z0-9_]+|fbclid|gclid)$", re.IGNORECASE)


def coerce_missing(val: Any) -> Any:
    """Coerces pandas NaN/Inf/NA/NaT sentinels into JSON-safe None."""
    if val is None:
        return None
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    # Avoid hard pandas import inside helper when called standalone
    if type(val).__name__ in {"NAType", "NaTType"}:
        return None
    if isinstance(val, str) and val.strip().lower() in {"nan", "none", "null", "<na>"}:
        return None
    return val


def _truncate_word(text: str, max_len: int) -> str:
    if len(text) <= max_len:
        return text
    cut = text[:max_len]
    idx = cut.rfind(" ")
    if idx > int(max_len * 0.7):
        return cut[:idx].strip()
    return cut.strip()


def sanitize_text(raw: Any, max_len: int, multiline: bool = False) -> str:
    val = coerce_missing(raw)
    if val is None:
        return ""
    s = str(val).replace("\x00", "")
    if multiline:
        s = _CTRL_MULTI_RE.sub("", s)
        s = re.sub(r"\r\n?", "\n", s)
        s = re.sub(r"[ \t]+\n", "\n", s)
        s = re.sub(r"\n{3,}", "\n\n", s)
        s = re.sub(r"[ \t]{2,}", " ", s).strip()
    else:
        s = _CTRL_SINGLE_RE.sub(" ", s)
        s = re.sub(r"\s+", " ", s).strip()
    return _truncate_word(s, max_len)


def sanitize_description(raw: Any) -> str:
    val = coerce_missing(raw)
    if val is None:
        return ""
    s = str(val).replace("\x00", "")
    # Strip active/scripted blocks before stripping tags so script bodies never leak into plain text
    s = _DANGEROUS_BLOCK_RE.sub(" ", s)
    s = _DANGEROUS_SELF_RE.sub(" ", s)
    s = _BLOCK_BREAK_RE.sub("\n", s)
    s = _ANY_TAG_RE.sub(" ", s)
    s = html.unescape(s)
    return sanitize_text(s, FIELD_LIMITS["description"], multiline=True)


def sanitize_http_url(raw: Any) -> str | None:
    """Allows only http/https URLs and removes noisy marketing tracking params."""
    val = coerce_missing(raw)
    if val is None:
        return None
    s = str(val).replace("\x00", "").strip()
    if not s or len(s) > 2048:
        return None
    try:
        parsed = urlparse(s)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            return None
        clean_params = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
            if not _TRACKING_PARAM_RE.match(k)
        ]
        return urlunparse(parsed._replace(query=urlencode(clean_params)))
    except Exception:
        return None


def normalize_iso_date(raw: Any) -> str | None:
    val = coerce_missing(raw)
    if val is None:
        return None
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()
    if isinstance(val, date):
        return datetime(val.year, val.month, val.day, tzinfo=timezone.utc).isoformat()
    s = str(val).strip()
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()
    except Exception:
        return None


def build_salary_text(row: dict[str, Any]) -> str | None:
    min_amt = coerce_missing(row.get("min_amount"))
    max_amt = coerce_missing(row.get("max_amount"))
    currency = sanitize_text(row.get("currency"), 12)
    interval = sanitize_text(row.get("interval"), 24)
    if min_amt is None and max_amt is None:
        return None
    parts: list[str] = []
    if currency:
        parts.append(currency)
    if min_amt is not None and max_amt is not None:
        parts.append(f"{min_amt}-{max_amt}")
    elif min_amt is not None:
        parts.append(str(min_amt))
    elif max_amt is not None:
        parts.append(str(max_amt))
    if interval:
        parts.append(f"/ {interval}")
    return sanitize_text(" ".join(parts), FIELD_LIMITS["salaryText"]) or None


def sanitize_jobspy_row(row: dict[str, Any], default_country: str = "India") -> dict[str, Any] | None:
    """Maps and sanitizes a single JobSpy DataFrame row to the /api/jobs/ingest schema."""
    title = sanitize_text(row.get("title"), FIELD_LIMITS["title"])
    company = sanitize_text(row.get("company"), FIELD_LIMITS["company"])
    if not title or not company:
        return None

    site = sanitize_text(row.get("site"), 32).lower() or "jobspy"
    location = sanitize_text(row.get("location"), FIELD_LIMITS["location"]) or default_country
    apply_url = sanitize_http_url(row.get("job_url"))
    direct_apply_url = sanitize_http_url(row.get("job_url_direct"))
    description = sanitize_description(row.get("description"))
    published_at = normalize_iso_date(row.get("date_posted"))
    is_remote = bool(coerce_missing(row.get("is_remote")) or False)
    external_id = sanitize_text(row.get("id"), 120) or sanitize_text(
        direct_apply_url or apply_url or f"{company}-{title}-{location}", 120
    )

    return {
        "externalId": external_id,
        "source": f"{site}_jobspy" if site in {"linkedin", "indeed", "glassdoor", "naukri"} else site,
        "ats": site,
        "company": company,
        "title": title,
        "location": location,
        "country": sanitize_text(default_country, FIELD_LIMITS["country"]),
        "isRemote": is_remote,
        "salaryText": build_salary_text(row),
        "description": description,
        "applyUrl": apply_url,
        "directApplyUrl": direct_apply_url,
        "publishedAt": published_at,
    }
