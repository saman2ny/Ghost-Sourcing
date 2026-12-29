import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features' },
  { to: '/realpay', label: 'RealPay' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/developers', label: 'API & MCP' },
  { to: '/faq', label: 'FAQ' },
  { to: '/enquiry', label: 'Book Demo' },
];

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const isInteractiveToolRoute =
    location.pathname === '/realpay' ||
    location.pathname.startsWith('/realpay/') ||
    location.pathname === '/swipe' ||
    location.pathname.startsWith('/swipe/') ||
    location.pathname === '/pricing';

  return (
    <>
      <div className="mesh-bg" />

      <div className="announce-bar">
        <span className="live-dot" />
        <span>
          2027 GLOBAL PLACEMENT OS &middot; STRICT L1 DOMAIN SCREENING + ZERO-SETUP EMPLOYER HIRING &middot; FLEXIBLE SEAT SCALING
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
          <Link to="/pricing" onClick={() => setOpen(false)} style={{ color: 'var(--brand-primary)' }}>
            View Plans &amp; Pricing &rarr;
          </Link>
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
                <li><Link to="/developers">Live API &amp; MCP</Link></li>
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
                <li><Link to="/hiring-intake">Submit a Role (Recruiters)</Link></li>
                <li><Link to="/enquiry?interest=Book+Live+Demo">Book a Demo</Link></li>
                <li><Link to="/terms">Terms &amp; Conditions</Link></li>
                <li><Link to="/privacy">Privacy Policy</Link></li>
                <li><Link to="/takedown">Takedown / Opt-Out</Link></li>
                <li><Link to="/sitemap">Sitemap</Link></li>
              </ul>
            </div>

            <div>
              <h4>Customer Solutions</h4>
              <ul>
                <li><Link to="/enquiry?interest=Organization+Console">Organization Console</Link></li>
                <li><Link to="/enquiry?interest=Employer+Hiring+Console">Employer Hiring Console</Link></li>
                <li><Link to="/enquiry?interest=Candidate+Portal">Candidate Portal</Link></li>
                <li><Link to="/enquiry?interest=Strict+L1+Domain+Screening">Strict L1 Screening</Link></li>
              </ul>
            </div>
          </div>

          <div className="footer-bottom">
            <span>&copy; {new Date().getFullYear()} JobScout Platform. All rights reserved.</span>
            <span>
              <Link to="/terms" style={{ marginRight: 14 }}>Terms &amp; Conditions</Link>
              <Link to="/privacy" style={{ marginRight: 14 }}>Privacy Policy</Link>
              <Link to="/takedown" style={{ marginRight: 14 }}>Takedown / Opt-Out</Link>
              <Link to="/sitemap">Sitemap</Link>
            </span>
          </div>
        </div>
      </footer>

      {!isInteractiveToolRoute && (
        <div className="float-bar" role="region" aria-label="Quick Launch">
          <div className="float-meta">
            <span className="live-dot" />
            <span>LIVE: 27,000+ ROLES &middot; 6 L1 TRACKS &middot; 0% PLACEMENT COMMISSION</span>
          </div>
          <Link to="/enquiry?interest=Book+Live+Demo" className="btn btn-primary" style={{ padding: '7px 16px', fontSize: 12 }}>
            Book Live Demo &rarr;
          </Link>
        </div>
      )}
    </>
  );
}
