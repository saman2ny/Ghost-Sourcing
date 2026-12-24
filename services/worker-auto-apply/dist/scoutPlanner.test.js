"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const scoutPlanner_1 = require("./scoutPlanner");
(0, node_test_1.default)('buildSearchMatrix expands reactjs into tiered queries and location rings (guardrailed by approvedKeywords)', () => {
    const items = (0, scoutPlanner_1.buildSearchMatrix)(['reactjs'], ['React', 'JavaScript', 'TypeScript', 'Next.js'], // no Full Stack -> must not emit Full Stack variant
    'Chennai', true, []);
    const keywords = Array.from(new Set(items.map((i) => i.keyword)));
    strict_1.default.deepEqual(keywords, [
        'React JS Developer',
        'React.js Developer',
        'Frontend Developer React',
        'Next.js React Developer',
        'TypeScript React Developer',
    ]);
    (0, strict_1.default)(!keywords.some((k) => /full stack/i.test(k)));
    // Location rings for primary city + hybrid + remote
    const locsForFirst = items.filter((i) => i.keyword === 'React JS Developer').map((i) => i.location);
    strict_1.default.deepEqual(locsForFirst, ['Chennai', 'Hybrid - Chennai', 'Remote']);
    // keys are stable keyword__location pairs
    (0, strict_1.default)(items.some((i) => i.key === 'react js developer__chennai'));
    (0, strict_1.default)(items.some((i) => i.key === 'react js developer__hybrid - chennai'));
    (0, strict_1.default)(items.some((i) => i.key === 'react js developer__remote'));
});
(0, node_test_1.default)('evaluateKnockoutFilters blocks seen job, blocked company, 21-day company cooldown, experience ceiling, and CTC floor', () => {
    const base = {
        seenJobIds: new Set(['J-OLD']),
        recentCompanyCounts: new Map([['acme corp', 2], ['fresh co', 1]]),
        blockedCompanies: new Set(['BadCorp']),
        candidate: { experienceYears: 3, minCtcLpa: 6 },
    };
    // a) seen jobId
    const seen = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-OLD', company: 'Fresh Co', minExp: 2, maxCtcLpa: 10 } });
    strict_1.default.equal(seen.pass, false);
    strict_1.default.equal(seen.reason, 'already_seen');
    // b) blocked company (case-insensitive)
    const blocked = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-1', company: 'badcorp', minExp: 2, maxCtcLpa: 10 } });
    strict_1.default.equal(blocked.pass, false);
    strict_1.default.equal(blocked.reason, 'blocked_company');
    // b) 21-day company cooldown (<2 allowed, >=2 blocked)
    const cooldown = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-2', company: 'Acme Corp', minExp: 2, maxCtcLpa: 10 } });
    strict_1.default.equal(cooldown.pass, false);
    strict_1.default.equal(cooldown.reason, 'company_cooldown_21d');
    const underCooldown = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-2b', company: 'Fresh Co', minExp: 2, maxCtcLpa: 10 } });
    strict_1.default.equal(underCooldown.pass, true);
    // c) experience ceiling: minExp <= candidate.experienceYears + 1
    const expTooHigh = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-3', company: 'Other Co', minExp: 5, maxCtcLpa: 10 } });
    strict_1.default.equal(expTooHigh.pass, false);
    strict_1.default.equal(expTooHigh.reason, 'experience_ceiling');
    const expOk = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-3b', company: 'Other Co', minExp: 4, maxCtcLpa: 10 } });
    strict_1.default.equal(expOk.pass, true);
    // d) CTC floor: if both present, job.maxCtcLpa >= candidate.minCtcLpa
    const ctcLow = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-4', company: 'Other Co', minExp: 2, maxCtcLpa: 5 } });
    strict_1.default.equal(ctcLow.pass, false);
    strict_1.default.equal(ctcLow.reason, 'ctc_floor');
    const ctcOk = (0, scoutPlanner_1.evaluateKnockoutFilters)({ ...base, job: { jobId: 'J-NEW-4b', company: 'Other Co', minExp: 2, maxCtcLpa: 6 } });
    strict_1.default.equal(ctcOk.pass, true);
});
(0, node_test_1.default)('planTwoPhaseCrawl: 30->34 new-jobs catch-up processes 4 new top IDs then resumes backlog cursor', () => {
    // Simulate yesterday's watermark (30 known IDs) and 4 new jobs posted at top today (IDs 31-34).
    const yesterday = new Set(Array.from({ length: 30 }, (_, i) => `job-${i + 1}`));
    const todaysTopPage = ['job-34', 'job-33', 'job-32', 'job-31', ...Array.from({ length: 16 }, (_, i) => `job-${30 - i}`)];
    // Fresh catch-up phase: scan from page 1 and stop once we hit a page where ALL ids are already seen.
    let freshNewCount = 0;
    let stoppedAtWatermark = false;
    for (const id of todaysTopPage) {
        if (yesterday.has(id)) {
            stoppedAtWatermark = true;
            break;
        }
        freshNewCount += 1;
    }
    strict_1.default.equal(freshNewCount, 4);
    strict_1.default.equal(stoppedAtWatermark, true);
    // Planner gives fresh catch-up start at 1 and resumes backlog at saved cursor.
    const plan = (0, scoutPlanner_1.planTwoPhaseCrawl)({
        seenJobIds: yesterday,
        queryCursors: { 'react js developer__chennai': { nextPage: 12, isComplete: false } },
        activeQueryKey: 'react js developer__chennai',
        totalJobsAvailable: 3781,
        pagesPerBatch: 20,
    });
    strict_1.default.equal(plan.freshCatchupStartPage, 1);
    strict_1.default.equal(plan.backlogStartPage, 12);
    strict_1.default.equal(plan.isQueryComplete, false);
    // Completed cursor resets backlog to page 1.
    const planDone = (0, scoutPlanner_1.planTwoPhaseCrawl)({
        seenJobIds: yesterday,
        queryCursors: { 'react js developer__chennai': { nextPage: 190, isComplete: true } },
        activeQueryKey: 'react js developer__chennai',
        totalJobsAvailable: 3781,
        pagesPerBatch: 20,
    });
    strict_1.default.equal(planDone.backlogStartPage, 1);
});
//# sourceMappingURL=scoutPlanner.test.js.map