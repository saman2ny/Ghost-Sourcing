/**
 * ============================================================================
 * Offline Worldwide Geography Seeder (`geoSeed.service.ts`)
 * ============================================================================
 * Populates `geo_countries` (250 countries) and `geo_cities` (150,000+ cities)
 * directly from the locally bundled `country-state-city` (dr5hn dataset) using
 * fast batched upserts. Zero external network calls, 100% idempotent.
 * ============================================================================
 */

import { Pool } from 'pg';
import { City, Country, State } from 'country-state-city';

function slugify(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'city';
}

function currencySymbolFor(currency: string): string {
  try {
    const parts = new Intl.NumberFormat('en-US', { style: 'currency', currency }).formatToParts(0);
    return parts.find((p) => p.type === 'currency')?.value || currency;
  } catch {
    return currency;
  }
}

export async function ensureGlobalGeoSeeded(): Promise<{ countries: number; cities: number; skipped?: boolean }> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return { countries: 0, cities: 0, skipped: true };

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const existing = await pool.query(
      'SELECT (SELECT count(*)::int FROM geo_countries) AS c_cnt, (SELECT count(*)::int FROM geo_cities) AS city_cnt'
    );
    const cCnt = Number(existing.rows[0]?.c_cnt || 0);
    const cityCnt = Number(existing.rows[0]?.city_cnt || 0);
    if (cCnt >= 240 && cityCnt >= 100_000) {
      return { countries: cCnt, cities: cityCnt, skipped: true };
    }

    const allCountries = Country.getAllCountries();
    const stateLookup = new Map<string, string>();
    for (const s of State.getAllStates()) {
      stateLookup.set(`${s.countryCode}:${s.isoCode}`, s.name);
    }

    // 1. Batch insert all 250 countries
    const cValues: unknown[] = [];
    const cPlaceholders: string[] = [];
    let idx = 1;
    for (const c of allCountries) {
      const iso2 = String(c.isoCode || '').toUpperCase().slice(0, 2);
      const curr = String(c.currency || 'USD').toUpperCase().slice(0, 3);
      if (iso2.length !== 2) continue;
      cPlaceholders.push(`($${idx++},$${idx++},$${idx++},$${idx++},$${idx++},TRUE)`);
      cValues.push(iso2, c.name, curr, currencySymbolFor(curr), `en-${iso2}`);
    }
    if (cPlaceholders.length) {
      await pool.query(
        `INSERT INTO geo_countries (iso2, name, currency, currency_symbol, locale, is_active)
         VALUES ${cPlaceholders.join(',')}
         ON CONFLICT (iso2) DO NOTHING`,
        cValues
      );
    }

    // 2. Batch insert all 150K+ cities in chunks of 2,000 rows
    const allCities = City.getAllCities();
    const CHUNK = 2000;
    let idSeq = 1;
    for (let i = 0; i < allCities.length; i += CHUNK) {
      const slice = allCities.slice(i, i + CHUNK);
      const vals: unknown[] = [];
      const ph: string[] = [];
      let p = 1;
      for (const ct of slice) {
        const iso2 = String(ct.countryCode || '').toUpperCase().slice(0, 2);
        if (iso2.length !== 2) continue;
        const stCode = ct.stateCode ? String(ct.stateCode).slice(0, 16) : null;
        const stName = stCode ? stateLookup.get(`${iso2}:${stCode}`) || null : null;
        const lat = ct.latitude && Number.isFinite(Number(ct.latitude)) ? Number(ct.latitude) : null;
        const lng = ct.longitude && Number.isFinite(Number(ct.longitude)) ? Number(ct.longitude) : null;
        ph.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`);
        vals.push(idSeq++, iso2, ct.name, stName, stCode, slugify(ct.name), lat, lng);
      }
      if (ph.length) {
        await pool.query(
          `INSERT INTO geo_cities (id, country_iso2, name, state_name, state_code, slug, latitude, longitude)
           VALUES ${ph.join(',')}
           ON CONFLICT (id) DO NOTHING`,
          vals
        );
      }
    }

    const finalRes = await pool.query(
      'SELECT (SELECT count(*)::int FROM geo_countries) AS c_cnt, (SELECT count(*)::int FROM geo_cities) AS city_cnt'
    );
    const out = {
      countries: Number(finalRes.rows[0]?.c_cnt || 0),
      cities: Number(finalRes.rows[0]?.city_cnt || 0),
    };
    console.log(`[geoSeed] Seeded ${out.countries} countries and ${out.cities} cities into PostgreSQL.`);
    return out;
  } catch (err) {
    console.error('[geoSeed] Failed:', err instanceof Error ? err.message : String(err));
    return { countries: 0, cities: 0 };
  } finally {
    await pool.end().catch(() => {});
  }
}
