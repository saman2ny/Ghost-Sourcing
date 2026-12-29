/**
 * ============================================================================
 * Notification Outbox, SSE Pub/Sub, Email & Optional Web Push Service
 * (`notification.service.ts`)
 * ============================================================================
 * - Deduplicated in-app notifications via `notifications.dedupe_key`.
 * - Publishes real-time SSE events over Redis channel `notif:user:<userId>`.
 * - Zero-cost local email delivery (`MAIL_PROVIDER=console` default, or
 *   `smtp` pointing to Mailpit, `resend`, `brevo` via env vars).
 * - Optional Web Push seam (skipped cleanly when VAPID env vars are unset).
 * - Never logs SMTP passwords, API keys, VAPID keys, or private chat content.
 * ============================================================================
 */

import nodemailer from 'nodemailer';
import Redis from 'ioredis';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { stripCrlf } from './icsGenerator.service';

export type NotificationEventType =
  | 'challenge_paused'
  | 'application_submitted'
  | 'application_failed'
  | 'mutual_match'
  | 'match_message'
  | 'interview_proposed'
  | 'interview_accepted'
  | 'interview_declined'
  | 'interview_rescheduled'
  | 'interview_canceled';

export interface EmitNotificationInput {
  tenantId: string;
  recipientUserId: string;
  recipientEmail?: string | null;
  audience: 'candidate' | 'recruiter';
  eventType: NotificationEventType;
  title: string;
  body: string;
  actionUrl?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  dedupeKey?: string | null;
  icsAttachment?: { filename: string; content: string } | null;
}

export function sanitizeActionUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const s = stripCrlf(raw, 200);
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  return s;
}

function categoryEnabled(
  prefs: Record<string, unknown> | null,
  eventType: NotificationEventType
): boolean {
  if (!prefs) return true;
  if (eventType === 'challenge_paused') return prefs.challenge_alerts !== false;
  if (eventType === 'application_submitted' || eventType === 'application_failed') {
    return prefs.submission_alerts !== false;
  }
  if (eventType === 'mutual_match' || eventType === 'match_message') {
    return prefs.match_alerts !== false;
  }
  return prefs.interview_alerts !== false;
}

async function sendEmailViaProvider(params: {
  to: string;
  subject: string;
  text: string;
  icsAttachment?: { filename: string; content: string } | null;
}): Promise<{ provider: string; status: 'sent' | 'failed' | 'skipped'; messageId?: string; error?: string }> {
  const provider = String(process.env.MAIL_PROVIDER || (process.env.SMTP_HOST ? 'smtp' : 'console'))
    .trim()
    .toLowerCase();
  const from = stripCrlf(process.env.MAIL_FROM || process.env.SMTP_USER || 'JobScout <no-reply@jobscout.ai>', 120);
  const subject = stripCrlf(params.subject, 160);
  const to = stripCrlf(params.to, 160);

  if (!to || !to.includes('@')) {
    return { provider, status: 'skipped', error: 'Recipient email missing' };
  }

  if (provider === 'console') {
    console.log(`[mail:console] to=${to} subject="${subject}"`);
    return { provider: 'console', status: 'sent', messageId: `console_${Date.now()}` };
  }

  if (provider === 'smtp') {
    const host = String(process.env.SMTP_HOST || '').trim();
    const port = Number(process.env.SMTP_PORT || 1025);
    if (!host) {
      return { provider: 'smtp', status: 'skipped', error: 'SMTP_HOST not configured' };
    }
    try {
      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
          : undefined,
      });
      const info = await transporter.sendMail({
        from,
        to,
        subject,
        text: params.text,
        attachments: params.icsAttachment
          ? [
              {
                filename: stripCrlf(params.icsAttachment.filename, 80),
                content: params.icsAttachment.content,
                contentType: 'text/calendar; charset=utf-8; method=REQUEST',
              },
            ]
          : undefined,
      });
      return { provider: 'smtp', status: 'sent', messageId: info.messageId || `smtp_${Date.now()}` };
    } catch (err) {
      return { provider: 'smtp', status: 'failed', error: err instanceof Error ? err.message : 'SMTP error' };
    }
  }

  if (provider === 'resend') {
    const key = String(process.env.RESEND_API_KEY || '').trim();
    if (!key) return { provider: 'resend', status: 'skipped', error: 'RESEND_API_KEY not set' };
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ from, to: [to], subject, text: params.text }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!r.ok) return { provider: 'resend', status: 'failed', error: data.message || `HTTP ${r.status}` };
      return { provider: 'resend', status: 'sent', messageId: data.id || `resend_${Date.now()}` };
    } catch (err) {
      return { provider: 'resend', status: 'failed', error: err instanceof Error ? err.message : 'Resend error' };
    }
  }

  if (provider === 'brevo') {
    const key = String(process.env.BREVO_API_KEY || '').trim();
    if (!key) return { provider: 'brevo', status: 'skipped', error: 'BREVO_API_KEY not set' };
    try {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': key },
        body: JSON.stringify({
          sender: { email: from.match(/<([^>]+)>/)?.[1] || from, name: 'JobScout' },
          to: [{ email: to }],
          subject,
          textContent: params.text,
        }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await r.json().catch(() => ({}))) as { messageId?: string; message?: string };
      if (!r.ok) return { provider: 'brevo', status: 'failed', error: data.message || `HTTP ${r.status}` };
      return { provider: 'brevo', status: 'sent', messageId: data.messageId || `brevo_${Date.now()}` };
    } catch (err) {
      return { provider: 'brevo', status: 'failed', error: err instanceof Error ? err.message : 'Brevo error' };
    }
  }

  return { provider, status: 'skipped', error: `Unsupported MAIL_PROVIDER: ${provider}` };
}

export async function emitNotification(
  supabase: SupabaseClient,
  redis: Redis | undefined,
  input: EmitNotificationInput
): Promise<{ id: string | null; deduplicated?: boolean; skipped?: boolean }> {
  const { data: prefs } = await supabase
    .from('notification_preferences')
    .select('*')
    .eq('user_id', input.recipientUserId)
    .single();

  if (!categoryEnabled(prefs as Record<string, unknown> | null, input.eventType)) {
    return { id: null, skipped: true };
  }

  const dedupeKey = input.dedupeKey ? stripCrlf(input.dedupeKey, 160) : null;
  if (dedupeKey) {
    const { data: existing } = await supabase
      .from('notifications')
      .select('id')
      .eq('dedupe_key', dedupeKey)
      .single();
    if (existing?.id) {
      return { id: String(existing.id), deduplicated: true };
    }
  }

  const title = stripCrlf(input.title, 160);
  const body = stripCrlf(input.body, 500);
  const actionUrl = sanitizeActionUrl(input.actionUrl);

  const { data: inserted, error } = await supabase
    .from('notifications')
    .insert({
      tenant_id: input.tenantId,
      recipient_user_id: input.recipientUserId,
      audience: input.audience,
      event_type: input.eventType,
      title,
      body,
      action_url: actionUrl,
      entity_type: input.entityType || null,
      entity_id: input.entityId || null,
      dedupe_key: dedupeKey,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    return { id: null };
  }

  // Publish real-time SSE event over Redis pub/sub
  if (redis && (!prefs || prefs.in_app_enabled !== false)) {
    try {
      await redis.publish(
        `notif:user:${input.recipientUserId}`,
        JSON.stringify({
          type: 'notification',
          notification: {
            id: inserted.id,
            event_type: inserted.event_type,
            title: inserted.title,
            body: inserted.body,
            action_url: inserted.action_url,
            is_read: false,
            created_at: inserted.created_at,
          },
        })
      );
    } catch { /* non-fatal */ }
  }

  // Email delivery (outbox tracked in notification_deliveries)
  const emailAllowed = !prefs || prefs.email_enabled !== false;
  if (emailAllowed) {
    let toEmail = input.recipientEmail || '';
    if (!toEmail) {
      const { data: u } = await supabase
        .from('platform_users')
        .select('email')
        .eq('id', input.recipientUserId)
        .single();
      toEmail = u?.email ? String(u.email) : '';
    }
    const mailRes = await sendEmailViaProvider({
      to: toEmail,
      subject: `[JobScout] ${title}`,
      text: `${body}${actionUrl ? `\n\nOpen in JobScout: ${actionUrl}` : ''}`,
      icsAttachment: input.icsAttachment || null,
    });
    await supabase.from('notification_deliveries').upsert(
      {
        notification_id: inserted.id,
        channel: 'email',
        provider: mailRes.provider,
        status: mailRes.status,
        attempt_count: 1,
        provider_message_id: mailRes.messageId || null,
        last_error: mailRes.error || null,
        sent_at: mailRes.status === 'sent' ? new Date().toISOString() : null,
      },
      { onConflict: 'notification_id,channel' }
    );
  }

  // Optional Web Push seam (skipped cleanly when VAPID env vars are unset)
  if (prefs?.push_enabled === true) {
    const hasVapid = Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
    await supabase.from('notification_deliveries').upsert(
      {
        notification_id: inserted.id,
        channel: 'push',
        provider: 'web_push',
        status: hasVapid ? 'pending' : 'skipped',
        attempt_count: 0,
        last_error: hasVapid ? null : 'VAPID keys not configured',
      },
      { onConflict: 'notification_id,channel' }
    );
  }

  return { id: String(inserted.id) };
}
