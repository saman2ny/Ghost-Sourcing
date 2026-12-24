/**
 * Client-side hydration for the AutoShortlist common entry site (`landing-web`).
 * Fetches live industry counts from `/api/markets/summary` (with clean static fallback)
 * and drives the interactive product pillar switcher.
 */

const PILLARS = {
  execution: {
    heading: 'End-to-End Placement Execution',
    body: 'Match candidates against live JDs, generate ATS-safe tailored CVs with Before/After diffs, run the Auto-Apply Engine, and track every interview round to offer.',
  },
  pricing: {
    heading: 'Predictable Seat Pricing — Zero Credit Burn',
    body: 'Flat candidate-seat subscriptions and a transparent AI token wallet replace per-query and per-export credit meters that punish daily placement operations.',
  },
  coverage: {
    heading: 'Deep India + Global Coverage',
    body: 'Combines direct enterprise ATS feeds (Workday, Oracle HCM, Phenom, Eightfold, SuccessFactors, Greenhouse, Lever) with deep India & global career board coverage.',
  },
  freshness: {
    heading: 'Freshness-First Ghost-Job Filtering',
    body: 'Automatically tags Early Applicant (<=72h), Fresh (<=35d), and Stale (>35d) roles so candidates apply first instead of chasing 90-day evergreen postings.',
  },
  workflow: {
    heading: 'Accountable Multi-Tenant Placement Workflow',
    body: 'Cross-track duplicate-application guard, company hiring velocity rankings, saved hiring signals, and CSV exports unified in one workspace.',
  },
};

const FALLBACK_HUBS = [
  { slug: 'it-services', label: 'Technology & IT Services', totalJobs: 1354, freshJobs: 1111 },
  { slug: 'fintech-banking', label: 'Banking, FinTech & BFSI', totalJobs: 1858, freshJobs: 1070 },
  { slug: 'enterprise-gcc', label: 'Enterprise GCC Hubs', totalJobs: 431, freshJobs: 428 },
  { slug: 'product-saas', label: 'Product & Cloud SaaS', totalJobs: 1913, freshJobs: 811 },
  { slug: 'ai-data', label: 'AI, Data & Analytics', totalJobs: 2483, freshJobs: 755 },
  { slug: 'healthcare', label: 'Healthcare & Life Sciences', totalJobs: 1600, freshJobs: 1069 },
  { slug: 'ecommerce', label: 'E-Commerce & Consumer', totalJobs: 1833, freshJobs: 1227 },
  { slug: 'startups-smb', label: 'Startups & Growth SMB', totalJobs: 16236, freshJobs: 10955 },
];

// Domain-agnostic base URL resolution: uses :4200 / :4000 on local dev hosts and
// same-origin reverse-proxy paths in production (or optional window.__AUTOSHORTLIST_CONFIG__).
const IS_LOCAL =
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1';
const RUNTIME_CFG = window.__AUTOSHORTLIST_CONFIG__ || {};
const PORTAL_BASE =
  RUNTIME_CFG.portalBase ||
  (IS_LOCAL ? `${window.location.protocol}//${window.location.hostname}:4200` : window.location.origin);
const API_BASE =
  RUNTIME_CFG.apiBase ||
  (IS_LOCAL ? `${window.location.protocol}//${window.location.hostname}:4000` : window.location.origin);

function portalHref(path) {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${PORTAL_BASE.replace(/\/+$/, '')}${clean}`;
}

// Rebind all static portal entry links dynamically for current host/domain.
document.querySelectorAll('[data-portal-path]').forEach((el) => {
  const path = el.getAttribute('data-portal-path');
  if (path) el.setAttribute('href', portalHref(path));
});

function renderHubs(hubs) {
  const heroContainer = document.getElementById('live-hubs');
  const cardsContainer = document.getElementById('market-cards');
  if (heroContainer) {
    heroContainer.innerHTML = hubs
      .map(
        (h) =>
          `<a class="hub-row" href="${portalHref(`/markets/${encodeURIComponent(h.slug)}`)}">
            <span>${h.label}</span>
            <strong>${Number(h.totalJobs || 0).toLocaleString()}</strong>
          </a>`
      )
      .join('');
  }
  if (cardsContainer) {
    cardsContainer.innerHTML = hubs
      .map(
        (h) =>
          `<a class="market-card" href="${portalHref(`/markets/${encodeURIComponent(h.slug)}`)}">
            <span class="market-name">${h.label}</span>
            <span class="market-meta">${Number(h.totalJobs || 0).toLocaleString()} roles &middot; ${Number(h.freshJobs || 0).toLocaleString()} fresh</span>
          </a>`
      )
      .join('');
  }
}

document.querySelectorAll('.p-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-pillar');
    const data = PILLARS[key];
    if (!data) return;
    document.querySelectorAll('.p-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const h = document.getElementById('pillar-heading');
    const p = document.getElementById('pillar-body');
    if (h) h.textContent = data.heading;
    if (p) p.textContent = data.body;
  });
});

renderHubs(FALLBACK_HUBS);

fetch(`${API_BASE.replace(/\/+$/, '')}/api/markets/summary`)
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    if (!data || !data.ok) return;
    const jEl = document.getElementById('stat-jobs');
    const cEl = document.getElementById('stat-companies');
    if (jEl && data.totalJobs) jEl.textContent = Number(data.totalJobs).toLocaleString();
    if (cEl && data.companiesCovered) cEl.textContent = Number(data.companiesCovered).toLocaleString();
    if (Array.isArray(data.hubs) && data.hubs.length) renderHubs(data.hubs);
  })
  .catch(() => {
    // Keep static snapshot cleanly if API is unreachable
  });
