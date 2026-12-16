"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const pacingPolicy_1 = require("./pacingPolicy");
(0, node_test_1.default)('evaluateDailyCap allows within window and stops cleanly at DAILY_LIMIT at 40/24h', () => {
    const ok = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h: 10, maxNativePerDay: 40, windowQuota: 15 });
    strict_1.default.deepEqual(ok, { canProceed: true, remainingInWindow: 15 });
    const nearCap = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h: 35, maxNativePerDay: 40, windowQuota: 15 });
    strict_1.default.deepEqual(nearCap, { canProceed: true, remainingInWindow: 5 });
    const atCap = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h: 40, maxNativePerDay: 40, windowQuota: 15 });
    strict_1.default.deepEqual(atCap, { canProceed: false, remainingInWindow: 0, stopReason: 'DAILY_LIMIT' });
    const overCap = (0, pacingPolicy_1.evaluateDailyCap)({ appliedLast24h: 55, maxNativePerDay: 40, windowQuota: 15 });
    strict_1.default.deepEqual(overCap, { canProceed: false, remainingInWindow: 0, stopReason: 'DAILY_LIMIT' });
});
(0, node_test_1.default)('classifyNaukriError + shouldHaltBatch: CAPTCHA_BLOCK and DAILY_LIMIT halt; single APPLY_ERROR continues', () => {
    const captcha = (0, pacingPolicy_1.classifyNaukriError)({ pageText: 'Please verify you are human. reCAPTCHA', httpStatus: 200 });
    strict_1.default.equal(captcha, 'CAPTCHA_BLOCK');
    strict_1.default.equal((0, pacingPolicy_1.shouldHaltBatch)(captcha), true);
    const daily = (0, pacingPolicy_1.classifyNaukriError)({ errorMessage: 'You have reached the maximum number of applications for today' });
    strict_1.default.equal(daily, 'DAILY_LIMIT');
    strict_1.default.equal((0, pacingPolicy_1.shouldHaltBatch)(daily), true);
    const session = (0, pacingPolicy_1.classifyNaukriError)({ errorMessage: 'NAUKRI_NOT_LOGGED_IN' });
    strict_1.default.equal(session, 'SESSION_EXPIRED');
    strict_1.default.equal((0, pacingPolicy_1.shouldHaltBatch)(session), true);
    const screening = (0, pacingPolicy_1.classifyNaukriError)({ errorMessage: 'UNANSWERED_SCREENING: unrecognized question' });
    strict_1.default.equal(screening, 'UNANSWERED_SCREENING');
    strict_1.default.equal((0, pacingPolicy_1.shouldHaltBatch)(screening), false);
    const applyErr = (0, pacingPolicy_1.classifyNaukriError)({ errorMessage: 'Timeout clicking apply button' });
    strict_1.default.equal(applyErr, 'APPLY_ERROR');
    strict_1.default.equal((0, pacingPolicy_1.shouldHaltBatch)(applyErr), false);
});
(0, node_test_1.default)('shouldRefreshProfile returns false at 24h and true at 49h (and true when null)', () => {
    const now = '2026-12-13T10:00:00.000Z';
    strict_1.default.equal((0, pacingPolicy_1.shouldRefreshProfile)(null, now, 48), true);
    strict_1.default.equal((0, pacingPolicy_1.shouldRefreshProfile)('2026-12-12T10:00:00.000Z', now, 48), false); // 24h
    strict_1.default.equal((0, pacingPolicy_1.shouldRefreshProfile)('2026-12-11T09:00:00.000Z', now, 48), true); // 49h
});
//# sourceMappingURL=pacingPolicy.test.js.map