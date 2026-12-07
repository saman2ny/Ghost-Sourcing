import { Router } from 'express';
import crypto from 'crypto';
import { SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

const EXT_TOKEN_PREFIX = 'autoshortlist:ext_token:';

interface ExtTokenSession {
  userId: string;
  role: string;
  instituteId: string | null;
  candidateId: string | null;
  createdAt: string;
}

function computeKeywordFit(candidate: CandidateRow, jdText: string, title: string): number {
  const hay = `${title} ${jdText}`.toLowerCase();
  const terms = [...(candidate.approved_keywords || []), ...(candidate.target_roles || [])]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (!terms.length) return 75;
  let hits = 0;
  for (const term of terms) {
    if (hay.includes(term)) hits += 1;
  }
  const ratio = hits / Math.min(terms.length, 6);
  return Math.min(98, Math.max(40, Math.round(45 + ratio * 53)));
}

export function createExtensionRoutes(
  env: AppEnv,
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: (req: AuthedRequest, res: any, next: any) => void
): Router {
  const router = Router();

  async function resolveExtSession(req: AuthedRequest): Promise<ExtTokenSession | null> {
    const token = String(req.headers['x-ext-token'] || '').trim();
    if (!token) return null;
    const raw = await redis.get(`${EXT_TOKEN_PREFIX}${token}`);
    return raw ? (JSON.parse(raw) as ExtTokenSession) : null;
  }

  router.post('/token', requireAuth, async (req: AuthedRequest, res) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    const token = `gs_ext_${crypto.randomBytes(18).toString('hex')}`;
    const session: ExtTokenSession = {
      userId: req.user.id,
      role: req.user.role,
      instituteId: req.user.institute_id || null,
      candidateId: req.user.candidate_id || null,
      createdAt: new Date().toISOString(),
    };
    await redis.set(`${EXT_TOKEN_PREFIX}${token}`, JSON.stringify(session), 'EX', 60 * 60 * 24 * 30);
    return res.status(201).json({ ok: true, token });
  });

  router.get('/candidates', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    let query = supabase
      .from('candidates')
      .select('id, locked_full_name, email, current_location, target_roles, approved_keywords, daily_apply_cap, naukri_status, indeed_status, granted_modules')
      .eq('auto_apply_paused', false)
      .order('created_at', { ascending: false });

    if (sess.role === 'INSTITUTE_ADMIN' && sess.instituteId) {
      query = query.eq('institute_id', sess.instituteId);
    } else if (sess.candidateId) {
      query = query.eq('id', sess.candidateId);
    } else {
      return res.status(403).json({ error: 'No candidates linked to this key' });
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ candidates: data || [] });
  });

  router.post('/score', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    const body = (req.body || {}) as {
      candidateId?: string;
      title?: string;
      company?: string;
      jdText?: string;
    };

    if (!body.candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: cand, error } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', body.candidateId)
      .single();

    if (error || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (sess.role === 'INSTITUTE_ADMIN' && cand.institute_id !== sess.instituteId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (sess.role === 'INDIVIDUAL_USER' && cand.id !== sess.candidateId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const candidate = cand as CandidateRow;
    const title = String(body.title || '').trim();
    const jdText = String(body.jdText || '').trim();

    let fitScore = computeKeywordFit(candidate, jdText, title);
    if (env.GROQ_API_KEY && jdText.length > 40) {
      try {
        const aiRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
          body: JSON.stringify({
            model: env.GROQ_MODEL,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content: 'Score JD fit from 0 to 100 for the candidate. Respond ONLY with JSON: { "fitScore": number }',
              },
              {
                role: 'user',
                content: `ROLES: ${(candidate.target_roles || []).join(', ')}\nSKILLS: ${(candidate.approved_keywords || []).join(', ')}\nJOB: ${title} at ${body.company || ''}\nJD: ${jdText.slice(0, 3000)}`,
              },
            ],
          }),
        });
        if (aiRes.ok) {
          const json = (await aiRes.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const parsed = JSON.parse(json.choices?.[0]?.message?.content || '{}') as { fitScore?: number };
          if (typeof parsed.fitScore === 'number' && Number.isFinite(parsed.fitScore)) {
            fitScore = Math.max(0, Math.min(100, Math.round(parsed.fitScore)));
          }
        }
      } catch {
        // fallback to deterministic keyword fit score
      }
    }

    return res.json({ fitScore, shouldApply: fitScore >= 65 });
  });

  router.post('/log-application', async (req: AuthedRequest, res) => {
    const sess = await resolveExtSession(req);
    if (!sess) return res.status(401).json({ error: 'Invalid or expired Companion Key' });

    const body = (req.body || {}) as {
      candidateId?: string;
      module?: 'naukri' | 'indeed';
      externalJobId?: string;
      title?: string;
      company?: string;
      url?: string;
      status?: 'APPLIED' | 'EXTERNAL_REDIRECT' | 'FAILED';
      fitScore?: number;
    };

    const mod = body.module === 'indeed' ? 'indeed' : body.module === 'naukri' ? 'naukri' : null;
    if (!mod || !body.candidateId || !body.externalJobId || !body.url) {
      return res.status(400).json({ error: 'candidateId, module, externalJobId, and url are required' });
    }

    const { data: cand, error: candErr } = await supabase
      .from('candidates')
      .select('id, institute_id, naukri_status, indeed_status')
      .eq('id', body.candidateId)
      .single();

    if (candErr || !cand) return res.status(404).json({ error: 'Candidate not found' });
    if (sess.role === 'INSTITUTE_ADMIN' && cand.institute_id !== sess.instituteId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (sess.role === 'INDIVIDUAL_USER' && cand.id !== sess.candidateId) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const status = body.status === 'EXTERNAL_REDIRECT' || body.status === 'FAILED' ? body.status : 'APPLIED';
    const fitScore = typeof body.fitScore === 'number' ? Math.round(body.fitScore) : 80;

    const { data: existing } = await supabase
      .from('applied_jobs')
      .select('id')
      .eq('candidate_id', cand.id)
      .eq('module', mod)
      .eq('external_job_id', String(body.externalJobId))
      .maybeSingle();

    if (!existing) {
      const { error: insErr } = await supabase.from('applied_jobs').insert({
        candidate_id: cand.id,
        module: mod,
        external_job_id: String(body.externalJobId),
        title: String(body.title || 'Role').slice(0, 200),
        company: String(body.company || 'Company').slice(0, 150),
        url: String(body.url),
        status,
        fit_score: fitScore,
      });
      if (insErr) return res.status(400).json({ error: insErr.message });

      await supabase.rpc('append_candidate_application', {
        p_candidate_id: cand.id,
        p_entry: {
          module: mod,
          externalJobId: String(body.externalJobId),
          title: String(body.title || 'Role'),
          company: String(body.company || 'Company'),
          status,
          appliedAt: new Date().toISOString(),
        },
      });
    }

    if (mod === 'naukri' && cand.naukri_status !== 'ACTIVE') {
      await supabase.from('candidates').update({ naukri_status: 'ACTIVE', status: 'ACTIVE' }).eq('id', cand.id);
    } else if (mod === 'indeed' && cand.indeed_status !== 'ACTIVE') {
      await supabase.from('candidates').update({ indeed_status: 'ACTIVE', status: 'ACTIVE' }).eq('id', cand.id);
    }

    return res.json({ ok: true, duplicate: Boolean(existing) });
  });

  return router;
}
