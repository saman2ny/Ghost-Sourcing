import nodemailer, { Transporter } from 'nodemailer';
import { AppEnv, ModuleName } from '@autoshortlist/shared-core';

export class MailerService {
  private readonly transporter: Transporter | null;

  constructor(private readonly env: AppEnv) {
    this.transporter = env.SMTP_HOST
      ? nodemailer.createTransport({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_PORT === 465,
          auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        })
      : null;
  }

  async sendWelcomeCredentials(params: {
    to: string;
    fullName: string;
    tempPassword: string;
    grantedModules: ModuleName[];
    grantedRegions: string[];
  }): Promise<{ sent: boolean; error?: string }> {
    if (!this.transporter) {
      return { sent: false, error: 'SMTP_HOST not configured' };
    }

    try {
      await this.transporter.sendMail({
        from: this.env.SMTP_USER || 'no-reply@autoshortlist.local',
        to: params.to,
        subject: '[AutoShortlist] Your Account Credentials',
        text: [
          `Hello ${params.fullName},`,
          '',
          'Your AutoShortlist account has been provisioned.',
          `Login URL: ${this.env.WEB_BASE_URL}/login`,
          `Email: ${params.to}`,
          `Temporary Password: ${params.tempPassword}`,
          `Granted Modules: ${params.grantedModules.join(', ')}`,
          `Granted Regions: ${params.grantedRegions.join(', ')}`,
          '',
          'You will be required to change this temporary password on your first sign-in.',
        ].join('\n'),
      });
      return { sent: true };
    } catch (err) {
      return { sent: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendApplicationReceipt(params: {
    to: string;
    candidateName: string;
    jobTitle: string;
    companyName: string;
    jobUrl: string;
    jdText: string;
    fitScore: number;
    pdfBuffer: Buffer;
    filename: string;
  }): Promise<void> {
    if (!this.transporter) return;

    await this.transporter.sendMail({
      from: this.env.SMTP_USER || 'no-reply@autoshortlist.local',
      to: params.to,
      subject: `[AutoShortlist] Applied: ${params.jobTitle} at ${params.companyName} (Fit: ${params.fitScore}%)`,
      text: [
        `Candidate: ${params.candidateName}`,
        `Company: ${params.companyName}`,
        `Job Title: ${params.jobTitle}`,
        `Fit Score: ${params.fitScore}/100`,
        `URL: ${params.jobUrl}`,
        '',
        '--- Job Description ---',
        params.jdText,
      ].join('\n'),
      attachments: [
        {
          filename: params.filename,
          content: params.pdfBuffer,
          contentType: 'application/pdf',
        },
      ],
    });
  }

  async sendGlobalApplicationReceipt(params: {
    to: string;
    candidateName: string;
    jobTitle: string;
    companyName: string;
    jobUrl: string;
    jdSummary: string;
    fitScore: number;
    matchedProof: string;
    missingGaps: string[];
    aiPitch: string;
    tailoredCvHtml: string;
    filename: string;
  }): Promise<{ sent: boolean; error?: string }> {
    if (!this.transporter) {
      return { sent: false, error: 'SMTP_HOST not configured' };
    }
    try {
      const esc = (s: string) =>
        String(s || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      const gapsHtml = (params.missingGaps || []).length
        ? `<p><strong>Gaps to prepare for:</strong> ${esc(params.missingGaps.join(', '))}</p>`
        : '';
      const html = `
        <div style="font-family:Inter,Arial,sans-serif;color:#0f172a;max-width:640px;line-height:1.5">
          <h2 style="margin:0 0 8px">Applied: ${esc(params.jobTitle)} at ${esc(params.companyName)}</h2>
          <p style="margin:0 0 12px;color:#475569">Candidate: <strong>${esc(params.candidateName)}</strong> &middot; AI Fit: <strong>${params.fitScore}%</strong></p>
          <p><a href="${esc(params.jobUrl)}" style="color:#ea580c;font-weight:600">Open Job Posting &nearr;</a></p>
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin:12px 0">
            <p style="margin:0 0 6px"><strong>Why you matched (CV proof):</strong> ${esc(params.matchedProof)}</p>
            ${gapsHtml}
          </div>
          <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px;margin:12px 0">
            <strong>Recruiter Pitch:</strong>
            <pre style="white-space:pre-wrap;font-family:inherit;margin:6px 0 0">${esc(params.aiPitch)}</pre>
          </div>
          <h4 style="margin:16px 0 6px">Job Description Summary</h4>
          <p style="color:#334155;font-size:13px;white-space:pre-line">${esc(params.jdSummary)}</p>
          <p style="color:#64748b;font-size:12px;margin-top:18px">Your per-JD Tailored CV is attached (${esc(params.filename)}). Open it in any browser and print/save as PDF anytime.</p>
        </div>
      `;
      await this.transporter.sendMail({
        from: this.env.SMTP_USER || 'no-reply@autoshortlist.local',
        to: params.to,
        subject: `[AutoShortlist Global] Applied: ${params.companyName} — ${params.jobTitle} (${params.fitScore}% Fit)`,
        html,
        attachments: [
          {
            filename: params.filename,
            content: Buffer.from(params.tailoredCvHtml, 'utf8'),
            contentType: 'text/html; charset=utf-8',
          },
        ],
      });
      return { sent: true };
    } catch (err) {
      return { sent: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendPublicSubmissionConfirmation(params: {
    to: string;
    name: string;
    refId: string;
    interest: string;
    organization: string;
  }): Promise<{ sent: boolean; error?: string }> {
    if (!this.transporter) {
      return { sent: false, error: 'SMTP_HOST not configured' };
    }
    const isCareer = params.interest.toLowerCase().includes('career');
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const subject = isCareer
      ? `[JobScout] Application Received (${params.refId}) — ${params.organization}`
      : `[JobScout] Enquiry Received (${params.refId}) — ${params.interest}`;
    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif;color:#0b0f19;max-width:580px;line-height:1.6;padding:20px;border:1px solid #e2e8f0;border-radius:16px">
        <div style="font-weight:800;font-size:18px;margin-bottom:12px">JobScout</div>
        <p style="margin:0 0 12px">Hi <strong>${esc(params.name)}</strong>,</p>
        <p style="margin:0 0 12px">Thank you for contacting JobScout. We have safely recorded your ${isCareer ? 'career application' : 'business enquiry'}.</p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px 14px;margin:14px 0;font-size:13.5px">
          <div><strong>Reference ID:</strong> ${esc(params.refId)}</div>
          <div><strong>${isCareer ? 'Role' : 'Organization'}:</strong> ${esc(params.organization)}</div>
          <div><strong>Type:</strong> ${esc(params.interest)}</div>
        </div>
        <p style="margin:0 0 10px;color:#475569;font-size:13.5px">Our team will review your submission and follow up within 1 business day.</p>
        <p style="margin:0;color:#64748b;font-size:12px">&mdash; JobScout Global Team</p>
      </div>`;
    try {
      await this.transporter.sendMail({
        from: this.env.SMTP_USER || 'no-reply@jobscout.app',
        to: params.to,
        subject,
        text: `Hi ${params.name},\n\nThank you for contacting JobScout.\nReference ID: ${params.refId}\n${isCareer ? 'Role' : 'Organization'}: ${params.organization}\nType: ${params.interest}\n\nOur team will follow up within 1 business day.\n— JobScout Global Team`,
        html,
      });
      return { sent: true };
    } catch (err) {
      return { sent: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
