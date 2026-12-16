export type SearchMatrixItem = {
    keyword: string;
    location: string;
    locationRing: 'primary' | 'hybrid' | 'remote' | 'secondary';
    key: string;
};
export declare function buildSearchMatrix(seedKeywords: string[], approvedKeywords: string[], primaryCity: string, openToRemote: boolean, secondaryCities: string[]): SearchMatrixItem[];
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
export declare function evaluateKnockoutFilters(input: KnockoutInput): {
    pass: boolean;
    reason?: string;
};
export type TwoPhasePlanInput = {
    seenJobIds: Set<string>;
    queryCursors: Record<string, {
        nextPage?: number;
        isComplete?: boolean;
    }>;
    activeQueryKey: string;
    totalJobsAvailable: number;
    pagesPerBatch: number;
};
export declare function planTwoPhaseCrawl(input: TwoPhasePlanInput): {
    freshCatchupStartPage: 1;
    backlogStartPage: number;
    isQueryComplete: boolean;
};
export type QueryCursorState = {
    nextPage?: number;
    isComplete?: boolean;
    totalJobsAvailable?: number;
    totalScannedSoFar?: number;
    updatedAt?: string;
};
export declare function computeSearchProgress(params: {
    startPage: number;
    pagesCrawled: number;
    pageSize: number;
    totalJobsAvailable: number;
    newIdsOnPage?: number;
    validPage?: boolean;
    noNewIdsOnValidPage?: boolean;
}): {
    nextPage: number;
    totalScannedSoFar: number;
    isComplete: boolean;
};
export declare function selectNextQueryPlan(input: {
    searchMatrix: SearchMatrixItem[];
    queryCursors: Record<string, QueryCursorState>;
}): {
    activeQuery: SearchMatrixItem | null;
    activeQueryKey: string;
    allSlicesComplete: boolean;
};
