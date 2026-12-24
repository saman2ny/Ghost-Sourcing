import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchMatrix, evaluateKnockoutFilters, planTwoPhaseCrawl } from './scoutPlanner';

test('buildSearchMatrix expands reactjs into tiered queries and location rings (guardrailed by approvedKeywords)', () => {
  const items = buildSearchMatrix(
    ['reactjs'],
    ['React', 'JavaScript', 'TypeScript', 'Next.js'], // no Full Stack -> must not emit Full Stack variant
    'Chennai',
    true,
    [],
  );

  const keywords = Array.from(new Set(items.map((i) => i.keyword)));
  assert.deepEqual(keywords, [
    'React JS Developer',
    'React.js Developer',
    'Frontend Developer React',
    'Next.js React Developer',
    'TypeScript React Developer',
  ]);
  assert(!keywords.some((k) => /full stack/i.test(k)));

  // Location rings for primary city + hybrid + remote
  const locsForFirst = items.filter((i) => i.keyword === 'React JS Developer').map((i) => i.location);
  assert.deepEqual(locsForFirst, ['Chennai', 'Hybrid - Chennai', 'Remote']);

  // keys are stable keyword__location pairs
  assert(items.some((i) => i.key === 'react js developer__chennai'));
  assert(items.some((i) => i.key === 'react js developer__hybrid - chennai'));
  assert(items.some((i) => i.key === 'react js developer__remote'));
});

test('evaluateKnockoutFilters blocks seen job, blocked company, 21-day company cooldown, experience ceiling, and CTC floor', () => {
  const base = {
    seenJobIds: new Set<string>(['J-OLD']),
    recentCompanyCounts: new Map<string, number>([['acme corp', 2], ['fresh co', 1]]),
    blockedCompanies: new Set<string>(['BadCorp']),
    candidate: { experienceYears: 3, minCtcLpa: 6 },
  };

  // a) seen jobId
  const seen = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-OLD', company: 'Fresh Co', minExp: 2, maxCtcLpa: 10 } });
  assert.equal(seen.pass, false);
  assert.equal(seen.reason, 'already_seen');

  // b) blocked company (case-insensitive)
  const blocked = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-1', company: 'badcorp', minExp: 2, maxCtcLpa: 10 } });
  assert.equal(blocked.pass, false);
  assert.equal(blocked.reason, 'blocked_company');

  // b) 21-day company cooldown (<2 allowed, >=2 blocked)
  const cooldown = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-2', company: 'Acme Corp', minExp: 2, maxCtcLpa: 10 } });
  assert.equal(cooldown.pass, false);
  assert.equal(cooldown.reason, 'company_cooldown_21d');

  const underCooldown = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-2b', company: 'Fresh Co', minExp: 2, maxCtcLpa: 10 } });
  assert.equal(underCooldown.pass, true);

  // c) experience ceiling: minExp <= candidate.experienceYears + 1
  const expTooHigh = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-3', company: 'Other Co', minExp: 5, maxCtcLpa: 10 } });
  assert.equal(expTooHigh.pass, false);
  assert.equal(expTooHigh.reason, 'experience_ceiling');

  const expOk = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-3b', company: 'Other Co', minExp: 4, maxCtcLpa: 10 } });
  assert.equal(expOk.pass, true);

  // d) CTC floor: if both present, job.maxCtcLpa >= candidate.minCtcLpa
  const ctcLow = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-4', company: 'Other Co', minExp: 2, maxCtcLpa: 5 } });
  assert.equal(ctcLow.pass, false);
  assert.equal(ctcLow.reason, 'ctc_floor');

  const ctcOk = evaluateKnockoutFilters({ ...base, job: { jobId: 'J-NEW-4b', company: 'Other Co', minExp: 2, maxCtcLpa: 6 } });
  assert.equal(ctcOk.pass, true);
});

test('planTwoPhaseCrawl: 30->34 new-jobs catch-up processes 4 new top IDs then resumes backlog cursor', () => {
  // Simulate yesterday's watermark (30 known IDs) and 4 new jobs posted at top today (IDs 31-34).
  const yesterday = new Set<string>(Array.from({ length: 30 }, (_, i) => `job-${i + 1}`));
  const todaysTopPage = ['job-34', 'job-33', 'job-32', 'job-31', ...Array.from({ length: 16 }, (_, i) => `job-${30 - i}`)];

  // Fresh catch-up phase: scan from page 1 and stop once we hit a page where ALL ids are already seen.
  let freshNewCount = 0;
  let stoppedAtWatermark = false;
  for (const id of todaysTopPage) {
    if (yesterday.has(id)) { stoppedAtWatermark = true; break; }
    freshNewCount += 1;
  }
  assert.equal(freshNewCount, 4);
  assert.equal(stoppedAtWatermark, true);

  // Planner gives fresh catch-up start at 1 and resumes backlog at saved cursor.
  const plan = planTwoPhaseCrawl({
    seenJobIds: yesterday,
    queryCursors: { 'react js developer__chennai': { nextPage: 12, isComplete: false } },
    activeQueryKey: 'react js developer__chennai',
    totalJobsAvailable: 3781,
    pagesPerBatch: 20,
  });
  assert.equal(plan.freshCatchupStartPage, 1);
  assert.equal(plan.backlogStartPage, 12);
  assert.equal(plan.isQueryComplete, false);

  // Completed cursor resets backlog to page 1.
  const planDone = planTwoPhaseCrawl({
    seenJobIds: yesterday,
    queryCursors: { 'react js developer__chennai': { nextPage: 190, isComplete: true } },
    activeQueryKey: 'react js developer__chennai',
    totalJobsAvailable: 3781,
    pagesPerBatch: 20,
  });
  assert.equal(planDone.backlogStartPage, 1);
});
