"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const naukriRunner_1 = require("./naukriRunner");
(0, node_test_1.default)('computeSearchProgress - fresh start', () => {
    const result = (0, naukriRunner_1.computeSearchProgress)({
        startPage: 1,
        pagesCrawled: 10,
        pageSize: 20,
        totalJobsAvailable: 3781,
    });
    strict_1.default.deepEqual(result, {
        totalScannedSoFar: 200,
        nextPage: 11,
        isComplete: false,
    });
});
(0, node_test_1.default)('computeSearchProgress - mid-run resume (Naukri pagination cap reached)', () => {
    const result = (0, naukriRunner_1.computeSearchProgress)({
        startPage: 11,
        pagesCrawled: 10,
        pageSize: 20,
        totalJobsAvailable: 3781,
    });
    strict_1.default.deepEqual(result, {
        totalScannedSoFar: 400,
        nextPage: 21,
        isComplete: true,
    });
});
(0, node_test_1.default)('computeSearchProgress - final page completion', () => {
    const result = (0, naukriRunner_1.computeSearchProgress)({
        startPage: 181,
        pagesCrawled: 10,
        pageSize: 20,
        totalJobsAvailable: 3781,
    });
    strict_1.default.deepEqual(result, {
        totalScannedSoFar: 3781,
        nextPage: 191,
        isComplete: true,
    });
});
//# sourceMappingURL=naukriCursor.test.js.map