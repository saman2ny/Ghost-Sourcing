export const PORTAL_LIMITS = {
  NAUKRI_HEADLINE_MIN: 50,
  NAUKRI_HEADLINE_MAX: 250,
  NAUKRI_SUMMARY_MAX: 950,
  NAUKRI_PROJECT_TITLE_MAX: 100,
  NAUKRI_PROJECT_DETAILS_MAX: 950,
  NAUKRI_KEY_SKILLS_MAX: 40,
  NAUKRI_PREFERRED_ROLES_MAX: 3,
  NAUKRI_WORK_LOCATIONS_MAX: 10,
  INDEED_SUMMARY_MAX: 1500,
  INDEED_BULLET_MAX: 1000,
  MASTER_CV_MAX_BYTES: 2 * 1024 * 1024,
} as const;

/**
 * Truncates text cleanly on sentence or word boundaries without exceeding maxChars.
 */
export function truncateSentenceSafe(text: string, maxChars: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastSentence >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxChars * 0.6)) {
    return slice.slice(0, lastSpace).trim();
  }
  return slice.trim();
}

export interface NaukriProfilePayload {
  headline: string;
  summary: string;
  keySkills: string[];
  preferredJobRoles: string[];
  preferredWorkLocations: string[];
  projectTitle: string;
  projectDetails: string;
}

export function validateNaukriProfile(input: {
  targetRoles: string[];
  targetRegions?: string[];
  approvedKeywords: string[];
  currentLocation?: string | null;
  summary?: string;
  projectTitle?: string;
  projectDetails?: string;
  domHeadlineMax?: number | null;
  domSummaryMax?: number | null;
  domProjectMax?: number | null;
}): NaukriProfilePayload {
  const role = input.targetRoles[0] || 'Software Engineer';
  const loc = input.currentLocation || 'India';
  const skills = Array.from(new Set(input.approvedKeywords.map((k) => k.trim()).filter(Boolean)))
    .slice(0, PORTAL_LIMITS.NAUKRI_KEY_SKILLS_MAX);
  const preferredJobRoles = Array.from(new Set(input.targetRoles.map((r) => r.trim()).filter(Boolean)))
    .slice(0, PORTAL_LIMITS.NAUKRI_PREFERRED_ROLES_MAX);
  const preferredWorkLocations = Array.from(
    new Set((input.targetRegions && input.targetRegions.length ? input.targetRegions : [loc]).map((x) => x.trim()).filter(Boolean))
  ).slice(0, PORTAL_LIMITS.NAUKRI_WORK_LOCATIONS_MAX);

  const headlineMax = input.domHeadlineMax
    ? Math.min(PORTAL_LIMITS.NAUKRI_HEADLINE_MAX, Math.max(50, input.domHeadlineMax - 10))
    : PORTAL_LIMITS.NAUKRI_HEADLINE_MAX;

  let headline = `${role} | ${skills.slice(0, 6).join(', ')} | Based in ${loc} — Open to Opportunities`;
  if (headline.length < PORTAL_LIMITS.NAUKRI_HEADLINE_MIN) {
    headline = `${headline} | Immediately Available for Full-Time Roles`.slice(0, headlineMax);
  }
  headline = truncateSentenceSafe(headline, headlineMax);
  if (headline.length < PORTAL_LIMITS.NAUKRI_HEADLINE_MIN) {
    headline = headline.padEnd(PORTAL_LIMITS.NAUKRI_HEADLINE_MIN, ' ');
  }

  const summaryMax = input.domSummaryMax
    ? Math.min(PORTAL_LIMITS.NAUKRI_SUMMARY_MAX, Math.max(100, input.domSummaryMax - 10))
    : PORTAL_LIMITS.NAUKRI_SUMMARY_MAX;
  const rawSummary =
    input.summary?.trim() ||
    `Experienced ${role} specializing in ${skills.slice(0, 10).join(', ')}. Focused on building reliable, scalable production software in ${loc}.`;

  const projectMax = input.domProjectMax
    ? Math.min(PORTAL_LIMITS.NAUKRI_PROJECT_DETAILS_MAX, Math.max(100, input.domProjectMax - 10))
    : PORTAL_LIMITS.NAUKRI_PROJECT_DETAILS_MAX;
  const rawProjDetails =
    input.projectDetails?.trim() ||
    `Designed and delivered end-to-end ${role} modules using ${skills.slice(0, 8).join(', ')}. Improved reliability, automated testing, and deployment velocity.`;

  return {
    headline,
    summary: truncateSentenceSafe(rawSummary, summaryMax),
    keySkills: skills,
    preferredJobRoles,
    preferredWorkLocations,
    projectTitle: truncateSentenceSafe(input.projectTitle || `${role} Core Platform`, PORTAL_LIMITS.NAUKRI_PROJECT_TITLE_MAX),
    projectDetails: truncateSentenceSafe(rawProjDetails, projectMax),
  };
}

export interface IndeedProfilePayload {
  summary: string;
  experienceBullet: string;
  skills: string[];
}

export function validateIndeedProfile(input: {
  targetRoles: string[];
  approvedKeywords: string[];
  currentLocation?: string | null;
  summary?: string;
  experienceBullet?: string;
}): IndeedProfilePayload {
  const role = input.targetRoles[0] || 'Software Engineer';
  const loc = input.currentLocation || 'India';
  const skills = Array.from(new Set(input.approvedKeywords.map((k) => k.trim()).filter(Boolean)));

  const rawSummary =
    input.summary?.trim() ||
    `${role} based in ${loc} with hands-on expertise across ${skills.slice(0, 12).join(', ')}.`;
  const rawBullet =
    input.experienceBullet?.trim() ||
    `Delivered scalable ${role} features with ${skills.slice(0, 8).join(', ')}, maintaining clean architecture and high production uptime.`;

  return {
    summary: truncateSentenceSafe(rawSummary, PORTAL_LIMITS.INDEED_SUMMARY_MAX),
    experienceBullet: truncateSentenceSafe(rawBullet, PORTAL_LIMITS.INDEED_BULLET_MAX),
    skills,
  };
}

export function assertPdfSizeWithinLimit(pdfBuffer: Buffer): void {
  if (pdfBuffer.byteLength > PORTAL_LIMITS.MASTER_CV_MAX_BYTES) {
    throw new Error(`Master_CV.pdf exceeds 2MB limit (${pdfBuffer.byteLength} bytes)`);
  }
}
