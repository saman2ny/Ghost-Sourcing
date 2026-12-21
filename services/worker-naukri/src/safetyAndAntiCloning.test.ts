import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIdempotencyKey,
  resolveExecutionMode,
  portalPausedKey,
} from './safetyStateMachine';
import {
  buildTextFingerprint,
  checkResumeCompleteness,
  computeCohortSimilarity,
  pickTemplateForCandidate,
  renderAtsTemplateHtml,
  validateFactLock,
  MasterResumeJson,
} from './antiCloningTailor';
import { deterministicCandidateProfile, humanPacingDelayMs } from './pacingPolicy';

test('safetyStateMachine: idempotency key & execution mode routing', () => {
  assert.equal(buildIdempotencyKey('cand-1', 'naukri', 'job 99'), 'cand-1:naukri:job_99');
  assert.equal(portalPausedKey('naukri', 'cand-1'), 'portal:paused:naukri:cand-1');
  assert.equal(resolveExecutionMode({ portal: 'linkedin' }), 'CO_PILOT');
  assert.equal(resolveExecutionMode({ portal: 'naukri', isExternalRedirect: true }), 'CO_PILOT');
  assert.equal(resolveExecutionMode({ portal: 'naukri', isExternalRedirect: false }), 'AUTO_PILOT');
});

test('antiCloningTailor: Thin-CV gate flags roles with <2 concrete bullets', () => {
  const thin: MasterResumeJson = {
    fullName: 'Test User',
    email: 'test@example.com',
    roles: [{ role: 'Developer', company: 'Acme', duration: '2022–2024', bullets: ['Worked on APIs'] }],
    projects: [],
    skills: ['Node.js'],
    metrics: [],
    education: [],
    certifications: [],
  };
  const res = checkResumeCompleteness(thin, 2);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'PROFILE_NEEDS_DETAIL');
});

test('antiCloningTailor: Fact-Lock validator catches hallucinated skills, companies & metrics', () => {
  const master: MasterResumeJson = {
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

  const goodAudit = validateFactLock(
    {
      headline: 'Delivery Manager',
      summary: 'Led GCP migrations for 40,000+ users at 99.9% SLA.',
      skills: ['GCP', 'Agile'],
      roles: master.roles,
      projects: [],
      education: [],
      certifications: [],
    },
    master
  );
  assert.equal(goodAudit.passed, true);

  const badAudit = validateFactLock(
    {
      headline: 'Delivery Manager',
      summary: 'Built Rust microservices saving 85% cost at Google.',
      skills: ['GCP', 'Kubernetes'],
      roles: [{ role: 'Lead', company: 'FakeCorp', duration: '2020–2024', bullets: ['Saved 85% cost.'] }],
      projects: [],
      education: [],
      certifications: [],
    },
    master
  );
  assert.equal(badAudit.passed, false);
  assert.ok(badAudit.hallucinatedSkills.includes('Kubernetes'));
  assert.ok(badAudit.hallucinatedCompanies.includes('FakeCorp'));
  assert.ok(badAudit.hallucinatedMetrics.includes('85%'));
});

test('antiCloningTailor: Cohort Jaccard similarity & deterministic template rotation', () => {
  const fpA = buildTextFingerprint('Led enterprise GCP cloud transformation improving SLA compliance to 99.9 percent');
  const fpSame = buildTextFingerprint('Led enterprise GCP cloud transformation improving SLA compliance to 99.9 percent');
  const fpDiff = buildTextFingerprint('Built React TypeScript storefront checkout integrated with Stripe webhooks and GraphQL');

  assert.equal(computeCohortSimilarity(fpA, fpSame), 1);
  assert.ok(computeCohortSimilarity(fpA, fpDiff) < 0.15);

  const t1 = pickTemplateForCandidate('cand-abc-123');
  const t2 = pickTemplateForCandidate('cand-abc-123');
  assert.equal(t1, t2);
  const html = renderAtsTemplateHtml(
    { fullName: 'Test', email: 't@e.com', roles: [], projects: [], skills: ['TypeScript'], metrics: [], education: [], certifications: [] },
    { headline: 'Engineer', summary: 'Summary', skills: ['TypeScript'], roles: [], projects: [], education: [], certifications: [] },
    t1
  );
  assert.ok(html.includes('<!doctype html>'));
});

test('pacingPolicy: human jitter delay and deterministic candidate profile', () => {
  const d = humanPacingDelayMs(2000, 5000);
  assert.ok(d >= 2000 && d <= 5000);
  const p1 = deterministicCandidateProfile('cand-xyz', 'IN');
  const p2 = deterministicCandidateProfile('cand-xyz', 'IN');
  assert.deepEqual(p1, p2);
  assert.equal(p1.timezoneId, 'Asia/Kolkata');
});
