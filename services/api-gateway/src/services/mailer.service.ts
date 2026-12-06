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
}
