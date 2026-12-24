import { useEffect, useState, type FormEvent } from 'react';
import { submitEnquiry } from '../../shared/api';
import { useToast } from '../../shared/Toast';

const ROLES = [
  { badge: 'Engineering · Remote Worldwide', badgeClass: 'pill pill-orange', title: 'Senior Rust & Distributed Systems Engineer', desc: 'Own our high-throughput Talent Markets search engine, deduplication pipelines, and sub-50ms Rust microservices.' },
  { badge: 'Frontend · Remote Worldwide', badgeClass: 'pill pill-blue', title: 'Lead React & Angular Design Systems Engineer', desc: 'Craft fast, responsive micro-frontend dashboards and Liquid Glass interfaces across all JobScout consoles.' },
  { badge: 'AI & Data · Remote (Americas / EMEA / APAC)', badgeClass: 'pill pill-green', title: 'Applied AI Engineer (ATS & Interview Intelligence)', desc: 'Improve CV keyword scoring, role classification accuracy, and structured mock interview feedback loops.' },
  { badge: 'Growth · Global Partnerships (Remote)', badgeClass: 'pill', title: 'B2B Partnerships Manager (Global Academies)', desc: 'Onboard leading career academies, university placement cells, and staffing agencies onto JobScout Growth and Enterprise plans.' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function CareersMfe() {
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState(ROLES[0].title);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    document.title = 'Careers — JobScout Platform';
  }, []);

  function validate(p: Record<string, string>) {
    const errs: Record<string, string> = {};
    if ((p.name || '').trim().length < 2) errs.name = 'Enter your full name (at least 2 characters).';
    if (!EMAIL_RE.test((p.email || '').trim())) errs.email = 'Enter a valid email address.';
    const digits = (p.phone || '').replace(/\D/g, '');
    if (p.phone && (digits.length < 7 || digits.length > 15)) errs.phone = 'Enter 7–15 digits or leave blank.';
    if ((p.message || '').trim().length < 10) errs.message = 'Include your LinkedIn/GitHub URL and a brief note (min 10 chars).';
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
        : 'Saved securely to our recruiting database.';
      notify('success', `Application Submitted (${res.id})`, mailMsg);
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
        <span className="eyebrow">We Are Hiring &middot; Remote Worldwide</span>
        <h1>Help millions of candidates <span>land offers faster</span></h1>
        <p>We are a lean, product-obsessed engineering and go-to-market team shipping high-impact placement software used daily by organizations and job seekers worldwide.</p>
      </section>

      <section className="section">
        <div className="grid-2">
          {ROLES.map((r) => (
            <div key={r.title} className="glass-card">
              <span className={r.badgeClass}>{r.badge}</span>
              <h3 className="card-title">{r.title}</h3>
              <p className="card-desc">{r.desc}</p>
              <a href="#apply-careers" className="btn" style={{ marginTop: 14 }} onClick={() => setRole(r.title)}>
                Apply Now &rarr;
              </a>
            </div>
          ))}
        </div>
      </section>

      <section className="section" id="apply-careers">
        <div className="glass-card" style={{ maxWidth: 760, margin: '0 auto' }}>
          <span className="pill pill-orange">Quick Application</span>
          <h2 style={{ fontSize: 26, fontWeight: 800, margin: '8px 0 6px' }}>Apply to Join JobScout</h2>
          <p className="card-desc" style={{ marginBottom: 18 }}>Share your details and portfolio or LinkedIn link. Every application is reviewed confidentially by our team.</p>

          <form className="form-stack" noValidate onSubmit={onSubmit}>
            <input type="hidden" name="interest" value="Careers Application" />
            <div className="form-row-2">
              <label className="field">Full Name *
                <input type="text" name="name" required className={errors.name ? 'invalid' : ''} placeholder="Your full name" />
                {errors.name && <span className="field-err">{errors.name}</span>}
              </label>
              <label className="field">Email Address *
                <input type="email" name="email" required className={errors.email ? 'invalid' : ''} placeholder="you@domain.com" />
                {errors.email && <span className="field-err">{errors.email}</span>}
              </label>
            </div>
            <div className="form-row-2">
              <label className="field">Phone / WhatsApp
                <input type="tel" name="phone" className={errors.phone ? 'invalid' : ''} placeholder="+1 (555) 234-5678" />
                {errors.phone && <span className="field-err">{errors.phone}</span>}
              </label>
              <label className="field">Role Applying For *
                <select name="organization" required value={role} onChange={(e) => setRole(e.target.value)}>
                  {ROLES.map((r) => <option key={r.title} value={r.title}>{r.title}</option>)}
                  <option value="General Application">General Application</option>
                </select>
              </label>
            </div>
            <label className="field">LinkedIn / GitHub / Portfolio &amp; Note *
              <textarea name="message" rows={4} required className={errors.message ? 'invalid' : ''} placeholder="Share your LinkedIn/GitHub URL and a brief note on what you have built..." />
              {errors.message && <span className="field-err">{errors.message}</span>}
            </label>
            <div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </form>
        </div>
      </section>
    </>
  );
}
