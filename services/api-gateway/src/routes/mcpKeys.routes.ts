/**
 * ============================================================================
 * Paid MCP API Keys & Credit Metering (`mcpKeys.routes.ts`)
 * ============================================================================
 * - Enforces paid Bearer / x-api-key authentication for `POST /mcp`.
 * - Meters credits per MCP tool call (1-5 credits) and returns HTTP 402
 *   Payment Required when a tenant's credit balance is exhausted.
 * - Lets Institutes, Employers, and Super Admin mint, list, top-up, and
 *   revoke scoped `js_mcp_live_...` keys.
 * ============================================================================
 */

import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { AppEnv, SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

const TOOL_CREDIT_COSTS: Record<string, number> = {
  initialize: 0,
  'notifications/initialized': 0,
  'tools/list': 0,
  ping: 0,
  get_market_summary: 1,
  list_hiring_companies: 1,
  search_talent_markets: 2,
  match_candidate_skills: 5,
  get_placement_insights: 5,
  get_next_swipe_deck: 2,
  record_swipe: 1,
  agent_ask: 5,
};

function hashMcpKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex');
}

export function createMcpKeyRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // --------------------------------------------------------------------------
  // 1. INTERNAL: Meter an MCP Request (called by `services/mcp-server`)
  // --------------------------------------------------------------------------
  router.post('/meter', async (req, res) => {
    const secret = String(req.headers['x-internal-secret'] || '');
    const expectedSecret = process.env.MCP_INTERNAL_SECRET || env.DB_ENCRYPTION_SECRET;
    if (!secret || secret !== expectedSecret) {
      return res.status(403).json({ error: 'Forbidden internal call' });
    }

    const rawKey = String(req.body?.apiKey || '').trim();
    const toolName = String(req.body?.toolName || 'unknown').trim();
    if (!rawKey || !rawKey.startsWith('js_mcp_')) {
      return res.status(401).json({
        error: 'Paid JobScout MCP API key required. Pass Authorization: Bearer js_mcp_live_... (upgrade to Growth / Hiring Pro or purchase MCP credits).',
      });
    }

    const keyHash = hashMcpKey(rawKey);
    const { data: row, error } = await supabase
      .from('mcp_api_keys')
      .select('*')
      .eq('key_hash', keyHash)
      .eq('is_active', true)
      .single();

    if (error || !row) {
      return res.status(401).json({ error: 'Invalid or revoked MCP API key.' });
    }

    const cost = TOOL_CREDIT_COSTS[toolName] ?? 2;
    const balance = Number(row.credits_balance || 0);

    if (cost > 0 && balance < cost) {
      await supabase.from('mcp_usage_logs').insert({
        key_id: row.id,
        tool_name: toolName,
        credits_charged: 0,
        status: 'PAYMENT_REQUIRED',
      });
      return res.status(402).json({
        error: `MCP credit balance exhausted (${balance} credits left, ${cost} required for ${toolName}). Top up credits in JobScout Console.`,
        creditsRemaining: balance,
        creditsRequired: cost,
      });
    }

    const nextBalance = balance - cost;
    const nextUsed = Number(row.credits_used || 0) + cost;
    await supabase
      .from('mcp_api_keys')
      .update({
        credits_balance: nextBalance,
        credits_used: nextUsed,
        last_used_at: new Date().toISOString(),
      })
      .eq('id', row.id);

    if (cost > 0) {
      await supabase.from('mcp_usage_logs').insert({
        key_id: row.id,
        tool_name: toolName,
        credits_charged: cost,
        status: 'ALLOWED',
      });
      await supabase.from('mcp_usage_ledger').insert({
        api_key_id: row.id,
        tenant_id: row.owner_id || null,
        delta: -cost,
        reason: `tool:${toolName}`,
      });
    }

    return res.json({
      ok: true,
      keyId: row.id,
      ownerType: row.owner_type,
      planTier: row.plan_tier,
      creditsCharged: cost,
      creditsRemaining: nextBalance,
    });
  });

  // --------------------------------------------------------------------------
  // 2. AUTHENTICATED TENANT KEY MANAGEMENT
  // --------------------------------------------------------------------------
  router.use(requireAuth);

  function resolveOwner(req: AuthedRequest): { ownerType: 'INSTITUTE' | 'EMPLOYER' | 'PLATFORM'; ownerId: string | null } | null {
    if (req.user?.role === 'FATHER_ADMIN') return { ownerType: 'PLATFORM', ownerId: null };
    if (req.user?.role === 'EMPLOYER_USER' && req.user.employer_id) {
      return { ownerType: 'EMPLOYER', ownerId: req.user.employer_id };
    }
    if (req.user?.role === 'INSTITUTE_ADMIN' && req.user.institute_id) {
      return { ownerType: 'INSTITUTE', ownerId: req.user.institute_id };
    }
    return null;
  }

  router.get('/', async (req: AuthedRequest, res) => {
    const owner = resolveOwner(req);
    if (!owner) return res.status(403).json({ error: 'Organization, Employer, or Super Admin access required.' });

    let q = supabase
      .from('mcp_api_keys')
      .select('id, owner_type, owner_id, label, key_prefix, plan_tier, credits_balance, credits_used, rate_limit_per_min, is_active, last_used_at, created_at')
      .order('created_at', { ascending: false });

    if (owner.ownerType !== 'PLATFORM') {
      q = q.eq('owner_type', owner.ownerType).eq('owner_id', owner.ownerId);
    }
    const { data: keys, error } = await q;
    if (error) return res.status(500).json({ error: error.message });

    return res.json({
      ok: true,
      pricing: TOOL_CREDIT_COSTS,
      keys: keys || [],
    });
  });

  router.post('/', async (req: AuthedRequest, res) => {
    const owner = resolveOwner(req);
    if (!owner) return res.status(403).json({ error: 'Organization, Employer, or Super Admin access required.' });

    const label = String(req.body?.label || 'Production MCP Key').trim().slice(0, 80);
    const requestedCredits = req.user?.role === 'FATHER_ADMIN' && Number(req.body?.creditsBalance) >= 0
      ? Number(req.body.creditsBalance)
      : 1000;

    const rawKey = `js_mcp_live_${crypto.randomBytes(18).toString('hex')}`;
    const keyPrefix = rawKey.slice(0, 18);
    const keyHash = hashMcpKey(rawKey);

    const { data, error } = await supabase
      .from('mcp_api_keys')
      .insert({
        owner_type: owner.ownerType,
        owner_id: owner.ownerId,
        label,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        plan_tier: owner.ownerType === 'PLATFORM' ? 'ENTERPRISE' : 'PRO',
        credits_balance: requestedCredits,
      })
      .select('id, owner_type, label, key_prefix, plan_tier, credits_balance, credits_used, is_active, created_at')
      .single();

    if (error || !data) return res.status(500).json({ error: error?.message || 'Failed to create MCP key.' });
    return res.status(201).json({
      ok: true,
      apiKey: rawKey, // Shown once!
      key: data,
    });
  });

  router.post('/:id/topup', async (req: AuthedRequest, res) => {
    if (req.user?.role !== 'FATHER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin approval required to credit MCP tokens.' });
    }
    const addCredits = Math.max(100, Math.min(1_000_000, Number(req.body?.credits || 5000)));
    const { data: existing, error: e1 } = await supabase
      .from('mcp_api_keys')
      .select('id, credits_balance')
      .eq('id', req.params.id)
      .single();
    if (e1 || !existing) return res.status(404).json({ error: 'MCP key not found.' });

    const next = Number(existing.credits_balance || 0) + addCredits;
    const { data, error } = await supabase
      .from('mcp_api_keys')
      .update({ credits_balance: next })
      .eq('id', req.params.id)
      .select('id, owner_id, key_prefix, credits_balance, credits_used')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    await supabase.from('mcp_usage_ledger').insert({
      api_key_id: req.params.id,
      tenant_id: data?.owner_id || null,
      delta: addCredits,
      reason: 'credit_pack_purchase',
    });
    return res.json({ ok: true, key: data });
  });

  router.delete('/:id', async (req: AuthedRequest, res) => {
    const owner = resolveOwner(req);
    if (!owner) return res.status(403).json({ error: 'Access denied.' });

    let q = supabase.from('mcp_api_keys').update({ is_active: false }).eq('id', req.params.id);
    if (owner.ownerType !== 'PLATFORM') {
      q = q.eq('owner_type', owner.ownerType).eq('owner_id', owner.ownerId);
    }
    const { error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, revoked: true });
  });

  return router;
}
