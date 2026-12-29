import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

interface SampleCard {
  id: string;
  title: string;
  company: string;
  location: string;
  portal: 'naukri' | 'indeed' | 'company_direct' | 'linkedin_copilot';
  workMode: 'REMOTE' | 'HYBRID' | 'ONSITE';
  currency: string;
  locale: string;
  payListed: boolean;
  payLabel: string;
  inHand: number | null;
  rent: number | null;
  commute: number;
  rentSource: string;
}

// Static curated sample cards for logged-out preview (zero live DB user/queue reads, 100% honest arithmetic)
const SAMPLE_CARDS: SampleCard[] = [
  {
    id: 'sample-in-blr',
    title: 'Backend Engineer (Node.js & Postgres)',
    company: 'Sample Tech India',
    location: 'Bengaluru, Karnataka, India',
    portal: 'company_direct',
    workMode: 'HYBRID',
    currency: 'INR',
    locale: 'en-IN',
    payListed: true,
    payLabel: '₹12 LPA',
    inHand: 94300,
    rent: 22000,
    commute: 1080,
    rentSource: '2026 Baseline (Bellandur)',
  },
  {
    id: 'sample-ca-tor',
    title: 'Full-Stack Developer',
    company: 'Sample Cloud Canada',
    location: 'Toronto, ON, Canada',
    portal: 'linkedin_copilot',
    workMode: 'HYBRID',
    currency: 'CAD',
    locale: 'en-CA',
    payListed: true,
    payLabel: 'CA$95,000 / yr',
    inHand: 5900,
    rent: 2460,
    commute: 94,
    rentSource: '2026 Baseline (Toronto)',
  },
  {
    id: 'sample-ca-coop',
    title: 'Software Engineering Co-op (Fall Term)',
    company: 'Sample Labs Toronto',
    location: 'Toronto, ON, Canada',
    portal: 'indeed',
    workMode: 'ONSITE',
    currency: 'CAD',
    locale: 'en-CA',
    payListed: false,
    payLabel: 'Pay not listed',
    inHand: null,
    rent: 2460,
    commute: 156,
    rentSource: '2026 Baseline (Toronto)',
  },
];

const fmtMoney = (n: number, locale: string, currency: string) =>
  new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'symbol', maximumFractionDigits: 0 }).format(Math.round(n));

const PORTAL_LABEL: Record<SampleCard['portal'], string> = {
  naukri: 'Naukri',
  indeed: 'Indeed',
  company_direct: 'Company Direct',
  linkedin_copilot: 'LinkedIn Co-Pilot (Manual Review)',
};

export default function SwipeMfe() {
  const [idx, setIdx] = useState(0);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [tab, setTab] = useState<'deck' | 'queue' | 'matches'>('deck');
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    document.title = 'Sort Jobs by Money You Keep — JobScout';
    // Cross-tab auth sync listener
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('jobscout_auth_sync');
      bc.onmessage = () => setAuthModalOpen(false);
    } catch { /* unsupported browser */ }
    return () => { try { bc?.close(); } catch {} };
  }, []);

  const current = SAMPLE_CARDS[idx] || null;
  const surplus =
    current && current.payListed && current.inHand != null && current.rent != null
      ? current.inHand - current.rent - current.commute
      : null;
  const keptPct =
    surplus != null && current?.inHand && current.inHand > 0
      ? Math.round((surplus / current.inHand) * 100)
      : null;

  function handleAction(dir: 'left' | 'right' | 'super') {
    if (!current) return;
    if (dir === 'right' || dir === 'super') {
      // Lazy-registration handoff: save single intent in sessionStorage (zero unauth API calls)
      try {
        sessionStorage.setItem(
          'jobscout_pending_swipe',
          JSON.stringify({ jobId: current.id, direction: dir, savedAt: new Date().toISOString() })
        );
      } catch { /* ignore */ }
      if (!savedIds.includes(current.id)) setSavedIds((prev) => [...prev, current.id]);
      setAuthModalOpen(true);
      return;
    }
    setIdx((i) => i + 1);
  }

  function handleUndo() {
    if (idx > 0) setIdx((i) => i - 1);
  }

  function handleShare() {
    if (!current) return;
    const summary =
      surplus != null
        ? `${current.title} (${current.location}) — Money you keep: ${fmtMoney(surplus, current.locale, current.currency)}/mo`
        : `${current.title} (${current.location}) — ${current.payLabel}`;
    navigator.clipboard?.writeText(summary).catch(() => {});
    setShareNote('Copied receipt summary to clipboard.');
    setTimeout(() => setShareNote(null), 2500);
  }

  return (
    <div className="tool-page-shell">
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <span className="pill pill-blue">SAMPLE PREVIEW &middot; SIGN IN FOR LIVE JOBS</span>
            <h1 style={{ fontSize: 28, fontWeight: 800, margin: '8px 0 0', color: 'var(--brand-navy)', letterSpacing: '-0.025em' }}>
              Sort jobs by money you keep
            </h1>
          </div>
          <span className="mono" style={{ background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 700 }}>
            Sign in to save &amp; sort live jobs
          </span>
        </div>

        {/* Deck / Review Queue / Matches Tabs */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          {([
            ['deck', 'Deck'],
            ['queue', `Review Queue (${savedIds.length})`],
            ['matches', 'Matches'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={tab === key ? 'btn btn-primary' : 'btn'}
              style={{ minHeight: 44, padding: '8px 14px', fontSize: 13 }}
            >
              {label}
            </button>
          ))}
        </div>

        {shareNote && (
          <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 10, background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', fontSize: 12.5, fontWeight: 600 }}>
            {shareNote}
          </div>
        )}

        {tab === 'deck' && current ? (
          <div className="realpay-receipt-card" style={{ transform: 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontSize: 11, fontWeight: 800, background: 'var(--brand-navy)', color: 'var(--brand-logo-accent)', padding: '4px 10px', borderRadius: 999 }}>
                  {current.workMode}
                </span>
                <span className="mono" style={{ fontSize: 11, fontWeight: 700, background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '4px 10px', borderRadius: 999 }}>
                  {PORTAL_LABEL[current.portal]}
                </span>
                <span className="mono" style={{ fontSize: 11, fontWeight: 600, background: '#f1f5f9', color: 'var(--text-secondary)', padding: '4px 10px', borderRadius: 999 }}>
                  {current.rentSource}
                </span>
              </div>
              {keptPct != null ? (
                <span className="mono" style={{ fontSize: 12, fontWeight: 800, background: 'var(--badge-strong-bg)', color: 'var(--badge-strong-ink)', border: '1px solid var(--badge-strong-border)', padding: '4px 10px', borderRadius: 999 }}>
                  {keptPct}% KEPT
                </span>
              ) : (
                <span className="mono" style={{ fontSize: 12, fontWeight: 700, background: '#f1f5f9', color: 'var(--text-secondary)', padding: '4px 10px', borderRadius: 999 }}>
                  Pay not listed
                </span>
              )}
            </div>

            <h2 style={{ margin: '0 0 4px', fontSize: 22, color: 'var(--brand-navy)' }}>{current.title}</h2>
            <div style={{ color: 'var(--text-secondary)', fontSize: 14, marginBottom: 14 }}>
              {current.company} &middot; {current.location} &middot; {current.payLabel}
            </div>

            <div className="mono" style={{ borderTop: '1.5px dashed var(--border-strong)', borderBottom: '1.5px dashed var(--border-strong)', padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>LIKELY IN-HAND PAY / MO</span>
                <strong>{current.payListed && current.inHand != null ? fmtMoney(current.inHand, current.locale, current.currency) : 'Pay not listed'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>LOCAL RENT ({current.currency})</span>
                <strong>{current.rent != null ? `- ${fmtMoney(current.rent, current.locale, current.currency)}` : 'Rent data unavailable'}</strong>
              </div>
              {current.commute > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>LOCAL COMMUTE</span>
                  <strong>- {fmtMoney(current.commute, current.locale, current.currency)}</strong>
                </div>
              )}
              {surplus != null && (
                <div style={{ display: 'flex', justifyContent: 'space-between', background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '6px 8px', borderRadius: 6 }}>
                  <span>MONEY YOU KEEP</span>
                  <strong>{fmtMoney(surplus, current.locale, current.currency)} / mo</strong>
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: 8, marginTop: 18 }}>
              <button type="button" onClick={() => handleAction('left')} className="btn" style={{ minHeight: 46, fontSize: 13 }}>
                &#10005; Skip
              </button>
              <button type="button" onClick={handleUndo} disabled={idx === 0} className="btn" style={{ minHeight: 46, fontSize: 13 }}>
                &#8617; Undo
              </button>
              <button type="button" onClick={handleShare} className="btn" style={{ minHeight: 46, fontSize: 13 }}>
                Share
              </button>
              <button type="button" onClick={() => handleAction('super')} className="btn btn-dark" style={{ minHeight: 46, fontSize: 13 }}>
                &uarr; Customize &amp; Apply
              </button>
              <button type="button" onClick={() => handleAction('right')} className="btn btn-primary" style={{ minHeight: 46, fontSize: 13 }}>
                {current.portal === 'linkedin_copilot' ? 'Open & Apply Manually' : 'Save Job'}
              </button>
            </div>
          </div>
        ) : (
          <div className="glass" style={{ padding: 28, textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 8px', color: 'var(--brand-navy)' }}>
              {tab === 'queue' ? `${savedIds.length} sample role(s) saved` : tab === 'matches' ? 'Sign in to view mutual matches & chat' : 'Sample preview complete!'}
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginBottom: 16 }}>
              Sign in to browse live matched jobs, customize your resume (only real skills), and track review-before-send applications.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/pricing" className="btn btn-primary">See Plans &amp; Pricing &rarr;</Link>
              <Link to="/realpay" className="btn">Back to RealPay Calculator</Link>
            </div>
          </div>
        )}

        {authModalOpen && (
          <div
            role="dialog"
            aria-label="Sign in to save jobs"
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.45)',
              display: 'grid',
              placeItems: 'center',
              zIndex: 200,
              padding: 16,
            }}
          >
            <div className="glass" style={{ maxWidth: 440, width: '100%', padding: 24 }}>
              <h3 style={{ margin: '0 0 8px', color: 'var(--brand-navy)' }}>Sign in to save &amp; apply</h3>
              <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
                We saved your selection so you can pick up right where you left off once you sign in.
              </p>
              <div style={{ background: 'var(--brand-primary-soft)', color: 'var(--brand-primary-ink)', padding: '9px 12px', borderRadius: 10, fontSize: 12.5, fontWeight: 600, marginBottom: 16 }}>
                Invited by a college or institute? Sign in with your invited email.
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setAuthModalOpen(false)}>Continue Preview</button>
                <Link to="/pricing" className="btn btn-primary">View Plans &amp; Get Started &rarr;</Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
