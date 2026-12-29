/**
 * ============================================================================
 * Provider-Agnostic Billing & HMAC Webhook Verifier (`billingProviders.ts`)
 * ============================================================================
 * Supports:
 *   - `mock`    (local Docker self-serve checkout & instant activation)
 *   - `paddle`  (Global USD — HMAC-SHA256 `Paddle-Signature` verification)
 *   - `dodo`    (India INR / UPI — HMAC-SHA256 `webhook-signature` verification)
 *   - `invoice` (Enterprise custom contract / manual invoicing)
 * Zero heavy vendor SDKs; uses Node built-in `crypto` + native `fetch`.
 * ============================================================================
 */

import crypto from 'node:crypto';

export type BillingProviderName = 'mock' | 'paddle' | 'dodo' | 'invoice';

export function getActiveBillingProvider(currency: 'INR' | 'USD'): BillingProviderName {
  const configured = (process.env.BILLING_PROVIDER || 'mock').trim().toLowerCase();
  if (configured === 'paddle' && currency === 'USD' && process.env.PADDLE_API_KEY) return 'paddle';
  if (configured === 'dodo' && currency === 'INR' && process.env.DODO_API_KEY) return 'dodo';
  if (configured === 'auto') {
    if (currency === 'INR' && process.env.DODO_API_KEY) return 'dodo';
    if (currency === 'USD' && process.env.PADDLE_API_KEY) return 'paddle';
  }
  return 'mock';
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.trim().toLowerCase());
  const bufB = Buffer.from(b.trim().toLowerCase());
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies incoming provider webhook HMAC-SHA256 signatures cleanly without vendor SDKs.
 */
export function verifyWebhookSignature(
  provider: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>
): { ok: boolean; reason?: string } {
  if (provider === 'mock') {
    const secret = process.env.MOCK_WEBHOOK_SECRET || 'mock_dev_webhook_secret';
    const sig = String(headers['x-mock-signature'] || '').trim();
    if (!sig) return { ok: false, reason: 'Missing x-mock-signature header.' };
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return timingSafeHexEqual(sig, expected)
      ? { ok: true }
      : { ok: false, reason: 'Invalid mock HMAC signature.' };
  }

  if (provider === 'paddle') {
    const secret = process.env.PADDLE_WEBHOOK_SECRET || '';
    if (!secret) return { ok: false, reason: 'PADDLE_WEBHOOK_SECRET is not configured.' };
    const header = String(headers['paddle-signature'] || '');
    // Paddle format: "ts=1700000000;h1=<hex>"
    const parts = Object.fromEntries(header.split(';').map((kv) => kv.split('=').map((s) => s.trim())));
    if (!parts.ts || !parts.h1) return { ok: false, reason: 'Malformed Paddle-Signature header.' };
    const expected = crypto.createHmac('sha256', secret).update(`${parts.ts}:${rawBody}`).digest('hex');
    return timingSafeHexEqual(parts.h1, expected)
      ? { ok: true }
      : { ok: false, reason: 'Invalid Paddle HMAC signature.' };
  }

  if (provider === 'dodo') {
    const secret = process.env.DODO_WEBHOOK_SECRET || '';
    if (!secret) return { ok: false, reason: 'DODO_WEBHOOK_SECRET is not configured.' };
    const sig = String(headers['webhook-signature'] || headers['x-dodo-signature'] || '').trim();
    const webhookId = String(headers['webhook-id'] || '').trim();
    const ts = String(headers['webhook-timestamp'] || '').trim();
    if (!sig) return { ok: false, reason: 'Missing Dodo webhook-signature header.' };
    const signedPayload = webhookId && ts ? `${webhookId}.${ts}.${rawBody}` : rawBody;
    const expectedHex = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
    const expectedB64 = crypto.createHmac('sha256', secret).update(signedPayload).digest('base64');
    const cleanSig = sig.replace(/^v1,/, '').trim();
    return timingSafeHexEqual(cleanSig, expectedHex) || cleanSig === expectedB64
      ? { ok: true }
      : { ok: false, reason: 'Invalid Dodo HMAC signature.' };
  }

  return { ok: false, reason: `Unsupported webhook provider: ${provider}` };
}
