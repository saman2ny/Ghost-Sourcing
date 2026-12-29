import { FormEvent, useState } from 'react';

export function HiringIntakeMfe() {
  const [title, setTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [applicationEmail, setApplicationEmail] = useState('');
  const [rawLocationText, setRawLocationText] = useState('');
  const [workMode, setWorkMode] = useState('unknown');
  const [skillsText, setSkillsText] = useState('');
  const [summaryText, setSummaryText] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState(''); // Honeypot
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatus(null);
    try {
      const resp = await fetch('/api/v1/public/hiring-intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          companyName,
          applicationEmail,
          rawLocationText,
          workMode,
          skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
          summaryText,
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

      <form onSubmit={onSubmit} style={{ background: 'var(--surface-card, #fff)', border: '1px solid #e2e8f0', borderRadius: 14, padding: 24, display: 'grid', gap: 14 }}>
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
          <input required value={title} onChange={(e) => setTitle(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Company Name *
          <input required value={companyName} onChange={(e) => setCompanyName(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Corporate Application Email *
          <input required type="email" value={applicationEmail} onChange={(e) => setApplicationEmail(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Location (City, Country)
          <input value={rawLocationText} onChange={(e) => setRawLocationText(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Work Mode
          <select value={workMode} onChange={(e) => setWorkMode(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }}>
            <option value="unknown">Unspecified</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Key Skills (comma-separated)
          <input value={skillsText} onChange={(e) => setSkillsText(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Role Summary
          <textarea rows={4} value={summaryText} onChange={(e) => setSummaryText(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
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
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatus(null);
    try {
      const resp = await fetch('/api/v1/public/takedown-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requesterEmail,
          targetPostId: targetPostId || undefined,
          targetDomainOrEmail: targetDomainOrEmail || undefined,
          reason,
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

      <form onSubmit={onSubmit} style={{ background: 'var(--surface-card, #fff)', border: '1px solid #e2e8f0', borderRadius: 14, padding: 24, display: 'grid', gap: 14 }}>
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
          <input required type="email" value={requesterEmail} onChange={(e) => setRequesterEmail(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Target Post ID (UUID, optional)
          <input value={targetPostId} onChange={(e) => setTargetPostId(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Target Application Email or Domain
          <input value={targetDomainOrEmail} onChange={(e) => setTargetDomainOrEmail(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
        </label>
        <label style={{ display: 'grid', gap: 6, fontSize: 13, fontWeight: 600 }}>
          Reason *
          <textarea required rows={4} value={reason} onChange={(e) => setReason(e.target.value)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid #cbd5e1' }} />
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
