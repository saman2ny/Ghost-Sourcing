/**
 * ============================================================================
 * Business Modules API (`business.routes.ts`)
 * ============================================================================
 * Unified, slim, strictly sanitized REST endpoints for Business Modules:
 *   1. Batches & Placement Outcomes (`batches_outcomes`)
 *   2. AI Interview Prep & Readiness (`ai_interview_prep`)
 *   3. Billing, Credits & Invoice Ledger (`billing_credits`)
 *   4. Offers & Placement Fee Tracker (`offers_fees`)
 *   5. Team & Recruiter Permissions (`team_permissions`)
 *   6. Candidate Alerts Hub (`candidate_alerts`)
 *   7. White-Label & Custom Domain Branding (`white_label`)
 *
 * Security & Storage Invariants:
 * - Enforces Super Admin `granted_modules` per organization (FATHER_ADMIN bypasses).
 * - Scopes all Redis AOF keys strictly by authenticated `orgId`.
 * - Sanitizes all strings, URLs, emails, hex colors, and enums; caps array sizes.
 * ============================================================================
 */

import crypto from 'node:crypto';
import express, { Request, Response, NextFunction, RequestHandler } from 'express';
import type { SupabaseClient } from '@autoshortlist/shared-core';
import type Redis from 'ioredis';
import type { MailerService } from '../services/mailer.service';

interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: string;
    institute_id?: string | null;
    instituteId?: string | null;
  };
}

const MAX_COLLECTION_ITEMS = 200;

function cleanText(raw: unknown, maxLen = 200): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\x00/g, '')
    .replace(/[\u0001-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanEmail(raw: unknown): string {
  const s = cleanText(raw, 160).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
}

function cleanHttpUrl(raw: unknown): string {
  const s = cleanText(raw, 400);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

function cleanHexColor(raw: unknown, fallback = '#ea580c'): string {
  const s = cleanText(raw, 16);
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
}

function cleanId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return /^[a-zA-Z0-9_-]{1,64}$/.test(s) ? s : '';
}

function cleanIdList(raw: unknown, max = 100): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    const id = cleanId(item);
    if (id) out.add(id);
    if (out.size >= max) break;
  }
  return Array.from(out);
}

function cleanNum(raw: unknown, min = 0, max = 1_000_000_000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function cleanEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  const s = cleanText(raw, 40).toUpperCase();
  return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function createBusinessRoutes(
  supabase: SupabaseClient,
  redis: Redis,
  requireAuth: RequestHandler,
  mailer?: MailerService
): express.Router {
  const router = express.Router();

  const resolveOrgId = (req: AuthedRequest): string => {
    const rawInstId = req.user?.institute_id ?? req.user?.instituteId;
    if (rawInstId) return cleanId(rawInstId) || 'default';
    if (req.user?.role === 'FATHER_ADMIN') return 'platform';
    if (req.user?.id) return `ind_${cleanId(req.user.id)}`;
    return '';
  };

  const bizKey = (orgId: string, collection: string) => `autoshortlist:biz:${orgId}:${collection}`;

  async function readList<T>(orgId: string, collection: string): Promise<T[]> {
    const raw = await redis.get(bizKey(orgId, collection));
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }

  async function writeList<T>(orgId: string, collection: string, items: T[]): Promise<void> {
    await redis.set(bizKey(orgId, collection), JSON.stringify(items.slice(0, MAX_COLLECTION_ITEMS)));
  }

  // Enforces Super Admin `granted_modules` toggle per organization on every business endpoint.
  const requireFeature = (featureKey: string): RequestHandler => {
    return async (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
      if (req.user.role === 'FATHER_ADMIN') return next();
      if (req.user.role === 'INDIVIDUAL_USER' && featureKey === 'ai_interview_prep') return next();
      const orgId = resolveOrgId(req);
      if (!orgId) return res.status(403).json({ error: 'Organization context required' });

      const { data } = await supabase
        .from('institutes')
        .select('granted_modules')
        .eq('id', orgId)
        .single();

      const mods = Array.isArray(data?.granted_modules)
        ? (data.granted_modules as string[]).map((m) => String(m).toLowerCase())
        : [];
      if (!mods.includes(featureKey)) {
        return res.status(403).json({
          error: `Module "${featureKey}" is not enabled on your plan. Contact Super Admin to enable it.`,
        });
      }
      return next();
    };
  };

  // Public Business Enquiry / Demo Booking / Careers intake (validated, persisted to DB + Redis, sends confirmation email)
  router.post('/public/enquiry', async (req, res) => {
    const b = (req.body || {}) as Record<string, unknown>;
    const name = cleanText(b.name, 120);
    const email = cleanEmail(b.email);
    const phone = cleanText(b.phone, 24).replace(/[^\d+\-\s()]/g, '');
    const phoneDigits = phone.replace(/\D/g, '');
    const organization = cleanText(b.organization, 140);
    const interest = cleanText(b.interest, 60) || 'Book Live Demo';
    const volume = cleanText(b.volume, 40);
    const message = cleanText(b.message, 800);
    const isCareer = interest.toLowerCase().includes('career');

    if (name.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    }
    if (!email) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (phone && (phoneDigits.length < 7 || phoneDigits.length > 15)) {
      return res.status(400).json({ error: 'Please enter a valid phone number (7–15 digits) or leave it blank.' });
    }
    if (organization.length < 2) {
      return res.status(400).json({ error: isCareer ? 'Please select a role to apply for.' : 'Please enter your organization or institute name.' });
    }
    if (isCareer && message.length < 10) {
      return res.status(400).json({ error: 'Please include your LinkedIn/GitHub link and a brief note (at least 10 characters).' });
    }

    const lead = {
      id: newId('enq'),
      name,
      email,
      phone,
      organization,
      interest,
      volume,
      message,
      status: 'RECEIVED',
      createdAt: new Date().toISOString(),
    };

    // Persist to Supabase `public_enquiries` table (graceful fallback to Redis AOF if table not yet migrated)
    let dbSaved = false;
    try {
      const { error: dbErr } = await supabase.from('public_enquiries').insert({
        id: lead.id,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        organization: lead.organization,
        interest: lead.interest,
        volume: lead.volume,
        message: lead.message,
        status: lead.status,
        created_at: lead.createdAt,
      });
      if (!dbErr) dbSaved = true;
    } catch {
      dbSaved = false;
    }

    const raw = await redis.get('autoshortlist:public:enquiries');
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    list.unshift({ ...lead, dbSaved });
    await redis.set('autoshortlist:public:enquiries', JSON.stringify(list.slice(0, 500)));

    // Send confirmation email to the submitted email address
    const mailResult = mailer
      ? await mailer.sendPublicSubmissionConfirmation({
          to: lead.email,
          name: lead.name,
          refId: lead.id,
          interest: lead.interest,
          organization: lead.organization,
        })
      : { sent: false, error: 'Mailer not initialized' };

    return res.status(201).json({
      ok: true,
      id: lead.id,
      dbSaved,
      emailSent: mailResult.sent,
      emailNote: mailResult.sent ? `Confirmation sent to ${lead.email}` : mailResult.error,
    });
  });

  // All routes below require authenticated session.
  router.use(requireAuth);

  // Super Admin only: inspect submitted public enquiries & career applications
  router.get('/admin/enquiries', async (req: AuthedRequest, res: Response) => {
    if (req.user?.role !== 'FATHER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin access required' });
    }
    const raw = await redis.get('autoshortlist:public:enquiries');
    const rows = raw ? (JSON.parse(raw) as unknown[]) : [];
    return res.json({ rows });
  });

  // =========================================================================
  // 1. BATCHES & PLACEMENT OUTCOMES
  // =========================================================================
  router.get('/batches', requireFeature('batches_outcomes'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const items = await readList(orgId, 'batches');
    return res.json({ items });
  });

  router.post('/batches', requireFeature('batches_outcomes'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const name = cleanText(b.name, 120);
    if (!name) return res.status(400).json({ error: 'Batch name is required' });

    const item = {
      id: newId('bat'),
      name,
      trainer: cleanText(b.trainer, 100),
      targetRole: cleanText(b.targetRole, 120),
      startDate: cleanText(b.startDate, 20),
      candidateIds: cleanIdList(b.candidateIds, 100),
      placedCount: cleanNum(b.placedCount, 0, 5000),
      avgCtcLpa: cleanNum(b.avgCtcLpa, 0, 500),
      createdAt: new Date().toISOString(),
    };
    const items = await readList<typeof item>(orgId, 'batches');
    items.unshift(item);
    await writeList(orgId, 'batches', items);
    return res.status(201).json({ item });
  });

  router.patch('/batches/:id', requireFeature('batches_outcomes'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const items = await readList<Record<string, unknown>>(orgId, 'batches');
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Batch not found' });

    const b = (req.body || {}) as Record<string, unknown>;
    const cur = { ...items[idx] };
    if ('placedCount' in b) cur.placedCount = cleanNum(b.placedCount, 0, 5000);
    if ('avgCtcLpa' in b) cur.avgCtcLpa = cleanNum(b.avgCtcLpa, 0, 500);
    if ('candidateIds' in b) cur.candidateIds = cleanIdList(b.candidateIds, 100);
    items[idx] = cur;
    await writeList(orgId, 'batches', items);
    return res.json({ item: cur });
  });

  router.delete('/batches/:id', requireFeature('batches_outcomes'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const items = await readList<Record<string, unknown>>(orgId, 'batches');
    await writeList(orgId, 'batches', items.filter((x) => x.id !== id));
    return res.json({ ok: true });
  });

  // =========================================================================
  // 3. AI INTERVIEW PREP & READINESS
  // =========================================================================
  router.get('/prep', requireFeature('ai_interview_prep'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const items = await readList(orgId, 'prep');
    return res.json({ items });
  });

  router.post('/prep', requireFeature('ai_interview_prep'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateId = cleanId(b.candidateId);
    const candidateName = cleanText(b.candidateName, 120) || 'Candidate';
    const targetRole = cleanText(b.targetRole, 120);
    const company = cleanText(b.company, 100) || 'Target Employer';
    const skills = cleanText(b.skills, 400);
    if (!targetRole) return res.status(400).json({ error: 'Target role is required' });

    // Generate structured technical + behavioral interview Q&A via Groq if configured, else deterministic fallback.
    let questions: Array<{ category: string; question: string; tip: string }> = [];
    const groqKey = process.env.GROQ_API_KEY || '';
    if (groqKey) {
      try {
        const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: 'llama-3.1-8b-instant',
            temperature: 0.3,
            max_tokens: 700,
            messages: [
              {
                role: 'system',
                content:
                  'Return ONLY valid JSON array of 5 objects: [{"category":"Technical"|"Behavioral"|"Scenario","question":"...","tip":"..."}]. Concise, realistic India/global hiring interview prep.',
              },
              {
                role: 'user',
                content: `Role: ${targetRole}\nCompany: ${company}\nCandidate Skills: ${skills || 'General'}`,
              },
            ],
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const text = data.choices?.[0]?.message?.content || '';
          const match = text.match(/\[[\s\S]*\]/);
          if (match) {
            const parsed = JSON.parse(match[0]);
            if (Array.isArray(parsed)) {
              questions = parsed.slice(0, 6).map((q: Record<string, unknown>) => ({
                category: cleanText(q.category, 30) || 'Technical',
                question: cleanText(q.question, 260),
                tip: cleanText(q.tip, 260),
              })).filter((q) => q.question);
            }
          }
        }
      } catch {
        // Fall through to deterministic prep kit below.
      }
    }

    if (questions.length === 0) {
      questions = [
        {
          category: 'Technical',
          question: `Walk through a production challenge you solved relevant to ${targetRole}.`,
          tip: 'Use STAR format with measurable latency, revenue, or quality impact.',
        },
        {
          category: 'Technical',
          question: `Which core skills (${skills || targetRole}) have you applied hands-on in the last 12 months?`,
          tip: 'Cite concrete deliverables and trade-offs rather than listing buzzwords.',
        },
        {
          category: 'Scenario',
          question: `How would you prioritize competing deadlines during your first 30 days at ${company}?`,
          tip: 'Highlight stakeholder alignment, risk triage, and clear communication.',
        },
        {
          category: 'Behavioral',
          question: 'Describe a time you received critical feedback and changed your approach.',
          tip: 'Show ownership, speed of learning, and a positive outcome.',
        },
      ];
    }

    const readinessScore = Math.min(95, 65 + Math.min(25, skills.split(',').filter((s) => s.trim()).length * 4));
    const item = {
      id: newId('prep'),
      candidateId,
      candidateName,
      targetRole,
      company,
      readinessScore,
      questions,
      createdAt: new Date().toISOString(),
    };
    const items = await readList<typeof item>(orgId, 'prep');
    items.unshift(item);
    await writeList(orgId, 'prep', items);
    return res.status(201).json({ item });
  });

  router.delete('/prep/:id', requireFeature('ai_interview_prep'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const items = await readList<Record<string, unknown>>(orgId, 'prep');
    await writeList(orgId, 'prep', items.filter((x) => x.id !== id));
    return res.json({ ok: true });
  });

  // =========================================================================
  // 4. BILLING, CREDITS & INVOICE LEDGER
  // =========================================================================
  router.get('/billing', requireFeature('billing_credits'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const ledger = await readList(orgId, 'billing_ledger');
    return res.json({ ledger });
  });

  router.post('/billing/ledger', requireFeature('billing_credits'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const description = cleanText(b.description, 160);
    if (!description) return res.status(400).json({ error: 'Description is required' });

    const entry = {
      id: newId('inv'),
      invoiceNo: `AS-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`,
      type: cleanEnum(b.type, ['SEAT_TOPUP', 'TOKEN_RECHARGE', 'PLAN_SUBSCRIPTION'] as const, 'TOKEN_RECHARGE'),
      description,
      amountInr: cleanNum(b.amountInr, 0, 10_000_000),
      status: cleanEnum(b.status, ['PAID', 'PENDING', 'REQUESTED'] as const, 'REQUESTED'),
      createdAt: new Date().toISOString(),
    };
    const ledger = await readList<typeof entry>(orgId, 'billing_ledger');
    ledger.unshift(entry);
    await writeList(orgId, 'billing_ledger', ledger);
    return res.status(201).json({ entry });
  });

  // =========================================================================
  // 5. OFFERS & PLACEMENT FEE TRACKER
  // =========================================================================
  const OFFER_STATUSES = ['OFFERED', 'ACCEPTED', 'JOINED', 'DROPPED'] as const;
  const FEE_MODELS = ['FLAT', 'PERCENT_CTC', 'ISA'] as const;

  router.get('/offers', requireFeature('offers_fees'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const items = await readList(orgId, 'offers');
    return res.json({ items });
  });

  router.post('/offers', requireFeature('offers_fees'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const candidateName = cleanText(b.candidateName, 120);
    const company = cleanText(b.company, 120);
    const role = cleanText(b.role, 120);
    if (!candidateName || !company || !role) {
      return res.status(400).json({ error: 'Candidate, company, and role are required' });
    }

    const item = {
      id: newId('off'),
      candidateId: cleanId(b.candidateId),
      candidateName,
      company,
      role,
      ctcLpa: cleanNum(b.ctcLpa, 0, 500),
      joiningDate: cleanText(b.joiningDate, 20),
      status: cleanEnum(b.status, OFFER_STATUSES, 'OFFERED'),
      feeModel: cleanEnum(b.feeModel, FEE_MODELS, 'FLAT'),
      feeTotal: cleanNum(b.feeTotal, 0, 50_000_000),
      feeCollected: cleanNum(b.feeCollected, 0, 50_000_000),
      notes: cleanText(b.notes, 400),
      createdAt: new Date().toISOString(),
    };
    const items = await readList<typeof item>(orgId, 'offers');
    items.unshift(item);
    await writeList(orgId, 'offers', items);
    return res.status(201).json({ item });
  });

  router.patch('/offers/:id', requireFeature('offers_fees'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const items = await readList<Record<string, unknown>>(orgId, 'offers');
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Offer not found' });

    const b = (req.body || {}) as Record<string, unknown>;
    const cur = { ...items[idx] };
    if ('status' in b) cur.status = cleanEnum(b.status, OFFER_STATUSES, String(cur.status || 'OFFERED') as typeof OFFER_STATUSES[number]);
    if ('feeCollected' in b) cur.feeCollected = cleanNum(b.feeCollected, 0, 50_000_000);
    items[idx] = cur;
    await writeList(orgId, 'offers', items);
    return res.json({ item: cur });
  });

  router.delete('/offers/:id', requireFeature('offers_fees'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const items = await readList<Record<string, unknown>>(orgId, 'offers');
    await writeList(orgId, 'offers', items.filter((x) => x.id !== id));
    return res.json({ ok: true });
  });

  // =========================================================================
  // 6. TEAM & PERMISSIONS
  // =========================================================================
  const STAFF_ROLES = ['PLACEMENT_OFFICER', 'TRAINER', 'COUNSELOR', 'VIEWER'] as const;
  const STAFF_STATUSES = ['ACTIVE', 'PAUSED'] as const;

  router.get('/team', requireFeature('team_permissions'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const members = await readList(orgId, 'team');
    return res.json({ members });
  });

  router.post('/team', requireFeature('team_permissions'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const name = cleanText(b.name, 100);
    const email = cleanEmail(b.email);
    if (!name || !email) return res.status(400).json({ error: 'Valid name and email are required' });

    const members = await readList<Record<string, unknown>>(orgId, 'team');
    if (members.some((m) => String(m.email).toLowerCase() === email)) {
      return res.status(409).json({ error: 'Staff member with this email already exists' });
    }

    const member = {
      id: newId('tm'),
      name,
      email,
      role: cleanEnum(b.role, STAFF_ROLES, 'PLACEMENT_OFFICER'),
      assignedBatch: cleanText(b.assignedBatch, 100) || 'All Batches',
      targetPlacements: cleanNum(b.targetPlacements, 0, 1000),
      status: 'ACTIVE' as const,
      createdAt: new Date().toISOString(),
    };
    members.unshift(member);
    await writeList(orgId, 'team', members);
    return res.status(201).json({ member });
  });

  router.patch('/team/:id', requireFeature('team_permissions'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const members = await readList<Record<string, unknown>>(orgId, 'team');
    const idx = members.findIndex((x) => x.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Team member not found' });

    const b = (req.body || {}) as Record<string, unknown>;
    const cur = { ...members[idx] };
    if ('status' in b) cur.status = cleanEnum(b.status, STAFF_STATUSES, 'ACTIVE');
    if ('role' in b) cur.role = cleanEnum(b.role, STAFF_ROLES, 'PLACEMENT_OFFICER');
    members[idx] = cur;
    await writeList(orgId, 'team', members);
    return res.json({ member: cur });
  });

  router.delete('/team/:id', requireFeature('team_permissions'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const id = cleanId(req.params.id);
    const members = await readList<Record<string, unknown>>(orgId, 'team');
    await writeList(orgId, 'team', members.filter((x) => x.id !== id));
    return res.json({ ok: true });
  });

  // =========================================================================
  // 7. CANDIDATE ALERTS HUB (WHATSAPP / EMAIL / SMS RULES + LOGS)
  // =========================================================================
  const ALERT_CHANNELS = ['WHATSAPP', 'EMAIL', 'SMS'] as const;
  const DEFAULT_ALERT_RULES = [
    { id: 'rule_24h', trigger: 'NEW_24H_MATCH', label: 'Early Applicant (<24h) Job Digest', channel: 'WHATSAPP', enabled: true },
    { id: 'rule_int', trigger: 'INTERVIEW_REMINDER', label: 'Interview Round Reminder (2h prior)', channel: 'WHATSAPP', enabled: true },
    { id: 'rule_cv', trigger: 'CV_APPROVAL', label: 'Tailored CV Ready for Approval', channel: 'EMAIL', enabled: true },
    { id: 'rule_off', trigger: 'OFFER_UPDATE', label: 'Offer & Joining Follow-Up', channel: 'EMAIL', enabled: false },
  ];

  router.get('/alerts', requireFeature('candidate_alerts'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const savedRules = await readList<Record<string, unknown>>(orgId, 'alert_rules');
    const rules = savedRules.length > 0 ? savedRules : DEFAULT_ALERT_RULES;
    const logs = await readList<Record<string, unknown>>(orgId, 'alert_logs');
    return res.json({ rules, logs });
  });

  router.put('/alerts/rules', requireFeature('candidate_alerts'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const rawRules = (req.body || {}).rules;
    if (!Array.isArray(rawRules)) return res.status(400).json({ error: 'rules array required' });
    const sanitized = rawRules.slice(0, 12).map((r: Record<string, unknown>) => ({
      id: cleanId(r.id) || newId('rule'),
      trigger: cleanText(r.trigger, 40),
      label: cleanText(r.label, 120),
      channel: cleanEnum(r.channel, ALERT_CHANNELS, 'WHATSAPP'),
      enabled: Boolean(r.enabled),
    }));
    await writeList(orgId, 'alert_rules', sanitized);
    return res.json({ rules: sanitized });
  });

  router.post('/alerts/send', requireFeature('candidate_alerts'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const message = cleanText(b.message, 500);
    if (!message) return res.status(400).json({ error: 'Alert message is required' });

    const logEntry = {
      id: newId('alrt'),
      channel: cleanEnum(b.channel, ALERT_CHANNELS, 'WHATSAPP'),
      audience: cleanText(b.audience, 120) || 'All Active Candidates',
      recipientCount: cleanNum(b.recipientCount, 1, 5000),
      message,
      status: 'QUEUED',
      sentAt: new Date().toISOString(),
    };
    const logs = await readList<typeof logEntry>(orgId, 'alert_logs');
    logs.unshift(logEntry);
    await writeList(orgId, 'alert_logs', logs);
    return res.status(201).json({ log: logEntry });
  });

  // =========================================================================
  // 8. WHITE-LABEL & CUSTOM DOMAIN BRANDING
  // =========================================================================
  // GET is readable by any authenticated org user so the shell applies brand colors on load.
  router.get('/branding', async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    if (!orgId) return res.json({ branding: null });
    const raw = await redis.get(bizKey(orgId, 'branding'));
    if (!raw) return res.json({ branding: null });
    try {
      return res.json({ branding: JSON.parse(raw) });
    } catch {
      return res.json({ branding: null });
    }
  });

  router.put('/branding', requireFeature('white_label'), async (req: AuthedRequest, res) => {
    const orgId = resolveOrgId(req);
    const b = (req.body || {}) as Record<string, unknown>;
    const branding = {
      brandName: cleanText(b.brandName, 80),
      customDomain: cleanText(b.customDomain, 120).toLowerCase(),
      logoUrl: cleanHttpUrl(b.logoUrl),
      accentColor: cleanHexColor(b.accentColor, '#ea580c'),
      pdfHeaderNote: cleanText(b.pdfHeaderNote, 200),
      supportEmail: cleanEmail(b.supportEmail),
      updatedAt: new Date().toISOString(),
    };
    await redis.set(bizKey(orgId, 'branding'), JSON.stringify(branding));
    return res.json({ branding });
  });

  return router;
}
