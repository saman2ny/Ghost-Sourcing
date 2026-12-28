import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../../shared/Toast';

export default function DevelopersMfe() {
  const { notify } = useToast();
  const [output, setOutput] = useState('// Click "Run Live Request" to inspect the live JSON payload from /api/markets/summary');
  const [running, setRunning] = useState(false);

  const [agentPrompt, setAgentPrompt] = useState('Give me a summary of live JobScout markets and top 3 hiring hubs.');
  const [agentOutput, setAgentOutput] = useState('// Ask the JobScout AI Agent a question to see live MCP tool-calling in action.');
  const [agentBusy, setAgentBusy] = useState(false);

  useEffect(() => {
    document.title = 'API, MCP & AI Agents — JobScout Platform';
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
      notify(res.ok ? 'success' : 'error', 'GET /api/markets/summary', `HTTP ${res.status} in ${ms} ms`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reach API';
      setOutput(`// Error: ${msg}`);
      notify('error', 'API Request Failed', msg);
    } finally {
      setRunning(false);
    }
  }

  async function runAgent(e: FormEvent) {
    e.preventDefault();
    const prompt = agentPrompt.trim();
    if (prompt.length < 3) {
      notify('error', 'Enter a question', 'Prompt must be at least 3 characters.');
      return;
    }
    setAgentBusy(true);
    setAgentOutput('// Running JobScout Tool-Calling AI Agent...');
    try {
      const res = await fetch('/api/agent/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const tools = Array.isArray(data.toolCallsUsed) && data.toolCallsUsed.length ? data.toolCallsUsed.join(', ') : 'none';
      setAgentOutput(`// Tools invoked: ${tools} (${data.latencyMs || 0} ms)\n\n${data.answer}`);
      notify('success', 'AI Agent Responded', `Tools used: ${tools}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent request failed';
      setAgentOutput(`// Error: ${msg}`);
      notify('error', 'AI Agent Error', msg);
    } finally {
      setAgentBusy(false);
    }
  }

  return (
    <>
      <section className="hero">
        <span className="eyebrow">REST API &middot; MCP Server &middot; Tool-Calling AI Agents</span>
        <h1>Build on JobScout's <span>API &amp; MCP platform</span></h1>
        <p>Connect Claude, ChatGPT, Cursor, Antigravity, or custom enterprise agents directly to JobScout's live global talent markets via REST or Model Context Protocol (MCP).</p>
        <div className="hero-actions">
          <a href="#mcp" className="btn btn-primary">Connect MCP Server</a>
          <a href="#playground" className="btn">Try Live Playgrounds</a>
          <Link to="/enquiry?plan=api" className="btn">Request API Key</Link>
        </div>
      </section>

      <section className="section" id="mcp">
        <div className="sec-head">
          <div>
            <span className="pill pill-orange">Model Context Protocol</span>
            <h2 style={{ marginTop: 6 }}>JobScout MCP Server</h2>
            <p>Streamable HTTP MCP endpoint exposing 5 live placement tools for external AI assistants and enterprise copilots.</p>
          </div>
        </div>
        <div className="grid-2">
          <div className="glass-card">
            <div><span className="method m-post">MCP</span><code>POST /mcp</code> <span className="pill pill-orange" style={{ marginLeft: 6 }}>PAID · METERED</span></div>
            <h3 className="card-title">Client Configuration (Claude / Cursor / Antigravity)</h3>
            <p className="card-desc">Add JobScout as a remote Streamable HTTP MCP server using your paid Bearer token (included in Growth Academy &amp; Hiring Pro, or $29 / 10,000 MCP credits):</p>
            <pre className="code-box" style={{ marginTop: 12 }}>{`{
  "mcpServers": {
    "jobscout": {
      "url": "https://api.jobscout.app/mcp",
      "headers": {
        "Authorization": "Bearer js_mcp_live_YOUR_KEY"
      }
    }
  }
}`}</pre>
          </div>

          <div className="glass-card">
            <span className="pill pill-blue">5 Metered Tools · HTTP 402 Guard</span>
            <h3 className="card-title">Available MCP &amp; Credit Metering</h3>
            <ul className="check-list" style={{ marginBottom: 0 }}>
              <li><code>get_market_summary</code> (<strong>1 credit</strong>) — Live global totals &amp; 8 industry hubs</li>
              <li><code>list_hiring_companies</code> (<strong>1 credit</strong>) — Active hiring companies &amp; open counts</li>
              <li><code>search_talent_markets</code> (<strong>2 credits</strong>) — Filter by role, country, remote &amp; salary</li>
              <li><code>match_candidate_skills</code> (<strong>5 credits</strong>) — Score skills &amp; surface missing market skills</li>
              <li><code>get_placement_insights</code> (<strong>5 credits</strong>) — Tenant hiring velocity &amp; hub overview</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="sec-head">
          <div>
            <h2>Core REST &amp; Agent Endpoints</h2>
            <p>Clean UTF-8 JSON with server-side pagination, sub-50ms Rust reads, and authenticated ingestion.</p>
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
            <div><span className="method m-post">POST</span><code>/api/agent/ask</code></div>
            <h3 className="card-title">Tool-Calling AI Placement Agent</h3>
            <p className="card-desc">Send a natural-language placement query; JobScout's AI Agent autonomously calls live MCP tools and returns a structured answer.</p>
            <pre className="code-box" style={{ marginTop: 12 }}>{`curl -X POST https://api.jobscout.app/api/agent/ask \\
  -H "Content-Type: application/json" \\
  -d '{"prompt":"Top 5 remote Rust & React roles posted in last 7 days"}'`}</pre>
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
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="glass-card">
            <div className="sec-head" style={{ marginBottom: 14 }}>
              <div>
                <span className="pill pill-green">Live AI Agent</span>
                <h2 style={{ fontSize: 22, marginTop: 6 }}>Ask JobScout AI Agent</h2>
              </div>
            </div>
            <form className="form-stack" onSubmit={runAgent} style={{ marginBottom: 14 }}>
              <label className="field">Natural-Language Query
                <input
                  type="text"
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  placeholder="Ask about live global roles, hiring companies, or skill gaps..."
                />
              </label>
              <div>
                <button type="submit" className="btn btn-primary" disabled={agentBusy}>
                  {agentBusy ? 'Agent Thinking...' : 'Ask AI Agent'}
                </button>
              </div>
            </form>
            <pre className="code-box" style={{ whiteSpace: 'pre-wrap' }}>{agentOutput}</pre>
          </div>

          <div className="glass-card">
            <div className="sec-head" style={{ marginBottom: 14 }}>
              <div>
                <span className="pill pill-blue">Live REST Sandbox</span>
                <h2 style={{ fontSize: 22, marginTop: 6 }}>REST API Playground</h2>
              </div>
              <button type="button" className="btn btn-dark" disabled={running} onClick={runPlayground}>
                {running ? 'Running...' : 'Run Live Request'}
              </button>
            </div>
            <pre className="code-box" style={{ maxHeight: 320 }}>{output}</pre>
          </div>
        </div>
      </section>
    </>
  );
}
