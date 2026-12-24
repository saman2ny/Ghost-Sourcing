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
/**
 * Builds a tailored CV payload without inventing or mutating locked employment facts.
 * - Promotes JD-matching approvedKeywords to the front of skills.
 * - Tailors summary emphasis to matched JD keywords.
 * - Throws if any locked employment/education field is altered.
 */
export declare function buildTailoredCvPayload(input: BuildTailoredCvPayloadInput): TailoredCvPayload;
export type ExternalPortalClassification = {
    portalType: 'OPEN_ATS' | 'LOGIN_WALL';
    atsName: string;
};
export declare function classifyExternalPortal(url: string): ExternalPortalClassification;
