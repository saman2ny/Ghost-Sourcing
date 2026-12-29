/**
 * ============================================================================
 * Global Place Alias Seeder & Ambiguity-Safe Resolver (`geoAliasSeed.service.ts`)
 * ============================================================================
 * Zero hardcoding: all countries, cities, aliases, currencies, and locales are
 * resolved strictly from PostgreSQL (`geo_countries`, `geo_cities`,
 * `geo_place_aliases`) using normalized matching and `pg_trgm` similarity.
 *
 * When a location string is missing, ambiguous, or matches multiple cities
 * across countries/states, returns `resolved: null` with `countryIso2: null`,
 * `cityId: null`, `currency: null` and a ranked `candidates` list so the user
 * can disambiguate explicitly. Never defaults to any country.
 * ============================================================================
 */

import { Pool } from 'pg';

export interface GlobalLocationCandidate {
  cityId: number;
  cityName: string;
  stateName: string | null;
  countryIso2: string;
  countryName: string;
  currency: string;
  locale: string | null;
  score: number;
}

export interface GlobalLocationResolution {
  resolved: GlobalLocationCandidate | null;
  ambiguous: boolean;
  candidates: GlobalLocationCandidate[];
}

export function normalizePlaceToken(raw: string): string {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Idempotently populates `geo_place_aliases` from `geo_cities` (dr5hn native
 * names) when empty, so trigram & normalized alias lookups work out of the box
 * alongside any optional GeoNames `alternateNamesV2` import.
 */
export async function ensureGeoAliasesSeeded(pool: Pool): Promise<{ aliases: number; skipped?: boolean }> {
  const countRes = await pool.query('SELECT count(*)::int AS cnt FROM geo_place_aliases');
  const existing = Number(countRes.rows[0]?.cnt || 0);
  if (existing >= 50_000) {
    return { aliases: existing, skipped: true };
  }

  const ins = await pool.query(`
    INSERT INTO geo_place_aliases (city_id, country_iso2, alias_text, normalized_alias, lang_code, source, is_preferred)
    SELECT
      c.id,
      c.country_iso2,
      c.name,
      trim(regexp_replace(lower(c.name), '[^a-z0-9]+', ' ', 'g')),
      NULL,
      'dr5hn_native',
      TRUE
    FROM geo_cities c
    WHERE length(trim(regexp_replace(lower(c.name), '[^a-z0-9]+', ' ', 'g'))) >= 2
    ON CONFLICT (city_id, normalized_alias, source) DO NOTHING
  `);

  return { aliases: existing + (ins.rowCount || 0) };
}

/**
 * Resolves a raw location string strictly against PostgreSQL `geo_cities`,
 * `geo_place_aliases`, and `geo_countries`.
 *
 * Rules:
 * - Splits comma/pipe/slash-separated segments (e.g., "Area, City, Country")
 *   and checks if any segment matches a country name/ISO2 in `geo_countries`
 *   to narrow the search without hardcoding any country list.
 * - Returns `resolved` ONLY when a single unambiguous city wins cleanly.
 * - Otherwise returns `resolved: null`, `ambiguous: true`, and ranked candidates.
 */
export async function resolveLocationGlobally(
  pool: Pool,
  rawLocationText: string | null | undefined
): Promise<GlobalLocationResolution> {
  const raw = String(rawLocationText || '').trim();
  if (!raw) {
    return { resolved: null, ambiguous: false, candidates: [] };
  }

  const parts = raw
    .split(/[,|/•\-–—]+/)
    .map((p) => normalizePlaceToken(p))
    .filter((p) => p.length >= 2);

  if (!parts.length) {
    return { resolved: null, ambiguous: false, candidates: [] };
  }

  // 1. Check if any segment matches a country in `geo_countries` (DB-driven)
  let countryFilterIso2: string | null = null;
  const countryRows = await pool.query<{ iso2: string; name: string }>(
    `SELECT iso2, name
     FROM geo_countries
     WHERE is_active = TRUE
       AND (
         lower(iso2) = ANY($1::text[])
         OR lower(coalesce(iso3, '')) = ANY($1::text[])
         OR lower(name) = ANY($1::text[])
       )
     LIMIT 2`,
    [parts]
  );
  if (countryRows.rows.length === 1) {
    countryFilterIso2 = String(countryRows.rows[0].iso2).trim().toUpperCase();
  }

  // 2. Query exact normalized alias / city name matches first, then pg_trgm fallback
  const cityTokens = parts.filter((p) => {
    if (!countryFilterIso2) return true;
    const matchedCountry = countryRows.rows[0];
    return p !== matchedCountry.iso2.trim().toLowerCase() && p !== matchedCountry.name.toLowerCase();
  });
  const searchTokens = cityTokens.length ? cityTokens : parts;

  const exactRes = await pool.query<{
    city_id: string;
    city_name: string;
    state_name: string | null;
    country_iso2: string;
    country_name: string;
    currency: string;
    locale: string | null;
    population: string | null;
  }>(
    `SELECT DISTINCT ON (c.id)
       c.id::text AS city_id,
       c.name AS city_name,
       c.state_name,
       trim(c.country_iso2) AS country_iso2,
       co.name AS country_name,
       trim(co.currency) AS currency,
       co.locale,
       c.population::text AS population
     FROM geo_cities c
     JOIN geo_countries co ON co.iso2 = c.country_iso2 AND co.is_active = TRUE
     LEFT JOIN geo_place_aliases a ON a.city_id = c.id
     WHERE ($2::text IS NULL OR trim(c.country_iso2) = $2)
       AND (
         lower(c.name) = ANY($1::text[])
         OR a.normalized_alias = ANY($1::text[])
       )
     ORDER BY c.id, c.population DESC NULLS LAST
     LIMIT 15`,
    [searchTokens, countryFilterIso2]
  );

  let candidates: GlobalLocationCandidate[] = exactRes.rows
    .map((r) => ({
      cityId: Number(r.city_id),
      cityName: r.city_name,
      stateName: r.state_name,
      countryIso2: r.country_iso2,
      countryName: r.country_name,
      currency: r.currency,
      locale: r.locale,
      score: 1.0,
    }))
    .sort((a, b) => {
      // Boost candidates whose state_name also appears in the user's location tokens
      const aStateHit = a.stateName && parts.includes(normalizePlaceToken(a.stateName)) ? 1 : 0;
      const bStateHit = b.stateName && parts.includes(normalizePlaceToken(b.stateName)) ? 1 : 0;
      if (bStateHit !== aStateHit) return bStateHit - aStateHit;
      return a.cityName.localeCompare(b.cityName);
    });

  // If state token uniquely narrows multiple exact city hits (e.g., "Austin, Texas"), apply it
  if (candidates.length > 1) {
    const stateNarrowed = candidates.filter(
      (c) => c.stateName && parts.includes(normalizePlaceToken(c.stateName))
    );
    if (stateNarrowed.length === 1) {
      return { resolved: stateNarrowed[0], ambiguous: false, candidates: stateNarrowed };
    }
  }

  // 3. Trigram similarity search if exact match found nothing
  if (candidates.length === 0) {
    const primaryQuery = searchTokens[0];
    const trgmRes = await pool.query<{
      city_id: string;
      city_name: string;
      state_name: string | null;
      country_iso2: string;
      country_name: string;
      currency: string;
      locale: string | null;
      sim: number;
    }>(
      `SELECT
         c.id::text AS city_id,
         c.name AS city_name,
         c.state_name,
         trim(c.country_iso2) AS country_iso2,
         co.name AS country_name,
         trim(co.currency) AS currency,
         co.locale,
         similarity(lower(c.name), $1) AS sim
       FROM geo_cities c
       JOIN geo_countries co ON co.iso2 = c.country_iso2 AND co.is_active = TRUE
       WHERE ($2::text IS NULL OR trim(c.country_iso2) = $2)
         AND lower(c.name) % $1
       ORDER BY sim DESC, c.population DESC NULLS LAST
       LIMIT 10`,
      [primaryQuery, countryFilterIso2]
    );

    candidates = trgmRes.rows.map((r) => ({
      cityId: Number(r.city_id),
      cityName: r.city_name,
      stateName: r.state_name,
      countryIso2: r.country_iso2,
      countryName: r.country_name,
      currency: r.currency,
      locale: r.locale,
      score: Number(r.sim || 0),
    }));
  }

  if (candidates.length === 1 && candidates[0].score >= 0.85) {
    return { resolved: candidates[0], ambiguous: false, candidates };
  }

  if (candidates.length === 0) {
    return { resolved: null, ambiguous: true, candidates: [] };
  }

  // Multiple candidates or low confidence -> require explicit user disambiguation
  return {
    resolved: null,
    ambiguous: true,
    candidates: candidates.slice(0, 10),
  };
}

/**
 * Search global cities for the disambiguation picker (zero hardcoding).
 */
export async function searchGlobalCitiesForPicker(
  pool: Pool,
  queryText: string,
  countryIso2?: string | null,
  limit = 15
): Promise<GlobalLocationCandidate[]> {
  const q = normalizePlaceToken(queryText);
  const safeLimit = Math.max(1, Math.min(limit, 30));
  const iso = countryIso2 && /^[A-Za-z]{2}$/.test(countryIso2) ? countryIso2.toUpperCase() : null;
  if (!q || q.length < 2) return [];

  const res = await pool.query<{
    city_id: string;
    city_name: string;
    state_name: string | null;
    country_iso2: string;
    country_name: string;
    currency: string;
    locale: string | null;
    sim: number;
  }>(
    `SELECT
       c.id::text AS city_id,
       c.name AS city_name,
       c.state_name,
       trim(c.country_iso2) AS country_iso2,
       co.name AS country_name,
       trim(co.currency) AS currency,
       co.locale,
       GREATEST(
         CASE WHEN lower(c.name) = $1 THEN 1.0 ELSE 0.0 END,
         CASE WHEN lower(c.name) LIKE $1 || '%' THEN 0.9 ELSE 0.0 END,
         similarity(lower(c.name), $1)
       ) AS sim
     FROM geo_cities c
     JOIN geo_countries co ON co.iso2 = c.country_iso2 AND co.is_active = TRUE
     WHERE ($2::text IS NULL OR trim(c.country_iso2) = $2)
       AND (lower(c.name) LIKE $1 || '%' OR lower(c.name) % $1)
     ORDER BY sim DESC, c.population DESC NULLS LAST, c.name ASC
     LIMIT $3`,
    [q, iso, safeLimit]
  );

  return res.rows.map((r) => ({
    cityId: Number(r.city_id),
    cityName: r.city_name,
    stateName: r.state_name,
    countryIso2: r.country_iso2,
    countryName: r.country_name,
    currency: r.currency,
    locale: r.locale,
    score: Number(r.sim || 0),
  }));
}
