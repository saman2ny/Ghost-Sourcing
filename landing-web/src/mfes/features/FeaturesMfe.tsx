import { useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function FeaturesMfe() {
  useEffect(() => {
    document.title = 'Features — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Platform Capabilities</span>
        <h1>Built to close every gap in <span>modern placement operations</span></h1>
        <p>From real-time job discovery across 3,000+ global company career boards to compliant multi-portal execution and revenue tracking — every workflow lives inside JobScout.</p>
      </section>

      <section className="section">
        <div className="grid-2">
          <div className="glass-card">
            <span className="pill pill-orange">Discovery Engine</span>
            <h3 className="card-title">Industry Talent Markets</h3>
            <p className="card-desc">Sub-second server-paginated explorer indexing direct Greenhouse, Lever, Ashby, Workday, Oracle HCM, SmartRecruiters, and Phenom People enterprise portals.</p>
            <ul className="check-list">
              <li>8 curated industry hubs with freshness badges (&le;24h / &le;3d / &le;7d)</li>
              <li>Multi-city deduplication &amp; normalized global salary bands</li>
              <li>Hide stale roles, filter by Remote, Skills, Seniority &amp; Country</li>
              <li>1-click CSV export, saved hiring signals &amp; shareable views</li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-blue">Execution Channels</span>
            <h3 className="card-title">Global &amp; Regional Multi-Portal Apply Queues</h3>
            <p className="card-desc">Dedicated onboarding and guided apply queues across Indeed Worldwide, direct enterprise ATS boards, and regional APAC portals with daily safety caps and audit logs.</p>
            <ul className="check-list">
              <li>Indeed Worldwide 3-step verified onboarding &amp; dedicated queue</li>
              <li>Direct enterprise ATS matching (Workday, Oracle HCM, Greenhouse, Lever, Ashby)</li>
              <li>Regional APAC connectors (Naukri &amp; Shine) for global hiring hubs</li>
              <li>Paginated application logs across every candidate and channel</li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-green">AI Intelligence</span>
            <h3 className="card-title">ATS CV Studio &amp; AI Interview Prep</h3>
            <p className="card-desc">Turn generic resumes into high-scoring, JD-aligned CVs and prepare candidates with role-specific mock questions before interviews.</p>
            <ul className="check-list">
              <li>Instant ATS keyword gap analysis &amp; Missing Skill Radar</li>
              <li>Role-tailored bullet rewrites powered by tracked AI token wallets</li>
              <li>Built-in Tool-Calling AI Placement Agent &amp; JobScout MCP Server</li>
              <li>Structured technical &amp; HR mock interview question banks</li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-orange">Governance &amp; B2B</span>
            <h3 className="card-title">Enterprise Feature Controls &amp; Business Modules</h3>
            <p className="card-desc">Turn modules on or off per organization in real time — monetization, compliance, and white-label control out of the box.</p>
            <ul className="check-list">
              <li>Batches &amp; Outcomes cohort placement tracker</li>
              <li>Offers &amp; Placement Fees ledger with payout status</li>
              <li>Billing, Candidate Seats &amp; AI Token Credit request workflow</li>
              <li>Team Permissions, Candidate Alerts &amp; White-Label branding</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <h3 className="card-title" style={{ marginTop: 0 }}>Want to see how JobScout fits your placement workflow?</h3>
            <p className="card-desc">Book a 20-minute walkthrough tailored to your organization or staffing volume.</p>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Link to="/enquiry" className="btn btn-primary">Book a Live Demo</Link>
            <Link to="/pricing" className="btn">See Pricing</Link>
          </div>
        </div>
      </section>
    </>
  );
}
