import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CONSOLE_URL, submitEnquiry } from '../../shared/api';
import { useToast } from '../../shared/Toast';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TIME_SLOTS = [
  '10:00 AM – 10:30 AM IST',
  '11:30 AM – 12:00 PM IST',
  '02:00 PM – 02:30 PM IST',
  '04:00 PM – 04:30 PM IST',
  '06:30 PM – 07:00 PM IST (EU/UK)',
  '08:30 PM – 09:00 PM IST (US East)',
];

function nextBusinessDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  return d.toISOString().slice(0, 10);
}

export default function EnquiryMfe() {
  const { notify } = useToast();
  const [params] = useSearchParams();
  const initialInterest =
    params.get('interest') ||
    (params.get('plan') === 'enterprise'
      ? 'Enterprise & White-Label'
      : params.get('plan') === 'api'
        ? 'API & Data Partnership'
        : 'Book Live Demo');

  const [interest, setInterest] = useState(initialInterest);
  const [preferredDate, setPreferredDate] = useState(nextBusinessDate());
  const [preferredSlot, setPreferredSlot] = useState(TIME_SLOTS[1]);
  const [consent, setConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    document.title = 'Schedule Live Demo — JobScout Platform';
    setInterest(initialInterest);
  }, [initialInterest]);

  function validate(p: Record<string, string>) {
    const errs: Record<string, string> = {};
    if ((p.name || '').trim().length < 2) errs.name = 'Enter your full name (min 2 characters).';
    if (!EMAIL_RE.test((p.email || '').trim())) errs.email = 'Enter a valid work email address.';
    const digits = (p.phone || '').replace(/\D/g, '');
    if (p.phone && (digits.length < 7 || digits.length > 15)) errs.phone = 'Enter 7–15 digits or leave blank.';
    if ((p.organization || '').trim().length < 2) errs.organization = 'Enter your organization or company name.';
    if (!consent) errs.consent = 'Please accept the Terms & Privacy Policy to schedule.';
    return errs;
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const payload = Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
    const errs = validate(payload);
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      notify('error', 'Please fix highlighted fields', Object.values(errs)[0]);
      return;
    }

    const slotNote = `Preferred Demo Slot: ${preferredDate} (${preferredSlot})`;
    payload.message = payload.message ? `${slotNote}\n\n${payload.message}` : slotNote;

    setBusy(true);
    try {
      const res = await submitEnquiry(payload);
      const mailMsg = res.emailSent
        ? `Calendar confirmation sent to ${payload.email.trim()} for ${preferredDate} (${preferredSlot}).`
        : `Scheduled for ${preferredDate} (${preferredSlot}). Our team will confirm shortly.`;
      notify('success', `Demo Scheduled (${res.id})`, mailMsg);
      form.reset();
      setErrors({});
    } catch (err) {
      notify('error', 'Submission Failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* ABOVE-THE-FOLD 2-COLUMN DEMO SPLIT */}
      <section className="section" style={{ paddingTop: 36 }}>
        <div className="grid-2" style={{ alignItems: 'start', gap: 28 }}>
          {/* LEFT: VALUE PROP + 3 TRUST CARDS + LIVE SCORECARD PREVIEW */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div>
              <span className="eyebrow eyebrow-dash">20-Minute Live Walkthrough &middot; Zero Obligation</span>
              <h1 style={{ fontSize: 'clamp(32px, 4vw, 48px)', fontWeight: 800, lineHeight: 1.06, letterSpacing: '-0.04em', marginBottom: 12 }}>
                See JobScout place &amp; verify talent <span className="serif-it">live in 20 minutes.</span>
              </h1>
              <p className="card-desc" style={{ fontSize: 15, marginBottom: 0 }}>
                Tailored to your academy, staffing desk, or hiring team — no generic slide decks, no 6-month IT procurement.
              </p>
            </div>

            <div className="grid-3" style={{ gap: 10 }}>
              <div className="stat-card" style={{ padding: 14 }}>
                <div className="stat-label">Setup Time</div>
                <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4 }}>60 Seconds</div>
                <div className="stat-sub">Zero IT / HRIS needed</div>
              </div>
              <div className="stat-card" style={{ padding: 14 }}>
                <div className="stat-label">L1 Verification</div>
                <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4, color: 'var(--teal)' }}>Real Fail Gate</div>
                <div className="stat-sub">Proctored 75/100 bar</div>
              </div>
              <div className="stat-card" style={{ padding: 14 }}>
                <div className="stat-label">Security</div>
                <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4, color: 'var(--accent)' }}>Argon2id + 2FA</div>
                <div className="stat-sub">Self-hosted PG16</div>
              </div>
            </div>

            {/* LIVE PRODUCT SCORECARD PREVIEW */}
            <div className="term-card">
              <div className="term-bar">
                <div className="term-dots">
                  <span className="td-r" />
                  <span className="td-y" />
                  <span className="td-g" />
                </div>
                <span>live-candidate-scorecard.json</span>
                <span style={{ color: '#34d399' }}>L1 VERIFIED</span>
              </div>
              <div className="term-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div className="term-label">PRE-VETTED CANDIDATE PREVIEW</div>
                    <strong style={{ fontSize: 16, color: '#f8fafc' }}>DevOps &amp; Cloud Engineer &middot; Immediate</strong>
                  </div>
                  <span className="term-status">
                    <span className="live-dot" /> 0 Tab Switches
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="term-output" style={{ padding: 12 }}>
                    <div className="term-label">ATS Readiness</div>
                    <div className="term-num" style={{ fontSize: 28 }}>92 / 100</div>
                    <div style={{ fontSize: 11.5, color: '#94a3b8' }}>Domain &amp; keyword verified</div>
                  </div>
                  <div className="term-output" style={{ padding: 12 }}>
                    <div className="term-label">Strict L1 Domain Gate</div>
                    <div className="term-num" style={{ fontSize: 28, color: '#34d399' }}>96 / 100</div>
                    <div style={{ fontSize: 11.5, color: '#94a3b8' }}>MCQs 50/50 &middot; Incidents 46/50</div>
                  </div>
                </div>
                <div className="term-chips">
                  <span className="term-chip">Kubernetes</span>
                  <span className="term-chip">Terraform</span>
                  <span className="term-chip">Docker</span>
                  <span className="term-chip">Jenkins CI/CD</span>
                  <span className="term-chip">AWS</span>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT: ELEVATED BOOK DEMO CARD WITH REAL DATE/TIME SLOT PICKER */}
          <div className="glass-card" style={{ borderColor: 'rgba(2, 132, 199, 0.35)' }}>
            <div style={{ marginBottom: 16 }}>
              <span className="pill pill-blue">Live Demo + Free Pilot</span>
              <h2 style={{ fontSize: 23, fontWeight: 800, margin: '8px 0 4px' }}>Schedule Your Walkthrough</h2>
              <p className="card-desc" style={{ marginBottom: 0 }}>Pick a preferred date &amp; 30-minute slot. We'll demo live on your exact target roles.</p>
            </div>

            <form className="form-stack" noValidate onSubmit={onSubmit}>
              <div className="form-row-2">
                <label className="field">Full Name *
                  <input type="text" name="name" required className={errors.name ? 'invalid' : ''} placeholder="Arjun Sharma" />
                  {errors.name && <span className="field-err">{errors.name}</span>}
                </label>
                <label className="field">Work Email *
                  <input type="email" name="email" required className={errors.email ? 'invalid' : ''} placeholder="arjun@company.com" />
                  {errors.email && <span className="field-err">{errors.email}</span>}
                </label>
              </div>

              <div className="form-row-2">
                <label className="field">Organization / Company *
                  <input type="text" name="organization" required className={errors.organization ? 'invalid' : ''} placeholder="Apex Career Academy / Acme Tech" />
                  {errors.organization && <span className="field-err">{errors.organization}</span>}
                </label>
                <label className="field">Phone / WhatsApp (Optional)
                  <input type="tel" name="phone" className={errors.phone ? 'invalid' : ''} placeholder="+91 98765 43210" />
                  {errors.phone && <span className="field-err">{errors.phone}</span>}
                </label>
              </div>

              <div className="form-row-2">
                <label className="field">Preferred Date *
                  <input type="date" name="preferredDate" value={preferredDate} min={nextBusinessDate()} onChange={(e) => setPreferredDate(e.target.value)} required />
                </label>
                <label className="field">Preferred Time Slot *
                  <select name="preferredSlot" value={preferredSlot} onChange={(e) => setPreferredSlot(e.target.value)}>
                    {TIME_SLOTS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="form-row-2">
                <label className="field">Monthly Active Candidates / Hires
                  <select name="volume" defaultValue="26-100">
                    <option value="1-25">1 – 25 (Starter / Small Team)</option>
                    <option value="26-100">26 – 100 (Growth Academy)</option>
                    <option value="101-500">101 – 500 (Scale / Staffing)</option>
                    <option value="500+">500+ (Enterprise)</option>
                    <option value="Individual">Individual Job Seeker</option>
                  </select>
                </label>
                <label className="field">I'm Interested In
                  <select name="interest" value={interest} onChange={(e) => setInterest(e.target.value)}>
                    <option value="7-Day Free Institute Pilot">7-Day Free Institute Pilot (5 Seats)</option>
                    <option value="Book Live Demo">Book a Live Demo</option>
                    <option value="Employer Hiring Console">Employer Hiring Console ($0 Pilot)</option>
                    <option value="Enterprise & White-Label">Enterprise &amp; White-Label</option>
                    <option value="API & Data Partnership">API &amp; MCP Partnership</option>
                  </select>
                </label>
              </div>

              <label className="field">Goals or Target Roles (Optional)
                <textarea name="message" rows={2} placeholder="e.g. Placing 40 DevOps & React freshers in Chennai/Bengaluru, or hiring L1-verified engineers..." />
              </label>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12.2, color: 'var(--ink-soft)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  style={{ width: 16, height: 16, marginTop: 2, flexShrink: 0, accentColor: 'var(--accent)' }}
                />
                <span>
                  I agree to the <Link to="/terms" style={{ color: 'var(--accent)', fontWeight: 600 }}>Terms &amp; Conditions</Link> and{' '}
                  <Link to="/privacy" style={{ color: 'var(--accent)', fontWeight: 600 }}>Privacy Policy</Link>.
                </span>
              </label>
              {errors.consent && <span className="field-err">{errors.consent}</span>}

              <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '12px 18px', fontSize: 14 }} disabled={busy}>
                {busy ? 'Scheduling Your Demo...' : 'Schedule 20-Min Live Demo →'}
              </button>

              <div style={{ textAlign: 'center', paddingTop: 6, borderTop: '1px solid var(--line)', fontSize: 12.5, color: 'var(--ink-soft)' }}>
                Already have a provisioned JobScout workspace?{' '}
                <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', fontWeight: 700, textDecoration: 'none' }}>
                  Sign In to Console &rarr;
                </a>
              </div>
            </form>
          </div>
        </div>
      </section>

      {/* 3-COLUMN NUMBERED AGENDA — WHAT WE'LL COVER */}
      <section className="band-full band-sand">
        <div className="container">
          <div className="eyebrow eyebrow-dash">WHAT WE&rsquo;LL COVER IN 20 MINUTES</div>
          <h2 className="sec-h2" style={{ marginBottom: 24 }}>
            A focused live walkthrough. <span className="serif-it">Zero fluff.</span>
          </h2>
          <div className="grid-3">
            <div className="glass-card">
              <span className="pill pill-blue">01 &middot; LIVE MARKETS</span>
              <h3 className="card-title">Direct ATS &amp; Portal Queues</h3>
              <p className="card-desc" style={{ marginBottom: 0 }}>
                We pull live roles for your exact domain &amp; cities across Greenhouse, Lever, Workday, RemoteOK, and Naukri/Indeed/Shine queues.
              </p>
            </div>
            <div className="glass-card">
              <span className="pill pill-green">02 &middot; REAL VERIFICATION</span>
              <h3 className="card-title">Strict L1 Screening &amp; ATS CV</h3>
              <p className="card-desc" style={{ marginBottom: 0 }}>
                See how our proctored L1 domain gate fails shallow answers, blocks tab-switching, and surfaces verified talent to employers.
              </p>
            </div>
            <div className="glass-card">
              <span className="pill pill-orange">03 &middot; INSTANT LAUNCH</span>
              <h3 className="card-title">7-Day Pilot &amp; Shortlist Links</h3>
              <p className="card-desc" style={{ marginBottom: 0 }}>
                Walk away with a clear rollout plan: your 5-seat Free Institute Pilot, white-label branding, or \$0 Forever Employer Console.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* DIRECT CHANNELS STRIP */}
      <section className="section">
        <div className="glass-card" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <span className="pill pill-blue">Direct Channels</span>
            <h3 className="card-title" style={{ marginBottom: 4 }}>Prefer email directly?</h3>
            <p className="card-desc" style={{ marginBottom: 0 }}>
              <strong>Sales &amp; Pilots:</strong> sales&#64;jobscout.app &nbsp;&middot;&nbsp; <strong>API &amp; MCP:</strong> developers&#64;jobscout.app &nbsp;&middot;&nbsp; <strong>Coverage:</strong> India, US, UK, EU, MENA &amp; APAC
            </p>
          </div>
          <Link to="/pricing" className="btn">View Transparent Pricing &rarr;</Link>
        </div>
      </section>
    </>
  );
}
