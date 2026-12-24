/**
 * ============================================================================
 * Pluggable External Job Source Adapter Interface (`jobSourceAdapter.ts`)
 * ============================================================================
 * Allows Greenhouse, Lever, Workday/Enterprise ATS feeds, TheirStack,
 * JobsPipe, Fantastic.jobs, or Jobo Auto Apply to plug into Ghost-Sourcing
 * without modifying the database schema or enrichment pipeline.
 * ============================================================================
 */

export type SalarySource = 'parsed' | 'estimated' | 'unknown';
export type ApplicantWindow = 'EARLY_24H' | 'EARLY_72H' | 'FRESH_35D' | 'STALE';

export function computeApplicantWindow(ageHours: number): ApplicantWindow {
  if (ageHours <= 24) return 'EARLY_24H';
  if (ageHours <= 72) return 'EARLY_72H';
  if (ageHours <= 35 * 24) return 'FRESH_35D';
  return 'STALE';
}

/**
 * Canonical dedupe key across ATS and JobSpy feeds.
 * - Normalizes company (strips legal suffixes) and title (strips recruiter spam
 *   prefixes/fillers like "Hiring For", "WFH", "Females Only", and plural noise).
 * - For multi-city reposts (2+ cities), keys on country bucket so the same company+role
 *   posted with different 3-city permutations collapses into one row; single-city roles
 *   retain their normalized city token.
 */
export function buildJobDedupeKey(company: string, title: string, location: string): string {
  const clean = (s: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const normCompany = clean(company)
    .replace(/\b(private limited|pvt ltd|limited|ltd|llp|inc|llc)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const normTitle = clean(title)
    .replace(/\b(urgent|immediate|walk\s*in|we\s+are|looking\s+for|hiring\s+for|openings?\s+for|wfh|work\s+from\s+home|females?\s+only|males?\s+only|pan\s+india)\b/g, ' ')
    .replace(/\bc2h\s+hiring\b/g, 'c2h')
    .replace(/\bpermanent\s+hiring\b/g, 'permanent')
    .replace(/\b(recruiter|engineer|developer|analyst|manager|executive|associate|specialist|consultant|architect|designer|tester)s\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = Array.from(
    new Set(
      String(location || '')
        .split(/[,;/|]+/)
        .map((tok) =>
          clean(tok)
            .replace(/\ball\s+areas\b/g, '')
            .replace(/\bbangalore\b/g, 'bengaluru')
            .replace(/\bgurgaon\b/g, 'gurugram')
            .replace(/\s+/g, ' ')
            .trim()
        )
        .filter(Boolean)
    )
  ).sort();

  const nonCountryTokens = rawTokens.filter(
    (t) => !['india', 'in', 'tamil nadu', 'karnataka', 'maharashtra', 'telangana', 'west bengal', 'delhi ncr', 'uttar pradesh', 'haryana', 'gujarat', 'kerala'].includes(t)
  );
  // Multi-city reposts (2+ cities) collapse at country scope; single-city roles keep city scope.
  const locKey =
    nonCountryTokens.length >= 2
      ? rawTokens.includes('india')
        ? 'india'
        : nonCountryTokens[0]
      : rawTokens.join(',');

  return `${normCompany}::${normTitle}::${locKey}`;
}

export interface HiringContact {
  name: string;
  role: string;
  profileUrl?: string;
  source: 'linkedin' | 'apollo' | 'ats' | 'manual' | string;
}

export interface NormalizedSalary {
  salaryMinInrLpa: number | null;
  salaryMaxInrLpa: number | null;
  salarySource: SalarySource;
  rawMatched?: string | null;
}

export interface UnifiedJobRecord {
  id?: string;
  source: string;
  ats?: string;
  externalId: string;
  boardSlug: string;
  company: string;
  title: string;
  industry?: string;
  department?: string;
  roleCategory?: string;
  location: string;
  country?: string;
  city?: string;
  isRemote?: boolean;
  salaryText?: string | null;
  description?: string;
  descriptionText: string;
  descriptionHtml: string;
  applyUrl: string;
  hostedUrl: string;
  publishedAt?: string | null;
  updatedAt?: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  status: 'active' | 'closed';
  ageHours?: number;
  ageDays: number;
  applicantWindow?: ApplicantWindow;
  isStaleGhostRisk: boolean;
  dedupeKey?: string;
  salaryMinInrLpa: number | null;
  salaryMaxInrLpa: number | null;
  salarySource: SalarySource;
  hiringContacts: HiringContact[];
}

export interface AdapterSubmissionPayload {
  candidateId: string;
  job: UnifiedJobRecord;
  profile: Record<string, unknown>;
  resumePdfBuffer?: Buffer;
}

export interface AdapterSubmissionResult {
  ok: boolean;
  externalConfirmationId?: string;
  error?: string;
}

export interface JobSourceAdapter<TRaw = unknown> {
  readonly id: string;
  readonly provider: string;

  /** Fetch active raw job listings from the upstream source. */
  fetchActive(params?: Record<string, unknown>): Promise<TRaw[]>;

  /** Normalize a raw upstream listing into Ghost-Sourcing's unified schema. */
  normalize(raw: TRaw, context?: Record<string, unknown>): UnifiedJobRecord | null;

  /** Optional programmatic submission hook (for API-backed partners like Jobo). */
  submitApplication?(payload: AdapterSubmissionPayload): Promise<AdapterSubmissionResult>;
}

/**
 * Lightweight runtime registry for pluggable job source adapters.
 */
export class JobSourceAdapterRegistry {
  private readonly adapters = new Map<string, JobSourceAdapter<any>>();

  register<TRaw>(adapter: JobSourceAdapter<TRaw>): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: string): JobSourceAdapter<any> | undefined {
    return this.adapters.get(id);
  }

  list(): JobSourceAdapter<any>[] {
    return Array.from(this.adapters.values());
  }
}
