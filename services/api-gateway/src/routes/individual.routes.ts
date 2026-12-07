import { Router } from 'express';
import crypto from 'crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { verifyCandidateNameMatch } from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME } from '../middleware/auth';

const RECHARGE_REQUESTS_KEY = 'autoshortlist:token_recharge_requests';

export function createIndividualRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  queues?: { naukri: Queue; indeed: Queue }
): Router {
  const router = Router();

  router.get('/overview', async (req: AuthedRequest, res) => {
    const candidateId = req.user?.candidate_id;
    if (!candidateId) return res.status(400).json({ error: 'No candidate linked to user' });

    const [candRes, appsRes] = await Promise.all([
      supabase.from('candidates').select('*').eq('id', candidateId).single(),
      supabase
        .from('applied_jobs')
        .select('*')
        .eq('candidate_id', candidateId)
        .order('applied_at', { ascending: false })
        .limit(50),
    ]);

    return res.json({
      candidate: candRes.data,
      applications: appsRes.data || [],
    });
  });

  router.patch('/profile', async (req: AuthedRequest, res) => {
    const candidateId = req.user?.candidate_id;
    if (!candidateId) return res.status(400).json({ error: 'No candidate linked to user' });

    const { data: existing, error: fetchErr } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', candidateId)
      .single();

    if (fetchErr || !existing) return res.status(404).json({ error: 'Candidate not found' });
    if (existing.name_mismatch_flag || existing.auto_apply_paused) {
      return res.status(403).json({ error: 'Profile and CV edits are locked while paused or flagged for name mismatch' });
    }

    const body = (req.body || {}) as {
      currentLocation?: string;
      targetRoles?: string[];
      approvedKeywords?: string[];
      targetRegions?: string[];
      cvTextForVerification?: string;
    };

    if (body.cvTextForVerification) {
      const match = verifyCandidateNameMatch(body.cvTextForVerification, existing.locked_full_name);
      if (!match.matched) {
        await supabase
          .from('candidates')
          .update({
            name_mismatch_flag: true,
            mismatch_detected_name: match.detectedHeaderLine,
            auto_apply_paused: true,
          })
          .eq('id', candidateId);

        await supabase
          .from('platform_users')
          .update({ is_login_revoked: true })
          .eq('id', req.user!.id);

        res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
        return res.status(403).json({
          error: 'CV name mismatch detected against locked_full_name. Session invalidated and Father Dashboard alerted.',
          detectedName: match.detectedHeaderLine,
        });
      }
    }

    const hasGlobal = (existing.granted_modules || []).includes('global');
    const { data: updated, error: updErr } = await supabase
      .from('candidates')
      .update({
        current_location: body.currentLocation ?? existing.current_location,
        target_roles: Array.isArray(body.targetRoles) ? body.targetRoles : existing.target_roles,
        approved_keywords: Array.isArray(body.approvedKeywords) ? body.approvedKeywords : existing.approved_keywords,
        target_regions: Array.isArray(body.targetRegions) ? body.targetRegions : existing.target_regions,
        ...(hasGlobal ? { global_status: 'ACTIVE' } : {}),
      })
      .eq('id', candidateId)
      .select('*')
      .single();

    if (updErr) return res.status(400).json({ error: updErr.message });

    if (queues && updated) {
      if (updated.naukri_status === 'ACTIVE') {
        await queues.naukri.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => {});
      }
      if (updated.indeed_status === 'ACTIVE') {
        await queues.indeed.add('profile-sync', { candidateId }, { removeOnComplete: { count: 20 } }).catch(() => {});
      }
    }

    return res.json({ candidate: updated });
  });

  router.post('/request-recharge', async (req: AuthedRequest, res) => {
    const candidateId = req.user?.candidate_id;
    if (!candidateId) return res.status(400).json({ error: 'No candidate linked to user' });

    const requestedTokens = Number((req.body || {}).requestedTokens || 250000);
    if (!Number.isFinite(requestedTokens) || requestedTokens <= 0) {
      return res.status(400).json({ error: 'requestedTokens must be a positive number' });
    }

    const { data: cand } = await supabase.from('candidates').select('locked_full_name').eq('id', candidateId).single();
    const raw = await redis.get(RECHARGE_REQUESTS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];

    const entry = {
      id: crypto.randomUUID(),
      tenantType: 'INDIVIDUAL',
      candidateId,
      tenantName: cand?.locked_full_name || 'Individual Candidate',
      requesterEmail: req.user?.email || '',
      requestedTokens: Math.floor(requestedTokens),
      note: String((req.body || {}).note || '').trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };

    list.unshift(entry);
    await redis.set(RECHARGE_REQUESTS_KEY, JSON.stringify(list.slice(0, 100)));
    return res.status(201).json({ ok: true, request: entry });
  });

  return router;
}
