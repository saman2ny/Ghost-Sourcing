import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { CONSOLE_URL } from '../shared/api';

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/developers', label: 'API & MCP' },
  { to: '/faq', label: 'FAQ' },
  { to: '/enquiry', label: 'Book Demo' },
];

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  return (
    <>
      <div className="mesh-bg" />

      <div className="announce-bar">
        <span className="live-dot" />
        <span>
          2027 GLOBAL PLACEMENT OS &middot; STRICT L1 DOMAIN SCREENING + ZERO-SETUP EMPLOYER HIRING &middot; 7-DAY FREE PILOT OPEN
        </span>
      </div>

      <header className="nav-shell">
        <div className="nav-inner">
          <Link to="/" className="brand-link" onClick={() => setOpen(false)}>
            <span className="brand-mark">JS</span>
            <span>JobScout</span>
          </Link>

          <nav className="nav-links" aria-label="Primary">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => (isActive ? 'active' : '')}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="nav-ctas">
            <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" className="btn">
              Sign In
            </a>
            <Link to="/enquiry" className="btn btn-primary">
              Book Live Demo &rarr;
            </Link>
          </div>

          <button
            type="button"
            className="menu-btn"
            aria-label="Toggle Menu"
            onClick={() => setOpen((v) => !v)}
          >
            &#9776;
          </button>
        </div>
      </header>

      <div className={`mobile-drawer${open ? ' open' : ''}`} aria-hidden={!open}>
        <div className="mobile-drawer-inner">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => (isActive ? 'active' : '')}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </NavLink>
          ))}
          <Link to="/enquiry?interest=Employer+Hiring+Console" onClick={() => setOpen(false)}>
            Request Employer Access &rarr;
          </Link>
          <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--violet)' }}>
            Sign In to Workspace Console &rarr;
          </a>
        </div>
      </div>

      <main key={location.pathname} className="container page-enter">{children}</main>

      <footer className="footer">
        <div className="container">
          <div className="footer-grid">
            <div>
              <Link to="/" className="brand-link" style={{ marginBottom: 10 }}>
                <span className="brand-mark">JS</span>
                <span>JobScout</span>
              </Link>
              <p className="card-desc">
                The 2-sided Global Placement OS uniting live ATS talent markets, proctored Strict L1 Domain Screening, AI ATS CV Studio, and zero-setup Employer hiring.
              </p>
            </div>

            <div>
              <h4>Product</h4>
              <ul>
                <li><Link to="/features">Features Overview</Link></li>
                <li><Link to="/pricing">Plans &amp; Employer Pricing</Link></li>
                <li><Link to="/faq">Complete FAQ</Link></li>
                <li><Link to="/roadmap">Product Roadmap</Link></li>
                <li><a href={`${CONSOLE_URL}/markets`} target="_blank" rel="noopener noreferrer">Live Talent Markets</a></li>
              </ul>
            </div>

            <div>
              <h4>Developers</h4>
              <ul>
                <li><Link to="/developers">REST API Reference</Link></li>
                <li><Link to="/developers#mcp">JobScout MCP Server</Link></li>
                <li><Link to="/developers#playground">AI Agent Sandbox</Link></li>
                <li><Link to="/developers#webhooks">Webhooks &amp; Ingest</Link></li>
              </ul>
            </div>

            <div>
              <h4>Company &amp; Legal</h4>
              <ul>
                <li><Link to="/careers">Careers</Link></li>
                <li><Link to="/enquiry?interest=Book+Live+Demo">Book a Demo</Link></li>
                <li><Link to="/terms">Terms &amp; Conditions</Link></li>
                <li><Link to="/privacy">Privacy Policy</Link></li>
                <li><Link to="/sitemap">Sitemap</Link></li>
              </ul>
            </div>

            <div>
              <h4>Customer Portals</h4>
              <ul>
                <li><a href={`${CONSOLE_URL}/candidates`} target="_blank" rel="noopener noreferrer">Organization Console</a></li>
                <li><a href={`${CONSOLE_URL}/employer`} target="_blank" rel="noopener noreferrer">Employer Hiring Console</a></li>
                <li><a href={`${CONSOLE_URL}/candidate`} target="_blank" rel="noopener noreferrer">Candidate Portal</a></li>
                <li><a href={`${CONSOLE_URL}/l1-screening`} target="_blank" rel="noopener noreferrer">Strict L1 Screening</a></li>
              </ul>
            </div>
          </div>

          <div className="footer-bottom">
            <span>&copy; {new Date().getFullYear()} JobScout Platform. All rights reserved.</span>
            <span>
              <Link to="/terms" style={{ marginRight: 14 }}>Terms &amp; Conditions</Link>
              <Link to="/privacy" style={{ marginRight: 14 }}>Privacy Policy</Link>
              <Link to="/sitemap">Sitemap</Link>
            </span>
          </div>
        </div>
      </footer>

      <div className="float-bar" role="region" aria-label="Quick Launch">
        <div className="float-meta">
          <span className="live-dot" />
          <span>LIVE: 27,000+ ROLES &middot; 6 L1 TRACKS &middot; $0 EMPLOYER PILOT</span>
        </div>
        <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" className="btn btn-lime" style={{ padding: '7px 16px', fontSize: 12 }}>
          Launch JobScout &rarr;
        </a>
      </div>
    </>
  );
}
