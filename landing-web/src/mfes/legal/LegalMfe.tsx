import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { CONSOLE_URL } from '../../shared/api';

export function TermsMfe() {
  useEffect(() => {
    document.title = 'Terms & Conditions — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Legal &amp; Compliance &middot; Last Updated December 2026</span>
        <h1>Terms &amp; <span>Conditions</span></h1>
        <p>These Terms &amp; Conditions govern your access to and use of the JobScout website, Industry Talent Markets, APIs, and multi-tenant workspace consoles.</p>
      </section>
      <section className="section">
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 920, margin: '0 auto' }}>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>1. Acceptance of Terms</h2><p className="card-desc">By accessing JobScout as an Organization Admin, Hiring Employer, Staffing Partner, or Individual Candidate, you agree to these Terms &amp; Conditions and our <Link to="/privacy" style={{ color: 'var(--accent)', fontWeight: 600 }}>Privacy Policy</Link>.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>2. Account Roles &amp; Tenant Isolation</h2><p className="card-desc">JobScout operates as a multi-tenant platform with strict role-based separation across Organization Console, Employer Hiring Console, and Candidate Portal accounts.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>3. Third-Party Job Portals &amp; Acceptable Use</h2><p className="card-desc">Users must provide truthful candidate data and respect daily rate limits and portal verification flows. JobScout does not circumvent CAPTCHAs, anti-bot gates, or unauthorized access controls.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>4. Subscriptions, Candidate Seats &amp; AI Token Wallets</h2><p className="card-desc">Paid plans are billed monthly or annually in USD (excluding GST, VAT, or applicable taxes). Seat top-ups and AI token recharges are provisioned upon approval and are non-refundable once consumed.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>5. Data Ownership &amp; API Fair Use</h2><p className="card-desc">Organizations and candidates retain full ownership of uploaded resumes and placement records. Partner API keys are subject to fair-use rate limits.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>6. Governing Law &amp; Contact</h2><p className="card-desc">These Terms are governed by applicable international commercial law, with disputes resolved via binding arbitration. Contact <Link to="/enquiry" style={{ color: 'var(--accent)', fontWeight: 600 }}>legal@jobscout.app</Link>.</p></div>
        </div>
      </section>
    </>
  );
}

export function PrivacyMfe() {
  useEffect(() => {
    document.title = 'Privacy Policy — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Data Protection &middot; Last Updated December 2026</span>
        <h1>Privacy <span>Policy</span></h1>
        <p>How JobScout collects, protects, and processes candidate, organization, and enquiry data worldwide.</p>
      </section>
      <section className="section">
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', gap: 22, maxWidth: 920, margin: '0 auto' }}>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>1. Information We Collect</h2><p className="card-desc">Account details, candidate placement profiles, and public enquiry or career submissions voluntarily provided through our forms.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>2. How We Use Information</h2><p className="card-desc">Strictly to match candidates to live Industry Talent Market roles, generate ATS-optimized CVs, maintain placement audit logs, and fulfill demo or support requests. We never sell personal data.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>3. Security &amp; Tenant Isolation</h2><p className="card-desc">JobScout enforces HTTP-only signed session tokens, RBAC, login brute-force rate limiting, and strict tenant boundaries.</p></div>
          <div><h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>4. Retention &amp; Deletion Requests</h2><p className="card-desc">Request export or permanent deletion anytime via <Link to="/enquiry" style={{ color: 'var(--accent)', fontWeight: 600 }}>privacy@jobscout.app</Link>.</p></div>
        </div>
      </section>
    </>
  );
}

export function SitemapMfe() {
  useEffect(() => {
    document.title = 'Sitemap — JobScout Platform';
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow">Directory</span>
        <h1>JobScout <span>Sitemap</span></h1>
        <p>Quick navigation across every public micro-frontend, developer resource, and workspace console.</p>
      </section>
      <section className="section">
        <div className="grid-3">
          <div className="glass-card">
            <span className="pill pill-orange">Public Website</span>
            <h3 className="card-title">Core Pages</h3>
            <ul className="check-list" style={{ marginBottom: 0 }}>
              <li><Link to="/" style={{ color: 'inherit', textDecoration: 'none' }}>Home — Live Overview</Link></li>
              <li><Link to="/features" style={{ color: 'inherit', textDecoration: 'none' }}>Platform Features</Link></li>
              <li><Link to="/pricing" style={{ color: 'inherit', textDecoration: 'none' }}>Plans &amp; Pricing (USD)</Link></li>
              <li><Link to="/roadmap" style={{ color: 'inherit', textDecoration: 'none' }}>Product Roadmap</Link></li>
              <li><Link to="/careers" style={{ color: 'inherit', textDecoration: 'none' }}>Careers (Global Remote)</Link></li>
              <li><Link to="/enquiry" style={{ color: 'inherit', textDecoration: 'none' }}>Book a Demo &amp; Enquiry</Link></li>
              <li><Link to="/terms" style={{ color: 'inherit', textDecoration: 'none' }}>Terms &amp; Conditions</Link></li>
              <li><Link to="/privacy" style={{ color: 'inherit', textDecoration: 'none' }}>Privacy Policy</Link></li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-blue">Developers &amp; SEO</span>
            <h3 className="card-title">API &amp; Feeds</h3>
            <ul className="check-list" style={{ marginBottom: 0 }}>
              <li><Link to="/developers" style={{ color: 'inherit', textDecoration: 'none' }}>REST API Reference</Link></li>
              <li><Link to="/developers#playground" style={{ color: 'inherit', textDecoration: 'none' }}>Live API Playground</Link></li>
              <li><Link to="/developers#webhooks" style={{ color: 'inherit', textDecoration: 'none' }}>Chunked Job Ingest</Link></li>
              <li><a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>XML Sitemap (sitemap.xml)</a></li>
            </ul>
          </div>

          <div className="glass-card">
            <span className="pill pill-green">Application Portals</span>
            <h3 className="card-title">Live Consoles</h3>
            <ul className="check-list" style={{ marginBottom: 0 }}>
              <li><a href={`${CONSOLE_URL}/employer`} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>Employer Hiring Console</a></li>
              <li><a href={`${CONSOLE_URL}/candidates`} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>Organization Console</a></li>
              <li><a href={`${CONSOLE_URL}/candidate`} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>Candidate Portal</a></li>
              <li><a href={`${CONSOLE_URL}/markets`} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>Industry Talent Markets</a></li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
