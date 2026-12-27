/**
 * ============================================================================
 * Phase 2: Fact-Locked AI Tailoring & Anti-Cloning Pipeline
 * ============================================================================
 * 1. Schema-Enforced Fact Grounding (`MasterResumeJson` + post-gen validator).
 * 2. Thin-CV Onboarding Gate (`PROFILE_NEEDS_DETAIL` when < 2 bullets/role).
 * 3. Cohort Similarity Check (Anti-Twin Resumes via normalized token + 3-gram
 *    Jaccard similarity in `(tenant_id, jd_hash)` bucket, threshold default 0.75).
 * 4. Deterministic Template Rotation (6 ATS-safe HTML/PDF layout presets hashed
 *    per `candidate_id`).
 * ============================================================================
 */

import crypto from 'crypto';
import type { SupabaseClient } from '@autoshortlist/shared-core';

export interface MasterRole {
  role: string;
  company: string;
  duration: string;
  location?: string;
  bullets: string[];
}

export interface MasterProject {
  name: string;
  techStack?: string;
  bullets: string[];
}

export interface MasterEducation {
  degree: string;
  stream?: string;
  institution: string;
  year: string;
}

export interface MasterResumeJson {
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  headline?: string;
  summary?: string;
  roles: MasterRole[];
  projects: MasterProject[];
  skills: string[];
  metrics: string[];
  education: MasterEducation[];
  certifications: string[];
}

export interface TailoredOutput {
  headline: string;
  summary: string;
  skills: string[];
  roles: MasterRole[];
  projects: MasterProject[];
  education: MasterEducation[];
  certifications: string[];
}

export interface FactLockAudit {
  passed: boolean;
  hallucinatedSkills: string[];
  hallucinatedCompanies: string[];
  hallucinatedMetrics: string[];
}

export interface CompletenessCheckResult {
  ok: boolean;
  code?: 'PROFILE_NEEDS_DETAIL';
  message: string;
  thinRoles: string[];
}

export type ResumeTemplateId =
  | 'executive-classic'
  | 'modern-split'
  | 'compact-tech'
  | 'clean-minimal'
  | 'structured-grid'
  | 'senior-chronological';

export const RESUME_TEMPLATES: readonly ResumeTemplateId[] = [
  'executive-classic',
  'modern-split',
  'compact-tech',
  'clean-minimal',
  'structured-grid',
  'senior-chronological',
] as const;

/** Deterministic template preset per candidate_id (prevents cohort visual cloning). */
export function pickTemplateForCandidate(candidateId: string): ResumeTemplateId {
  const hash = crypto.createHash('sha256').update(String(candidateId || 'default')).digest();
  const idx = hash.readUInt32BE(0) % RESUME_TEMPLATES.length;
  return RESUME_TEMPLATES[idx];
}

/** Deterministic JD hash for cohort bucketing (`tenant_id`, `jd_hash`). */
export function computeJdHash(title: string, company: string, jdText: string): string {
  const norm = `${title}::${company}::${jdText.slice(0, 600)}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

/** Extracts quantifiable metrics (e.g., 99.9%, 40,000+, 30%, $2M) from text. */
export function extractMetrics(text: string): string[] {
  const matches = String(text || '').match(/\b\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\+|%|[kKmMbB]\+?)(?=\s|[.,;)]|$)/g) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

/** Builds a structured `MasterResumeJson` from a candidate row's `master_resume_json` or `naukriProfile`. */
export function extractMasterResumeJson(candidate: Record<string, any>): MasterResumeJson {
  const existing = candidate?.master_resume_json;
  if (existing && typeof existing === 'object' && Array.isArray(existing.roles) && existing.roles.length > 0) {
    return existing as MasterResumeJson;
  }

  const np = candidate?.cv_rating_breakdown?.naukriProfile || {};
  const roles: MasterRole[] = (Array.isArray(np.employments) ? np.employments : []).map((e: any) => {
    const from = [e.fromMonth, e.fromYear].filter(Boolean).join(' ').trim();
    const to = e.isCurrent ? 'Present' : [e.toMonth, e.toYear].filter(Boolean).join(' ').trim();
    const duration = from && to ? `${from} – ${to}` : from || '';
    const bullets = String(e.description || '')
      .split(/[\n•]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 15);
    return {
      role: String(e.designation || '').trim(),
      company: String(e.company || '').trim(),
      duration,
      bullets,
    };
  }).filter((r: MasterRole) => r.role || r.company);

  const projects: MasterProject[] = (Array.isArray(np.projects) ? np.projects : [])
    .map((p: any) => ({
      name: String(p.title || '').trim(),
      techStack: String(p.client || '').trim(),
      bullets: p.details ? [String(p.details).trim()] : [],
    }))
    .filter((p: MasterProject) => p.name);

  const education: MasterEducation[] = (Array.isArray(np.educations) ? np.educations : [])
    .map((ed: any) => ({
      degree: String(ed.course || '').trim(),
      stream: String(ed.specialization || '').toLowerCase() === 'other' ? '' : String(ed.specialization || '').trim(),
      institution: String(ed.university || '').trim(),
      year: [ed.startYear, ed.endYear || ed.passingYear].filter(Boolean).join(' – '),
    }))
    .filter((ed: MasterEducation) => ed.degree || ed.institution);

  const rawSkills: string[] = [
    ...(Array.isArray(np.keySkills) ? np.keySkills : []),
    ...(Array.isArray(np.itSkills) ? np.itSkills.map((s: any) => s?.name || s?.skill) : []),
    ...(Array.isArray(candidate?.approved_keywords) ? candidate.approved_keywords : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const skills = Array.from(new Set(rawSkills));
  const fullCorpus = [
    np.resumeHeadline || '',
    np.profileSummary || '',
    ...roles.flatMap((r) => r.bullets),
    ...projects.flatMap((p) => p.bullets),
  ].join(' ');

  return {
    fullName: String(candidate?.locked_full_name || 'Candidate'),
    email: String(candidate?.email || ''),
    phone: String(candidate?.phone || ''),
    location: String(candidate?.current_location || 'India'),
    headline: String(np.resumeHeadline || ''),
    summary: String(np.profileSummary || ''),
    roles,
    projects,
    skills,
    metrics: extractMetrics(fullCorpus),
    education,
    certifications: [],
  };
}

/**
 * Thin-CV Onboarding Gate:
 * Requires at least 2 concrete project/module/outcome bullets per role before
 * enabling automated AI tailoring (prevents hallucinated padding).
 */
export function checkResumeCompleteness(master: MasterResumeJson, minBulletsPerRole = 2): CompletenessCheckResult {
  if (!master.roles.length && !master.projects.length) {
    return {
      ok: false,
      code: 'PROFILE_NEEDS_DETAIL',
      message: 'Add at least one work role or project with 2–3 concrete outcome bullets before enabling AI tailoring.',
      thinRoles: ['Work Experience / Projects'],
    };
  }
  const thinRoles: string[] = [];
  for (const r of master.roles) {
    const concrete = (r.bullets || []).filter((b) => b.trim().length >= 20);
    if (concrete.length < minBulletsPerRole) {
      thinRoles.push(`${r.role || 'Role'} @ ${r.company || 'Company'} (${concrete.length}/${minBulletsPerRole} bullets)`);
    }
  }
  if (thinRoles.length > 0) {
    return {
      ok: false,
      code: 'PROFILE_NEEDS_DETAIL',
      message: `Profile needs more detail: add at least ${minBulletsPerRole} concrete outcome bullets for ${thinRoles.join(', ')}.`,
      thinRoles,
    };
  }
  return { ok: true, message: 'Master resume meets fact-locked tailoring completeness requirements.', thinRoles: [] };
}

/**
 * Post-Generation Fact-Lock Validator:
 * Rejects/flags any skill, company, or numeric metric not present in `master`.
 */
export function validateFactLock(tailored: TailoredOutput, master: MasterResumeJson): FactLockAudit {
  const masterCorpus = [
    master.headline || '',
    master.summary || '',
    ...master.skills,
    ...master.roles.flatMap((r) => [r.role, r.company, ...r.bullets]),
    ...master.projects.flatMap((p) => [p.name, p.techStack || '', ...p.bullets]),
    ...master.certifications,
  ]
    .join(' ')
    .toLowerCase();

  const masterCompanies = new Set(master.roles.map((r) => r.company.toLowerCase().trim()).filter(Boolean));
  const masterMetrics = new Set([
    ...master.metrics.map((m) => m.toLowerCase()),
    ...extractMetrics(masterCorpus),
  ]);

  const hallucinatedSkills = (tailored.skills || []).filter((sk) => {
    const low = sk.toLowerCase().trim();
    return low.length >= 2 && !masterCorpus.includes(low);
  });

  const hallucinatedCompanies = (tailored.roles || [])
    .map((r) => r.company.trim())
    .filter((c) => {
      const low = c.toLowerCase();
      if (!low) return false;
      return !Array.from(masterCompanies).some((mc) => mc.includes(low) || low.includes(mc));
    });

  const tailoredText = [
    tailored.summary || '',
    ...(tailored.roles || []).flatMap((r) => r.bullets || []),
    ...(tailored.projects || []).flatMap((p) => p.bullets || []),
  ].join(' ');
  const tailoredMetrics = extractMetrics(tailoredText);
  const hallucinatedMetrics = tailoredMetrics.filter((m) => !masterMetrics.has(m));

  return {
    passed:
      hallucinatedSkills.length === 0 &&
      hallucinatedCompanies.length === 0 &&
      hallucinatedMetrics.length === 0,
    hallucinatedSkills,
    hallucinatedCompanies,
    hallucinatedMetrics,
  };
}

/** Normalizes resume text into token + 3-gram sets for Anti-Twin Jaccard similarity. */
export function buildTextFingerprint(text: string): { tokens: string[]; trigrams: string[] } {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const tokens = Array.from(new Set(words)).slice(0, 400);
  const trigramsSet = new Set<string>();
  for (let i = 0; i + 2 < words.length; i += 1) {
    trigramsSet.add(`${words[i]}_${words[i + 1]}_${words[i + 2]}`);
    if (trigramsSet.size >= 400) break;
  }
  return { tokens, trigrams: Array.from(trigramsSet) };
}

/** Computes weighted Jaccard similarity (0..1) combining unigrams (0.4) and 3-grams (0.6). */
export function computeCohortSimilarity(
  a: { tokens: string[]; trigrams: string[] },
  b: { tokens: string[]; trigrams: string[] }
): number {
  const jaccard = (x: string[], y: string[]) => {
    if (!x.length || !y.length) return 0;
    const setA = new Set(x);
    const setB = new Set(y);
    let inter = 0;
    for (const item of setA) {
      if (setB.has(item)) inter += 1;
    }
    const union = setA.size + setB.size - inter;
    return union > 0 ? inter / union : 0;
  };
  return Number((0.4 * jaccard(a.tokens, b.tokens) + 0.6 * jaccard(a.trigrams, b.trigrams)).toFixed(4));
}

/**
 * Checks a candidate's tailored resume against existing fingerprints in the same
 * `(tenant_id, jd_hash)` bucket and persists the new fingerprint.
 */
export async function checkAndStoreCohortFingerprint(
  supabase: SupabaseClient,
  input: {
    tenantId?: string | null;
    candidateId: string;
    jdHash: string;
    templateId: ResumeTemplateId;
    resumePlainText: string;
    threshold?: number;
  }
): Promise<{ maxSimilarity: number; exceeded: boolean; threshold: number }> {
  const threshold = Number(input.threshold ?? process.env.COHORT_SIMILARITY_THRESHOLD ?? 0.75) || 0.75;
  const fp = buildTextFingerprint(input.resumePlainText);
  let maxSimilarity = 0;

  try {
    let query = supabase
      .from('jd_resume_fingerprints')
      .select('candidate_id, normalized_tokens, trigrams')
      .eq('jd_hash', input.jdHash)
      .neq('candidate_id', input.candidateId)
      .limit(50);

    if (input.tenantId) {
      query = query.eq('tenant_id', input.tenantId);
    }

    const { data: peers } = await query;
    for (const peer of peers || []) {
      const sim = computeCohortSimilarity(fp, {
        tokens: Array.isArray(peer.normalized_tokens) ? peer.normalized_tokens : [],
        trigrams: Array.isArray(peer.trigrams) ? peer.trigrams : [],
      });
      if (sim > maxSimilarity) maxSimilarity = sim;
    }

    await supabase.from('jd_resume_fingerprints').upsert(
      {
        tenant_id: input.tenantId || null,
        candidate_id: input.candidateId,
        jd_hash: input.jdHash,
        template_id: input.templateId,
        normalized_tokens: fp.tokens,
        trigrams: fp.trigrams,
        max_cohort_similarity: maxSimilarity,
        routed_to_copilot: maxSimilarity > threshold,
      },
      { onConflict: 'candidate_id,jd_hash' }
    );
  } catch {
    // Non-fatal if migration 006 hasn't been executed on remote DB yet
  }

  return { maxSimilarity, exceeded: maxSimilarity > threshold, threshold };
}

/** Renders 6 distinct, clean, ATS-safe HTML resume templates (deterministic per candidate). */
export function renderAtsTemplateHtml(
  master: MasterResumeJson,
  tailored: TailoredOutput,
  templateId: ResumeTemplateId
): string {
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const stylesByTemplate: Record<ResumeTemplateId, string> = {
    'executive-classic': `body{font-family:Georgia,serif;color:#111;max-width:800px;margin:24px auto;padding:0 24px;line-height:1.5}h1{font-size:24px;margin:0;border-bottom:2px solid #111;padding-bottom:6px}h2{font-size:12px;text-transform:uppercase;letter-spacing:1.2px;border-bottom:1px solid #cbd5e1;margin:18px 0 8px;padding-bottom:3px}`,
    'modern-split': `body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#0f172a;max-width:820px;margin:20px auto;padding:0 24px;line-height:1.52}h1{font-size:25px;color:#1d4ed8;margin:0}h2{font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#1d4ed8;border-bottom:2px solid #dbeafe;margin:18px 0 8px;padding-bottom:4px}`,
    'compact-tech': `body{font-family:'Inter',Arial,sans-serif;color:#1e293b;max-width:790px;margin:18px auto;padding:0 20px;line-height:1.45;font-size:13px}h1{font-size:22px;margin:0}h2{font-size:11.5px;text-transform:uppercase;background:#f1f5f9;padding:4px 8px;margin:14px 0 8px;letter-spacing:0.8px}`,
    'clean-minimal': `body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#18181b;max-width:780px;margin:28px auto;padding:0 24px;line-height:1.55}h1{font-size:26px;font-weight:600;margin:0}h2{font-size:11px;text-transform:uppercase;letter-spacing:1.6px;color:#52525b;margin:20px 0 8px}`,
    'structured-grid': `body{font-family:'Segoe UI',Roboto,sans-serif;color:#0f172a;max-width:820px;margin:22px auto;padding:0 22px;line-height:1.5}h1{font-size:23px;margin:0;color:#0f766e}h2{font-size:12px;text-transform:uppercase;border-left:3px solid #0f766e;padding-left:8px;margin:16px 0 8px;color:#0f766e}`,
    'senior-chronological': `body{font-family:Calibri,Arial,sans-serif;color:#1f2937;max-width:810px;margin:24px auto;padding:0 24px;line-height:1.5}h1{font-size:24px;margin:0;text-align:center}.meta{text-align:center}h2{font-size:12.5px;text-transform:uppercase;border-bottom:1.5px solid #374151;margin:16px 0 8px;padding-bottom:3px}`,
  };

  const skillsHtml = (tailored.skills || []).map((s) => `<span class="sk">${esc(s)}</span>`).join(' ');
  const expHtml = (tailored.roles || [])
    .map(
      (r) =>
        `<div class="item"><div class="row"><strong>${esc(r.role)}</strong> — ${esc(r.company)}<span>${esc(r.duration)}</span></div><ul>${(r.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>`
    )
    .join('');
  const projHtml = (tailored.projects || []).length
    ? `<h2>Projects</h2>${(tailored.projects || [])
        .map(
          (p) =>
            `<div class="item"><div class="row"><strong>${esc(p.name)}</strong><span>${esc(p.techStack || '')}</span></div><ul>${(p.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>`
        )
        .join('')}`
    : '';
  const eduHtml = (tailored.education || []).length
    ? `<h2>Education</h2>${(tailored.education || [])
        .map(
          (e) =>
            `<div class="row"><strong>${esc(e.degree)}${e.stream ? ' — ' + esc(e.stream) : ''}</strong> | ${esc(e.institution)}<span>${esc(e.year)}</span></div>`
        )
        .join('')}`
    : '';

  const skillsFirst = templateId === 'compact-tech' || templateId === 'structured-grid';
  const summarySection = `<h2>Professional Summary</h2><p>${esc(tailored.summary)}</p>`;
  const skillsSection = skillsHtml ? `<h2>Core Skills</h2><div class="skills">${skillsHtml}</div>` : '';
  const expSection = expHtml ? `<h2>Professional Experience</h2>${expHtml}` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(master.fullName)} — Resume</title>
<style>
${stylesByTemplate[templateId]}
.hl{font-size:14px;font-weight:600;color:#334155;margin:4px 0}
.meta{font-size:12.5px;color:#475569;margin-bottom:14px}
.row{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13.5px}
.item{margin-bottom:12px}
.skills{display:flex;flex-wrap:wrap;gap:6px}
.sk{display:inline-block;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:4px;padding:2px 8px;font-size:12px}
ul{margin:4px 0 0;padding-left:18px}
li{margin-bottom:4px;font-size:13px}
@media print{body{margin:0;padding:12px}}
</style>
</head>
<body>
  <h1>${esc(master.fullName)}</h1>
  <div class="hl">${esc(tailored.headline)}</div>
  <div class="meta">${esc(master.email)}${master.phone ? ' · ' + esc(master.phone) : ''}${master.location ? ' · ' + esc(master.location) : ''}</div>
  ${skillsFirst ? skillsSection + summarySection + expSection : summarySection + skillsSection + expSection}
  ${projHtml}
  ${eduHtml}
</body>
</html>`;
}
