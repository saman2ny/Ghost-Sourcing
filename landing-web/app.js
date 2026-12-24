/* ==========================================================================
   JobScout Public Website Controller (`app.js`)
   Shared iOS 27 Liquid Glass Nav/Footer, Live Market Stats, API Playground,
   Pricing Toggle, and Sanitized Enquiry/Demo Form submission.
   ========================================================================== */

(function () {
  const CONSOLE_URL = 'http://localhost:4200';
  const PAGE = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';

  const NAV_ITEMS = [
    { id: 'index', label: 'Home', href: '/index.html' },
    { id: 'features', label: 'Features', href: '/features.html' },
    { id: 'pricing', label: 'Pricing', href: '/pricing.html' },
    { id: 'developers', label: 'API & Developers', href: '/developers.html' },
    { id: 'roadmap', label: 'Roadmap', href: '/roadmap.html' },
    { id: 'careers', label: 'Careers', href: '/careers.html' },
    { id: 'enquiry', label: 'Book Demo', href: '/enquiry.html' },
  ];

  // Inject floating Liquid Glass Navbar
  const navHost = document.getElementById('site-nav');
  if (navHost) {
    const linksHtml = NAV_ITEMS.map(
      (i) => `<a href="${i.href}" class="${PAGE === i.id ? 'active' : ''}">${i.label}</a>`
    ).join('');
    navHost.innerHTML = `
      <header class="nav-shell">
        <a href="/index.html" class="brand-link">
          <span class="brand-mark">JS</span>
          <span>JobScout</span>
        </a>
        <nav class="nav-links">${linksHtml}</nav>
        <div class="nav-ctas">
          <a href="${CONSOLE_URL}" class="btn">Sign In</a>
          <a href="/enquiry.html" class="btn btn-primary">Book Live Demo</a>
        </div>
        <button type="button" class="menu-btn" id="mobile-menu-toggle" aria-label="Menu">&#9776;</button>
      </header>
      <div class="mobile-drawer" id="mobile-drawer">
        ${linksHtml}
        <a href="/sitemap.html">Sitemap</a>
        <a href="${CONSOLE_URL}" style="color:#ea580c">Sign In to Console &rarr;</a>
      </div>
    `;
    const btn = document.getElementById('mobile-menu-toggle');
    const drawer = document.getElementById('mobile-drawer');
    btn?.addEventListener('click', () => drawer?.classList.toggle('open'));
  }

  // Inject Multi-Column Liquid Glass Footer
  const footHost = document.getElementById('site-footer');
  if (footHost) {
    footHost.innerHTML = `
      <footer class="footer">
        <div class="container">
          <div class="footer-grid">
            <div>
              <a href="/index.html" class="brand-link" style="margin-bottom:10px">
                <span class="brand-mark">JS</span>
                <span>JobScout</span>
              </a>
              <p class="card-desc">Multi-tenant talent markets, ATS CV intelligence, and multi-portal placement automation built for institutes, staffing teams, and job seekers.</p>
            </div>
            <div>
              <h4>Product</h4>
              <ul>
                <li><a href="/features.html">Features Overview</a></li>
                <li><a href="/pricing.html">Plans &amp; Pricing</a></li>
                <li><a href="/roadmap.html">Product Roadmap</a></li>
                <li><a href="${CONSOLE_URL}/markets">Live Talent Markets</a></li>
              </ul>
            </div>
            <div>
              <h4>Developers</h4>
              <ul>
                <li><a href="/developers.html">REST API Reference</a></li>
                <li><a href="/developers.html#playground">Live API Playground</a></li>
                <li><a href="/developers.html#webhooks">Webhooks &amp; Ingest</a></li>
              </ul>
            </div>
            <div>
              <h4>Company</h4>
              <ul>
                <li><a href="/careers.html">Careers</a></li>
                <li><a href="/enquiry.html">Book a Demo</a></li>
                <li><a href="/enquiry.html">Enterprise Enquiry</a></li>
                <li><a href="/sitemap.html">Sitemap</a></li>
              </ul>
            </div>
            <div>
              <h4>Portals</h4>
              <ul>
                <li><a href="${CONSOLE_URL}/super-admin">Super Admin Console</a></li>
                <li><a href="${CONSOLE_URL}/candidates">Organization Console</a></li>
                <li><a href="${CONSOLE_URL}/candidate">Candidate Portal</a></li>
                <li><a href="/sitemap.xml">XML Sitemap</a></li>
              </ul>
            </div>
          </div>
          <div class="footer-bottom">
            <span>&copy; ${new Date().getFullYear()} JobScout Platform. All rights reserved.</span>
            <span>Fast Rust Markets API &middot; Multi-Tenant SaaS &middot; Built for India &amp; Global Hiring</span>
          </div>
        </div>
      </footer>
    `;
  }

  // Hydrate live market counts from /api/markets/summary
  async function loadLiveStats() {
    try {
      const res = await fetch('/api/markets/summary');
      if (!res.ok) return;
      const data = await res.json();
      const jobsEl = document.querySelectorAll('[data-live-jobs]');
      const compEl = document.querySelectorAll('[data-live-companies]');
      const freshEl = document.querySelectorAll('[data-live-fresh]');
      jobsEl.forEach((el) => (el.textContent = Number(data.totalJobs || 0).toLocaleString() + '+'));
      compEl.forEach((el) => (el.textContent = Number(data.companiesCovered || 0).toLocaleString() + '+'));
      freshEl.forEach((el) => (el.textContent = Number(data.freshJobs || 0).toLocaleString()));

      const hubGrid = document.getElementById('live-hubs-grid');
      if (hubGrid && Array.isArray(data.hubs)) {
        hubGrid.innerHTML = data.hubs
          .map(
            (h) => `
            <a href="${CONSOLE_URL}/markets/${encodeURIComponent(h.slug)}" class="glass-card" style="text-decoration:none;color:inherit;padding:18px">
              <span class="pill pill-orange">${Number(h.totalJobs || 0).toLocaleString()} roles</span>
              <div class="card-title" style="font-size:15.5px">${h.label}</div>
              <div class="card-desc" style="font-size:12.5px">${Number(h.freshJobs || 0).toLocaleString()} fresh (&le;35d) &middot; Explore &rarr;</div>
            </a>`
          )
          .join('');
      }
    } catch {
      // Fallback static counts remain intact
    }
  }
  loadLiveStats();

  // Live API Playground tester (on developers.html)
  const testApiBtn = document.getElementById('test-api-btn');
  const testApiOut = document.getElementById('test-api-output');
  if (testApiBtn && testApiOut) {
    testApiBtn.addEventListener('click', async () => {
      testApiOut.textContent = 'Fetching GET /api/markets/summary ...';
      const t0 = performance.now();
      try {
        const res = await fetch('/api/markets/summary');
        const ms = Math.round(performance.now() - t0);
        const json = await res.json();
        testApiOut.textContent = `// HTTP ${res.status} (${ms} ms)\n` + JSON.stringify(json, null, 2);
      } catch (err) {
        testApiOut.textContent = '// Error: ' + (err?.message || 'Failed to reach API');
      }
    });
  }

  // Monthly / Annual Pricing Toggle (on pricing.html)
  const billingToggle = document.getElementById('billing-toggle');
  if (billingToggle) {
    billingToggle.addEventListener('change', () => {
      const annual = billingToggle.checked;
      document.querySelectorAll('[data-monthly]').forEach((el) => {
        el.textContent = annual ? el.getAttribute('data-annual') : el.getAttribute('data-monthly');
      });
    });
  }

  // Sanitized Enquiry / Demo / Careers Form Submission -> POST /api/business/public/enquiry
  document.querySelectorAll('form[data-enquiry-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const statusEl = form.querySelector('.status-msg');
      const btn = form.querySelector('button[type="submit"]');
      const fd = new FormData(form);
      const payload = Object.fromEntries(fd.entries());
      if (btn) btn.disabled = true;
      try {
        const res = await fetch('/api/business/public/enquiry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Submission failed');
        if (statusEl) {
          statusEl.className = 'status-msg ok';
          statusEl.textContent = `Received (Ref: ${data.id}). Our team will reach out within 24 hours.`;
        }
        form.reset();
      } catch (err) {
        if (statusEl) {
          statusEl.className = 'status-msg err';
          statusEl.textContent = err?.message || 'Unable to submit right now. Please try again.';
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  });
})();
