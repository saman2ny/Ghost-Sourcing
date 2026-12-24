export type WorkExperienceEntry = {
  title: string;
  company: string;
  startDate: string;
  endDate: string;
  [k: string]: unknown;
};

export type EducationEntry = {
  [k: string]: unknown;
};

export type CandidateProfile = {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[] | string;
  experience?: WorkExperienceEntry[];
  education?: EducationEntry[];
  [k: string]: unknown;
};

export type BuildTailoredCvPayloadInput = {
  candidateProfile: CandidateProfile;
  approvedKeywords: string[];
  jdText: string;
};

export type TailoredCvPayload = CandidateProfile & {
  summary: string;
  skills: string[];
  matchedJdKeywords: string[];
};

function cleanText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function norm(s: unknown): string {
  return cleanText(s).toLowerCase();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsKeyword(haystack: string, keyword: string): boolean {
  const k = cleanText(keyword);
  if (!k) return false;
  const h = ` ${haystack.toLowerCase()} `;
  // word-ish boundary match; allow symbols like c++, .net, node.js inside
  const re = new RegExp(`(^|[^a-z0-9+#.])${escapeRegex(k.toLowerCase())}([^a-z0-9+#.]|$)`, 'i');
  return re.test(h);
}

function normalizeSkills(skills: CandidateProfile['skills']): string[] {
  if (Array.isArray(skills)) return skills.map((s) => cleanText(s)).filter(Boolean);
  if (typeof skills === 'string') {
    return skills.split(/[,|\n]/).map((s) => cleanText(s)).filter(Boolean);
  }
  return [];
}

function dedupePreserveOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const v = cleanText(item);
    if (!v) continue;
    const k = norm(v);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

function buildTailoredSummary(originalSummary: string, matchedKeywords: string[], jdText: string): string {
  const base = cleanText(originalSummary);
  const top = matchedKeywords.slice(0, 8);
  if (!top.length) return base;

  const emphasis = `Core strengths aligned to this role: ${top.join(', ')}.`;
  if (!base) {
    return `${emphasis} Experienced professional with hands-on delivery across relevant technologies and business outcomes.`;
  }

  // Tailor emphasis without inventing facts: prepend emphasis and keep original summary intact.
  const lowerBase = base.toLowerCase();
  const missing = top.filter((k) => !containsKeyword(lowerBase, k));
  if (!missing.length) {
    return `${emphasis} ${base}`;
  }
  return `${emphasis} ${base}`;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function assertLockedFieldsUnchanged(original: CandidateProfile, tailored: CandidateProfile): void {
  const origExp = Array.isArray(original.experience) ? original.experience : [];
  const nextExp = Array.isArray(tailored.experience) ? tailored.experience : [];
  if (origExp.length !== nextExp.length) {
    throw new Error('Locked field violation: experience entry count changed');
  }
  for (let i = 0; i < origExp.length; i += 1) {
    const o = origExp[i] || ({} as WorkExperienceEntry);
    const n = nextExp[i] || ({} as WorkExperienceEntry);
    // Byte-for-byte identical for locked employment fields.
    if (String(o.title ?? '') !== String(n.title ?? '')) {
      throw new Error(`Locked field violation: experience[${i}].title changed`);
    }
    if (String(o.company ?? '') !== String(n.company ?? '')) {
      throw new Error(`Locked field violation: experience[${i}].company changed`);
    }
    if (String(o.startDate ?? '') !== String(n.startDate ?? '')) {
      throw new Error(`Locked field violation: experience[${i}].startDate changed`);
    }
    if (String(o.endDate ?? '') !== String(n.endDate ?? '')) {
      throw new Error(`Locked field violation: experience[${i}].endDate changed`);
    }
  }

  const origEdu = Array.isArray(original.education) ? original.education : [];
  const nextEdu = Array.isArray(tailored.education) ? tailored.education : [];
  if (origEdu.length !== nextEdu.length) {
    throw new Error('Locked field violation: education entry count changed');
  }
  for (let i = 0; i < origEdu.length; i += 1) {
    // Education entries must remain byte-for-byte identical.
    if (stableStringify(origEdu[i]) !== stableStringify(nextEdu[i])) {
      throw new Error(`Locked field violation: education[${i}] changed`);
    }
  }
}

/**
 * Builds a tailored CV payload without inventing or mutating locked employment facts.
 * - Promotes JD-matching approvedKeywords to the front of skills.
 * - Tailors summary emphasis to matched JD keywords.
 * - Throws if any locked employment/education field is altered.
 */
export function buildTailoredCvPayload(input: BuildTailoredCvPayloadInput): TailoredCvPayload {
  const candidateProfile = input?.candidateProfile || {};
  const approvedKeywords = Array.isArray(input?.approvedKeywords) ? input.approvedKeywords : [];
  const jdText = String(input?.jdText || '');

  const existingSkills = normalizeSkills(candidateProfile.skills);
  const matchedJdKeywords = dedupePreserveOrder(
    approvedKeywords.filter((kw) => containsKeyword(jdText, String(kw || '')))
  );

  // Promote matched approved keywords to the front; keep remaining verified/existing skills after.
  const promotedSkills = dedupePreserveOrder([...matchedJdKeywords, ...existingSkills]);
  const summary = buildTailoredSummary(String(candidateProfile.summary || ''), matchedJdKeywords, jdText);

  const tailored: TailoredCvPayload = {
    ...candidateProfile,
    // Preserve locked fields by direct reference/copy from original values.
    experience: Array.isArray(candidateProfile.experience)
      ? candidateProfile.experience.map((e) => ({ ...e }))
      : candidateProfile.experience as any,
    education: Array.isArray(candidateProfile.education)
      ? candidateProfile.education.map((e) => ({ ...e }))
      : candidateProfile.education as any,
    skills: promotedSkills,
    summary,
    matchedJdKeywords,
  };

  // Guardrail: fail closed if locked fields were altered.
  assertLockedFieldsUnchanged(candidateProfile, tailored);

  return tailored;
}

export type ExternalPortalClassification = {
  portalType: 'OPEN_ATS' | 'LOGIN_WALL';
  atsName: string;
};

export function classifyExternalPortal(url: string): ExternalPortalClassification {
  const raw = String(url || '').trim();
  let host = '';
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    host = raw.toLowerCase();
  }

  const isHost = (suffix: string) => host === suffix || host.endsWith(`.${suffix}`) || host.includes(suffix);

  if (isHost('myworkdayjobs.com')) return { portalType: 'LOGIN_WALL', atsName: 'workday' };
  if (isHost('taleo.net')) return { portalType: 'LOGIN_WALL', atsName: 'taleo' };
  if (isHost('icims.com')) return { portalType: 'LOGIN_WALL', atsName: 'icims' };
  if (isHost('successfactors')) return { portalType: 'LOGIN_WALL', atsName: 'successfactors' };

  if (isHost('greenhouse.io') || isHost('boards.greenhouse.io')) return { portalType: 'OPEN_ATS', atsName: 'greenhouse' };
  if (isHost('lever.co') || isHost('jobs.lever.co')) return { portalType: 'OPEN_ATS', atsName: 'lever' };
  if (isHost('ashbyhq.com')) return { portalType: 'OPEN_ATS', atsName: 'ashby' };
  if (isHost('zohorecruit')) return { portalType: 'OPEN_ATS', atsName: 'zohorecruit' };
  if (isHost('smartrecruiters.com')) return { portalType: 'OPEN_ATS', atsName: 'smartrecruiters' };

  return { portalType: 'OPEN_ATS', atsName: 'company_careers' };
}
