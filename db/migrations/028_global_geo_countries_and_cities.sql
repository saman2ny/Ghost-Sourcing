-- ============================================================================
-- Migration 028: Full Worldwide Geography (`geo_countries` & `geo_cities`)
-- Separates geography (250 countries / 150K+ cities) from `rent_benchmarks`
-- so users can select any city worldwide without fabricating rent data.
-- Additive only — safe to re-run multiple times on PostgreSQL 16.
-- ============================================================================

CREATE TABLE IF NOT EXISTS geo_countries (
  iso2 CHAR(2) PRIMARY KEY,
  iso3 CHAR(3),
  name TEXT NOT NULL,
  currency CHAR(3) NOT NULL,
  currency_symbol TEXT,
  locale TEXT,
  region TEXT,
  subregion TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS geo_cities (
  id BIGINT PRIMARY KEY,
  country_iso2 CHAR(2) NOT NULL REFERENCES geo_countries(iso2),
  name TEXT NOT NULL,
  state_name TEXT,
  state_code TEXT,
  slug TEXT NOT NULL,
  population BIGINT,
  latitude NUMERIC(9,6),
  longitude NUMERIC(9,6),
  timezone TEXT
);

CREATE INDEX IF NOT EXISTS idx_geo_cities_country_name
  ON geo_cities (country_iso2, lower(name));
CREATE INDEX IF NOT EXISTS idx_geo_cities_country_pop
  ON geo_cities (country_iso2, population DESC NULLS LAST);
