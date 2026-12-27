/**
 * ============================================================================
 * Shared MFE Domain Models (`models.ts`)
 * ============================================================================
 */

export interface PortalFlag {
  code: 'DAILY_LIMIT' | 'CAPTCHA_BLOCK' | 'SESSION_EXPIRED';
  message: string;
  resumeAtIst?: string | null;
  resumeAtMs?: number | null;
  detectedAt?: string | null;
}

export interface NaukriAttemptRow {
  at: string;
  title: string;
  company: string;
  outcome: 'APPLIED' | 'EXTERNAL_REDIRECT' | 'SKIPPED' | 'FAILED' | string;
  reason: string;
  message: string;
  url?: string;
}

export interface PortalRunState {
  state: 'IDLE' | 'QUEUED' | 'RUNNING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'QUOTA_PAUSED';
  applied: number;
  external: number;
  failed: number;
  failReason?: string | null;
  lastRunAt?: string | null;
  totalJobsAvailable?: number | null;
  totalScannedSoFar?: number | null;
  currentPage?: number | null;
  nativeReady?: number | null;
  keywordDirectPassed?: number | null;
  keywordExternalPassed?: number | null;
  keywordSkipped?: number | null;
  activeQueryKey?: string | null;
  currentStep?: string | null;
  recentAttempts?: NaukriAttemptRow[];
  queryCursors?: Record<string, { nextPage?: number; isComplete?: boolean; totalJobsAvailable?: number; totalScannedSoFar?: number }> | null;
}

export interface TailoredExperienceItem {
  role: string;
  company: string;
  duration: string;
  location: string;
  bullets: string[];
}

export interface TailoredProjectItem {
  name: string;
  techStack: string;
  bullets: string[];
}

export interface TailoredEducationItem {
  degree: string;
  stream?: string;
  institution: string;
  courseType?: string;
  year: string;
}

export interface TailoredCvCopy {
  cvFormat?: string;
  headline: string;
  summary: string;
  prioritizedSkills: string[];
  highlightedBullets: string[];
  experience?: TailoredExperienceItem[];
  projects?: TailoredProjectItem[];
  education?: TailoredEducationItem[];
  certifications?: string[];
}

export interface GlobalMatch {
  id: string;
  externalJobId: string;
  title: string;
  company: string;
  location: string;
  regionMatched: string;
  source: string;
  url: string;
  salary?: string | null;
  tags: string[];
  jdSummary?: string | null;
  keywordValidated?: boolean;
  cvValidated?: boolean;
  matchScore: number;
  matchReason: string;
  matchedProof?: string | null;
  missingGaps?: string[];
  aiPitch: string;
  tailoredCv?: TailoredCvCopy | null;
  status: 'READY_TO_APPLY' | 'APPLIED';
  appliedAt?: string | null;
  emailSent?: boolean | null;
}

export interface Candidate {
  id: string;
  institute_id?: string | null;
  locked_full_name: string;
  email: string;
  phone?: string | null;
  current_location?: string | null;
  total_experience_years?: number | null;
  target_roles: string[];
  target_regions: string[];
  approved_keywords: string[];
  existing_cv_score?: number | null;
  master_cv_score?: number | null;
  base_cv_html?: string | null;
  status: string;
  naukri_status: string;
  auto_apply_paused?: boolean;
  naukriFlag?: PortalFlag | null;
  scoutCounts?: {
    status: string;
    totalAcrossKeywords: number;
    completedKeywords: number;
    totalKeywords: number;
  } | null;
  globalStatus?: { state: string; message: string; updatedAt?: string } | null;
  globalSummary?: { total: number; applied: number; topScore: number };
  portalRuns: {
    naukri: PortalRunState;
  };
}

export interface ApplicationLog {
  id: string;
  candidate_id: string;
  module: string;
  title: string;
  company: string;
  status: string;
  url?: string | null;
  location?: string | null;
  applied_at: string;
}

export interface AuthUser {
  id: string;
  email: string;
  role: 'FATHER_ADMIN' | 'INSTITUTE_ADMIN' | 'INDIVIDUAL' | 'CANDIDATE' | 'PERSONAL' | 'USER' | string;
  institute_id?: string | null;
  candidate_id?: string | null;
  must_change_password?: boolean;
}

export interface InstituteRecord {
  id: string;
  name: string;
  admin_email?: string | null;
  status: string;
  tokens_used: number;
  token_limit: number;
  max_candidates: number;
  candidates_created_count: number;
  granted_modules: string[];
  granted_regions?: string[];
  trial_ends_at?: string | null;
  created_at?: string;
}

export interface FatherSummary {
  totalInstitutes: number;
  activeInstitutes: number;
  totalCandidates: number;
  individualCandidates: number;
  totalApplications: number;
  activeRuns: number;
  totalTokensUsed: number;
  totalTokenLimit: number;
}

export interface OverviewResponse {
  institute: InstituteRecord | null;
  students: Candidate[];
  applications: ApplicationLog[];
}

export interface TokenRechargeRequest {
  id: string;
  tenantType: 'INSTITUTE' | 'INDIVIDUAL' | string;
  instituteId?: string;
  candidateId?: string;
  tenantName: string;
  requesterEmail: string;
  requestedTokens: number;
  note?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  createdAt: string;
}

export interface SeatTopupRequest {
  id: string;
  instituteId: string;
  tenantName: string;
  requesterEmail: string;
  currentMaxCandidates?: number;
  requestedSeats: number;
  note?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  createdAt: string;
}

export interface FatherOverviewResponse {
  summary: FatherSummary;
  institutes: InstituteRecord[];
  students: Candidate[];
  applications: ApplicationLog[];
  rechargeRequests?: TokenRechargeRequest[];
  seatTopupRequests?: SeatTopupRequest[];
}

export interface InviteRecord {
  token: string;
  instituteId: string;
  instituteName: string;
  grantedModules: string[];
  label: string;
  createdBy: string;
  createdAt: string;
  used: boolean;
  candidateId?: string | null;
  candidateName?: string | null;
}

export interface CopilotPendingItem {
  id: string;
  candidate_id: string;
  candidate_name?: string;
  module: string;
  title: string;
  company?: string | null;
  url: string;
  status: 'PENDING_REVIEW' | 'APPLIED' | string;
  fit_score?: number | null;
  ats_platform?: string | null;
  signed_pdf_url?: string | null;
  suggested_answers?: Record<string, unknown> | null;
  applied_at: string;
}

export interface CandidateInterview {
  id: string;
  instituteId?: string | null;
  instituteName?: string | null;
  candidateId: string;
  candidateName: string;
  company: string;
  role: string;
  source: string;
  round: string;
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'CLEARED' | 'OFFERED' | 'ON_HOLD' | 'REJECTED' | string;
  interviewDate?: string | null;
  ctcOffered?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalOverviewResponse {
  candidate: Candidate | null;
  applications: ApplicationLog[];
  tokenUsage?: { used: number; limit: number };
}
