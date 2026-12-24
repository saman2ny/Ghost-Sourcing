/**
 * Shared DTO definitions for the Direct Career Boards micro-frontend (`mfe-ats`).
 */

export type ApplicantWindow = 'EARLY_24H' | 'EARLY_72H' | 'FRESH_35D' | 'STALE';
export type EnrichmentStatus = 'idle' | 'queued' | 'running' | 'cooldown';

export interface AtsJobItem {
  id?: string;
  source: string;
  ats?: string;
  externalId: string;
  boardSlug: string;
  company: string;
  title: string;
  location: string;
  country?: string;
  city?: string;
  isRemote?: boolean;
  industry?: string;
  companyTier?: string;
  department?: string;
  roleCategory?: string;
  salaryText?: string | null;
  description?: string;
  descriptionText: string;
  applyUrl: string;
  directApplyUrl?: string | null;
  hostedUrl: string;
  publishedAt?: string | null;
  updatedAt?: string | null;
  postedAt?: string | null;
  ageHours?: number;
  ageDays: number;
  applicantWindow?: ApplicantWindow;
  isStaleGhostRisk: boolean;
  dedupeKey?: string;
  salaryMinInrLpa?: number | null;
  salaryMaxInrLpa?: number | null;
  salarySource?: 'parsed' | 'estimated' | 'unknown';
}

export interface AtsBoardItem {
  company: string;
  ats: string;
  slug: string;
  enabled: boolean;
  activeJobCount: number;
  consecutiveFailures: number;
  lastSuccessAt?: string | null;
}

export interface SyncStatusInfo {
  lastSyncedAt: string | null;
  nextSyncAt: string | null;
  cronPattern: string;
  lastSyncStats: { scanned: number; added: number; updated: number; skipped: number };
  newRolesToday: number;
}

export interface JobSpySyncStatusInfo {
  key: 'jobspy';
  lastSyncedAt: string | null;
  added: number;
  updated: number;
  skipped: number;
  countsByDepartment?: Record<string, number>;
  errorCountsBySite?: Record<string, number>;
  errorsBySite: Record<string, string>;
  warningsBySite: Record<string, string>;
}

export interface EnterprisePortalCompanyStatus {
  company: string;
  portalType: string;
  status: string;
  rolesFetched: number;
  added: number;
  updated: number;
  chennaiRoles: number;
  hyderabadRoles: number;
  bengaluruRoles: number;
  sampleErrors: string[];
}

export interface EnterpriseSyncStatusInfo {
  lastSyncedAt: string | null;
  companies: EnterprisePortalCompanyStatus[];
}

export interface CandidateScanResult {
  candidate: {
    id: string;
    fullName: string;
    email: string;
    phone: string;
    location: string;
    noticePeriod: string;
    currentCtc: string;
    expectedCtc: string;
    totalExperienceYears: number;
    summary: string;
    skills: string[];
    bullets: string[];
  };
  scan: {
    matchScore: number;
    matchedKeywords: string[];
    missingKeywords: string[];
  };
  guardrails: {
    alreadyApplied: boolean;
    previousApplication?: { track: string; company: string; title: string; appliedAt: string } | null;
    todayAppliedCount: number;
    dailySoftCap: number;
    softCapReached: boolean;
  };
}

export interface TailorDiffResult {
  before: { summary: string; skills: string[]; bullets: string[] };
  after: {
    summary: string;
    addedKeywords: string[];
    prioritizedSkills: string[];
    bullets: string[];
    screeningAnswers: {
      summary: string;
      whyInterested: string;
      workAuthorization: string;
    };
  };
}

export interface CandidateApplyDefaults {
  noticePeriod: string;
  currentCtc: string;
  expectedCtc: string;
  preferredLocation: string;
  willingToRelocate: boolean;
  workAuthorization: string;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  coreTechSummary: string;
}

export interface DedupeCheckResult {
  alreadyApplied: boolean;
  track: 'Naukri' | 'ATS' | null;
  appliedAt: string | null;
  status: string | null;
}
