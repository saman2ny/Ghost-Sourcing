import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CONSOLE_URL, fetchMarketSummary, type MarketSummary } from '../../shared/api';

const TRACKS = [
  { label: 'Software & Full Stack Engineering', q: 'Software' },
  { label: 'AI, GenAI & Forward Deployed (FDE)', q: 'AI' },
  { label: 'Cloud, DevOps & SRE', q: 'Cloud' },
  { label: 'Data Engineering & Analytics', q: 'Data' },
  { label: 'Cybersecurity & Enterprise IT', q: 'Security' },
  { label: 'QA & Test Automation', q: 'QA' },
];

const REGIONS = [
  { label: 'Worldwide (All Markets)', param: '', val: '' },
  { label: 'India (All Hubs)', param: 'country', val: 'India' },
  { label: 'United States', param: 'country', val: 'United States' },
  { label: 'Bengaluru', param: 'city', val: 'Bengaluru' },
  { label: 'Chennai', param: 'city', val: 'Chennai' },
  { label: 'Hyderabad', param: 'city', val: 'Hyderabad' },
  { label: 'London', param: 'city', val: 'London' },
  { label: 'Singapore', param: 'city', val: 'Singapore' },
];

const PERSONAS = [
  {
    idx: '01',
    label: 'Training Institute / Academy',
    file: 'institute.diff',
    before: '- Spreadsheets, unverified resumes, manual portal chasing, 0 visibility',
    after: '+ Seat-tracked batches, Strict L1 Domain Gate, 1-click Employer Shortlists',
    edge: ['Batch enrollment with global unique email & Argon2id logins', '150,000+ global city directory & ATS CV Studio (0-100 strict score)', '7-day free pilot with your academy white-label logo'],
    add: ['Share 1-click Verified Shortlist links with hiring managers', 'Track Naukri, Indeed & Shine queues (atomic 3/3 lifetime quota)', 'Prove real placement velocity with L1 Verified candidate badges'],
    cta: 'Open Organization Console →',
    href: `${CONSOLE_URL}/candidates`,
  },
  {
    idx: '02',
    label: 'Hiring Employer / Startup',
    file: 'employer.diff',
    before: '- 8%–15% agency fees, 6-month enterprise ATS setup, fake AI resumes',
    after: '+ 60-second free signup, L1 Domain Verified talent pool, 0% commission',
    edge: ['Corporate work-email auto-verification (disposable emails blocked)', 'Filter exclusively for L1 Verified candidates who passed >= 75/100', 'Post Direct Jobs & Hiring Drives in under 2 minutes'],
    add: ['1-click Interview Requests directly to institutes & candidates', 'Open zero-login Verified Shortlist links from partner academies', 'Transparent $0 Free Pilot & flat $79/mo Hiring Pro — zero lock-in'],
    cta: 'Start Free Employer Signup (60s) →',
    href: `${CONSOLE_URL}/employer`,
  },
  {
    idx: '03',
    label: 'Job Seeker (Direct B2C)',
    file: 'candidate.diff',
    before: '- Generic CVs rejected by ATS, blind applying, zero L1 proof',
    after: '+ Strict ATS CV Studio, proctored L1 Verified badge, 3-portal apply queues',
    edge: ['Live Industry Talent Markets across Greenhouse, Lever, Workday & RemoteOK', 'Strict ATS Readiness scoring with 1-click missing keyword fixes', 'Direct Naukri, Indeed & Shine onboarding with zero CV overwrite'],
    add: ['Pass Strict L1 Domain Screening to stand out in Employer Talent Pools', 'Receive direct Employer Interview Requests without cold outreach', 'Real-time seat & AI token usage tracker under one workspace'],
    cta: 'Open Candidate Portal →',
    href: `${CONSOLE_URL}/candidate`,
  },
];

const L1_TRACKS = [
  { key: 'devops', title: 'DevOps, Cloud & SRE', test: 'K8s Exit 137 OOMKilled, Linux lsof +L1, Terraform locking, Jenkins 502 rollback & IAM key leak incident.' },
  { key: 'frontend_react', title: 'Frontend (React & TypeScript)', test: 'React key state bugs, AbortController race conditions, HttpOnly vs localStorage XSS, 15K-row perf profiling.' },
  { key: 'backend_java_node', title: 'Backend (Java, Node & SQL)', test: 'PostgreSQL FOR UPDATE wallet race conditions, composite index leftmost-prefix, N+1 queries, multi-pod quota design.' },
  { key: 'data_ai_ml', title: 'Data, AI & ML Engineering', test: 'Imbalanced PR-AUC, StandardScaler leakage, Hybrid BM25+Vector RAG grounding, SQL window functions.' },
  { key: 'forward_deployed', title: 'Forward Deployed Engineer (FDE)', test: 'Multi-tenant config vs tenant forks, CORS preflight, 2M-row idempotent migrations, Fortune 500 silent data drop.' },
  { key: 'qa_automation', title: 'QA & Test Automation', test: 'Playwright deterministic locators, parallel DB state isolation, API contract testing, CI sharding & flake removal.' },
];

const FAQS = [
  {
    q: 'How is JobScout different from enterprise ATS tools like RippleHire or Workday?',
    a: 'Enterprise ATS tools take 3–6 months of IT setup, cost ₹15L–₹1Cr+/year, and only filter incoming applicants for one company. JobScout is a 2-sided Placement OS: institutes prepare and L1-verify talent, candidates apply across live ATS & portal markets, and employers sign up free in 60 seconds with zero IT integration.',
  },
  {
    q: 'Can weak or generic candidates cheat or pass the L1 Domain Screening?',
    a: 'No. Correct answers and rubrics never leave the server. Candidates must pass BOTH Section 1 (Hard Domain MCQs >= 30/50) AND Section 2 (Production Incident Scenarios >= 30/50) with >= 75/100 overall. Shallow answers fail with exact missed concepts, copy-paste is blocked, and 3+ tab switches automatically DISQUALIFY the attempt (0/100).',
  },
  {
    q: 'How do employers verify and start hiring without waiting for sales calls?',
    a: 'Click Employer Free Signup (60s). Corporate work emails are auto-verified immediately (disposable domains are blocked), giving instant access to the Verified Talent Pool, 1-click Interview Requests, and 2-minute Direct Job posting.',
  },
  {
    q: 'How does the 7-Day Free Institute Pilot work?',
    a: 'We provision your isolated Organization Console with 5 active candidate seats, white-label branding, ATS CV Studio, Strict L1 Screening, and 1-click Verified Shortlist Share Links — zero credit card required.',
  },
  {
    q: 'Does JobScout overwrite a candidate’s existing Naukri, Indeed, or Shine CV?',
    a: 'Never. Connect Existing Account mode signs in cleanly with OTP verification and zero CV overwrite, while enforcing an atomic 3-account lifetime quota per portal across both Institute and Candidate logins.',
  },
];

export default function HomeMfe() {
  const [summary, setSummary] = useState<MarketSummary | null>(null);
  const [trackIdx, setTrackIdx] = useState(0);
  const [regionIdx, setRegionIdx] = useState(0);
  const [personaIdx, setPersonaIdx] = useState(0);
  const [l1Idx, setL1Idx] = useState(0);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [demand, setDemand] = useState<{ total: number; companies: string[]; loading: boolean }>({
    total: 0,
    companies: [],
    loading: true,
  });

  useEffect(() => {
    document.title = 'JobScout — Global Placement OS & Strict L1 Domain Screening';
    fetchMarketSummary().then(setSummary);
  }, []);

  const activeTrack = TRACKS[trackIdx] || TRACKS[0];
  const activeRegion = REGIONS[regionIdx] || REGIONS[0];
  const activePersona = PERSONAS[personaIdx] || PERSONAS[0];
  const activeL1 = L1_TRACKS[l1Idx] || L1_TRACKS[0];

  useEffect(() => {
    let active = true;
    setDemand((d) => ({ ...d, loading: true }));
    const qs = new URLSearchParams({ q: activeTrack.q, limit: '12' });
    if (activeRegion.param && activeRegion.val) qs.set(activeRegion.param, activeRegion.val);

    fetch(`/api/markets/jobs?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        const comps = Array.from(
          new Set((d.rows || []).map((x: { company?: string }) => x.company).filter(Boolean))
        ).slice(0, 6) as string[];
        setDemand({ total: Number(d.total || 0), companies: comps, loading: false });
      })
      .catch(() => {
        if (active) setDemand({ total: 0, companies: [], loading: false });
      });
    return () => {
      active = false;
    };
  }, [activeTrack.q, activeRegion.param, activeRegion.val]);

  const marqueeItems = [
    '✦ Strict L1 Domain Screening (Real Fail Gate)',
    '✦ Proctored Tab-Switch & Paste Guard',
    '✦ 60-Second Zero-Setup Employer Console',
    '✦ 1-Click Verified Institute Shortlists',
    '✦ Live Greenhouse · Lever · Ashby · Workday · RemoteOK',
    '✦ Naukri · Indeed · Shine Atomic 3/3 Quota',
    '✦ Strict ATS CV Studio (0–100 Domain Rubric)',
    '✦ JobScout MCP Server & AI Agent API',
  ];

  return (
    <>
      {/* 1. ASYMMETRIC NEO-BRUTALIST HERO */}
      <section className="neo-hero">
        <div className="neo-hero-left">
          <div className="compound-pill">
            <span className="cp-lime">3 PORTALS &middot; 6 L1 TRACKS</span>
            <span className="cp-text">Global Placement Operating System</span>
          </div>

          <h1>
            Place &amp; hire talent verified by <span className="hl-lime"><span className="serif-it">real L1 checks.</span></span>
          </h1>

          <p className="neo-hero-sub">
            Resumes are easy to fake. JobScout proves readiness <span className="hl-lime">before the interview.</span>
          </p>
          <p className="neo-hero-desc">
            Uniting live worldwide ATS career boards, proctored Strict L1 Domain Screening where weak answers truly fail, AI ATS CV Studio, and a free 60-second Employer Console — zero enterprise bloat.
          </p>

          <div className="neo-hero-ctas">
            <Link to="/enquiry?interest=7-Day+Free+Institute+Pilot" className="btn btn-primary">
              Start 7-Day Free Pilot &rarr;
            </Link>
            <a href={`${CONSOLE_URL}/employer`} target="_blank" rel="noopener noreferrer" className="btn btn-lime">
              Employer Free Signup (60s) &rarr;
            </a>
            <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" className="btn">
              Launch Console
            </a>
          </div>
        </div>

        {/* UNIQUE INTERACTIVE TILTED LIVE TELEMETRY WINDOW */}
        <div className="term-card" aria-label="Live JobScout Market Telemetry">
          <div className="term-bar">
            <div className="term-dots">
              <span className="td-r" />
              <span className="td-y" />
              <span className="td-g" />
            </div>
            <span>live-demand.ts &mdash; real-time</span>
            <span style={{ color: 'var(--lime)' }}>200 OK</span>
          </div>
          <div className="term-body">
            <div>
              <div className="term-label">1. Pick a Role Track</div>
              <select className="term-select" value={trackIdx} onChange={(e) => setTrackIdx(Number(e.target.value))}>
                {TRACKS.map((t, i) => (
                  <option key={t.label} value={i}>{t.label}</option>
                ))}
              </select>
            </div>
            <div>
              <div className="term-label">2. Pick a Hiring Region</div>
              <select className="term-select" value={regionIdx} onChange={(e) => setRegionIdx(Number(e.target.value))}>
                {REGIONS.map((r, i) => (
                  <option key={r.label} value={i}>{r.label}</option>
                ))}
              </select>
            </div>
            <div className="term-output">
              <div className="term-label">Live Verified Openings Right Now</div>
              <div className="term-num">
                {demand.loading ? '…' : `${demand.total.toLocaleString()}+`}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>
                Direct ATS + Global Portals for <strong>{activeTrack.label}</strong>
              </div>
              {demand.companies.length > 0 && (
                <div className="term-chips">
                  {demand.companies.map((c) => (
                    <span key={c} className="term-chip">{c}</span>
                  ))}
                </div>
              )}
            </div>
            <span className="term-status">
              <span className="live-dot" style={{ background: 'var(--teal)' }} />
              Live telemetry &middot; synced every 2h
            </span>
          </div>
        </div>
      </section>

      {/* HERO METRICS STRIP */}
      <section className="stats-grid" aria-label="Live Platform Metrics">
        <div className="stat-card">
          <div className="stat-label">Live Active Roles</div>
          <div className="stat-val">{summary ? `${summary.totalJobs.toLocaleString()}+` : '27,000+'}</div>
          <div className="stat-sub">Direct ATS + Worldwide Portals</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Companies Tracked</div>
          <div className="stat-val">{summary ? `${summary.companiesCovered.toLocaleString()}+` : '3,000+'}</div>
          <div className="stat-sub">Greenhouse, Lever, Workday &amp; more</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Strict L1 Pass Gate</div>
          <div className="stat-val">75 / 100</div>
          <div className="stat-sub">Dual-section fail gate + proctoring</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Employer Setup Time</div>
          <div className="stat-val">60 sec</div>
          <div className="stat-sub">Zero IT setup &middot; $0 Free Pilot</div>
        </div>
      </section>

      {/* INFINITE MARQUEE TICKER */}
      <div className="marquee-band" aria-hidden="true">
        <div className="marquee-track">
          {[...marqueeItems, ...marqueeItems].map((item, idx) => (
            <span key={idx}>{item}</span>
          ))}
        </div>
      </div>

      {/* 2. DARK ANCHOR BAND — THE HIRING SHIFT */}
      <section className="band-full band-dark">
        <div className="container">
          <div className="eyebrow eyebrow-dash" style={{ color: 'var(--lime)' }}>THE HIRING SHIFT</div>
          <h2 className="sec-h2" style={{ color: '#fffdf8', maxWidth: 820, marginBottom: 14 }}>
            AI made resumes easy to fake. Real hiring needs <span className="serif-it on-dark">verified proof.</span>
          </h2>
          <p style={{ color: '#c4bfd0', maxWidth: 640, marginBottom: 32, fontSize: 15.5 }}>
            Legacy enterprise ATS platforms lock employers into 6-month IT projects while flooding recruiters with unverified PDFs. JobScout flips the funnel.
          </p>
          <div className="grid-3">
            <div className="tilt-card">
              <div className="stat-label">Strict L1 Domain Gate</div>
              <div className="stat-val" style={{ color: 'var(--violet)' }}>0% Fluff</div>
              <p className="card-desc" style={{ marginBottom: 8 }}>
                Candidates who give shallow or generic answers truly <strong>FAIL</strong>. Only real passers earn the L1 Verified badge.
              </p>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>&mdash; Proctored MCQ + Prod Incidents</div>
            </div>
            <div className="tilt-card">
              <div className="stat-label">Employer Cost vs Agencies</div>
              <div className="stat-val" style={{ color: 'var(--coral)' }}>$0 Fee</div>
              <p className="card-desc" style={{ marginBottom: 8 }}>
                Replace 8%–15% staffing commissions and ₹20L enterprise ATS contracts with instant self-serve hiring.
              </p>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>&mdash; 60-Second Corporate Domain Verify</div>
            </div>
            <div className="tilt-card">
              <div className="stat-label">2-Sided Placement Reach</div>
              <div className="stat-val" style={{ color: 'var(--teal)' }}>Internal + Ext</div>
              <p className="card-desc" style={{ marginBottom: 8 }}>
                Direct Employer jobs inside JobScout plus 27,000+ live external ATS &amp; portal openings in one workspace.
              </p>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>&mdash; Live Synced Every 2 Hours</div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. INTERACTIVE PERSONA GIT-DIFF MATCHER */}
      <section className="section">
        <div className="eyebrow eyebrow-dash">CHOOSE YOUR WORKSPACE</div>
        <h2 className="sec-h2" style={{ marginBottom: 24 }}>
          Every side of hiring gets an <span className="serif-it">unfair head start.</span>
        </h2>

        <div className="diff-layout">
          <div className="diff-rail">
            {PERSONAS.map((p, idx) => (
              <button
                key={p.idx}
                type="button"
                className={`diff-tab${personaIdx === idx ? ' active' : ''}`}
                onClick={() => setPersonaIdx(idx)}
              >
                <span className="dt-idx">{p.idx}</span>
                <span>{p.label}</span>
              </button>
            ))}
          </div>

          <div className="diff-card">
            <div className="term-bar">
              <div className="term-dots">
                <span className="td-r" />
                <span className="td-y" />
                <span className="td-g" />
              </div>
              <span>{activePersona.file}</span>
              <span className="pill pill-lime" style={{ padding: '2px 8px', fontSize: 10 }}>ROLE-ISOLATED</span>
            </div>
            <div className="diff-lines">
              <div className="diff-rem">{activePersona.before}</div>
              <div className="diff-add">{activePersona.after}</div>
            </div>
            <div className="diff-cols">
              <div>
                <div className="term-label" style={{ marginBottom: 8 }}>YOUR BUILT-IN EDGE</div>
                <ul className="check-list" style={{ margin: 0 }}>
                  {activePersona.edge.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
              <div>
                <div className="term-label" style={{ marginBottom: 8 }}>WHAT YOU UNLOCK</div>
                <ul className="check-list" style={{ margin: 0 }}>
                  {activePersona.add.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </div>
            </div>
            <div style={{ padding: '0 20px 20px', display: 'flex', justifyContent: 'flex-end' }}>
              <a href={activePersona.href} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                {activePersona.cta}
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 4. 3 CUSTOMER PORTALS */}
      <section className="band-full band-sand">
        <div className="container">
          <div className="eyebrow eyebrow-dash">THREE CUSTOMER PORTALS</div>
          <h2 className="sec-h2" style={{ marginBottom: 26 }}>
            Three purpose-built consoles. <span className="serif-it">One engine.</span>
          </h2>

          <div className="grid-3">
            <div className="rpg-card">
              <div className="rpg-head">
                <span className="pill pill-lime" style={{ marginBottom: 8 }}>PORTAL 01</span>
                <h3 style={{ fontSize: 18 }}>Organization Console</h3>
              </div>
              <div className="rpg-body">
                <div className="stat-bar-row"><span>Batch &amp; Seat Control</span><div className="stat-track"><div className="stat-fill" style={{ width: '96%', background: 'var(--violet)' }} /></div></div>
                <div className="stat-bar-row"><span>Shortlist Sharing</span><div className="stat-track"><div className="stat-fill" style={{ width: '92%', background: 'var(--violet)' }} /></div></div>
                <p className="card-desc" style={{ margin: '6px 0 0' }}>Enroll cohorts, build ATS CVs, run L1 screening, and share verified shortlists in 1 click.</p>
                <a href={`${CONSOLE_URL}/candidates`} target="_blank" rel="noopener noreferrer" className="btn" style={{ marginTop: 'auto' }}>Open Org Console &rarr;</a>
              </div>
            </div>

            <div className="rpg-card">
              <div className="rpg-head">
                <span className="pill pill-green" style={{ marginBottom: 8 }}>PORTAL 02</span>
                <h3 style={{ fontSize: 18 }}>Employer Console</h3>
              </div>
              <div className="rpg-body">
                <div className="stat-bar-row"><span>L1 Verified Filtering</span><div className="stat-track"><div className="stat-fill" style={{ width: '100%', background: 'var(--teal)' }} /></div></div>
                <div className="stat-bar-row"><span>Zero-Setup Speed</span><div className="stat-track"><div className="stat-fill" style={{ width: '98%', background: 'var(--teal)' }} /></div></div>
                <p className="card-desc" style={{ margin: '6px 0 0' }}>Sign up free in 60s, post Direct Jobs, and invite L1-verified candidates to interviews.</p>
                <a href={`${CONSOLE_URL}/employer`} target="_blank" rel="noopener noreferrer" className="btn btn-lime" style={{ marginTop: 'auto' }}>Free Employer Login &rarr;</a>
              </div>
            </div>

            <div className="rpg-card">
              <div className="rpg-head">
                <span className="pill pill-orange" style={{ marginBottom: 8 }}>PORTAL 03</span>
                <h3 style={{ fontSize: 18 }}>Candidate Portal</h3>
              </div>
              <div className="rpg-body">
                <div className="stat-bar-row"><span>ATS CV Readiness</span><div className="stat-track"><div className="stat-fill" style={{ width: '94%', background: 'var(--coral)' }} /></div></div>
                <div className="stat-bar-row"><span>Multi-Portal Reach</span><div className="stat-track"><div className="stat-fill" style={{ width: '90%', background: 'var(--coral)' }} /></div></div>
                <p className="card-desc" style={{ margin: '6px 0 0' }}>Master CV Studio, L1 Domain Screening, Industry Talent Markets, and Naukri/Indeed/Shine queues.</p>
                <a href={`${CONSOLE_URL}/candidate`} target="_blank" rel="noopener noreferrer" className="btn" style={{ marginTop: 'auto' }}>Open Candidate &rarr;</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. UNIQUE DIFFERENTIATOR — STRICT L1 DOMAIN SCREENING */}
      <section className="section">
        <div className="eyebrow eyebrow-dash">STRICT L1 DOMAIN SCREENING</div>
        <h2 className="sec-h2" style={{ marginBottom: 12 }}>
          No rubber-stamping. Weak answers <span className="serif-it">truly fail.</span>
        </h2>
        <p style={{ color: 'var(--ink-soft)', maxWidth: 680, marginBottom: 24, fontSize: 15 }}>
          Every candidate is tested on real production incidents and hard domain debugging. 3+ tab switches disqualify the attempt (0/100), copy-paste is blocked, and only 75/100+ dual-section passers earn the <strong>L1 Verified</strong> badge.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          {L1_TRACKS.map((t, i) => (
            <button
              key={t.key}
              type="button"
              className={`btn${l1Idx === i ? ' btn-primary' : ''}`}
              style={{ padding: '8px 14px', fontSize: 12.5 }}
              onClick={() => setL1Idx(i)}
            >
              {t.title}
            </button>
          ))}
        </div>

        <div className="glass-card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 18 }}>
          <div style={{ maxWidth: 740 }}>
            <span className="pill pill-orange">PROCTORED &middot; 15 MIN &middot; PASS &ge; 75/100</span>
            <h3 className="card-title">{activeL1.title} — L1 Strict Gate</h3>
            <p className="card-desc" style={{ marginBottom: 0 }}>{activeL1.test}</p>
          </div>
          <a href={`${CONSOLE_URL}/l1-screening`} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
            Try L1 Screening &rarr;
          </a>
        </div>
      </section>

      {/* 6. PERFORATED BOARDING PASS PILOT CARD */}
      <section className="band-full band-sand">
        <div className="container">
          <div className="boarding-pass">
            <div className="bp-main">
              <div className="eyebrow eyebrow-dash">BOARDING PASS &middot; ZERO LOCK-IN</div>
              <h2 style={{ fontSize: 'clamp(26px, 3vw, 38px)', fontWeight: 800, letterSpacing: '-0.03em', marginBottom: 10 }}>
                FROM: Manual hiring chaos &rarr; TO: <span className="serif-it">Verified placements.</span>
              </h2>
              <p className="card-desc">
                Start with a <strong>7-Day Free Institute Pilot (5 seats)</strong> or a <strong>$0 Forever Free Employer Pilot</strong>. Transparent USD pricing — no agency commissions, no opaque enterprise contracts.
              </p>
              <ul className="check-list" style={{ marginBottom: 0 }}>
                <li>Live Worldwide ATS Career Boards + Naukri / Indeed / Shine queues</li>
                <li>Proctored Strict L1 Domain Screening across 6 engineering tracks</li>
                <li>Self-serve Employer Console with 1-click Interview Requests &amp; Shortlists</li>
                <li>Full PostgreSQL 16 + Argon2id + TOTP 2FA security out of the box</li>
              </ul>
            </div>
            <div className="bp-stub">
              <div>
                <span className="pill pill-lime">TRANSPARENT PRICING</span>
                <div style={{ marginTop: 14 }}>
                  <div className="stat-label">Employer Pilot</div>
                  <div className="stat-val" style={{ color: 'var(--teal)' }}>$0 <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-muted)' }}>/ forever</span></div>
                </div>
                <div style={{ marginTop: 10 }}>
                  <div className="stat-label">Institute Plans From</div>
                  <div className="stat-val" style={{ color: 'var(--violet)' }}>$79 <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-muted)' }}>/ mo (annual)</span></div>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Link to="/pricing" className="btn btn-primary" style={{ width: '100%' }}>
                  View Full Pricing &rarr;
                </Link>
                <Link to="/enquiry?interest=7-Day+Free+Institute+Pilot" className="btn" style={{ width: '100%' }}>
                  Request 7-Day Pilot
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7. FAQ — STRAIGHT ANSWERS */}
      <section className="section">
        <div className="faq-layout">
          <div>
            <div className="eyebrow eyebrow-dash">FAQ</div>
            <h2 className="sec-h2">
              Straight <span className="serif-it">answers.</span>
            </h2>
            <p className="card-desc" style={{ marginTop: 8 }}>
              Everything founders, institute directors, and hiring managers ask before switching to JobScout.
            </p>
            <div className="glass-card" style={{ marginTop: 18, boxShadow: '5px 5px 0 var(--violet)' }}>
              <div className="term-label">NEED A LIVE WALKTHROUGH?</div>
              <p className="card-desc" style={{ margin: '6px 0 12px' }}>
                See Organization, Employer, and Candidate portals, Strict L1 Screening, and Employer Shortlists running live on your cohort.
              </p>
              <Link to="/enquiry?interest=Book+Live+Demo" className="btn btn-primary">
                Book a 15-Min Demo &rarr;
              </Link>
            </div>
          </div>

          <div>
            {FAQS.map((f, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={f.q} className="faq-item">
                  <button
                    type="button"
                    className="faq-q"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                  >
                    <span>{f.q}</span>
                    <span className="faq-plus">{isOpen ? '−' : '+'}</span>
                  </button>
                  {isOpen && <p className="faq-a">{f.a}</p>}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. FINAL FULL-BLEED ELECTRIC VIOLET CTA BAND */}
      <section className="band-full band-violet">
        <div className="container" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 24 }}>
          <div style={{ maxWidth: 680 }}>
            <div className="eyebrow" style={{ color: 'var(--lime)' }}>GET STARTED IN 60 SECONDS</div>
            <h2 className="sec-h2" style={{ color: '#fffdf8', marginBottom: 12 }}>
              Your placement engine starts with <span className="serif-it on-dark">one click.</span>
            </h2>
            <p style={{ color: '#ebe7ff', fontSize: 15.5 }}>
              Launch your 7-Day Free Institute Pilot, sign up free as a Verified Employer, or explore live worldwide talent markets right now.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <a href={`${CONSOLE_URL}/employer`} target="_blank" rel="noopener noreferrer" className="btn btn-lime">
              Employer Free Signup (60s) &rarr;
            </a>
            <Link to="/enquiry" className="btn" style={{ background: 'var(--ink)', color: '#fffdf8' }}>
              Book Live Demo &rarr;
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
