import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { CONSOLE_URL } from '../shared/api';

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/developers', label: 'API & Developers' },
  { to: '/roadmap', label: 'Roadmap' },
  { to: '/careers', label: 'Careers' },
  { to: '/enquiry', label: 'Book Demo' },
];

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <div className="mesh-bg" />

      <header className="nav-shell">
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
            Book Live Demo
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
      </header>

      <div className={`mobile-drawer${open ? ' open' : ''}`}>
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
        <Link to="/terms" onClick={() => setOpen(false)}>Terms &amp; Conditions</Link>
        <Link to="/sitemap" onClick={() => setOpen(false)}>Sitemap</Link>
        <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>
          Sign In to Console &rarr;
        </a>
      </div>

      <main className="container">{children}</main>

      <footer className="footer">
        <div className="container">
          <div className="footer-grid">
            <div>
              <Link to="/" className="brand-link" style={{ marginBottom: 10 }}>
                <span className="brand-mark">JS</span>
                <span>JobScout</span>
              </Link>
              <p className="card-desc">
                Global multi-tenant talent markets, AI ATS CV intelligence, and multi-portal placement execution for academies, staffing teams, and job seekers worldwide.
              </p>
            </div>

            <div>
              <h4>Product</h4>
              <ul>
                <li><Link to="/features">Features Overview</Link></li>
                <li><Link to="/pricing">Plans &amp; Pricing</Link></li>
                <li><Link to="/roadmap">Product Roadmap</Link></li>
                <li><a href={`${CONSOLE_URL}/markets`} target="_blank" rel="noopener noreferrer">Live Talent Markets</a></li>
              </ul>
            </div>

            <div>
              <h4>Developers</h4>
              <ul>
                <li><Link to="/developers">REST API Reference</Link></li>
                <li><Link to="/developers#mcp">JobScout MCP Server</Link></li>
                <li><Link to="/developers#playground">Live AI Agent &amp; Sandbox</Link></li>
                <li><Link to="/developers#webhooks">Webhooks &amp; Ingest</Link></li>
              </ul>
            </div>

            <div>
              <h4>Company &amp; Legal</h4>
              <ul>
                <li><Link to="/careers">Careers</Link></li>
                <li><Link to="/enquiry?interest=Book+Live+Demo">Book a Demo</Link></li>
                <li><Link to="/enquiry?interest=Enterprise+%26+White-Label">Enterprise Enquiry</Link></li>
                <li><Link to="/terms">Terms &amp; Conditions</Link></li>
                <li><Link to="/privacy">Privacy Policy</Link></li>
                <li><Link to="/sitemap">Sitemap</Link></li>
              </ul>
            </div>

            <div>
              <h4>Portals</h4>
              <ul>
                <li><a href={`${CONSOLE_URL}/super-admin`} target="_blank" rel="noopener noreferrer">Super Admin Console</a></li>
                <li><a href={`${CONSOLE_URL}/candidates`} target="_blank" rel="noopener noreferrer">Organization Console</a></li>
                <li><a href={`${CONSOLE_URL}/candidate`} target="_blank" rel="noopener noreferrer">Candidate Portal</a></li>
                <li><a href="/sitemap.xml" target="_blank" rel="noopener noreferrer">XML Sitemap</a></li>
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
    </>
  );
}
