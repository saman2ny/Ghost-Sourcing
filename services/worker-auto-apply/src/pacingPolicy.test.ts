import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDailyCap, classifyNaukriError, shouldHaltBatch, shouldRefreshProfile } from './pacingPolicy';

test('evaluateDailyCap allows within window and stops cleanly at DAILY_LIMIT at 40/24h', () => {
  const ok = evaluateDailyCap({ appliedLast24h: 10, maxNativePerDay: 40, windowQuota: 15 });
  assert.deepEqual(ok, { canProceed: true, remainingInWindow: 15 });

  const nearCap = evaluateDailyCap({ appliedLast24h: 35, maxNativePerDay: 40, windowQuota: 15 });
  assert.deepEqual(nearCap, { canProceed: true, remainingInWindow: 5 });

  const atCap = evaluateDailyCap({ appliedLast24h: 40, maxNativePerDay: 40, windowQuota: 15 });
  assert.deepEqual(atCap, { canProceed: false, remainingInWindow: 0, stopReason: 'DAILY_LIMIT' });

  const overCap = evaluateDailyCap({ appliedLast24h: 55, maxNativePerDay: 40, windowQuota: 15 });
  assert.deepEqual(overCap, { canProceed: false, remainingInWindow: 0, stopReason: 'DAILY_LIMIT' });
});

test('classifyNaukriError + shouldHaltBatch: CAPTCHA_BLOCK and DAILY_LIMIT halt; single APPLY_ERROR continues', () => {
  const captcha = classifyNaukriError({ pageText: 'Please verify you are human. reCAPTCHA', httpStatus: 200 });
  assert.equal(captcha, 'CAPTCHA_BLOCK');
  assert.equal(shouldHaltBatch(captcha), true);

  const daily = classifyNaukriError({ errorMessage: 'You have reached the maximum number of applications for today' });
  assert.equal(daily, 'DAILY_LIMIT');
  assert.equal(shouldHaltBatch(daily), true);

  const session = classifyNaukriError({ errorMessage: 'NAUKRI_NOT_LOGGED_IN' });
  assert.equal(session, 'SESSION_EXPIRED');
  assert.equal(shouldHaltBatch(session), true);

  const screening = classifyNaukriError({ errorMessage: 'UNANSWERED_SCREENING: unrecognized question' });
  assert.equal(screening, 'UNANSWERED_SCREENING');
  assert.equal(shouldHaltBatch(screening), false);

  const applyErr = classifyNaukriError({ errorMessage: 'Timeout clicking apply button' });
  assert.equal(applyErr, 'APPLY_ERROR');
  assert.equal(shouldHaltBatch(applyErr), false);
});

test('shouldRefreshProfile returns false at 24h and true at 49h (and true when null)', () => {
  const now = '2026-12-13T10:00:00.000Z';
  assert.equal(shouldRefreshProfile(null, now, 48), true);
  assert.equal(shouldRefreshProfile('2026-12-12T10:00:00.000Z', now, 48), false); // 24h
  assert.equal(shouldRefreshProfile('2026-12-11T09:00:00.000Z', now, 48), true);  // 49h
});
