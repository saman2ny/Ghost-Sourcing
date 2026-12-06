import { AppEnv, CandidateRow, sanitizeApprovedKeywords } from '@autoshortlist/shared-core';

export interface CvScoreResult {
  score: number;
  breakdown: {
    atsReadability: number;
    keywordAlignment: number;
    impactMetrics: number;
    missingKeywords: string[];
    suggestions: string[];
  };
  tokensUsed: number;
}

export interface MasterCvResult {
  score: number;
  headline: string;
  summary: string;
  orderedSkills: string[];
  projects: Array<{ title: string; bullets: string[] }>;
  tokensUsed: number;
}

async function resolveAvailableGroqModel(apiKey: string): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Groq models lookup failed (${res.status})`);
  const data = (await res.json()) as { data?: Array<{ id: string }> };
  const ids = (data.data || [])
    .map((m) => m.id)
    .filter((id) => !id.includes('whisper') && !id.includes('guard') && !id.includes('orpheus') && !id.includes('safeguard'));
  const preferred =
    ids.find((id) => id.includes('gpt-oss-20b')) ||
    ids.find((id) => id.includes('gpt-oss-120b')) ||
    ids.find((id) => id.includes('llama-3.1-8b')) ||
    ids.find((id) => id.includes('qwen')) ||
    ids.find((id) => id.includes('llama')) ||
    ids[0];
  if (!preferred) throw new Error('No active text models found on your Groq API key.');
  return preferred;
}

async function callGroq(env: AppEnv, systemPrompt: string, userPrompt: string): Promise<{ json: Record<string, unknown>; tokens: number }> {
  const sendRequest = (model: string) =>
    fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

  let res = await sendRequest(env.GROQ_MODEL);
  if (res.status === 404) {
    const fallbackModel = await resolveAvailableGroqModel(env.GROQ_API_KEY);
    res = await sendRequest(fallbackModel);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Groq API error ${res.status}: ${body.slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { total_tokens?: number };
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Groq API returned empty response');

  return {
    json: JSON.parse(content) as Record<string, unknown>,
    tokens: Number(data.usage?.total_tokens || 500),
  };
}

export async function scoreExistingCv(
  env: AppEnv,
  cvText: string,
  targetRoles: string[],
  approvedKeywords: string[]
): Promise<CvScoreResult> {
  const systemPrompt = [
    'You are a strict senior technical recruiter and ATS auditor. Grade the CV realistically from 0 to 100—DO NOT inflate scores.',
    'Scoring rubric:',
    '- atsReadability (0-100): Structure, clear headings, completeness (Summary, Skills, Projects/Experience, Education).',
    '- keywordAlignment (0-100): Exact match against TARGET_ROLES and APPROVED_KEYWORDS.',
    '- impactMetrics (0-100): Technical depth and measurable outcomes. Score BELOW 35 if bullets are generic, lack architecture depth, or lack employer/timeline/measurable impact.',
    '- score (0-100): Strict overall average of atsReadability (30%), keywordAlignment (35%), and impactMetrics (35%). A generic skeleton CV without metrics or work history MUST score 35-55, not 80+.',
    'Respond ONLY with JSON:',
    '{ "score": <0-100>, "atsReadability": <0-100>, "keywordAlignment": <0-100>, "impactMetrics": <0-100>, "missingKeywords": <string[]>, "suggestions": <string[]> }',
  ].join('\n');

  const userPrompt = [
    `TARGET_ROLES: ${JSON.stringify(targetRoles)}`,
    `APPROVED_KEYWORDS: ${JSON.stringify(approvedKeywords)}`,
    `CV_TEXT:\n${cvText.slice(0, 6000)}`,
  ].join('\n');

  const { json, tokens } = await callGroq(env, systemPrompt, userPrompt);

  // Deterministic keyword coverage & weighted score (zero LLM score inflation)
  const lowerCv = cvText.toLowerCase();
  const matchedKw = approvedKeywords.filter((kw) => lowerCv.includes(kw.toLowerCase().trim()));
  const deterministicKwScore = approvedKeywords.length
    ? Math.round((matchedKw.length / approvedKeywords.length) * 100)
    : Number(json.keywordAlignment) || 0;

  const atsReadability = Math.max(0, Math.min(100, Number(json.atsReadability) || 0));
  const keywordAlignment = Math.max(0, Math.min(100, deterministicKwScore));
  const impactMetrics = Math.max(0, Math.min(100, Number(json.impactMetrics) || 0));
  const computedScore = Math.round(atsReadability * 0.3 + keywordAlignment * 0.35 + impactMetrics * 0.35);

  return {
    score: Math.max(0, Math.min(100, computedScore)),
    breakdown: {
      atsReadability,
      keywordAlignment,
      impactMetrics,
      missingKeywords: Array.isArray(json.missingKeywords) ? json.missingKeywords.map(String) : [],
      suggestions: Array.isArray(json.suggestions) ? json.suggestions.map(String) : [],
    },
    tokensUsed: tokens,
  };
}

export async function buildMasterCv(
  env: AppEnv,
  candidate: CandidateRow,
  sourceCvText: string
): Promise<MasterCvResult> {
  const systemPrompt = [
    'You are a senior technical resume writer. STRICT ZERO-HALLUCINATION RULES:',
    `1. Candidate name MUST remain "${candidate.locked_full_name}".`,
    '2. NEVER invent fake employers, companies, degrees, certifications, or skills outside APPROVED_KEYWORDS and SOURCE_CV.',
    '3. orderedSkills MUST only contain items from APPROVED_KEYWORDS.',
    '4. Write crisp, technically deep project bullets (architecture, state management, UI/API integration, error handling, modular design) grounded in SOURCE_CV and APPROVED_KEYWORDS.',
    'Respond ONLY with JSON:',
    '{ "score": <0-100>, "headline": <string>, "summary": <string>, "orderedSkills": <string[]>, "projects": [{ "title": <string>, "bullets": <string[]> }] }',
  ].join('\n');

  const userPrompt = [
    `LOCKED_FULL_NAME: ${candidate.locked_full_name}`,
    `LOCATION: ${candidate.current_location || 'India'}`,
    `TARGET_ROLES: ${JSON.stringify(candidate.target_roles)}`,
    `APPROVED_KEYWORDS: ${JSON.stringify(candidate.approved_keywords)}`,
    `SOURCE_CV:\n${sourceCvText.slice(0, 6000)}`,
  ].join('\n');

  const { json, tokens } = await callGroq(env, systemPrompt, userPrompt);
  const rawSkills = Array.isArray(json.orderedSkills) ? json.orderedSkills.map(String) : [];

  return {
    score: Math.max(0, Math.min(100, Number(json.score) || 0)),
    headline: String(json.headline || candidate.target_roles.join(' | ') || 'Software Engineer'),
    summary: String(json.summary || ''),
    orderedSkills: sanitizeApprovedKeywords(rawSkills, candidate.approved_keywords),
    projects: Array.isArray(json.projects)
      ? (json.projects as Array<{ title?: unknown; bullets?: unknown }>).map((p) => ({
          title: String(p.title || 'Project'),
          bullets: Array.isArray(p.bullets) ? p.bullets.map(String) : [],
        }))
      : [],
    tokensUsed: tokens,
  };
}
