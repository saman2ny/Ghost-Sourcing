/**
 * ============================================================================
 * Global Geo Directory API (`geo.routes.ts`)
 * ============================================================================
 * Serves all 250 countries (with flags & calling codes), 5,000+ states/provinces,
 * and 150,000+ cities offline via `country-state-city` with zero frontend bloat.
 * ============================================================================
 */

import { Router } from 'express';
import { City, Country, State } from 'country-state-city';

export function createGeoRoutes(): Router {
  const router = Router();

  const cachedCountries = Country.getAllCountries().map((c) => {
    const cleanDial = c.phonecode.startsWith('+') ? c.phonecode : `+${c.phonecode.split('-')[0]}`;
    return {
      isoCode: c.isoCode,
      name: c.name,
      flag: c.flag,
      dialCode: cleanDial,
    };
  });

  router.get('/countries', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json({ countries: cachedCountries });
  });

  router.get('/states', (req, res) => {
    const countryCode = String(req.query.country || '').trim().toUpperCase();
    if (!countryCode) return res.json({ states: [] });
    const states = State.getStatesOfCountry(countryCode).map((s) => ({
      isoCode: s.isoCode,
      name: s.name,
    }));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json({ states });
  });

  router.get('/cities', (req, res) => {
    const countryCode = String(req.query.country || '').trim().toUpperCase();
    const stateCode = String(req.query.state || '').trim().toUpperCase();
    if (!countryCode) return res.json({ cities: [] });
    const list = stateCode
      ? City.getCitiesOfState(countryCode, stateCode)
      : City.getCitiesOfCountry(countryCode) || [];
    const cities = Array.from(new Set(list.map((c) => c.name))).sort((a, b) => a.localeCompare(b));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json({ cities });
  });

  return router;
}
