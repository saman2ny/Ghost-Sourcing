import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { submitEnquiry } from '../../shared/api';
import { useToast } from '../../shared/Toast';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    document.title = 'Book a Demo & Business Enquiry — JobScout';
    setInterest(initialInterest);
  }, [initialInterest]);

  function validate(p: Record<string, string>) {
    const errs: Record<string, string> = {};
    if ((p.name || '').trim().length < 2) errs.name = 'Enter your full name (at least 2 characters).';
    if (!EMAIL_RE.test((p.email || '').trim())) errs.email = 'Enter a valid work email address.';
    const digits = (p.phone || '').replace(/\D/g, '');
    if (p.phone && (digits.length < 7 || digits.length > 15)) errs.phone = 'Enter 7–15 digits or leave blank.';
    if ((p.organization || '').trim().length < 2) errs.organization = 'Enter your organization or institute name.';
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

    setBusy(true);
    try {
      const res = await submitEnquiry(payload);
      const mailMsg = res.emailSent
        ? `Confirmation email sent to ${payload.email.trim()}.`
        : 'Saved securely. Our team will contact you within 1 business day.';
      notify('success', `Enquiry Received (${res.id})`, mailMsg);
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
      <section className="hero">
        <span className="eyebrow">Live Walkthrough &amp; Enterprise Sales</span>
        <h1>Book a live <span>JobScout demo</span></h1>
        <p>See how academies and staffing teams worldwide automate multi-portal applications, ATS CV tailoring, and placement reporting in one console.</p>
      </section>

      <section className="section">
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="glass-card">
            <h2 style={{ fontSize: 24, fontWeight: 800, marginBottom: 6 }}>Submit Business Enquiry</h2>
            <p className="card-desc" style={{ marginBottom: 18 }}>Fill in your details and our onboarding team will respond within 1 business day.</p>

            <form className="form-stack" noValidate onSubmit={onSubmit}>
              <div className="form-row-2">
                <label className="field">Full Name *
                  <input type="text" name="name" required className={errors.name ? 'invalid' : ''} placeholder="Alex Morgan" />
                  {errors.name && <span className="field-err">{errors.name}</span>}
                </label>
                <label className="field">Work Email *
                  <input type="email" name="email" required className={errors.email ? 'invalid' : ''} placeholder="alex@globalacademy.com" />
                  {errors.email && <span className="field-err">{errors.email}</span>}
                </label>
              </div>

              <div className="form-row-2">
                <label className="field">Phone / WhatsApp
                  <input type="tel" name="phone" className={errors.phone ? 'invalid' : ''} placeholder="+1 (555) 234-5678" />
                  {errors.phone && <span className="field-err">{errors.phone}</span>}
                </label>
                <label className="field">Organization / Institute Name *
                  <input type="text" name="organization" required className={errors.organization ? 'invalid' : ''} placeholder="Apex Career Academy" />
                  {errors.organization && <span className="field-err">{errors.organization}</span>}
                </label>
              </div>

              <div className="form-row-2">
                <label className="field">Monthly Active Candidates
                  <select name="volume" defaultValue="26-100">
                    <option value="1-25">1 – 25 Candidates (Starter)</option>
                    <option value="26-100">26 – 100 Candidates (Growth)</option>
                    <option value="101-500">101 – 500 Candidates (Scale)</option>
                    <option value="500+">500+ Candidates (Enterprise)</option>
                    <option value="Individual">Individual Job Seeker</option>
                  </select>
                </label>
                <label className="field">Enquiry Type
                  <select name="interest" value={interest} onChange={(e) => setInterest(e.target.value)}>
                    <option value="7-Day Free Institute Pilot">7-Day Free Institute Pilot (5 Seats)</option>
                    <option value="Book Live Demo">Book a Live Demo</option>
                    <option value="Enterprise & White-Label">Enterprise &amp; White-Label</option>
                    <option value="API & Data Partnership">API &amp; Data Partnership</option>
                    <option value="Pricing & Custom Quote">Pricing &amp; Custom Quote</option>
                  </select>
                </label>
              </div>

              <label className="field">Goals &amp; Requirements
                <textarea name="message" rows={4} placeholder="Tell us about your target roles, regions (US, UK, EU, MENA, APAC), or portals (Indeed, Direct ATS, Regional)..." />
              </label>

              <div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Submitting...' : 'Request Live Demo'}
                </button>
              </div>
            </form>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div className="glass-card">
              <span className="pill pill-orange">What Happens Next</span>
              <h3 className="card-title">20-Minute Tailored Walkthrough</h3>
              <ul className="check-list" style={{ marginBottom: 0 }}>
                <li>Live preview of Industry Talent Markets for your target regions</li>
                <li>Demo of Global ATS, Indeed &amp; multi-portal apply queues</li>
                <li>White-label branding, L1 screening &amp; workspace role setup review</li>
                <li>Custom seat &amp; AI token pricing proposal in USD (excl. taxes)</li>
              </ul>
            </div>

            <div className="glass-card">
              <span className="pill pill-blue">Direct Channels</span>
              <h3 className="card-title">Connect with JobScout</h3>
              <p className="card-desc"><strong>Sales &amp; Onboarding:</strong> sales@jobscout.app</p>
              <p className="card-desc" style={{ marginTop: 6 }}><strong>API &amp; Integrations:</strong> developers@jobscout.app</p>
              <p className="card-desc" style={{ marginTop: 6 }}><strong>Global Coverage:</strong> Americas, Europe, UK, MENA, APAC &amp; Remote Worldwide</p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
