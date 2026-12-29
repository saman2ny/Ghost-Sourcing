import { FormEvent, useState } from 'react';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fieldInputStyle(hasErr: boolean) {
  return {
    padding: '10px 12px',
    borderRadius: 8,
    border: hasErr ? '1.5px solid #be123c' : '1px solid #cbd5e1',
    background: '#fff',
    fontSize: 14,
  };
}

export function HiringIntakeMfe() {
  const [title, setTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [applicationEmail, setApplicationEmail] = useState('');
  const [rawLocationText, setRawLocationText] = useState('');
  const [workMode, setWorkMode] = useState('unknown');
  const [skillsText, setSkillsText] = useState('');
  const [summaryText, setSummaryText] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState(''); // Honeypot
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validateField(name: string, val: string): string {
    const v = val.trim();
    if (name === 'title') {
      if (v.length < 3) return 'Role title must be at least 3 characters.';
      if (v.length > 180) return 'Role title must be 180 characters or fewer.';
    }
    if (name === 'companyName') {
      if (v.length < 2) return 'Company name must be at least 2 characters.';
      if (v.length > 160) return 'Company name must be 160 characters or fewer.';
    }
    if (name === 'applicationEmail') {
      if (!v || !EMAIL_RE.test(v)) return 'Enter a valid corporate email address (e.g. careers@company.com).';
    }
    if (name === 'rawLocationText' && v.length > 200) {
      return 'Location must be 200 characters or fewer.';
    }
    if (name === 'skillsText') {
      const items = v.split(',').map((s) => s.trim()).filter(Boolean);
      if (items.length > 20) return 'Please list at most 20 skills.';
    }
    if (name === 'summaryText' && v.length > 1200) {
      return 'Role summary must be 1,200 characters or fewer.';
    }
    return '';
  }

  function handleBlur(name: string, val: string) {
    setErrors((prev) => ({ ...prev, [name]: validateField(name, val) }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const nextErrors: Record<string, string> = {
      title: validateField('title', title),
      companyName: validateField('companyName', companyName),
      applicationEmail: validateField('applicationEmail', applicationEmail),
      rawLocationText: validateField('rawLocationText', rawLocationText),
      skillsText: validateField('skillsText', skillsText),
      summaryText: validateField('summaryText', summaryText),
    };
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      setStatus({ type: 'err', msg: 'Please fix the highlighted fields before submitting.' });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const resp = await fetch('/api/v1/public/hiring-intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          companyName: companyName.trim(),
          applicationEmail: applicationEmail.trim().toLowerCase(),
          rawLocationText: rawLocationText.trim(),
          workMode,
          skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
          summaryText: summaryText.trim(),
          website_url: websiteUrl,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setStatus({ type: 'err', msg: data.error || 'Submission rejected.' });
      } else {
        setStatus({ type: 'ok', msg: data.message || 'Submitted for moderation review.' });
        setTitle('');
        setCompanyName('');
        setApplicationEmail('');
        setRawLocationText('');
        setSkillsText('');
        setSummaryText('');
        setErrors({});
      }
    } catch {
      setStatus({ type: 'err', msg: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section style={{ maxWidth: 720, margin: '0 auto', padding: '112px 20px 120px' }}>
      <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 999, background: 'var(--brand-primary-soft, #e0f2fe)', color: 'var(--brand-primary-ink, #0c4a6e)', fontWeight: 600, fontSize: 12, marginBottom: 10 }}>
        Recruiter Self-Submission
      </span>
      <h1 style={{ margin: '0 0 8px', color: 'var(--brand-navy, #0f172a)' }}>Submit an Open Role</h1>
      <p style={{ margin: '0 0 24px', color: '#475569' }}>
        Verified corporate-email openings enter our moderation queue before publishing. No personal bios or profile photos are stored.
      </p>

      <form noValidate onSubmit={onSubmit} style={{ background: 'var(--surface-card, #fff)', border: '1px solid #e2e8f0', borderRadius: 14, padding: 24, display: 'grid', gap: 14 }}>
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          style={{ display: 'none' }}
          aria-hidden="true"
        />

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Role Title *
          <input
            value={title}
            maxLength={180}
            placeholder="e.g. Senior Backend Engineer"
            onChange={(e) => setTitle(e.target.value)}
            onBlur={(e) => handleBlur('title', e.target.value)}
            style={fieldInputStyle(Boolean(errors.title))}
          />
          {errors.title && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.title}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Company Name *
          <input
            value={companyName}
            maxLength={160}
            placeholder="e.g. Acme Tech"
            onChange={(e) => setCompanyName(e.target.value)}
            onBlur={(e) => handleBlur('companyName', e.target.value)}
            style={fieldInputStyle(Boolean(errors.companyName))}
          />
          {errors.companyName && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.companyName}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Corporate Application Email * (MX-verified domain required)
          <input
            type="email"
            value={applicationEmail}
            maxLength={160}
            placeholder="e.g. careers@company.com"
            onChange={(e) => setApplicationEmail(e.target.value)}
            onBlur={(e) => handleBlur('applicationEmail', e.target.value)}
            style={fieldInputStyle(Boolean(errors.applicationEmail))}
          />
          {errors.applicationEmail && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.applicationEmail}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Location (City, Country)
          <input
            value={rawLocationText}
            maxLength={200}
            placeholder="e.g. Bengaluru, India or Toronto, Canada"
            onChange={(e) => setRawLocationText(e.target.value)}
            onBlur={(e) => handleBlur('rawLocationText', e.target.value)}
            style={fieldInputStyle(Boolean(errors.rawLocationText))}
          />
          {errors.rawLocationText && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.rawLocationText}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Work Mode
          <select value={workMode} onChange={(e) => setWorkMode(e.target.value)} style={fieldInputStyle(false)}>
            <option value="unknown">Unspecified</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Key Skills (comma-separated, up to 20)
          <input
            value={skillsText}
            placeholder="e.g. TypeScript, PostgreSQL, Docker"
            onChange={(e) => setSkillsText(e.target.value)}
            onBlur={(e) => handleBlur('skillsText', e.target.value)}
            style={fieldInputStyle(Boolean(errors.skillsText))}
          />
          {errors.skillsText && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.skillsText}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Role Summary ({summaryText.length}/1200)
          <textarea
            rows={4}
            maxLength={1200}
            value={summaryText}
            onChange={(e) => setSummaryText(e.target.value)}
            onBlur={(e) => handleBlur('summaryText', e.target.value)}
            style={fieldInputStyle(Boolean(errors.summaryText))}
          />
          {errors.summaryText && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.summaryText}</span>}
        </label>

        <button
          type="submit"
          disabled={submitting}
          style={{ padding: '12px 18px', borderRadius: 10, border: 'none', background: 'var(--brand-primary, #0284c7)', color: '#fff', fontWeight: 700, cursor: 'pointer', minHeight: 44 }}
        >
          {submitting ? 'Submitting...' : 'Submit for Verification'}
        </button>

        {status && (
          <div style={{ padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, background: status.type === 'ok' ? '#dcfce7' : '#ffe4e6', color: status.type === 'ok' ? '#166534' : '#9f1239' }}>
            {status.msg}
          </div>
        )}
      </form>
    </section>
  );
}

export function TakedownRequestMfe() {
  const [requesterEmail, setRequesterEmail] = useState('');
  const [targetPostId, setTargetPostId] = useState('');
  const [targetDomainOrEmail, setTargetDomainOrEmail] = useState('');
  const [reason, setReason] = useState('');
  const [companyFax, setCompanyFax] = useState(''); // Honeypot
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function validateAll(): Record<string, string> {
    const next: Record<string, string> = {};
    const email = requesterEmail.trim();
    const postId = targetPostId.trim();
    const target = targetDomainOrEmail.trim();
    const rsn = reason.trim();

    if (!email || !EMAIL_RE.test(email)) {
      next.requesterEmail = 'Enter a valid email address.';
    }
    if (postId && !UUID_RE.test(postId)) {
      next.targetPostId = 'Target Post ID must be a valid UUID (or leave blank).';
    }
    if (!postId && !target) {
      next.targetDomainOrEmail = 'Provide either a Target Post ID or the target email/domain to opt out.';
    } else if (target && !EMAIL_RE.test(target) && !DOMAIN_RE.test(target)) {
      next.targetDomainOrEmail = 'Enter a valid email address (e.g. hr@company.com) or domain (e.g. company.com).';
    }
    if (rsn.length < 10) {
      next.reason = 'Please provide a brief reason (at least 10 characters).';
    } else if (rsn.length > 1000) {
      next.reason = 'Reason must be 1,000 characters or fewer.';
    }
    return next;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const nextErrors = validateAll();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setStatus({ type: 'err', msg: 'Please fix the highlighted fields before submitting.' });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const resp = await fetch('/api/v1/public/takedown-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requesterEmail: requesterEmail.trim().toLowerCase(),
          targetPostId: targetPostId.trim() || undefined,
          targetDomainOrEmail: targetDomainOrEmail.trim().toLowerCase() || undefined,
          reason: reason.trim(),
          company_fax: companyFax,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setStatus({ type: 'err', msg: data.error || 'Could not submit request.' });
      } else {
        setStatus({ type: 'ok', msg: data.message || 'Takedown request submitted.' });
        setTargetPostId('');
        setTargetDomainOrEmail('');
        setReason('');
        setErrors({});
      }
    } catch {
      setStatus({ type: 'err', msg: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section style={{ maxWidth: 680, margin: '0 auto', padding: '112px 20px 120px' }}>
      <span style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 999, background: 'var(--brand-primary-soft, #e0f2fe)', color: 'var(--brand-primary-ink, #0c4a6e)', fontWeight: 600, fontSize: 12, marginBottom: 10 }}>
        Data Minimization &amp; Opt-Out
      </span>
      <h1 style={{ margin: '0 0 8px', color: 'var(--brand-navy, #0f172a)' }}>Takedown / Opt-Out Request</h1>
      <p style={{ margin: '0 0 24px', color: '#475569' }}>
        Request removal of an imported hiring post or opt out an application email/domain. Domain-matched requests suppress the referenced post immediately.
      </p>

      <form noValidate onSubmit={onSubmit} style={{ background: 'var(--surface-card, #fff)', border: '1px solid #e2e8f0', borderRadius: 14, padding: 24, display: 'grid', gap: 14 }}>
        <input
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={companyFax}
          onChange={(e) => setCompanyFax(e.target.value)}
          style={{ display: 'none' }}
          aria-hidden="true"
        />

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Your Email Address *
          <input
            type="email"
            value={requesterEmail}
            maxLength={160}
            placeholder="e.g. legal@company.com"
            onChange={(e) => setRequesterEmail(e.target.value)}
            onBlur={() => setErrors(validateAll())}
            style={fieldInputStyle(Boolean(errors.requesterEmail))}
          />
          {errors.requesterEmail && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.requesterEmail}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Target Post ID (UUID, optional)
          <input
            value={targetPostId}
            placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
            onChange={(e) => setTargetPostId(e.target.value)}
            onBlur={() => setErrors(validateAll())}
            style={fieldInputStyle(Boolean(errors.targetPostId))}
          />
          {errors.targetPostId && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.targetPostId}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Target Application Email or Domain
          <input
            value={targetDomainOrEmail}
            maxLength={160}
            placeholder="e.g. careers@company.com or company.com"
            onChange={(e) => setTargetDomainOrEmail(e.target.value)}
            onBlur={() => setErrors(validateAll())}
            style={fieldInputStyle(Boolean(errors.targetDomainOrEmail))}
          />
          {errors.targetDomainOrEmail && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.targetDomainOrEmail}</span>}
        </label>

        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Reason * ({reason.length}/1000)
          <textarea
            rows={4}
            maxLength={1000}
            placeholder="Explain which role or domain should be removed..."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => setErrors(validateAll())}
            style={fieldInputStyle(Boolean(errors.reason))}
          />
          {errors.reason && <span style={{ color: '#be123c', fontSize: 12, fontWeight: 500 }}>{errors.reason}</span>}
        </label>

        <button
          type="submit"
          disabled={submitting}
          style={{ padding: '12px 18px', borderRadius: 10, border: 'none', background: 'var(--brand-primary, #0284c7)', color: '#fff', fontWeight: 700, cursor: 'pointer', minHeight: 44 }}
        >
          {submitting ? 'Submitting...' : 'Submit Takedown Request'}
        </button>

        {status && (
          <div style={{ padding: '10px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, background: status.type === 'ok' ? '#dcfce7' : '#ffe4e6', color: status.type === 'ok' ? '#166534' : '#9f1239' }}>
            {status.msg}
          </div>
        )}
      </form>
    </section>
  );
}
