import { useEffect } from 'react';
import { Link } from 'react-router-dom';

export default function RoadmapMfe() {
  useEffect(() => {
    document.title = 'Roadmap — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Public Product Roadmap</span>
        <h1>Transparent milestones, <span>shipped every sprint</span></h1>
        <p>We prioritize capabilities that directly increase interview conversions, recruiter visibility, and placement velocity for partner organizations worldwide.</p>
      </section>

      <section className="section">
        <div className="grid-3">
          <div className="glass-card">
            <span className="pill pill-green">Shipped &amp; Live</span>
            <h3 className="card-title">Core Platform &amp; v1</h3>
            <ul className="check-list">
              <li>8 Industry Talent Market hubs (Rust API)</li>
              <li>3,000+ Direct ATS &amp; Enterprise career boards</li>
              <li>Global &amp; regional multi-portal apply queues</li>
              <li>AI ATS CV Studio &amp; Missing Skill Radar</li>
              <li>Enterprise Role-Based Feature &amp; Plan Controls</li>
              <li>JobScout MCP Server &amp; Tool-Calling AI Agent</li>
              <li>Batches &amp; Outcomes, Offers &amp; Fees, Billing</li>
              <li>Paginated Application Logs &amp; Audit Trail</li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-orange">In Progress &mdash; Q1</span>
            <h3 className="card-title">Enterprise &amp; Automation Depth</h3>
            <ul className="check-list">
              <li>Phenom People &amp; Workday enterprise connectors</li>
              <li>WhatsApp Business &amp; SMS candidate nudges</li>
              <li>Automated recruiter follow-up sequences</li>
              <li>Organization placement analytics PDF reports</li>
              <li>Automated USD billing &amp; invoice portal</li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-blue">Planned &mdash; Q2–Q3</span>
            <h3 className="card-title">Global &amp; Ecosystem Scale</h3>
            <ul className="check-list">
              <li>Dedicated regional market hubs across Americas, EMEA &amp; APAC</li>
              <li>Voice-based AI technical mock interviews</li>
              <li>Partner Webhook subscriptions for real-time job alerts</li>
              <li>Custom domain SSL auto-provisioning for White-Label</li>
              <li>iOS &amp; Android Candidate Companion App</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="glass-card" style={{ textAlign: 'center', padding: '34px 24px' }}>
          <h3 className="card-title" style={{ marginTop: 0 }}>Need a specific ATS board or workflow prioritized?</h3>
          <p className="card-desc" style={{ maxWidth: 560, margin: '0 auto 18px' }}>Enterprise partners directly influence our connector and integration roadmap.</p>
          <Link to="/enquiry?plan=roadmap" className="btn btn-primary">Submit Feature Request</Link>
        </div>
      </section>
    </>
  );
}
