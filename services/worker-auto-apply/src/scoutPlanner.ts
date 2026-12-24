export type SearchMatrixItem = {
  keyword: string;
  location: string;
  locationRing: 'primary' | 'hybrid' | 'remote' | 'secondary';
  key: string;
};

function norm(s: string): string {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function titleCaseWords(s: string): string {
  return s.split(/\s+/).filter(Boolean).map((w) => w.length ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
}

function hasApprovedKeyword(approvedKeywords: string[], patterns: RegExp[]): boolean {
  const hay = approvedKeywords.map((k) => norm(k));
  return patterns.some((p) => hay.some((k) => p.test(k)));
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const k = norm(item);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(item.trim());
  }
  return out;
}

export function buildSearchMatrix(
  seedKeywords: string[],
  approvedKeywords: string[],
  primaryCity: string,
  openToRemote: boolean,
  secondaryCities: string[],
): SearchMatrixItem[] {
  const seeds = dedupeStrings(seedKeywords.length ? seedKeywords : []);
  const approved = (approvedKeywords || []).map((k) => String(k || ''));

  const tieredKeywords: string[] = [];
  for (const seed of seeds) {
    const s = norm(seed);
    const compact = s.replace(/[^a-z0-9]+/g, '');
    const isReact = compact === 'reactjs' || compact === 'react' || s === 'react.js' || s === 'react js';
    if (isReact) {
      tieredKeywords.push('React JS Developer');
      tieredKeywords.push('React.js Developer');
      tieredKeywords.push('Frontend Developer React');
      // Guardrailed variants: only when present in approvedKeywords
      if (hasApprovedKeyword(approved, [/\bnext\.?\s*js\b/, /\bnextjs\b/])) {
        tieredKeywords.push('Next.js React Developer');
      }
      if (hasApprovedKeyword(approved, [/\btypescript\b/, /\bts\b/])) {
        tieredKeywords.push('TypeScript React Developer');
      }
      if (hasApprovedKeyword(approved, [/\bfull\s*stack\b/, /\bfullstack\b/])) {
        tieredKeywords.push('Full Stack React Developer');
      }
    } else {
      // Generic expansion: keep seed as a developer query plus a light variant.
      const base = titleCaseWords(s);
      const hasRoleSuffix = /\b(developer|engineer)\b/i.test(s);
      if (hasRoleSuffix) {
        tieredKeywords.push(base);
      } else {
        tieredKeywords.push(`${base} Developer`);
        tieredKeywords.push(`${base} Engineer`);
      }
    }
  }

  const keywords = dedupeStrings(tieredKeywords);

  const locations: Array<{ location: string; locationRing: SearchMatrixItem['locationRing'] }> = [];
  const primary = String(primaryCity || '').trim();
  if (primary) {
    locations.push({ location: primary, locationRing: 'primary' });
    locations.push({ location: `Hybrid - ${primary}`, locationRing: 'hybrid' });
  }
  if (openToRemote) {
    locations.push({ location: 'Remote', locationRing: 'remote' });
  }
  for (const city of secondaryCities || []) {
    const c = String(city || '').trim();
    if (!c) continue;
    if (primary && norm(c) === norm(primary)) continue;
    locations.push({ location: c, locationRing: 'secondary' });
  }

  const out: SearchMatrixItem[] = [];
  for (const keyword of keywords) {
    for (const loc of locations) {
      const key = `${norm(keyword)}__${norm(loc.location)}`;
      out.push({ keyword, location: loc.location, locationRing: loc.locationRing, key });
    }
  }
  return out;
}

export type KnockoutJob = {
  jobId: string;
  company?: string | null;
  minExp?: number | null;
  maxCtcLpa?: number | null;
};

export type KnockoutCandidate = {
  experienceYears: number;
  minCtcLpa?: number | null;
};

export type KnockoutInput = {
  job: KnockoutJob;
  candidate: KnockoutCandidate;
  seenJobIds: Set<string>;
  recentCompanyCounts: Map<string, number>;
  blockedCompanies: Set<string>;
};

export function evaluateKnockoutFilters(input: KnockoutInput): { pass: boolean; reason?: string } {
  const { job, candidate, seenJobIds, recentCompanyCounts, blockedCompanies } = input;
  const jobId = String(job?.jobId || '').trim();
  if (!jobId) return { pass: false, reason: 'missing_job_id' };

  // a) not already seen/applied
  if (seenJobIds.has(jobId)) return { pass: false, reason: 'already_seen' };

  // b) company not blocked and < 2 applications in last 21 days
  const companyNorm = norm(String(job?.company || ''));
  if (companyNorm) {
    const blockedNorm = new Set(Array.from(blockedCompanies || []).map((c) => norm(String(c))));
    if (blockedNorm.has(companyNorm)) return { pass: false, reason: 'blocked_company' };
    const recentCount = recentCompanyCounts.get(companyNorm) || 0;
    if (recentCount >= 2) return { pass: false, reason: 'company_cooldown_21d' };
  }

  // c) experience ceiling
  const minExp = job?.minExp;
  const candExp = Number(candidate?.experienceYears ?? 0);
  if (minExp !== null && minExp !== undefined && Number.isFinite(Number(minExp)) && Number.isFinite(candExp)) {
    if (Number(minExp) > candExp + 1) return { pass: false, reason: 'experience_ceiling' };
  }

  // d) CTC floor
  const maxCtcLpa = Number(job?.maxCtcLpa ?? 0);
  const minCtcLpa = Number(candidate?.minCtcLpa ?? 0);
  if (Number.isFinite(maxCtcLpa) && Number.isFinite(minCtcLpa) && maxCtcLpa > 0 && minCtcLpa > 0) {
    if (maxCtcLpa < minCtcLpa) return { pass: false, reason: 'ctc_floor' };
  }

  return { pass: true };
}

export type TwoPhasePlanInput = {
  seenJobIds: Set<string>;
  queryCursors: Record<string, { nextPage?: number; isComplete?: boolean }>;
  activeQueryKey: string;
  totalJobsAvailable: number;
  pagesPerBatch: number;
};

export function planTwoPhaseCrawl(input: TwoPhasePlanInput): { freshCatchupStartPage: 1; backlogStartPage: number; isQueryComplete: boolean } {
  const key = String(input.activeQueryKey || '');
  const cursor = (input.queryCursors && key && input.queryCursors[key]) ? input.queryCursors[key] : undefined;
  const prevComplete = cursor?.isComplete === true;
  const prevNext = Number(cursor?.nextPage);
  const backlogStartPage = prevComplete ? 1 : (Number.isFinite(prevNext) && prevNext >= 1 ? Math.floor(prevNext) : 1);
  const total = Math.max(0, Math.floor(Number(input.totalJobsAvailable) || 0));
  const pagesPerBatch = Math.max(1, Math.floor(Number(input.pagesPerBatch) || 20));
  // Complete when cursor marks complete, or when backlog start is already past total (if known).
  const isQueryComplete = prevComplete || (total > 0 && backlogStartPage > Math.ceil(total / 20));
  void pagesPerBatch;
  void input.seenJobIds;
  return { freshCatchupStartPage: 1, backlogStartPage, isQueryComplete };
}

export type QueryCursorState = { nextPage?: number; isComplete?: boolean; totalJobsAvailable?: number; totalScannedSoFar?: number; updatedAt?: string };

export function computeSearchProgress(params: {
  startPage: number;
  pagesCrawled: number;
  pageSize: number;
  totalJobsAvailable: number;
  newIdsOnPage?: number;
  validPage?: boolean;
  noNewIdsOnValidPage?: boolean;
}): { nextPage: number; totalScannedSoFar: number; isComplete: boolean } {
  const startPage = Math.max(1, Math.floor(Number(params.startPage) || 1));
  const pagesCrawled = Math.max(0, Math.floor(Number(params.pagesCrawled) || 0));
  const pageSize = Math.max(1, Math.floor(Number(params.pageSize) || 20));
  const totalJobsAvailable = Math.max(0, Math.floor(Number(params.totalJobsAvailable) || 0));
  const totalScannedSoFar = Math.min(totalJobsAvailable, (startPage + pagesCrawled - 1) * pageSize);
  const nextPage = startPage + pagesCrawled;
  const noNewIdsOnValidPage = params.noNewIdsOnValidPage === true
    || (params.validPage === true && Number(params.newIdsOnPage) === 0);
  // Naukri caps standard search pagination at ~20 pages (~400 jobs) per query URL.
  // Mark complete when we've exhausted Naukri's reachable pages, or when a valid
  // non-blocked search page yielded no new job IDs (watermark/end-of-results).
  const isComplete = (totalJobsAvailable > 0 && totalScannedSoFar >= totalJobsAvailable)
    || nextPage > 20
    || (pagesCrawled > 0 && noNewIdsOnValidPage);
  return { nextPage, totalScannedSoFar, isComplete };
}

export function selectNextQueryPlan(input: {
  searchMatrix: SearchMatrixItem[];
  queryCursors: Record<string, QueryCursorState>;
}): { activeQuery: SearchMatrixItem | null; activeQueryKey: string; allSlicesComplete: boolean } {
  const matrix = input.searchMatrix || [];
  if (!matrix.length) return { activeQuery: null, activeQueryKey: '', allSlicesComplete: true };
  const cursors = input.queryCursors || {};
  for (const item of matrix) {
    const qc = cursors[item.key];
    if (!qc || qc.isComplete !== true) {
      return { activeQuery: item, activeQueryKey: item.key, allSlicesComplete: false };
    }
  }
  // All complete: keep first pair as active reference, but report all complete.
  return { activeQuery: matrix[0] || null, activeQueryKey: matrix[0]?.key || '', allSlicesComplete: true };
}
