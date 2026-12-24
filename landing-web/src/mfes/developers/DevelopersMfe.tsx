import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../../shared/Toast';

export default function DevelopersMfe() {
  const { notify } = useToast();
  const [output, setOutput] = useState('// Click "Run Live Request" to inspect the live JSON payload from /api/markets/summary');
  const [running, setRunning] = useState(false);

  useEffect(() => {
    document.title = 'API & Developers — JobScout Platform';
  }, []);

  async function runPlayground() {
    setRunning(true);
    setOutput('Fetching GET /api/markets/summary ...');
    const t0 = performance.now();
    try {
      const res = await fetch('/api/markets/summary');
      const ms = Math.round(performance.now() - t0);
      const json = await res.json();
      setOutput(`// HTTP ${res.status} (${ms} ms)\n` + JSON.stringify(json, null, 2));
      notify(res.ok ? 'success' : 'error', `GET /api/markets/summary`, `HTTP ${res.status} in ${ms} ms`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach API';
      setOutput(`// Error: ${msg}`);
      notify('error', 'API Request Failed', msg);
    } finally {
      setRunning(false);
    }
  }

  return (
    <>
      <section className="hero">
        <span className="eyebrow">REST API &amp; Partner Webhooks</span>
        <h1>Build on JobScout's <span>live talent markets API</span></h1>
        <p>Low-latency Rust-powered endpoints for querying deduplicated global roles, company hiring counts, and feeding custom enterprise job boards into your tenant.</p>
        <div className="hero-actions">
          <a href="#playground" className="btn btn-primary">Try Live Playground</a>
          <Link to="/enquiry?plan=api" className="btn">Request API Key</Link>
        </div>
      </section>

      <section className="section">
        <div className="sec-head">
          <div>
            <h2>Core REST Endpoints</h2>
            <p>All responses return clean UTF-8 JSON with server-side pagination and ISO-8601 timestamps.</p>
          </div>
        </div>
        <div className="grid-2">
          <div className="glass-card">
            <div><span className="method m-get">GET</span><code>/api/markets/summary</code></div>
            <h3 className="card-title">Market Totals &amp; Industry Hubs</h3>
            <p className="card-desc">Returns total indexed jobs, fresh openings (&le;35 days), companies covered, and per-hub breakdowns.</p>
            <pre className="code-box" style={{ marginTop: 12 }}>curl -s https://api.jobscout.app/api/markets/summary</pre>
          </div>

          <div className="glass-card">
            <div><span className="method m-get">GET</span><code>/api/markets/jobs</code></div>
            <h3 className="card-title">Filtered, Paginated Job Search</h3>
            <p className="card-desc">Filter by <code>hub</code>, <code>q</code>, <code>country</code>, <code>city</code>, <code>postedDays</code>, <code>remote</code>, <code>hasSalary</code>, <code>page</code>, and <code>limit</code>.</p>
            <pre className="code-box" style={{ marginTop: 12 }}>{`curl -s "https://api.jobscout.app/api/markets/jobs?remote=true&postedDays=7&limit=20"`}</pre>
          </div>

          <div className="glass-card">
            <div><span className="method m-get">GET</span><code>/api/markets/companies</code></div>
            <h3 className="card-title">Active Hiring Companies</h3>
            <p className="card-desc">Returns distinct hiring companies, active open role counts, and direct ATS source distribution.</p>
            <pre className="code-box" style={{ marginTop: 12 }}>{`curl -s "https://api.jobscout.app/api/markets/companies?limit=50"`}</pre>
          </div>

          <div className="glass-card" id="webhooks">
            <div><span className="method m-post">POST</span><code>/api/jobs/ingest</code></div>
            <h3 className="card-title">Authenticated Chunked Job Ingest</h3>
            <p className="card-desc">Push verified enterprise requisitions in 50-row batches with automatic multi-city deduplication and department classification.</p>
            <pre className="code-box" style={{ marginTop: 12 }}>{`curl -X POST https://api.jobscout.app/api/jobs/ingest \\
  -H "x-ingest-secret: YOUR_PARTNER_SECRET" \\
  -H "Content-Type: application/json" \\
  -d '{"jobs":[{"title":"Senior Staff Engineer","company":"Acme Corp","location":"Remote — Worldwide"}]}'`}</pre>
          </div>
        </div>
      </section>

      <section className="section" id="playground">
        <div className="glass-card">
          <div className="sec-head" style={{ marginBottom: 14 }}>
            <div>
              <span className="pill pill-green">Live Sandbox</span>
              <h2 style={{ marginTop: 6 }}>Interactive API Playground</h2>
              <p>Execute a live <code>GET /api/markets/summary</code> call directly against this JobScout instance.</p>
            </div>
            <button type="button" className="btn btn-primary" disabled={running} onClick={runPlayground}>
              {running ? 'Running...' : 'Run Live Request'}
            </button>
          </div>
          <pre className="code-box">{output}</pre>
        </div>
      </section>
    </>
  );
}
