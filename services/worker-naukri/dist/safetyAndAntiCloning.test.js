"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const safetyStateMachine_1 = require("./safetyStateMachine");
const antiCloningTailor_1 = require("./antiCloningTailor");
const pacingPolicy_1 = require("./pacingPolicy");
(0, node_test_1.default)('safetyStateMachine: idempotency key & execution mode routing', () => {
    strict_1.default.equal((0, safetyStateMachine_1.buildIdempotencyKey)('cand-1', 'naukri', 'job 99'), 'cand-1:naukri:job_99');
    strict_1.default.equal((0, safetyStateMachine_1.portalPausedKey)('naukri', 'cand-1'), 'portal:paused:naukri:cand-1');
    strict_1.default.equal((0, safetyStateMachine_1.resolveExecutionMode)({ portal: 'linkedin' }), 'CO_PILOT');
    strict_1.default.equal((0, safetyStateMachine_1.resolveExecutionMode)({ portal: 'naukri', isExternalRedirect: true }), 'CO_PILOT');
    strict_1.default.equal((0, safetyStateMachine_1.resolveExecutionMode)({ portal: 'naukri', isExternalRedirect: false }), 'AUTO_PILOT');
});
(0, node_test_1.default)('antiCloningTailor: Thin-CV gate flags roles with <2 concrete bullets', () => {
    const thin = {
        fullName: 'Test User',
        email: 'test@example.com',
        roles: [{ role: 'Developer', company: 'Acme', duration: '2022–2024', bullets: ['Worked on APIs'] }],
        projects: [],
        skills: ['Node.js'],
        metrics: [],
        education: [],
        certifications: [],
    };
    const res = (0, antiCloningTailor_1.checkResumeCompleteness)(thin, 2);
    strict_1.default.equal(res.ok, false);
    strict_1.default.equal(res.code, 'PROFILE_NEEDS_DETAIL');
});
(0, node_test_1.default)('antiCloningTailor: Fact-Lock validator catches hallucinated skills, companies & metrics', () => {
    const master = {
        fullName: 'Sakthi Raj',
        email: 'sakthi@example.com',
        roles: [
            {
                role: 'Delivery Manager',
                company: 'Wipro',
                duration: '2009–2013',
                bullets: [
                    'Delivered enterprise GCP migrations for 40,000+ users improving SLA to 99.9%.',
                    'Managed 50+ engineers across Agile delivery squads with 30% MTTR reduction.',
                ],
            },
        ],
        projects: [],
        skills: ['GCP', 'Agile', 'SLA'],
        metrics: ['40,000+', '99.9%', '50+', '30%'],
        education: [],
        certifications: [],
    };
    const goodAudit = (0, antiCloningTailor_1.validateFactLock)({
        headline: 'Delivery Manager',
        summary: 'Led GCP migrations for 40,000+ users at 99.9% SLA.',
        skills: ['GCP', 'Agile'],
        roles: master.roles,
        projects: [],
        education: [],
        certifications: [],
    }, master);
    strict_1.default.equal(goodAudit.passed, true);
    const badAudit = (0, antiCloningTailor_1.validateFactLock)({
        headline: 'Delivery Manager',
        summary: 'Built Rust microservices saving 85% cost at Google.',
        skills: ['GCP', 'Kubernetes'],
        roles: [{ role: 'Lead', company: 'FakeCorp', duration: '2020–2024', bullets: ['Saved 85% cost.'] }],
        projects: [],
        education: [],
        certifications: [],
    }, master);
    strict_1.default.equal(badAudit.passed, false);
    strict_1.default.ok(badAudit.hallucinatedSkills.includes('Kubernetes'));
    strict_1.default.ok(badAudit.hallucinatedCompanies.includes('FakeCorp'));
    strict_1.default.ok(badAudit.hallucinatedMetrics.includes('85%'));
});
(0, node_test_1.default)('antiCloningTailor: Cohort Jaccard similarity & deterministic template rotation', () => {
    const fpA = (0, antiCloningTailor_1.buildTextFingerprint)('Led enterprise GCP cloud transformation improving SLA compliance to 99.9 percent');
    const fpSame = (0, antiCloningTailor_1.buildTextFingerprint)('Led enterprise GCP cloud transformation improving SLA compliance to 99.9 percent');
    const fpDiff = (0, antiCloningTailor_1.buildTextFingerprint)('Built React TypeScript storefront checkout integrated with Stripe webhooks and GraphQL');
    strict_1.default.equal((0, antiCloningTailor_1.computeCohortSimilarity)(fpA, fpSame), 1);
    strict_1.default.ok((0, antiCloningTailor_1.computeCohortSimilarity)(fpA, fpDiff) < 0.15);
    const t1 = (0, antiCloningTailor_1.pickTemplateForCandidate)('cand-abc-123');
    const t2 = (0, antiCloningTailor_1.pickTemplateForCandidate)('cand-abc-123');
    strict_1.default.equal(t1, t2);
    const html = (0, antiCloningTailor_1.renderAtsTemplateHtml)({ fullName: 'Test', email: 't@e.com', roles: [], projects: [], skills: ['TypeScript'], metrics: [], education: [], certifications: [] }, { headline: 'Engineer', summary: 'Summary', skills: ['TypeScript'], roles: [], projects: [], education: [], certifications: [] }, t1);
    strict_1.default.ok(html.includes('<!doctype html>'));
});
(0, node_test_1.default)('pacingPolicy: human jitter delay and deterministic candidate profile', () => {
    const d = (0, pacingPolicy_1.humanPacingDelayMs)(2000, 5000);
    strict_1.default.ok(d >= 2000 && d <= 5000);
    const p1 = (0, pacingPolicy_1.deterministicCandidateProfile)('cand-xyz', 'IN');
    const p2 = (0, pacingPolicy_1.deterministicCandidateProfile)('cand-xyz', 'IN');
    strict_1.default.deepEqual(p1, p2);
    strict_1.default.equal(p1.timezoneId, 'Asia/Kolkata');
});
//# sourceMappingURL=safetyAndAntiCloning.test.js.map