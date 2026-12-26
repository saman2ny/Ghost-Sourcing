import {
  getMarketSummary,
  getPlacementInsights,
  listHiringCompanies,
  matchCandidateSkills,
  searchTalentMarkets,
} from './tools.js';

const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').trim();
const GROQ_MODEL = process.env.GROQ_AGENT_MODEL || process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_market_summary',
      description: 'Get live JobScout global job counts, fresh openings, companies covered, and 8 industry hubs.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_talent_markets',
      description: 'Search live deduplicated global jobs by keyword, hub, country, city, remote flag, postedDays, or hasSalary.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'Role or skill query' },
          hub: { type: 'string', description: 'Industry hub slug' },
          country: { type: 'string', description: 'Country name (optional)' },
          city: { type: 'string', description: 'City name (optional)' },
          remote: { type: 'boolean', description: 'Remote roles only' },
          postedDays: { type: 'number', description: 'Posted within last N days (e.g. 1, 3, 7)' },
          hasSalary: { type: 'boolean', description: 'Roles with salary disclosed' },
          limit: { type: 'number', description: 'Max jobs to return (1-15)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_hiring_companies',
      description: 'List active hiring companies and their live open role counts.',
      parameters: {
        type: 'object',
        properties: {
          country: { type: 'string' },
          q: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'match_candidate_skills',
      description: 'Match a candidate skill list against live roles and identify top missing market skills.',
      parameters: {
        type: 'object',
        properties: {
          skills: { type: 'array', items: { type: 'string' } },
          role: { type: 'string' },
          country: { type: 'string' },
          remote: { type: 'boolean' },
        },
        required: ['skills'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_placement_insights',
      description: 'Get top-level hiring velocity and hub insights for placement teams.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

async function executeTool(name: string, rawArgs: string, apiKey?: string): Promise<unknown> {
  const args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  switch (name) {
    case 'get_market_summary':
      return getMarketSummary();
    case 'search_talent_markets':
      return searchTalentMarkets(args as Parameters<typeof searchTalentMarkets>[0]);
    case 'list_hiring_companies':
      return listHiringCompanies(args as Parameters<typeof listHiringCompanies>[0]);
    case 'match_candidate_skills':
      return matchCandidateSkills(args as Parameters<typeof matchCandidateSkills>[0]);
    case 'get_placement_insights':
      return getPlacementInsights(apiKey);
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

export async function runJobScoutAgent(prompt: string, apiKey?: string) {
  const t0 = Date.now();
  const toolCallsUsed: string[] = [];

  if (!GROQ_API_KEY) {
    const summary = await getMarketSummary();
    return {
      answer: 'GROQ_API_KEY is not configured; returning live market summary directly.',
      toolCallsUsed: ['get_market_summary'],
      data: summary,
      latencyMs: Date.now() - t0,
    };
  }

  const messages: Array<Record<string, unknown>> = [
    {
      role: 'system',
      content:
        'You are the JobScout Global Placement AI Agent. Use the provided tools to answer with accurate, live market data. Be concise, structured, and purely factual.',
    },
    { role: 'user', content: prompt.slice(0, 600) },
  ];

  for (let step = 0; step < 3; step++) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        tools: AGENT_TOOLS,
        tool_choice: 'auto',
        temperature: 0.2,
        max_tokens: 700,
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Groq HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          role: string;
          content?: string | null;
          tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    if (!msg) break;
    messages.push(msg as Record<string, unknown>);

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      return {
        answer: msg.content || 'No answer generated.',
        toolCallsUsed,
        latencyMs: Date.now() - t0,
      };
    }

    for (const tc of msg.tool_calls) {
      toolCallsUsed.push(tc.function.name);
      let result: unknown;
      try {
        result = await executeTool(tc.function.name, tc.function.arguments, apiKey);
      } catch (err) {
        result = { error: err instanceof Error ? err.message : 'Tool error' };
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result).slice(0, 8000),
      });
    }
  }

  return {
    answer: 'Completed tool lookups. Please refine your query for a shorter summary.',
    toolCallsUsed,
    latencyMs: Date.now() - t0,
  };
}
