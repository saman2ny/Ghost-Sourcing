import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSearchProgress } from './naukriRunner';

test('computeSearchProgress - fresh start', () => {
  const result = computeSearchProgress({
    startPage: 1,
    pagesCrawled: 10,
    pageSize: 20,
    totalJobsAvailable: 3781,
  });

  assert.deepEqual(result, {
    totalScannedSoFar: 200,
    nextPage: 11,
    isComplete: false,
  });
});

test('computeSearchProgress - mid-run resume (Naukri pagination cap reached)', () => {
  const result = computeSearchProgress({
    startPage: 11,
    pagesCrawled: 10,
    pageSize: 20,
    totalJobsAvailable: 3781,
  });

  assert.deepEqual(result, {
    totalScannedSoFar: 400,
    nextPage: 21,
    isComplete: true,
  });
});

test('computeSearchProgress - final page completion', () => {
  const result = computeSearchProgress({
    startPage: 181,
    pagesCrawled: 10,
    pageSize: 20,
    totalJobsAvailable: 3781,
  });

  assert.deepEqual(result, {
    totalScannedSoFar: 3781,
    nextPage: 191,
    isComplete: true,
  });
});
