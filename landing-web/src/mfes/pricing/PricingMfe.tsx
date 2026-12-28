import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const PLANS = [
  {
    badge: 'Individual B2C',
    badgeClass: 'pill pill-green',
    name: 'Job Seeker Pro',
    monthly: '$12',
    annual: '$9',
    sub: 'USD / month (excl. taxes) · 1 seat',
    items: ['Full Industry Talent Markets access', 'ATS CV Studio (100K AI tokens/mo)', 'Global ATS, Indeed & regional queues', 'AI Interview Prep & alerts'],
    cta: 'Get Started',
    ctaClass: 'btn',
    to: '/enquiry?plan=individual',
  },
  {
    badge: 'B2B Starter',
    badgeClass: 'pill',
    name: 'Starter Institute',
    monthly: '$99',
    annual: '$79',
    sub: 'USD / month (excl. taxes) · up to 25 seats',
    items: ['25 active candidate seats', '500K monthly AI token wallet', 'Global ATS, Indeed & regional queues', 'Industry Talent Markets & Logs', 'Batches & Outcomes tracking'],
    cta: 'Request Starter',
    ctaClass: 'btn',
    to: '/enquiry?plan=starter',
  },
  {
    badge: 'Most Popular',
    badgeClass: 'pill pill-orange',
    name: 'Growth Academy',
    monthly: '$249',
    annual: '$199',
    sub: 'USD / month (excl. taxes) · up to 100 seats',
    items: ['100 active candidate seats', '2M monthly AI token wallet', 'ATS CV Studio & AI Interview Prep', 'JobScout MCP Server & AI Agent API', 'Offers, compensation & placement fees'],
    cta: 'Book Growth Demo',
    ctaClass: 'btn btn-primary',
    to: '/enquiry?plan=growth',
    highlight: true,
  },
  {
    badge: 'Custom Scale',
    badgeClass: 'pill pill-blue',
    name: 'Enterprise',
    monthly: 'Custom',
    annual: 'Custom',
    sub: '500+ seats · dedicated SLA',
    items: ['Unlimited organizations & seats', 'White-Label domain & branding', 'Dedicated REST API, MCP & Webhooks', 'Custom ATS board connectors', 'Priority onboarding & support'],
    cta: 'Contact Sales',
    ctaClass: 'btn btn-dark',
    to: '/enquiry?plan=enterprise',
  },
];

export default function PricingMfe() {
  const [annual, setAnnual] = useState(false);

  useEffect(() => {
    document.title = 'Pricing — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Simple, Seat-Based USD Pricing &middot; Excl. Taxes</span>
        <h1>Plans built for <span>every stage of placement growth</span></h1>
        <p>Every plan includes live worldwide Industry Talent Markets, deduplicated company career boards, and real-time audit logs. All prices are in USD and exclude GST or applicable taxes.</p>
        <button
          type="button"
          role="switch"
          aria-checked={annual}
          onClick={() => setAnnual((v) => !v)}
          className="glass"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '10px 18px', borderRadius: 999, cursor: 'pointer', fontSize: 13.5, fontWeight: 700, marginTop: 6, color: 'var(--ink)' }}
        >
          <span style={{ color: !annual ? 'var(--accent)' : 'var(--ink-muted)', transition: 'color 200ms ease' }}>Monthly</span>
          <span className={`switch-track${annual ? ' on' : ''}`} aria-hidden="true">
            <span className="switch-thumb" />
          </span>
          <span style={{ color: annual ? 'var(--accent)' : 'var(--ink-muted)', transition: 'color 200ms ease' }}>
            Annual <span className="pill pill-green" style={{ marginLeft: 4 }}>Save 20%</span>
          </span>
        </button>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="glass-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderColor: 'rgba(0,113,227,0.35)' }}>
          <div>
            <span className="pill pill-green">7-Day Free Institute Pilot &middot; 5 Seats</span>
            <h3 className="card-title" style={{ marginTop: 8 }}>Try JobScout with your academy's logo before paying</h3>
            <p className="card-desc">Our onboarding team provisions your isolated Organization Console, white-label branding, and 5 pilot student seats within 24 hours. Academies can also bundle student seats into course fees.</p>
          </div>
          <Link to="/enquiry?interest=7-Day+Free+Institute+Pilot" className="btn btn-primary">
            Request Free 7-Day Pilot &rarr;
          </Link>
        </div>
      </section>

      <section className="section">
        <div className="grid-4">
          {PLANS.map((p) => (
            <div
              key={p.name}
              className="glass-card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                borderColor: p.highlight ? 'rgba(0,113,227,0.45)' : undefined,
              }}
            >
              <div>
                <span className={p.badgeClass}>{p.badge}</span>
                <h3 className="card-title">{p.name}</h3>
                <div className="stat-val" style={{ margin: '10px 0 4px' }}>
                  <span key={`${p.name}-${annual ? 'a' : 'm'}`} className="price-pop">
                    {annual ? p.annual : p.monthly}
                  </span>
                </div>
                <div className="stat-sub">{p.sub}</div>
                <ul className="check-list">
                  {p.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
              <Link to={p.to} className={p.ctaClass}>{p.cta}</Link>
            </div>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ borderColor: 'rgba(34,211,238,0.35)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <div>
              <span className="pill pill-blue">For Employers &amp; Hiring Partners &middot; Zero-Setup Self-Serve</span>
              <h3 className="card-title" style={{ margin: '8px 0 4px' }}>Hire pre-vetted talent in 60 seconds &mdash; no agency commissions or 6-month ATS setup</h3>
              <p className="card-desc" style={{ margin: 0 }}>Transparent flat pricing vs. 8%&ndash;15% agency fees and opaque enterprise ATS contracts.</p>
            </div>
            <Link to="/enquiry?interest=Employer+Hiring+Console" className="btn btn-primary">
              Request Employer Pilot &rarr;
            </Link>
          </div>
          <div className="grid-3">
            <div style={{ padding: 16, borderRadius: 12, background: '#f8fafc', border: '1px solid var(--line)' }}>
              <span className="pill pill-green">Free Pilot</span>
              <div style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 2px' }}>$0 <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>/ forever</span></div>
              <ul className="check-list">
                <li>60-second self-serve signup (work email auto-verified)</li>
                <li>Browse ATS-verified talent across partner institutes</li>
                <li>Up to 3 active Direct Jobs &amp; 10 Interview Requests/mo</li>
                <li>0% placement or agency commission</li>
              </ul>
            </div>
            <div style={{ padding: 16, borderRadius: 12, background: '#f0f9ff', border: '1.5px solid #7dd3fc' }}>
              <span className="pill pill-orange">Hiring Pro</span>
              <div style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 2px' }}>{annual ? '$63' : '$79'} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>USD / mo excl. tax</span></div>
              <ul className="check-list">
                <li>Unlimited Direct Jobs &amp; Hiring Drives</li>
                <li>Unlimited 1-click Interview Requests</li>
                <li>Verified Institute Shortlist access &amp; instant contact unlock</li>
                <li>Zero IT / HRIS integration required</li>
              </ul>
            </div>
            <div style={{ padding: 16, borderRadius: 12, background: '#f8fafc', border: '1px solid var(--line)' }}>
              <span className="pill pill-blue">Hiring Scale</span>
              <div style={{ fontSize: 22, fontWeight: 800, margin: '8px 0 2px' }}>{annual ? '$159' : '$199'} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>USD / mo excl. tax</span></div>
              <ul className="check-list">
                <li>Multi-recruiter seats &amp; bulk institute drives</li>
                <li>Direct webhook / ATS export (Greenhouse, Lever, Workday)</li>
                <li>Dedicated institute placement coordinator</li>
                <li>Transparent flat billing &mdash; no hidden enterprise lock-in</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="glass-card">
          <h3 className="card-title" style={{ marginTop: 0 }}>Add-On Top-Ups (USD, Excl. Taxes)</h3>
          <div className="grid-3" style={{ marginTop: 14 }}>
            <div>
              <div className="stat-label">+10 Candidate Seats</div>
              <div style={{ fontSize: 20, fontWeight: 800, margin: '4px 0' }}>$59 <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>excl. tax</span></div>
              <p className="card-desc">Instant seat expansion activated on demand for your organization.</p>
            </div>
            <div>
              <div className="stat-label">+500K AI Tokens</div>
              <div style={{ fontSize: 20, fontWeight: 800, margin: '4px 0' }}>$29 <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>excl. tax</span></div>
              <p className="card-desc">Power extra CV tailoring, keyword radar, and mock interviews.</p>
            </div>
            <div>
              <div className="stat-label">White-Label Setup</div>
              <div style={{ fontSize: 20, fontWeight: 800, margin: '4px 0' }}>Included in Enterprise</div>
              <p className="card-desc">Custom organization logo, accent color, and branded candidate login.</p>
            </div>
          </div>
          <p className="card-desc" style={{ marginTop: 16, fontSize: 12.5, color: 'var(--ink-muted)' }}>
            * All prices listed are in US Dollars (USD) and exclude GST, VAT, or local sales taxes.
          </p>
        </div>
      </section>
    </>
  );
}
