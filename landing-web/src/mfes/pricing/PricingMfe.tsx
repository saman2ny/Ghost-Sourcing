import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

interface DbPlanRow {
  code: string;
  displayName: string;
  audience: 'b2c' | 'b2b' | 'enterprise';
  marketScope: 'india' | 'global' | 'all';
  enabledPortals: string[];
  portalModes: Record<string, string>;
  monthlyApplyLimit: number | null;
  monthlyTailorLimit: number | null;
  maxSeats: number | null;
  dailyRightSwipeLimit: number | null;
  autoApplyEnabled: boolean;
  remoteHighSurplusFilter: boolean;
  factLockedTailoringEnabled: boolean;
  watermarkFreeExport: boolean;
  roiEmbedEnabled: boolean;
  cohortDedupDashboard: boolean;
  price: {
    currency: 'INR' | 'USD';
    amountMinor: number;
    extraSeatPriceMinor: number | null;
    formatted: string;
    billingInterval: string;
    provider: string;
  };
}

const PORTAL_LABELS: Record<string, string> = {
  naukri: 'Naukri',
  indeed: 'Indeed',
  shine: 'Shine',
  company_direct: 'Direct Career Pages',
  linkedin_copilot: 'LinkedIn Co-Pilot (Manual Review)',
};

function fmtCurrency(amountMinor: number, currency: 'INR' | 'USD'): string {
  const major = amountMinor / 100;
  return currency === 'INR'
    ? `₹${Math.round(major).toLocaleString('en-IN')}`
    : `$${major % 1 === 0 ? major.toLocaleString('en-US') : major.toFixed(2)}`;
}

function buildModuleSplit(p: DbPlanRow, marketScope: 'india' | 'global', selectedSeats: number): string[] {
  if (p.code === 'enterprise') {
    return [
      '300+ student seats across unlimited campuses & placement cells',
      'Complete Organization Console: Candidates, Batches, Outcomes & Offers',
      'ATS CV Studio, AI Mock Interview Prep & Employer-linked L1 readiness',
      'White-label institute branding, custom domain & embeddable ROI widget',
      'Cohort anti-duplication guardrails so student resumes stay unique',
      'Both India & Global hiring tracks with custom invoice billing & SLA',
    ];
  }

  if (p.code.startsWith('individual_starter')) {
    return [
      'Full RealPay take-home, tax & rent breakdown across 250 countries',
      'Curated Corporate-MX Verified Direct-to-HR Openings inside your console',
      `Up to ${p.monthlyApplyLimit || 100} paced portal applications / month with manual review`,
      `Up to ${p.monthlyTailorLimit || 15} ATS resume checks & fact-locked drafts / month`,
      'Hiring-Post Importer (paste text or screenshot) + Direct-Email Co-Pilot',
    ];
  }

  if (p.code.startsWith('individual_pro')) {
    const items = [
      `Higher daily outreach: up to ${p.monthlyApplyLimit || 350} paced applications / month`,
      `Up to ${p.monthlyTailorLimit || 60} fact-locked tailored resumes / month built from your real skills`,
      'Verified Direct-to-HR Openings + Direct-Email Co-Pilot with pre-filled HR outreach',
      'Remote & high-savings deck filters plus clean watermark-free RealPay cards',
      'Direct chat & .ics interview booking with verified JobScout hiring partners',
    ];
    if (marketScope === 'global') {
      items.push('LinkedIn Co-Pilot: tailored resume & answer drafts for manual review');
    } else {
      items.push('Safe multi-channel pacing across Naukri, Indeed & Shine');
    }
    return items;
  }

  if (p.code.startsWith('individual_elite')) {
    const items = [
      `High-velocity outreach: up to ${(p.monthlyApplyLimit || 1000).toLocaleString()} paced applications / month`,
      `Up to ${(p.monthlyTailorLimit || 200).toLocaleString()} fact-locked tailored resumes / month across target roles`,
      'AI Mock Interview Prep with role-specific technical & behavioral practice',
      'Priority visibility with verified JobScout hiring partners (anonymous until match)',
      'Full Hiring-Post Importer + Direct-Email Co-Pilot & calendar sync',
    ];
    if (marketScope === 'global') {
      items.push('Complete LinkedIn Co-Pilot & Direct Career Page assisted workflow');
    }
    return items;
  }

  if (p.code.startsWith('concierge_addon')) {
    return [
      'Dedicated human Concierge Operator assigned strictly to your account',
      'Explicit candidate consent controls with one-click pause or revocation',
      `Up to ${p.monthlyApplyLimit || 450} assisted applications & ${p.monthlyTailorLimit || 120} tailored CVs / month`,
      'Dedicated forwarding alias email & full audit log of every submission',
    ];
  }

  // Institute Starter & Growth
  const isGrowth = p.code.includes('growth');
  const items = [
    `${selectedSeats} active student seats (scale up or down anytime)`,
    `Up to ${p.monthlyApplyLimit || 250} paced applications & ${p.monthlyTailorLimit || 40} tailored CVs / month per seat`,
    'Verified Direct-to-HR Openings & Cohort Hiring-Post Importer + Email Co-Pilot',
    'Organization Console: Candidates, Batches, Portal Onboarding & Run Logs',
    'Placement cell net-savings ROI tracker & embeddable outcomes widget',
    'Cohort similarity guardrails to prevent duplicate resumes across students',
  ];
  if (isGrowth) {
    items.push('AI Mock Interview Prep & multi-batch placement analytics');
    items.push('Priority queue pacing & dedicated onboarding support');
  }
  return items;
}

export default function PricingMfe() {
  const [params, setParams] = useSearchParams();
  const initialMarket = params.get('marketScope') === 'global' ? 'global' : 'india';
  const rawAud = params.get('audience');
  const initialAudience: 'b2c' | 'b2b' | 'employer' =
    rawAud === 'b2b' ? 'b2b' : rawAud === 'employer' ? 'employer' : 'b2c';

  const [marketScope, setMarketScope] = useState<'india' | 'global'>(initialMarket);
  const [audience, setAudience] = useState<'b2c' | 'b2b' | 'employer'>(initialAudience);
  const [plans, setPlans] = useState<DbPlanRow[]>([]);
  const [seatCounts, setSeatCounts] = useState<Record<string, number>>({
    employer_starter: 1,
    employer_pro: 3,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currency: 'INR' | 'USD' = marketScope === 'global' ? 'USD' : 'INR';

  useEffect(() => {
    document.title = 'Pricing — JobScout Platform';
  }, []);

  function changeMarket(next: 'india' | 'global') {
    setMarketScope(next);
    setParams({ marketScope: next, audience }, { replace: true });
  }

  function changeAudience(next: 'b2c' | 'b2b' | 'employer') {
    setAudience(next);
    setParams({ marketScope, audience: next }, { replace: true });
  }

  useEffect(() => {
    if (audience === 'employer') {
      setLoading(false);
      setError(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    fetch(`/api/v1/billing/plans?marketScope=${marketScope}&audience=${audience}&currency=${currency}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!alive) return;
        const list: DbPlanRow[] = Array.isArray(data.plans) ? data.plans : [];
        setPlans(list);
        setSeatCounts((prev) => {
          const next = { ...prev };
          for (const p of list) {
            if (p.maxSeats != null && !next[p.code]) next[p.code] = p.maxSeats;
          }
          return next;
        });
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Unable to load live pricing');
        setLoading(false);
      });
    return () => { alive = false; };
  }, [marketScope, audience, currency]);

  const employerPlans = [
    {
      code: 'employer_starter',
      displayName: 'Hiring Starter',
      badge: marketScope === 'india' ? 'India Hiring' : 'Global Hiring',
      highlight: false,
      isCustom: false,
      baseSeats: 1,
      maxSeats: 5,
      step: 1,
      baseMinor: currency === 'INR' ? 499900 : 5900,
      extraSeatMinor: currency === 'INR' ? 149900 : 1900,
      features: [
        'Corporate work-email verification & branded careers page',
        'Up to 5 active Direct Jobs & Hiring Drives',
        'Browse L1 & ATS-verified talent across partner institutes',
        'Up to 25 Recruiter Swipes & Interview Bookings / mo (.ics)',
        '0% placement or agency commission',
      ],
    },
    {
      code: 'employer_pro',
      displayName: 'Hiring Pro',
      badge: marketScope === 'india' ? 'India Hiring' : 'Global Hiring',
      highlight: true,
      isCustom: false,
      baseSeats: 3,
      maxSeats: 15,
      step: 1,
      baseMinor: currency === 'INR' ? 1290000 : 14900,
      extraSeatMinor: currency === 'INR' ? 119900 : 1500,
      features: [
        'Unlimited Direct Jobs & Hiring Drives',
        'Unlimited Recruiter Swipe Deck, Match Chat & .ics booking',
        'Strict L1 Domain Screening links & 6 AI Hiring Copilot tools',
        'Adaptive Embeddable Careers Widget + Origin Lock & SSO',
        'Zero IT / HRIS setup · 0% placement commission',
      ],
    },
    {
      code: 'employer_enterprise',
      displayName: 'Custom Employer',
      badge: 'Enterprise Hiring',
      highlight: false,
      isCustom: true,
      baseSeats: 15,
      maxSeats: 100,
      step: 5,
      baseMinor: 0,
      extraSeatMinor: 0,
      features: [
        '15+ recruiter seats & multi-region hiring teams',
        'Custom CNAME careers domain & live JSON Jobs Feed API',
        'Bulk institute campus drives & dedicated coordinator',
        'Custom SLA, SSO/SAML & Metered MCP/API credit bundle',
        'Invoice billing · 0% agency commission',
      ],
    },
  ];

  return (
    <div style={{ paddingBottom: 48 }}>
      <section className="hero" style={{ paddingTop: 32 }}>
        <span className="eyebrow">3-Tier Paid Plans &middot; Flexible Seat Scaling</span>
        <h1>Plans built for <span>real take-home outcomes</span></h1>
        <p>
          {marketScope === 'india'
            ? 'Three focused B2C plans (₹799–₹5,999/mo) and three Institute plans with flexible per-seat scaling, Verified Direct-to-HR Openings & multi-portal outreach.'
            : 'Three focused B2C plans ($15–$79/mo) and three Institute plans with flexible per-seat scaling, Verified Direct-to-HR Openings & global multi-portal outreach.'}
        </p>

        {/* Market Track + Audience Toggles */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 14 }}>
          <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: 4, borderRadius: 999, border: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => changeMarket('india')}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                background: marketScope === 'india' ? 'var(--brand-primary)' : 'transparent',
                color: marketScope === 'india' ? '#ffffff' : 'var(--brand-navy)',
              }}
            >
              India Jobs (INR ₹)
            </button>
            <button
              type="button"
              onClick={() => changeMarket('global')}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                background: marketScope === 'global' ? 'var(--brand-primary)' : 'transparent',
                color: marketScope === 'global' ? '#ffffff' : 'var(--brand-navy)',
              }}
            >
              Global Jobs (USD $)
            </button>
          </div>

          <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: 4, borderRadius: 999, border: '1px solid var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => changeAudience('b2c')}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                background: audience === 'b2c' ? 'var(--brand-navy)' : 'transparent',
                color: audience === 'b2c' ? '#ffffff' : 'var(--brand-navy)',
              }}
            >
              Individuals (B2C)
            </button>
            <button
              type="button"
              onClick={() => changeAudience('b2b')}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                background: audience === 'b2b' ? 'var(--brand-navy)' : 'transparent',
                color: audience === 'b2b' ? '#ffffff' : 'var(--brand-navy)',
              }}
            >
              Institutes (B2B)
            </button>
            <button
              type="button"
              onClick={() => changeAudience('employer')}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: 'none',
                fontWeight: 700,
                fontSize: 13,
                cursor: 'pointer',
                background: audience === 'employer' ? 'var(--brand-navy)' : 'transparent',
                color: audience === 'employer' ? '#ffffff' : 'var(--brand-navy)',
              }}
            >
              Employers
            </button>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 8 }}>
        {audience === 'employer' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, alignItems: 'stretch' }}>
            {employerPlans.map((ep) => {
              const selectedSeats = seatCounts[ep.code] || ep.baseSeats;
              const extraSeats = Math.max(0, selectedSeats - ep.baseSeats);
              const totalMinor = ep.baseMinor + extraSeats * ep.extraSeatMinor;
              return (
                <div
                  key={ep.code}
                  className="glass-card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    borderColor: ep.highlight ? 'var(--brand-primary)' : ep.isCustom ? 'var(--brand-navy)' : undefined,
                    borderWidth: ep.highlight || ep.isCustom ? '2px' : undefined,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="pill pill-blue">{ep.badge}</span>
                      {ep.highlight && <span className="pill pill-green">Most Popular</span>}
                    </div>
                    <h3 className="card-title" style={{ marginTop: 10 }}>{ep.displayName}</h3>
                    <div className="stat-val" style={{ margin: '10px 0 4px' }}>
                      {ep.isCustom ? 'Custom' : fmtCurrency(totalMinor, currency)}
                    </div>
                    <div className="stat-sub">
                      {ep.isCustom ? 'Custom contract · Invoice billing' : `${currency} / month (excl. taxes) · 0% commission`}
                    </div>

                    {!ep.isCustom && (
                      <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, background: '#f8fafc', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, fontWeight: 700, color: 'var(--brand-navy)', marginBottom: 6 }}>
                          <span>Recruiter Seats: {selectedSeats}</span>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--brand-primary-ink)' }}>
                            +{fmtCurrency(ep.extraSeatMinor, currency)}/seat
                          </span>
                        </div>
                        <input
                          type="range"
                          min={ep.baseSeats}
                          max={ep.maxSeats}
                          step={ep.step}
                          value={selectedSeats}
                          aria-label={`Adjust recruiter seats for ${ep.displayName}`}
                          onChange={(e) => setSeatCounts((prev) => ({ ...prev, [ep.code]: Number(e.target.value) }))}
                          style={{ width: '100%', accentColor: 'var(--brand-primary)', cursor: 'pointer', padding: 0, border: 'none' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          <span>{ep.baseSeats} base</span>
                          <span>{ep.maxSeats} max</span>
                        </div>
                      </div>
                    )}

                    <ul className="check-list" style={{ marginTop: 14 }}>
                      {ep.features.map((f) => <li key={f}>{f}</li>)}
                    </ul>
                  </div>
                  <Link
                    to={`/enquiry?interest=Employer+Hiring+Console&plan=${encodeURIComponent(ep.code)}${!ep.isCustom ? `&seats=${selectedSeats}` : ''}`}
                    className={ep.highlight ? 'btn btn-primary' : ep.isCustom ? 'btn btn-dark' : 'btn'}
                    style={{ marginTop: 18, minHeight: 44 }}
                  >
                    {ep.isCustom ? 'Contact Sales for Enterprise Hiring' : `Choose ${ep.displayName} (${selectedSeats} seat${selectedSeats > 1 ? 's' : ''})`}
                  </Link>
                </div>
              );
            })}
          </div>
        ) : loading ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
            Loading live {currency} plans...
          </div>
        ) : error ? (
          <div className="glass-card" style={{ textAlign: 'center', padding: 36, color: 'var(--badge-high-ink)' }}>
            Unable to load live plans ({error}).
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20, alignItems: 'stretch' }}>
            {plans.map((p) => {
              const isCustom = p.code === 'enterprise';
              const isB2bAdjustable = p.audience === 'b2b' && p.maxSeats != null && p.price.extraSeatPriceMinor != null;
              const baseSeats = p.maxSeats || 25;
              const step = baseSeats >= 100 ? 25 : 5;
              const maxAdjustable = baseSeats >= 100 ? 300 : 75;
              const selectedSeats = seatCounts[p.code] || baseSeats;
              const extraSeats = Math.max(0, selectedSeats - baseSeats);
              const totalMinor = p.price.amountMinor + extraSeats * (p.price.extraSeatPriceMinor || 0);

              const highlight = p.code.includes('_pro_') || p.code.includes('_growth_');
              const visiblePortals = (p.enabledPortals || []).filter((portal) =>
                marketScope === 'global' ? portal !== 'naukri' && portal !== 'shine' : true
              );

              return (
                <div
                  key={p.code}
                  className="glass-card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    borderColor: highlight ? 'var(--brand-primary)' : isCustom ? 'var(--brand-navy)' : undefined,
                    borderWidth: highlight || isCustom ? '2px' : undefined,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="pill pill-blue">
                        {isCustom ? 'Custom Institute' : marketScope === 'india' ? 'India Jobs' : 'Global Jobs'}
                      </span>
                      {highlight && <span className="pill pill-green">Most Popular</span>}
                      {p.code.includes('elite') && (
                        <span className="pill" style={{ background: 'var(--brand-navy)', color: '#ffffff', borderColor: 'var(--brand-navy)' }}>
                          All Modules
                        </span>
                      )}
                    </div>

                    <h3 className="card-title" style={{ marginTop: 10 }}>{p.displayName}</h3>
                    <div className="stat-val" style={{ margin: '10px 0 4px' }}>
                      {isCustom ? 'Custom' : fmtCurrency(totalMinor, p.price.currency)}
                    </div>
                    <div className="stat-sub">
                      {isCustom
                        ? 'Custom contract · Invoice billing'
                        : `${p.price.currency} / month (excl. taxes)`}
                    </div>

                    {/* Interactive B2B Seat Adjuster */}
                    {isB2bAdjustable && (
                      <div
                        style={{
                          marginTop: 12,
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: '#f8fafc',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, fontWeight: 700, color: 'var(--brand-navy)', marginBottom: 6 }}>
                          <span>Active Seats: {selectedSeats}</span>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--brand-primary-ink)' }}>
                            +{fmtCurrency(p.price.extraSeatPriceMinor!, p.price.currency)}/seat
                          </span>
                        </div>
                        <input
                          type="range"
                          min={baseSeats}
                          max={maxAdjustable}
                          step={step}
                          value={selectedSeats}
                          aria-label={`Adjust seats for ${p.displayName}`}
                          onChange={(e) =>
                            setSeatCounts((prev) => ({ ...prev, [p.code]: Number(e.target.value) }))
                          }
                          style={{ width: '100%', accentColor: 'var(--brand-primary)', cursor: 'pointer', padding: 0, border: 'none' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          <span>{baseSeats} base</span>
                          <span>{maxAdjustable} max</span>
                        </div>
                      </div>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                      {visiblePortals.map((portal) => (
                        <span
                          key={portal}
                          className="mono"
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: 'var(--brand-primary-soft)',
                            color: 'var(--brand-primary-ink)',
                          }}
                        >
                          {PORTAL_LABELS[portal] || portal}
                        </span>
                      ))}
                    </div>

                    <ul className="check-list" style={{ marginTop: 14 }}>
                      {buildModuleSplit(p, marketScope, selectedSeats).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <Link
                    to={`/enquiry?plan=${encodeURIComponent(p.code)}${isB2bAdjustable ? `&seats=${selectedSeats}` : ''}`}
                    className={highlight ? 'btn btn-primary' : isCustom ? 'btn btn-dark' : 'btn'}
                    style={{ marginTop: 18, minHeight: 44 }}
                  >
                    {isCustom
                      ? 'Contact Sales for Custom Plan'
                      : isB2bAdjustable
                        ? `Choose ${p.displayName} (${selectedSeats} seats)`
                        : `Choose ${p.displayName}`}
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="section">
        <div className="glass-card">
          <span className="pill pill-blue">Decoupled Add-On</span>
          <h3 className="card-title" style={{ marginTop: 8 }}>Metered API &amp; MCP Credits</h3>
          <p className="card-desc">
            Standalone Bearer API keys for AI assistants and custom workflows — billed independently of seat plans with pay-as-you-go credit packs.
          </p>
        </div>
      </section>
    </div>
  );
}
