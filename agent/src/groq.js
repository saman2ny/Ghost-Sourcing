'use strict';

/**
 * Groq-powered ATS resume tailoring and CV-grounded screening question answering.
 * Uses Node's built-in fetch against Groq's OpenAI-compatible Chat Completions API.
 */

const { CONFIG } = require('./config');

async function callGroqJson(systemPrompt, userPrompt) {
  const response = await fetch(CONFIG.groqApiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${CONFIG.groqApiKey}`,
    },
    body: JSON.stringify({
      model: CONFIG.groqModel,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(`Groq API error ${response.status}: ${errBody.slice(0, 500)}`);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) {
    throw new Error('Groq API returned empty completion content.');
  }
  return JSON.parse(rawText);
}

/**
 * Scores a job description against the candidate's initial CV & approved_keywords,
 * then rewrites resume sections strictly constrained to approved_keywords.
 */
async function tailorResumeWithGroq(candidate, job, initialCvText = '') {
  const approvedList = Array.isArray(candidate.approved_keywords)
    ? candidate.approved_keywords
    : [];

  const systemPrompt = [
    'You are an ATS resume tailoring engine. Follow these STRICT rules without exception:',
    '1. ZERO HALLUCINATION: You MUST ONLY reference skills, tools, frameworks, and technologies present in APPROVED_KEYWORDS or INITIAL_CV.',
    '2. NEVER invent past employers, companies, job titles, degrees, certifications, metrics, or any skill not in APPROVED_KEYWORDS.',
    '3. orderedSkills MUST be a subset of APPROVED_KEYWORDS (exact spelling).',
    '4. If the JD requires core skills completely absent from APPROVED_KEYWORDS, score fitScore below 70.',
    '5. Respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    '  "fitScore": <integer 0-100>,',
    '  "tailoredHeadline": <string: concise 1-line ATS headline using only approved skills>,',
    '  "tailoredSummary": <string: 2-3 sentence professional summary aligned to JD using only approved_keywords>,',
    '  "orderedSkills": <string[]: subset of approved_keywords ordered by relevance to the JD>,',
    '  "tailoredProjects": [{ "title": <string>, "bullets": <string[]> }]',
    '}',
  ].join('\n');

  const userPrompt = [
    `CANDIDATE_NAME: ${candidate.full_name}`,
    `TOTAL_EXPERIENCE: ${candidate.total_experience || 'Fresher / Entry Level'}`,
    `LOCATION: ${candidate.current_location || 'India'}`,
    `APPROVED_KEYWORDS: ${JSON.stringify(approvedList)}`,
    initialCvText ? `INITIAL_CV_FROM_NAUKRI:\n${initialCvText.slice(0, 4000)}` : '',
    '',
    `JOB_TITLE: ${job.jobTitle}`,
    `COMPANY: ${job.companyName}`,
    `JOB_DESCRIPTION:\n${(job.jdText || '').slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const parsed = await callGroqJson(systemPrompt, userPrompt);

  // Defense-in-depth: strip any skill the LLM returned that isn't in approved_keywords
  const approvedMap = new Map(
    approvedList.map((kw) => [kw.toLowerCase().trim(), kw])
  );
  const safeSkills = (Array.isArray(parsed.orderedSkills) ? parsed.orderedSkills : [])
    .map((skill) => approvedMap.get(String(skill).toLowerCase().trim()))
    .filter(Boolean);

  return {
    fitScore: Number(parsed.fitScore) || 0,
    tailoredHeadline: String(parsed.tailoredHeadline || ''),
    tailoredSummary: String(parsed.tailoredSummary || ''),
    orderedSkills: safeSkills.length > 0 ? safeSkills : approvedList,
    tailoredProjects: Array.isArray(parsed.tailoredProjects) ? parsed.tailoredProjects : [],
  };
}

/**
 * Answers Naukri screening popup / right-drawer questions (technical, keyword, or HR)
 * using the candidate's CV, approved_keywords, and profile metadata.
 */
async function answerScreeningQuestionWithGroq(questionText, options, candidate, initialCvText = '', jdText = '') {
  const systemPrompt = [
    'You answer job application screening questions on behalf of a candidate.',
    'Use ONLY facts from the candidate profile, APPROVED_KEYWORDS, and CV.',
    'If options are provided, choose the single best matching option text verbatim in selectedOption.',
    'For numeric experience questions, reply with a concise number or short phrase (e.g. "1" or "1 Year").',
    'Respond ONLY with JSON: { "textAnswer": <string>, "selectedOption": <string|null> }',
  ].join('\n');

  const userPrompt = [
    `QUESTION: ${questionText}`,
    options && options.length ? `OPTIONS: ${JSON.stringify(options)}` : 'OPTIONS: none (free-text/number input)',
    `CANDIDATE_EXPERIENCE: ${candidate.total_experience || '1 Year'}`,
    `CANDIDATE_NOTICE_PERIOD: ${candidate.notice_period || 'Immediate'}`,
    `CANDIDATE_EXPECTED_CTC: ${candidate.expected_ctc || '6 LPA'}`,
    `CANDIDATE_LOCATION: ${candidate.current_location || 'Bengaluru'}`,
    `APPROVED_KEYWORDS: ${JSON.stringify(candidate.approved_keywords || [])}`,
    initialCvText ? `CANDIDATE_CV:\n${initialCvText.slice(0, 3500)}` : '',
    jdText ? `JOB_DESCRIPTION_CONTEXT:\n${jdText.slice(0, 1500)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const parsed = await callGroqJson(systemPrompt, userPrompt);
  return {
    textAnswer: String(parsed.textAnswer || candidate.total_experience || '1'),
    selectedOption: parsed.selectedOption ? String(parsed.selectedOption) : null,
  };
}

module.exports = { tailorResumeWithGroq, answerScreeningQuestionWithGroq };
