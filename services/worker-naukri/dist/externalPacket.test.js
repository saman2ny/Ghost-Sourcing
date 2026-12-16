"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const externalPacket_1 = require("./externalPacket");
(0, node_test_1.default)('buildTailoredCvPayload promotes matching approvedKeywords from JD while keeping job titles, company names, and dates unchanged', () => {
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
    const out = (0, externalPacket_1.buildTailoredCvPayload)({ candidateProfile, approvedKeywords, jdText });
    // Promotes matching approved keywords to the front of skills.
    strict_1.default.deepEqual(out.matchedJdKeywords, ['React', 'TypeScript', 'Next.js', 'GraphQL']);
    strict_1.default.deepEqual(out.skills.slice(0, 4), ['React', 'TypeScript', 'Next.js', 'GraphQL']);
    (0, strict_1.default)(out.skills.includes('Redux'));
    (0, strict_1.default)(out.skills.includes('JavaScript'));
    // Summary tailored to JD emphasis.
    strict_1.default.match(out.summary, /Core strengths aligned to this role:/);
    strict_1.default.match(out.summary, /React/);
    strict_1.default.match(out.summary, /Frontend engineer building web applications/); // original preserved
    // Locked fields remain byte-for-byte identical.
    strict_1.default.equal(out.experience?.[0]?.title, candidateProfile.experience[0].title);
    strict_1.default.equal(out.experience?.[0]?.company, candidateProfile.experience[0].company);
    strict_1.default.equal(out.experience?.[0]?.startDate, candidateProfile.experience[0].startDate);
    strict_1.default.equal(out.experience?.[0]?.endDate, candidateProfile.experience[0].endDate);
    strict_1.default.equal(out.experience?.[1]?.title, candidateProfile.experience[1].title);
    strict_1.default.equal(out.experience?.[1]?.company, candidateProfile.experience[1].company);
    strict_1.default.equal(out.experience?.[1]?.startDate, candidateProfile.experience[1].startDate);
    strict_1.default.equal(out.experience?.[1]?.endDate, candidateProfile.experience[1].endDate);
    strict_1.default.deepEqual(out.education, candidateProfile.education);
});
(0, node_test_1.default)('classifyExternalPortal routes myworkdayjobs.com to LOGIN_WALL and boards.greenhouse.io to OPEN_ATS', () => {
    strict_1.default.deepEqual((0, externalPacket_1.classifyExternalPortal)('https://acme.myworkdayjobs.com/en-US/External/job/123'), {
        portalType: 'LOGIN_WALL',
        atsName: 'workday',
    });
    strict_1.default.deepEqual((0, externalPacket_1.classifyExternalPortal)('https://boards.greenhouse.io/acme/jobs/456789'), {
        portalType: 'OPEN_ATS',
        atsName: 'greenhouse',
    });
});
//# sourceMappingURL=externalPacket.test.js.map