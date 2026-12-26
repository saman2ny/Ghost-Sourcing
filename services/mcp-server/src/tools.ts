const MARKETS_URL = (process.env.MARKETS_SERVICE_URL || 'http://talent-markets-service:4005').replace(/\/$/, '');
const MCP_API_KEY = (process.env.JOBSCOUT_MCP_API_KEY || '').trim();

async function fetchJson(path: string): Promise<unknown> {
  const res = await fetch(`${MARKETS_URL}${path}`, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Markets API HTTP ${res.status}`);
  return res.json();
}

export async function getMarketSummary() {
  return fetchJson('/api/markets/summary');
}

export async function searchTalentMarkets(args: {
  q?: string;
  hub?: string;
  country?: string;
  city?: string;
  remote?: boolean;
  postedDays?: number;
  hasSalary?: boolean;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (args.q) qs.set('q', args.q);
  if (args.hub) qs.set('hub', args.hub);
  if (args.country) qs.set('country', args.country);
  if (args.city) qs.set('city', args.city);
  if (args.remote) qs.set('remote', 'true');
  if (args.postedDays) qs.set('postedDays', String(args.postedDays));
  if (args.hasSalary) qs.set('hasSalary', 'true');
  qs.set('limit', String(Math.min(Math.max(Number(args.limit) || 10, 1), 25)));
  return fetchJson(`/api/markets/jobs?${qs.toString()}`);
}

export async function listHiringCompanies(args: { country?: string; q?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (args.country) qs.set('country', args.country);
  if (args.q) qs.set('q', args.q);
  qs.set('limit', String(Math.min(Math.max(Number(args.limit) || 15, 1), 50)));
  return fetchJson(`/api/markets/companies?${qs.toString()}`);
}

export async function matchCandidateSkills(args: {
  skills: string[];
  role?: string;
  country?: string;
  remote?: boolean;
}) {
  const candidateSkills = new Set(
    (args.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  const data = (await searchTalentMarkets({
    q: args.role || [...candidateSkills].slice(0, 2).join(' '),
    country: args.country,
    remote: args.remote,
    limit: 20,
  })) as { jobs?: Array<{ title?: string; company?: string; location?: string; skills?: string[]; applyUrl?: string }> };

  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  const demandFreq = new Map<string, number>();

  const scored = jobs.map((job) => {
    const jobSkills = (job.skills || []).map((s) => s.toLowerCase());
    jobSkills.forEach((s) => demandFreq.set(s, (demandFreq.get(s) || 0) + 1));
    const matched = jobSkills.filter((s) => candidateSkills.has(s));
    const missing = jobSkills.filter((s) => !candidateSkills.has(s));
    return {
      title: job.title,
      company: job.company,
      location: job.location,
      matchedSkills: matched,
      missingSkills: missing.slice(0, 5),
      applyUrl: job.applyUrl,
    };
  });

  const topMissingSkills = [...demandFreq.entries()]
    .filter(([skill]) => !candidateSkills.has(skill))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([skill, count]) => ({ skill, demandCount: count }));

  return {
    evaluatedJobs: jobs.length,
    topMissingSkills,
    recommendedRoles: scored.slice(0, 8),
  };
}

export async function getPlacementInsights(apiKey?: string) {
  if (MCP_API_KEY && apiKey !== MCP_API_KEY) {
    return { error: 'Valid x-api-key required for tenant placement insights' };
  }
  const summary = (await getMarketSummary()) as {
    totalJobs?: number;
    freshJobs?: number;
    companiesCovered?: number;
    hubs?: Array<{ label: string; totalJobs: number; freshJobs: number }>;
  };
  return {
    scope: MCP_API_KEY ? 'authenticated-tenant' : 'public-preview',
    totalJobs: summary.totalJobs || 0,
    freshJobs: summary.freshJobs || 0,
    companiesCovered: summary.companiesCovered || 0,
    topHubs: (summary.hubs || []).slice(0, 5),
  };
}
