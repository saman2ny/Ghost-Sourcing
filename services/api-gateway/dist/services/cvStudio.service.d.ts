import { AppEnv, CandidateRow } from '@autoshortlist/shared-core';
export interface CvScoreResult {
    score: number;
    breakdown: {
        atsReadability: number;
        keywordAlignment: number;
        impactMetrics: number;
        missingKeywords: string[];
        suggestions: string[];
    };
    tokensUsed: number;
}
export interface MasterCvResult {
    score: number;
    headline: string;
    summary: string;
    orderedSkills: string[];
    projects: Array<{
        title: string;
        bullets: string[];
    }>;
    tokensUsed: number;
}
export declare function scoreExistingCv(env: AppEnv, cvText: string, targetRoles: string[], approvedKeywords: string[]): Promise<CvScoreResult>;
export declare function buildMasterCv(env: AppEnv, candidate: CandidateRow, sourceCvText: string): Promise<MasterCvResult>;
