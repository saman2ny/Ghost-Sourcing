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
        <label className="glass" style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '10px 18px', borderRadius: 999, cursor: 'pointer', fontSize: 13.5, fontWeight: 700, marginTop: 6 }}>
          <span>Monthly</span>
          <input type="checkbox" checked={annual} onChange={(e) => setAnnual(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#0071e3', cursor: 'pointer' }} />
          <span>Annual <span className="pill pill-green" style={{ marginLeft: 4 }}>Save 20%</span></span>
        </label>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="glass-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderColor: 'rgba(0,113,227,0.35)' }}>
          <div>
            <span className="pill pill-green">7-Day Free Institute Pilot &middot; 5 Seats</span>
            <h3 className="card-title" style={{ marginTop: 8 }}>Try JobScout with your academy's logo before paying</h3>
            <p className="card-desc">Super Admin provisions your isolated Organization Console, white-label branding, and 5 pilot student seats within 24 hours. Academies can also bundle student seats into course fees.</p>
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
                <div className="stat-val" style={{ margin: '10px 0 4px' }}>{annual ? p.annual : p.monthly}</div>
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
        <div className="glass-card">
          <h3 className="card-title" style={{ marginTop: 0 }}>Add-On Top-Ups (USD, Excl. Taxes)</h3>
          <div className="grid-3" style={{ marginTop: 14 }}>
            <div>
              <div className="stat-label">+10 Candidate Seats</div>
              <div style={{ fontSize: 20, fontWeight: 800, margin: '4px 0' }}>$59 <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-muted)' }}>excl. tax</span></div>
              <p className="card-desc">Instant seat expansion approved directly from Super Admin.</p>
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
