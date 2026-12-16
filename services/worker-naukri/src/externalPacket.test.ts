import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTailoredCvPayload, classifyExternalPortal } from './externalPacket';

test('buildTailoredCvPayload promotes matching approvedKeywords from JD while keeping job titles, company names, and dates unchanged', () => {
  const candidateProfile = {
    fullName: 'Rohan Kumar',
    summary: 'Frontend engineer building web applications with React and Redux.',
    skills: ['JavaScript', 'Redux', 'HTML', 'CSS'],
    experience: [
      {
        title: 'Senior Frontend Developer',
        company: 'Acme Systems',
        startDate: '2021-04-01',
        endDate: '2024-10-31',
        bullets: ['Built UI features'],
      },
      {
        title: 'Frontend Developer',
        company: 'Beta Labs',
        startDate: '2019-01-15',
        endDate: '2021-03-31',
        bullets: ['Worked on dashboards'],
      },
    ],
    education: [
      { degree: 'B.Tech CSE', institution: 'XYZ University', startDate: '2015', endDate: '2019' },
    ],
  };

  const approvedKeywords = ['React', 'TypeScript', 'Next.js', 'GraphQL'];
  const jdText = 'We are hiring a React developer with strong TypeScript and Next.js experience. GraphQL is a plus.';

  const out = buildTailoredCvPayload({ candidateProfile, approvedKeywords, jdText });

  // Promotes matching approved keywords to the front of skills.
  assert.deepEqual(out.matchedJdKeywords, ['React', 'TypeScript', 'Next.js', 'GraphQL']);
  assert.deepEqual(out.skills.slice(0, 4), ['React', 'TypeScript', 'Next.js', 'GraphQL']);
  assert(out.skills.includes('Redux'));
  assert(out.skills.includes('JavaScript'));

  // Summary tailored to JD emphasis.
  assert.match(out.summary, /Core strengths aligned to this role:/);
  assert.match(out.summary, /React/);
  assert.match(out.summary, /Frontend engineer building web applications/); // original preserved

  // Locked fields remain byte-for-byte identical.
  assert.equal(out.experience?.[0]?.title, candidateProfile.experience[0].title);
  assert.equal(out.experience?.[0]?.company, candidateProfile.experience[0].company);
  assert.equal(out.experience?.[0]?.startDate, candidateProfile.experience[0].startDate);
  assert.equal(out.experience?.[0]?.endDate, candidateProfile.experience[0].endDate);
  assert.equal(out.experience?.[1]?.title, candidateProfile.experience[1].title);
  assert.equal(out.experience?.[1]?.company, candidateProfile.experience[1].company);
  assert.equal(out.experience?.[1]?.startDate, candidateProfile.experience[1].startDate);
  assert.equal(out.experience?.[1]?.endDate, candidateProfile.experience[1].endDate);
  assert.deepEqual(out.education, candidateProfile.education);
});

test('classifyExternalPortal routes myworkdayjobs.com to LOGIN_WALL and boards.greenhouse.io to OPEN_ATS', () => {
  assert.deepEqual(classifyExternalPortal('https://acme.myworkdayjobs.com/en-US/External/job/123'), {
    portalType: 'LOGIN_WALL',
    atsName: 'workday',
  });

  assert.deepEqual(classifyExternalPortal('https://boards.greenhouse.io/acme/jobs/456789'), {
    portalType: 'OPEN_ATS',
    atsName: 'greenhouse',
  });
});
