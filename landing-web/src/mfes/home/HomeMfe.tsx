import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CONSOLE_URL, fetchMarketSummary, type MarketSummary } from '../../shared/api';

const TRACKS = [
  { label: 'Software & Full Stack Engineering', q: 'Software' },
  { label: 'AI, GenAI & Forward Deployed (FDE)', q: 'AI' },
  { label: 'Cloud, DevOps & Platform', q: 'Cloud' },
  { label: 'Data Engineering & Analytics', q: 'Data' },
  { label: 'Cybersecurity & Enterprise IT', q: 'Security' },
  { label: 'Product & Technical Management', q: 'Product' },
  { label: 'Banking, FinTech & Finance', q: 'Finance' },
  { label: 'HR, Talent & Operations', q: 'HR' },
];
const REGIONS = [
  { label: 'Worldwide (All Markets)', param: '', val: '' },
  { label: 'India (All Hubs)', param: 'country', val: 'India' },
  { label: 'United States', param: 'country', val: 'United States' },
  { label: 'Bengaluru', param: 'city', val: 'Bengaluru' },
  { label: 'Chennai', param: 'city', val: 'Chennai' },
  { label: 'Hyderabad', param: 'city', val: 'Hyderabad' },
  { label: 'London', param: 'city', val: 'London' },
  { label: 'New York', param: 'city', val: 'New York' },
  { label: 'Singapore', param: 'city', val: 'Singapore' },
  { label: 'Dubai', param: 'city', val: 'Dubai' },
];

export default function HomeMfe() {
  const [summary, setSummary] = useState<MarketSummary | null>(null);
  const [trackIdx, setTrackIdx] = useState(0);
  const [regionIdx, setRegionIdx] = useState(0);
  const [demand, setDemand] = useState<{ total: number; globalTotal: number; companies: string[]; loading: boolean }>({
    total: 0,
    globalTotal: 0,
    companies: [],
    loading: true,
  });

  useEffect(() => {
    document.title = 'JobScout — Global Talent Markets & Placement Operating System';
    fetchMarketSummary().then(setSummary);
  }, []);

  const activeTrack = TRACKS[trackIdx] || TRACKS[0];
  const activeRegion = REGIONS[regionIdx] || REGIONS[0];

  useEffect(() => {
    let active = true;
    setDemand((d) => ({ ...d, loading: true }));
    const qs = new URLSearchParams({ q: activeTrack.q, limit: '12' });
    if (activeRegion.param && activeRegion.val) qs.set(activeRegion.param, activeRegion.val);
    const globalQs = new URLSearchParams({ q: activeTrack.q, limit: '1' });

    Promise.all([
      fetch(`/api/markets/jobs?${qs.toString()}`).then((r) => (r.ok ? r.json() : null)),
      activeRegion.param
        ? fetch(`/api/markets/jobs?${globalQs.toString()}`).then((r) => (r.ok ? r.json() : null))
        : Promise.resolve(null),
    ])
      .then(([d, g]) => {
        if (!active || !d) return;
        const comps = Array.from(
          new Set((d.rows || []).map((x: { company?: string }) => x.company).filter(Boolean))
        ).slice(0, 6) as string[];
        const total = Number(d.total || 0);
        setDemand({
          total,
          globalTotal: g ? Number(g.total || total) : total,
          companies: comps,
          loading: false,
        });
      })
      .catch(() => {
        if (active) setDemand({ total: 0, globalTotal: 0, companies: [], loading: false });
      });
    return () => {
      active = false;
    };
  }, [activeTrack.q, activeRegion.param, activeRegion.val]);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">
          <span className="live-dot" /> Live Global Placement Operating System
        </span>
        <h1>
          Place candidates faster across <span>live enterprise &amp; portal markets</span>
        </h1>
        <p>
          JobScout brings verified direct enterprise career boards, AI-tailored ATS resumes, guided multi-portal execution, and an open MCP Server &amp; AI Agent API into one worldwide workspace.
        </p>
        <div className="hero-actions">
          <Link to="/enquiry" className="btn btn-primary">Book a Live Demo</Link>
          <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" className="btn btn-dark">
            Launch Workspace Console
          </a>
          <Link to="/features" className="btn">Explore Platform</Link>
        </div>
      </section>

      <section className="stats-grid" aria-label="Live Platform Metrics">
        <div className="stat-card">
          <div className="stat-label">Live Active Roles</div>
          <div className="stat-val">{summary ? `${summary.totalJobs.toLocaleString()}+` : '27,000+'}</div>
          <div className="stat-sub">Deduplicated across 190+ countries</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Companies Tracked</div>
          <div className="stat-val">{summary ? `${summary.companiesCovered.toLocaleString()}+` : '3,000+'}</div>
          <div className="stat-sub">Direct ATS + Enterprise Portals</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Fresh Openings (&le;35d)</div>
          <div className="stat-val">{summary ? summary.freshJobs.toLocaleString() : '16,900+'}</div>
          <div className="stat-sub">Auto-synced every 2 hours</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Execution Channels</div>
          <div className="stat-val">Global ATS</div>
          <div className="stat-sub">Indeed, Workday, Greenhouse &amp; Regional</div>
        </div>
      </section>

      <section className="section">
        <div className="sec-head">
          <div>
            <h2>Three Purpose-Built Portals. One Unified Engine.</h2>
            <p>Strict role-based isolation gives platform owners, placement organizations, and individual job seekers the exact tools they need without clutter.</p>
          </div>
          <Link to="/features" className="btn">View All Features &rarr;</Link>
        </div>
        <div className="grid-3">
          <div className="glass-card">
            <span className="pill pill-orange">Super Admin</span>
            <h3 className="card-title">Platform Control Plane</h3>
            <p className="card-desc">Govern every tenant organization from one console with live feature-flag matrices, seat quotas, and AI token wallets.</p>
            <ul className="check-list">
              <li>Starter, Growth &amp; Enterprise plan toggles</li>
              <li>Approve seat top-ups &amp; token recharges</li>
              <li>Cross-organization candidate directory</li>
              <li>Global audit trail &amp; sync telemetry</li>
            </ul>
            <a href={`${CONSOLE_URL}/super-admin`} target="_blank" rel="noopener noreferrer" className="btn">
              Open Super Admin &rarr;
            </a>
          </div>

          <div className="glass-card">
            <span className="pill pill-blue">B2B Organization</span>
            <h3 className="card-title">Academy &amp; Staffing Console</h3>
            <p className="card-desc">Run cohort placements end-to-end — from ATS CV tailoring and mock prep to multi-portal apply queues and fee tracking.</p>
            <ul className="check-list">
              <li>Indeed Worldwide, Direct ATS &amp; regional queues</li>
              <li>Batch outcomes &amp; placement velocity</li>
              <li>Offers, compensation &amp; placement fee ledger</li>
              <li>White-label branding &amp; team roles</li>
            </ul>
            <a href={`${CONSOLE_URL}/candidates`} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
              Open Organization Console &rarr;
            </a>
          </div>

          <div className="glass-card">
            <span className="pill pill-green">B2C Individual</span>
            <h3 className="card-title">Candidate Self-Serve Portal</h3>
            <p className="card-desc">Empower job seekers to connect their accounts, tailor resumes per JD, and track every interview stage.</p>
            <ul className="check-list">
              <li>AI ATS CV Studio &amp; keyword radar</li>
              <li>AI Interview Prep &amp; feedback drills</li>
              <li>Real-time WhatsApp &amp; email alerts</li>
              <li>Zero browser-extension dependency</li>
            </ul>
            <a href={`${CONSOLE_URL}/candidate`} target="_blank" rel="noopener noreferrer" className="btn">
              Open Candidate Portal &rarr;
            </a>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="sec-head">
          <div>
            <h2>Live Industry Talent Markets</h2>
            <p>Server-paginated, deduplicated global hiring feeds refreshed every 2 hours across 8 high-demand industry verticals.</p>
          </div>
          <a href={`${CONSOLE_URL}/markets`} target="_blank" rel="noopener noreferrer" className="btn">
            Browse All Markets &rarr;
          </a>
        </div>
        <div className="grid-4">
          {(summary?.hubs || []).map((h) => (
            <a
              key={h.slug}
              href={`${CONSOLE_URL}/markets/${encodeURIComponent(h.slug)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-card"
              style={{ textDecoration: 'none', color: 'inherit', padding: 18 }}
            >
              <span className="pill pill-orange">{h.totalJobs.toLocaleString()} roles</span>
              <div className="card-title" style={{ fontSize: 15.5 }}>{h.label}</div>
              <div className="card-desc" style={{ fontSize: 12.5 }}>
                {h.freshJobs.toLocaleString()} fresh (&le;35d) &middot; Explore &rarr;
              </div>
            </a>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ padding: '32px 28px' }}>
          <div className="sec-head" style={{ marginBottom: 18 }}>
            <div>
              <span className="pill pill-green">For Coaching Centers, Academies &amp; Bootcamps</span>
              <h2 style={{ marginTop: 8 }}>Check Live Hiring Demand for Your Courses</h2>
              <p>Preview real active openings matching your syllabus — then start a <strong>7-Day Free Institute Pilot (5 seats)</strong> provisioned directly by Super Admin with your academy's branding.</p>
            </div>
            <Link to="/enquiry?interest=7-Day+Free+Institute+Pilot" className="btn btn-primary">
              Start 7-Day Free Pilot &rarr;
            </Link>
          </div>

          <div className="form-row-2" style={{ marginBottom: 18 }}>
            <label className="field">Modern Career / Course Track
              <select value={trackIdx} onChange={(e) => setTrackIdx(Number(e.target.value))}>
                {TRACKS.map((t, i) => <option key={t.label} value={i}>{t.label}</option>)}
              </select>
            </label>
            <label className="field">Target Region / Hub
              <select value={regionIdx} onChange={(e) => setRegionIdx(Number(e.target.value))}>
                {REGIONS.map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
              </select>
            </label>
          </div>

          <div className="grid-3">
            <div className="stat-card" style={{ padding: 16 }}>
              <div className="stat-label">Matching Live Roles</div>
              <div className="stat-val" style={{ fontSize: 28 }}>
                {demand.loading ? '...' : demand.total.toLocaleString()}
              </div>
              <div className="stat-sub">
                {activeRegion.label}
                {activeRegion.param ? ` · ${demand.globalTotal.toLocaleString()} worldwide` : ''}
              </div>
            </div>
            <div className="stat-card" style={{ padding: 16 }}>
              <div className="stat-label">Active Hiring Employers</div>
              <div className="card-desc" style={{ marginTop: 6, fontSize: 13 }}>
                {demand.loading
                  ? 'Checking live boards...'
                  : demand.companies.length
                    ? demand.companies.join(' · ')
                    : 'Global ATS & Portal feeds active'}
              </div>
            </div>
            <div className="stat-card" style={{ padding: 16 }}>
              <div className="stat-label">How Onboarding Works</div>
              <div className="card-desc" style={{ marginTop: 6, fontSize: 12.8 }}>
                <strong>1.</strong> Request Pilot &rarr; <strong>2.</strong> Super Admin activates your branded Organization Console &rarr; <strong>3.</strong> Place your first 5 students free.
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ textAlign: 'center', padding: '42px 28px' }}>
          <span className="pill pill-orange">Ready to Scale Placements?</span>
          <h2 style={{ fontSize: 'clamp(24px,3.2vw,36px)', fontWeight: 800, margin: '12px 0 10px', letterSpacing: '-0.025em' }}>
            Launch your branded JobScout workspace in 24 hours
          </h2>
          <p className="card-desc" style={{ maxWidth: 600, margin: '0 auto 22px' }}>
            Whether you place 25 students a quarter or manage 5,000+ active candidates across North America, Europe, MENA, and APAC, our team will configure your plan, seats, and portals on a live walkthrough.
          </p>
          <div className="hero-actions">
            <Link to="/enquiry" className="btn btn-primary">Schedule Enterprise Demo</Link>
            <Link to="/pricing" className="btn">Compare Plans</Link>
          </div>
        </div>
      </section>
    </>
  );
}
