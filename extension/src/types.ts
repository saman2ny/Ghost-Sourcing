export type SupportedAts = 'greenhouse' | 'lever' | 'ashby' | 'unsupported';

export interface ExtensionSettings {
  apiBaseUrl: string;
  authToken: string;
}

export interface CandidateProfileData {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  location: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  noticePeriod: string;
  currentCtc: string;
  expectedCtc: string;
  totalExperienceYears: number;
  targetRoles: string[];
  skills: string[];
}

export interface ScreeningAnswersData {
  summary: string;
  whyInterested: string;
  workAuthorization: string;
}

export interface ApplicationGuardrails {
  dedupeKey: string;
  alreadyApplied: boolean;
  previousApplication: {
    track: string;
    source: string;
    company: string;
    title: string;
    appliedAt: string;
  } | null;
  todayAppliedCount: number;
  dailySoftCap: number;
  softCapReached: boolean;
}

export interface MatchApiResponse {
  ok: boolean;
  candidate: CandidateProfileData;
  screeningAnswers: ScreeningAnswersData;
  resume: {
    filename: string;
    hasBaseCv: boolean;
    mimeType?: string;
    downloadUrl?: string;
    base64Pdf?: string;
  };
  guardrails?: ApplicationGuardrails;
  matchedJob?: {
    source: string;
    externalId: string;
    company: string;
    title: string;
    location: string;
    isStaleGhostRisk: boolean;
    ageDays: number;
    salaryMinInrLpa?: number | null;
    salaryMaxInrLpa?: number | null;
    salarySource?: 'parsed' | 'estimated' | 'unknown';
  } | null;
}

export interface AutofillMessage {
  type: 'AUTOFILL_FORM';
  payload: MatchApiResponse;
  apiBaseUrl?: string;
}

export interface AutofillResult {
  ok: boolean;
  filledFields: string[];
  unmappedRequired: string[];
  resumeAttached: boolean;
  resumeHint?: string;
  resumeFallbackUrl?: string;
}
