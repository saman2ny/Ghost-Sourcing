import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

interface CountryOption {
  countryCode: string;
  countryName: string;
  currency: string;
  currencySymbol: string;
  locale: string;
  taxYearLabel: string;
  calculatorKey: string;
  defaultPayPeriod: string;
  defaultMonthlyTakeHome: number;
  housingLabels: Record<'pg_shared' | 'shared_2bhk' | 'solo_1bhk', string>;
  cityCount: number;
  hasBenchmarks: boolean;
}

interface BenchmarkRow {
  country_code: string;
  currency: string;
  city: string;
  area: string;
  city_slug: string;
  area_slug: string;
  housing_type: 'pg_shared' | 'shared_2bhk' | 'solo_1bhk';
  median_monthly_rent_inr: number;
  p25_monthly_rent_inr: number | null;
  p75_monthly_rent_inr: number | null;
  typical_deposit_months: number;
  est_commute_monthly_inr: number;
  source_label: string;
  data_source_type?: string;
  plain_note: string | null;
}

interface CityChoice {
  id: string;
  city: string;
  area: string;
  stateName: string | null;
  citySlug: string;
  areaSlug: string;
  badge: 'Live Index' | 'Community' | 'Baseline' | 'Country Est.' | 'Manual Rent';
  hasExactBenchmark: boolean;
}

const QUICK_CTCS_IN = [3.36, 4.5, 6, 8, 12, 18];

function formatMoney(amount: number, locale: string, currency: string): string {
  try {
    return new Intl.NumberFormat(locale || 'en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: 0,
    }).format(Math.round(amount));
  } catch {
    return `${currency} ${Math.round(amount).toLocaleString()}`;
  }
}

function freshnessLabel(bm: BenchmarkRow | undefined, selectedCity: CityChoice | null): string {
  if (selectedCity && !selectedCity.hasExactBenchmark) {
    return selectedCity.badge === 'Country Est.' ? 'Country Est. (Editable)' : 'Manual Rent Entry';
  }
  if (!bm) return '2026 Baseline Estimate';
  const t = String(bm.data_source_type || bm.source_label || '');
  if (t === 'community_median' || String(bm.source_label || '').startsWith('community_median')) {
    const m = String(bm.source_label || '').match(/\((\d+)\s*reports\)/i);
    return m ? `Community Median (${m[1]} reports)` : 'Community Median';
  }
  if (t === 'api_live') return 'Live Index · Verified 2026';
  if (t === 'open_index') return 'Live Index';
  return '2026 Baseline Estimate';
}

function badgeColors(badge: CityChoice['badge']): { bg: string; ink: string } {
  if (badge === 'Live Index' || badge === 'Community') return { bg: 'var(--badge-strong-bg)', ink: 'var(--badge-strong-ink)' };
  if (badge === 'Baseline') return { bg: 'var(--brand-primary-soft)', ink: 'var(--brand-primary-ink)' };
  return { bg: '#f1f5f9', ink: '#475569' };
}

function computeIndiaFy2627(
  annualCtc: number,
  opts: { bonusPct: number; pfInCtc: boolean }
): { monthlyInHand: number; annualTax: number } {
  const fixed = annualCtc * (1 - opts.bonusPct / 100);
  const grossTaxable = Math.max(0, opts.pfInCtc ? fixed - 21600 : fixed);
  const taxable = Math.max(0, grossTaxable - 75000);
  const slabs: Array<[number, number, number]> = [
    [0, 400000, 0],
    [400000, 800000, 0.05],
    [800000, 1200000, 0.1],
    [1200000, 1600000, 0.15],
    [1600000, 2000000, 0.2],
    [2000000, 2400000, 0.25],
    [2400000, Infinity, 0.3],
  ];
  let slabTax = 0;
  for (const [lo, hi, rate] of slabs) {
    if (taxable > lo) slabTax += (Math.min(taxable, hi) - lo) * rate;
  }
  let preCess = slabTax;
  if (taxable <= 1200000) preCess = Math.max(0, slabTax - 60000);
  else preCess = Math.min(slabTax, taxable - 1200000);
  const annualTax = Math.round(preCess * 1.04);
  const monthlyInHand = Math.max(0, Math.round((fixed - annualTax) / 12 - 1800 - 200));
  return { monthlyInHand, annualTax };
}

export default function RealPayMfe() {
  const { citySlug: urlCity, areaSlug: urlArea } = useParams();

  const [countries, setCountries] = useState<CountryOption[]>([]);
  const [fxRates, setFxRates] = useState<Record<string, number>>({ USD: 1, INR: 86.5 });
  const [countryCode, setCountryCode] = useState<string>('IN');
  const [benchmarks, setBenchmarks] = useState<BenchmarkRow[]>([]);

  const [ctcLpa, setCtcLpa] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('realpay_ctc_lpa'));
      return saved >= 2 && saved <= 200 ? saved : 8;
    } catch { return 8; }
  });
  const [manualTakeHome, setManualTakeHome] = useState<number>(6500);
  const [citySlug, setCitySlug] = useState<string>(urlCity || 'bengaluru');
  const [areaSlug, setAreaSlug] = useState<string>(urlArea || 'bellandur');
  const [selectedCityChoice, setSelectedCityChoice] = useState<CityChoice | null>(null);

  // Single searchable typeahead combobox state
  const [comboQuery, setComboQuery] = useState<string>('');
  const [comboOpen, setComboOpen] = useState<boolean>(false);
  const [comboItems, setComboItems] = useState<CityChoice[]>([]);
  const comboRef = useRef<HTMLDivElement>(null);

  const [housingType, setHousingType] = useState<'pg_shared' | 'shared_2bhk' | 'solo_1bhk'>('solo_1bhk');
  const [compareMode, setCompareMode] = useState<'local' | 'global'>('local');

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [bonusPct, setBonusPct] = useState(0);
  const [pfInCtc, setPfInCtc] = useState(true);
  const [customRent, setCustomRent] = useState<string>('');
  const [customCommute, setCustomCommute] = useState<string>('');
  const [monthlyDeductions, setMonthlyDeductions] = useState<string>('');

  const [reportRent, setReportRent] = useState('');
  const [reportDeposit, setReportDeposit] = useState('');
  const [reportMsg, setReportMsg] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'RealPay Worldwide Offer Receipt — Money You Actually Keep | JobScout';
    fetch('/api/v1/realpay/countries')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.countries)) setCountries(d.countries);
        if (d?.fxRates) setFxRates(d.fxRates);
      })
      .catch(() => {});
  }, []);

  // Close combobox on outside click
  useEffect(() => {
    function onDocClick(ev: MouseEvent) {
      if (comboRef.current && !comboRef.current.contains(ev.target as Node)) {
        setComboOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Load benchmarks for selected country
  useEffect(() => {
    fetch(`/api/v1/realpay/benchmarks?country=${encodeURIComponent(countryCode)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list: BenchmarkRow[] = Array.isArray(d?.benchmarks) ? d.benchmarks : [];
        setBenchmarks(list);
        if (d?.fxRates) setFxRates(d.fxRates);
        if (list.length > 0) {
          const hasCur = list.some((b) => b.city_slug === citySlug);
          if (!hasCur) {
            setCitySlug(list[0].city_slug);
            setAreaSlug(list[0].area_slug);
            setSelectedCityChoice({
              id: `bm:${list[0].city_slug}::${list[0].area_slug}`,
              city: list[0].city,
              area: list[0].area,
              stateName: null,
              citySlug: list[0].city_slug,
              areaSlug: list[0].area_slug,
              badge: 'Baseline',
              hasExactBenchmark: true,
            });
            setComboQuery(`${list[0].city} — ${list[0].area}`);
          } else {
            const match = list.find((b) => b.city_slug === citySlug && b.area_slug === areaSlug) || list.find((b) => b.city_slug === citySlug)!;
            setComboQuery(`${match.city} — ${match.area}`);
          }
        } else {
          // Country without benchmarks yet: clear city & auto-open adjust rent drawer
          setSelectedCityChoice(null);
          setComboQuery('');
          setAdjustOpen(true);
        }
      })
      .catch(() => {});
  }, [countryCode]);

  // Debounced worldwide city typeahead query
  useEffect(() => {
    const q = comboOpen ? comboQuery.split(' — ')[0].trim() : '';
    const timer = setTimeout(() => {
      fetch(`/api/v1/realpay/cities?country=${encodeURIComponent(countryCode)}&q=${encodeURIComponent(q)}&limit=25`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (Array.isArray(d?.cities)) setComboItems(d.cities);
        })
        .catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [countryCode, comboQuery, comboOpen]);

  const activeCountry = useMemo<CountryOption>(() => {
    const found = countries.find((c) => c.countryCode === countryCode);
    return (
      found || {
        countryCode: 'IN',
        countryName: 'India',
        currency: 'INR',
        currencySymbol: '₹',
        locale: 'en-IN',
        taxYearLabel: 'FY 2026-27 (New Regime)',
        calculatorKey: 'in_new_regime_2026_27',
        defaultPayPeriod: 'annual',
        defaultMonthlyTakeHome: 60000,
        housingLabels: {
          pg_shared: 'PG / Shared Room',
          shared_2bhk: 'Flat with Roommate (2 BHK)',
          solo_1bhk: 'Own 1 BHK',
        },
        cityCount: 16,
        hasBenchmarks: true,
      }
    );
  }, [countries, countryCode]);

  const isIndia = activeCountry.calculatorKey === 'in_new_regime_2026_27';

  function onCountryChange(nextCode: string) {
    setCountryCode(nextCode);
    setComboOpen(false);
    setCustomRent('');
    setCustomCommute('');
    setMonthlyDeductions('');
    const nextC = countries.find((c) => c.countryCode === nextCode);
    if (nextC && nextC.calculatorKey !== 'in_new_regime_2026_27') {
      setManualTakeHome(nextC.defaultMonthlyTakeHome || 4000);
    }
  }

  function pickCityChoice(item: CityChoice) {
    setSelectedCityChoice(item);
    setCitySlug(item.citySlug);
    setAreaSlug(item.areaSlug);
    setComboQuery(`${item.city} — ${item.area}`);
    setComboOpen(false);
    setCustomRent('');
    setCustomCommute('');
    if (item.badge === 'Manual Rent') {
      setAdjustOpen(true);
    }
  }

  useEffect(() => {
    if (isIndia) {
      try { localStorage.setItem('realpay_ctc_lpa', String(ctcLpa)); } catch { /* ignore */ }
    }
  }, [ctcLpa, isIndia]);

  const quickCities = useMemo(() => {
    const seen = new Map<string, CityChoice>();
    for (const b of benchmarks) {
      if (!seen.has(b.city_slug)) {
        seen.set(b.city_slug, {
          id: `bm:${b.city_slug}::${b.area_slug}`,
          city: b.city,
          area: b.area,
          stateName: null,
          citySlug: b.city_slug,
          areaSlug: b.area_slug,
          badge: 'Baseline',
          hasExactBenchmark: true,
        });
      }
    }
    return Array.from(seen.values()).slice(0, 5);
  }, [benchmarks]);

  // Exact city benchmark OR country median fallback (when Country Est.) OR undefined (Manual Rent)
  const selectedBenchmark = useMemo(() => {
    const exact = benchmarks.find((b) => b.city_slug === citySlug && b.area_slug === areaSlug && b.housing_type === housingType);
    if (exact) return exact;
    const sameHousing = benchmarks.filter((b) => b.housing_type === housingType);
    if (sameHousing.length > 0) {
      const sorted = [...sameHousing].sort((a, b) => Number(a.median_monthly_rent_inr) - Number(b.median_monthly_rent_inr));
      return sorted[Math.floor(sorted.length / 2)];
    }
    return undefined;
  }, [benchmarks, citySlug, areaSlug, housingType]);

  const housingPreviews = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ht of ['pg_shared', 'shared_2bhk', 'solo_1bhk'] as const) {
      const exact = benchmarks.find((b) => b.city_slug === citySlug && b.area_slug === areaSlug && b.housing_type === ht);
      if (exact) {
        map[ht] = Number(exact.median_monthly_rent_inr);
      } else {
        const same = benchmarks.filter((b) => b.housing_type === ht);
        if (same.length > 0) {
          const sorted = [...same].sort((a, b) => Number(a.median_monthly_rent_inr) - Number(b.median_monthly_rent_inr));
          map[ht] = Number(sorted[Math.floor(sorted.length / 2)].median_monthly_rent_inr);
        }
      }
    }
    return map;
  }, [benchmarks, citySlug, areaSlug]);

  const calc = useMemo(() => {
    const extraDed = Math.max(0, Number(monthlyDeductions || 0) || 0);
    const { monthlyInHand, annualTax } = isIndia
      ? computeIndiaFy2627(ctcLpa * 100000, { bonusPct, pfInCtc })
      : { monthlyInHand: Math.max(0, Math.round(manualTakeHome - extraDed)), annualTax: 0 };

    const rentMid = customRent !== '' ? Math.max(0, Number(customRent)) : Number(selectedBenchmark?.median_monthly_rent_inr ?? 0);
    const rentLow = Number(selectedBenchmark?.p25_monthly_rent_inr ?? rentMid);
    const rentHigh = Number(selectedBenchmark?.p75_monthly_rent_inr ?? rentMid);
    const commute = customCommute !== '' ? Math.max(0, Number(customCommute)) : Number(selectedBenchmark?.est_commute_monthly_inr ?? 0);
    const depMonths = Number(selectedBenchmark?.typical_deposit_months ?? 1);
    const depositUpfront = Math.round(rentMid * depMonths);
    const monthlySurplus = monthlyInHand - rentMid - commute;
    const keptPct = monthlyInHand > 0 ? Math.round((monthlySurplus / monthlyInHand) * 100) : 0;
    const rentSharePct = monthlyInHand > 0 ? Math.round((rentMid / monthlyInHand) * 100) : 0;
    return { monthlyInHand, annualTax, rentMid, rentLow, rentHigh, commute, depositUpfront, monthlySurplus, keptPct, rentSharePct, depMonths };
  }, [isIndia, ctcLpa, manualTakeHome, monthlyDeductions, bonusPct, pfInCtc, customRent, customCommute, selectedBenchmark]);

  const fmt = (n: number) => formatMoney(n, activeCountry.locale, activeCountry.currency);
  const displayCity = selectedCityChoice?.city || selectedBenchmark?.city || activeCountry.countryName;
  const displayArea = selectedCityChoice?.area || selectedBenchmark?.area || 'City Typical';

  const badgeStyle =
    calc.rentSharePct > 60 || calc.monthlySurplus < 0
      ? { bg: 'var(--badge-high-bg)', ink: 'var(--badge-high-ink)', border: 'var(--badge-high-border)', label: 'Rent eats >60%' }
      : calc.keptPct < 45
        ? { bg: 'var(--badge-tight-bg)', ink: 'var(--badge-tight-ink)', border: 'var(--badge-tight-border)', label: 'Tight budget' }
        : { bg: 'var(--badge-strong-bg)', ink: 'var(--badge-strong-ink)', border: 'var(--badge-strong-border)', label: 'Strong savings' };

  const comparisons = useMemo(() => {
    const out: Array<{ label: string; delta: number; citySlug?: string; areaSlug?: string; countryCode?: string }> = [];
    if (compareMode === 'local') {
      const seen = new Set<string>([citySlug]);
      for (const b of benchmarks) {
        if (b.housing_type !== housingType || seen.has(b.city_slug)) continue;
        seen.add(b.city_slug);
        const otherSurplus = calc.monthlyInHand - Number(b.median_monthly_rent_inr) - Number(b.est_commute_monthly_inr || 0);
        out.push({ label: b.city, delta: otherSurplus - calc.monthlySurplus, citySlug: b.city_slug, areaSlug: b.area_slug });
        if (out.length >= 4) break;
      }
      if (!seen.has('remote')) {
        out.push({ label: 'Remote / Home', delta: calc.monthlyInHand - calc.monthlySurplus });
      }
    } else {
      const rateCur = fxRates[activeCountry.currency] || 1;
      const toLocal = (usdAmount: number) => Math.round(usdAmount * rateCur);
      const hubs = [
        { cc: 'US', label: 'Austin, US (1-Bed)', rentUsd: 2188 },
        { cc: 'GB', label: 'London, UK (1-Bed)', rentUsd: 2861 },
        { cc: 'DE', label: 'Berlin, DE (1-Bed)', rentUsd: 1682 },
        { cc: 'AE', label: 'Dubai, UAE (1-Bed)', rentUsd: 2344 },
        { cc: 'SG', label: 'Singapore (1-Bed)', rentUsd: 3238 },
      ].filter((h) => h.cc !== countryCode);
      for (const h of hubs.slice(0, 4)) {
        const rentInActiveCur = toLocal(h.rentUsd);
        const delta = (calc.monthlyInHand - rentInActiveCur) - calc.monthlySurplus;
        out.push({ label: h.label, delta, countryCode: h.cc });
      }
    }
    return out;
  }, [compareMode, benchmarks, housingType, citySlug, calc.monthlyInHand, calc.monthlySurplus, fxRates, activeCountry.currency, countryCode]);

  function downloadReceiptPng() {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = '#E2E8F0';
    for (let x = 36; x < 1080; x += 48) {
      for (let y = 36; y < 1350; y += 48) ctx.fillRect(x, y, 2, 2);
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.fillRect(96, 104, 900, 1140);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(88, 92, 904, 1144);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 3;
    ctx.strokeRect(88, 92, 904, 1144);
    ctx.fillStyle = '#0284C7';
    ctx.fillRect(88, 92, 904, 16);

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(140, 152, 62, 62);
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 28px monospace';
    ctx.fillText('JS', 154, 193);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('JobScout RealPay', 220, 184);
    ctx.fillStyle = '#64748B';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(`${activeCountry.countryName.toUpperCase()} · ${freshnessLabel(selectedBenchmark, selectedCityChoice).toUpperCase()}`, 220, 214);

    ctx.fillStyle = '#0284C7';
    ctx.font = 'bold 88px sans-serif';
    ctx.fillText(`${calc.keptPct}% KEPT`, 140, 350);

    ctx.fillStyle = '#475569';
    ctx.font = '28px sans-serif';
    ctx.fillText(`${displayCity} · ${displayArea} · ${activeCountry.housingLabels[housingType] || housingType}`.slice(0, 56), 140, 405);

    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(140, 448);
    ctx.lineTo(940, 448);
    ctx.stroke();
    ctx.setLineDash([]);

    const rows: Array<[string, string, boolean?]> = [
      [isIndia ? 'OFFER CTC (YEARLY)' : 'PAY BASIS', isIndia ? fmt(ctcLpa * 100000) : 'Monthly Take-Home'],
      ['LIKELY IN-HAND PAY / MO', fmt(calc.monthlyInHand)],
      ['LOCAL RENT (MEDIAN)', `- ${fmt(calc.rentMid)}`, true],
      ['COMMUTE / MO', `- ${fmt(calc.commute)}`],
      ['MOVE-IN CASH NEEDED', `${fmt(calc.depositUpfront)} (${calc.depMonths} mo)`],
    ];
    let y = 520;
    for (const [k, v, hi] of rows) {
      if (hi) {
        ctx.fillStyle = '#E0F2FE';
        ctx.fillRect(130, y - 38, 820, 54);
      }
      ctx.fillStyle = hi ? '#075985' : '#475569';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(k, 145, y);
      ctx.fillStyle = hi ? '#075985' : '#0F172A';
      ctx.textAlign = 'right';
      ctx.fillText(v, 935, y);
      ctx.textAlign = 'left';
      y += 88;
    }

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(130, 990, 820, 108);
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('MONEY YOU KEEP / MONTH', 160, 1036);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 42px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(fmt(calc.monthlySurplus), 920, 1058);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#64748B';
    ctx.font = '21px monospace';
    ctx.fillText('jobscout.ai/realpay · Check your real take-home before you apply', 140, 1185);

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `jobscout-realpay-${countryCode.toLowerCase()}-${citySlug}.png`;
    a.click();
  }

  async function submitRentReport(e: React.FormEvent) {
    e.preventDefault();
    setReportMsg(null);
    const r = await fetch('/api/v1/realpay/rent-submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        countryCode,
        currency: activeCountry.currency,
        city: displayCity,
        area: displayArea,
        housingType,
        monthlyRent: Number(reportRent),
        depositAmount: reportDeposit ? Number(reportDeposit) : undefined,
        website: '',
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setReportMsg(d.error || 'Could not submit rent report right now.');
      return;
    }
    setReportRent('');
    setReportDeposit('');
    setReportMsg('Thanks! Your anonymous rent report helps keep local medians accurate.');
  }

  return (
    <div className="tool-page-shell">
      <div style={{ maxWidth: 1120, margin: '0 auto' }}>
        <div style={{ marginBottom: 24 }}>
          <span className="pill pill-blue">WORLDWIDE REALPAY RECEIPT &middot; FREE, NO LOGIN</span>
          <h1 style={{ fontSize: 'clamp(28px, 3.8vw, 44px)', fontWeight: 800, margin: '10px 0 8px', color: 'var(--brand-navy)', letterSpacing: '-0.03em' }}>
            See the money you actually keep after rent.
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 15, maxWidth: 680 }}>
            Search across {countries.length || 250} countries and 150,000+ cities worldwide in local currency — with live baselines, deposit move-in cash, and transparent assumptions.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))', gap: 28, alignItems: 'start' }}>
          {/* LEFT: 3-STEP CONTROLS */}
          <div className="glass" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {/* Row 1: Strict bottom-aligned 2-column grid (items-end) */}
            <div className="realpay-row-1" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignItems: 'end' }}>
              <label className="field">
                <span>1. Country &amp; Currency</span>
                <select value={countryCode} onChange={(e) => onCountryChange(e.target.value)} aria-label="Country and currency">
                  {(countries.length ? countries : [activeCountry]).map((c) => (
                    <option key={c.countryCode} value={c.countryCode}>
                      {c.countryName} ({c.currency})
                    </option>
                  ))}
                </select>
              </label>

              {isIndia ? (
                <label className="field">
                  <span title="Total yearly package on paper (before PF, tax & bonus)">Yearly Offer CTC (LPA)</span>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <span
                      aria-hidden="true"
                      style={{ position: 'absolute', left: 12, color: 'var(--text-muted)', fontWeight: 700, fontSize: 13.5, pointerEvents: 'none' }}
                    >
                      ₹
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      min={2}
                      max={200}
                      value={ctcLpa}
                      onChange={(e) => setCtcLpa(Math.max(2, Math.min(200, Number(e.target.value) || 2)))}
                      style={{ paddingLeft: 28 }}
                    />
                  </div>
                </label>
              ) : (
                <label className="field">
                  <span>Monthly Take-Home ({activeCountry.currency})</span>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <span
                      aria-hidden="true"
                      style={{ position: 'absolute', left: 12, color: 'var(--text-muted)', fontWeight: 700, fontSize: 13.5, pointerEvents: 'none' }}
                    >
                      {activeCountry.currencySymbol}
                    </span>
                    <input
                      type="number"
                      step="100"
                      min={100}
                      max={2000000}
                      value={manualTakeHome}
                      onChange={(e) => setManualTakeHome(Math.max(100, Number(e.target.value) || 100))}
                      style={{ paddingLeft: activeCountry.currencySymbol.length > 2 ? 46 : 30 }}
                    />
                  </div>
                </label>
              )}
            </div>

            {isIndia ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: -8 }}>
                {QUICK_CTCS_IN.map((v) => {
                  const active = ctcLpa === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setCtcLpa(v)}
                      style={{
                        background: active ? 'var(--brand-primary)' : 'var(--brand-primary-soft)',
                        color: active ? '#ffffff' : 'var(--brand-primary-ink)',
                        border: '1px solid transparent',
                        borderRadius: 999,
                        padding: '5px 12px',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      ₹{v}L
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{ fontSize: 12.5, color: 'var(--brand-primary-ink)', background: 'var(--brand-primary-soft)', padding: '9px 12px', borderRadius: 10 }}>
                Local income tax isn&apos;t auto-estimated for {activeCountry.countryName} yet — enter your expected monthly net take-home pay in {activeCountry.currency} for a closer rent &amp; savings check.
              </div>
            )}

            {/* Step 2: Single Accessible Searchable Typeahead Combobox */}
            <div ref={comboRef} style={{ position: 'relative' }}>
              <label className="field">
                <span>2. City or Neighborhood</span>
                <input
                  type="text"
                  role="combobox"
                  aria-expanded={comboOpen}
                  aria-autocomplete="list"
                  aria-label="Search city or neighborhood"
                  placeholder={`Search any city in ${activeCountry.countryName}...`}
                  value={comboQuery}
                  onFocus={() => setComboOpen(true)}
                  onChange={(e) => {
                    setComboQuery(e.target.value);
                    setComboOpen(true);
                  }}
                />
              </label>

              {comboOpen && comboItems.length > 0 && (
                <ul
                  role="listbox"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    left: 0,
                    right: 0,
                    maxHeight: 260,
                    overflowY: 'auto',
                    background: 'var(--surface-card)',
                    border: '1.5px solid var(--border-strong)',
                    borderRadius: 12,
                    boxShadow: '0 14px 28px rgba(15, 23, 42, 0.14)',
                    listStyle: 'none',
                    zIndex: 60,
                    padding: 4,
                  }}
                >
                  {comboItems.map((item) => {
                    const bc = badgeColors(item.badge);
                    return (
                      <li key={item.id} role="option">
                        <button
                          type="button"
                          onClick={() => pickCityChoice(item)}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                            padding: '9px 10px',
                            border: 'none',
                            borderRadius: 8,
                            background: 'transparent',
                            cursor: 'pointer',
                            color: 'var(--brand-navy)',
                            fontSize: 13,
                          }}
                        >
                          <span>
                            <strong>{item.city}</strong>
                            <span style={{ color: 'var(--text-muted)', marginLeft: 6 }}>{item.area}</span>
                          </span>
                          <span
                            className="mono"
                            style={{
                              background: bc.bg,
                              color: bc.ink,
                              fontSize: 10.5,
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: 999,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.badge}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {quickCities.length > 1 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {quickCities.map((c) => {
                    const active = citySlug === c.citySlug;
                    return (
                      <button
                        key={c.citySlug}
                        type="button"
                        onClick={() => pickCityChoice(c)}
                        style={{
                          background: active ? 'var(--brand-navy)' : '#f1f5f9',
                          color: active ? '#ffffff' : 'var(--brand-navy)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 999,
                          padding: '5px 11px',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {c.city}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 3: Living Style Cards */}
            <div>
              <div style={{ fontSize: 12.8, fontWeight: 700, color: 'var(--brand-navy)', marginBottom: 8 }}>
                3. Living Arrangement
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {(['pg_shared', 'shared_2bhk', 'solo_1bhk'] as const).map((key) => {
                  const active = housingType === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => { setHousingType(key); setCustomRent(''); }}
                      style={{
                        textAlign: 'left',
                        background: active ? 'var(--brand-primary-soft)' : 'var(--surface-card)',
                        border: active ? '1.5px solid var(--brand-primary)' : '1.5px solid var(--border-subtle)',
                        borderRadius: 12,
                        padding: 11,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: active ? 'var(--brand-primary-ink)' : 'var(--brand-navy)' }}>
                        {activeCountry.housingLabels[key] || key}
                      </div>
                      <div className="mono" style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--brand-primary)', marginTop: 6 }}>
                        {housingPreviews[key] != null ? `${fmt(housingPreviews[key])}/mo` : 'Enter rent'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Country-Aware Optional Overrides Accordion */}
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
              <button
                type="button"
                onClick={() => setAdjustOpen((v) => !v)}
                style={{ background: 'none', border: 'none', color: 'var(--brand-primary)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
              >
                {adjustOpen
                  ? '▾ Hide adjustments'
                  : isIndia
                    ? '▸ Adjust rent, commute, PF, or bonus'
                    : '▸ Adjust rent, commute, or monthly deductions'}
              </button>
              {adjustOpen && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
                  <label className="field">
                    <span>Custom Rent ({activeCountry.currency}/mo)</span>
                    <input type="number" placeholder={String(calc.rentMid)} value={customRent} onChange={(e) => setCustomRent(e.target.value)} />
                  </label>
                  <label className="field">
                    <span>Custom Commute ({activeCountry.currency}/mo)</span>
                    <input type="number" placeholder={String(calc.commute)} value={customCommute} onChange={(e) => setCustomCommute(e.target.value)} />
                  </label>
                  {isIndia ? (
                    <>
                      <label className="field">
                        <span>Variable Bonus %</span>
                        <input type="number" min={0} max={50} value={bonusPct} onChange={(e) => setBonusPct(Math.max(0, Math.min(50, Number(e.target.value) || 0)))} />
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)', paddingTop: 22 }}>
                        <input type="checkbox" checked={!pfInCtc} onChange={(e) => setPfInCtc(!e.target.checked)} style={{ width: 'auto' }} />
                        Company counts PF separately
                      </label>
                    </>
                  ) : (
                    <label className="field" style={{ gridColumn: '1 / -1' }}>
                      <span>Other Monthly Deductions ({activeCountry.currency}/mo, optional)</span>
                      <input type="number" min={0} placeholder="0" value={monthlyDeductions} onChange={(e) => setMonthlyDeductions(e.target.value)} />
                    </label>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: JOBSCOUT BRANDED RECEIPT CARD + COMPARISON STRIP */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="realpay-receipt-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontSize: 11, fontWeight: 800, background: 'var(--brand-navy)', color: 'var(--brand-logo-accent)', padding: '4px 10px', borderRadius: 999 }}>
                  JS &middot; {activeCountry.housingLabels[housingType]}
                </span>
                <span className="mono" style={{ fontSize: 11, fontWeight: 700, background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '4px 10px', borderRadius: 999 }}>
                  {freshnessLabel(selectedBenchmark, selectedCityChoice)}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 44, fontWeight: 900, letterSpacing: '-0.03em', color: 'var(--brand-navy)', lineHeight: 1.05 }}>
                  {calc.keptPct}% KEPT
                </div>
                <span
                  style={{
                    background: badgeStyle.bg,
                    color: badgeStyle.ink,
                    border: `1px solid ${badgeStyle.border}`,
                    padding: '4px 10px',
                    borderRadius: 999,
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  {badgeStyle.label}
                </span>
              </div>

              <div style={{ fontSize: 13.5, color: 'var(--text-secondary)', margin: '6px 0 14px' }}>
                {displayCity} &middot; {displayArea} ({activeCountry.countryName})
              </div>

              <div className="mono" style={{ borderTop: '1.5px dashed var(--border-strong)', borderBottom: '1.5px dashed var(--border-strong)', padding: '14px 0', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>LIKELY IN-HAND PAY / MO</span>
                  <strong>{fmt(calc.monthlyInHand)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '5px 8px', borderRadius: 6 }}>
                  <span>LOCAL RENT ({fmt(calc.rentLow)}–{fmt(calc.rentHigh)})</span>
                  <strong>- {fmt(calc.rentMid)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>COMMUTE / MO</span>
                  <strong>- {fmt(calc.commute)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: 12 }}>
                  <span>MOVE-IN CASH NEEDED ({calc.depMonths} mo)</span>
                  <strong>{fmt(calc.depositUpfront)}</strong>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 14 }}>
                <span className="mono" style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-secondary)' }}>MONEY YOU KEEP</span>
                <span className="mono" style={{ fontSize: 28, fontWeight: 900, color: 'var(--brand-primary)' }}>{fmt(calc.monthlySurplus)} / mo</span>
              </div>

              {selectedBenchmark?.plain_note && selectedCityChoice?.hasExactBenchmark !== false && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 8 }}>
                  Note: {selectedBenchmark.plain_note}
                </div>
              )}

              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6 }}>
                {isIndia ? 'FY 2026–27 New Regime · ₹1,800 PF/mo · ₹200 prof. tax/mo' : activeCountry.taxYearLabel}
              </div>

              <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
                <button type="button" onClick={downloadReceiptPng} className="btn btn-dark" style={{ flex: 1 }}>
                  Download Receipt PNG
                </button>
                <Link to={`/swipe?ctc=${ctcLpa}&city=${citySlug}&housing=${housingType}`} className="btn btn-primary" style={{ flex: 1 }}>
                  Browse Jobs by Savings &rarr;
                </Link>
              </div>
            </div>

            {/* Cross-City / Global Comparison Strip */}
            <div className="glass" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--brand-navy)' }}>
                  What if this same pay were in...
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => setCompareMode('local')}
                    style={{
                      background: compareMode === 'local' ? 'var(--brand-primary)' : 'var(--brand-primary-soft)',
                      color: compareMode === 'local' ? '#fff' : 'var(--brand-primary-ink)',
                      border: 'none',
                      borderRadius: 999,
                      padding: '4px 10px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    In {activeCountry.countryName}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareMode('global')}
                    style={{
                      background: compareMode === 'global' ? 'var(--brand-primary)' : 'var(--brand-primary-soft)',
                      color: compareMode === 'global' ? '#fff' : 'var(--brand-primary-ink)',
                      border: 'none',
                      borderRadius: 999,
                      padding: '4px 10px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Global Hubs (FX)
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {comparisons.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => {
                      if (c.countryCode) {
                        onCountryChange(c.countryCode);
                      } else if (c.citySlug && c.areaSlug) {
                        setCitySlug(c.citySlug);
                        setAreaSlug(c.areaSlug);
                        setComboQuery(`${c.label}`);
                        setCustomRent('');
                      }
                    }}
                    style={{
                      background: '#f8fafc',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--brand-navy)',
                      borderRadius: 10,
                      padding: '8px 12px',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {c.label}:{' '}
                    <strong style={{ color: c.delta >= 0 ? 'var(--badge-strong-ink)' : 'var(--badge-high-ink)' }}>
                      {c.delta >= 0 ? '+' : ''}
                      {fmt(c.delta)}/mo
                    </strong>
                  </button>
                ))}
              </div>
            </div>

            {/* Anonymous Rent Report Form */}
            <form onSubmit={submitRentReport} className="glass" style={{ padding: 16 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--brand-navy)', marginBottom: 8 }}>
                Report your actual rent in {displayCity} (anonymous)
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="number"
                  required
                  placeholder={`Monthly rent (${activeCountry.currency})`}
                  value={reportRent}
                  onChange={(e) => setReportRent(e.target.value)}
                  style={{ flex: 1, minWidth: 140 }}
                />
                <input
                  type="number"
                  placeholder={`Deposit (${activeCountry.currency}, optional)`}
                  value={reportDeposit}
                  onChange={(e) => setReportDeposit(e.target.value)}
                  style={{ flex: 1, minWidth: 140 }}
                />
                <button type="submit" className="btn btn-primary">
                  Submit
                </button>
              </div>
              {reportMsg && <div style={{ fontSize: 12, color: 'var(--brand-primary-ink)', marginTop: 8 }}>{reportMsg}</div>}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
