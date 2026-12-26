import express from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { runJobScoutAgent } from './agent.js';
import {
  getMarketSummary,
  getPlacementInsights,
  listHiringCompanies,
  matchCandidateSkills,
  searchTalentMarkets,
} from './tools.js';

const PORT = Number(process.env.PORT || 4010);

function createMcpServer(apiKey?: string) {
  const server = new McpServer({
    name: 'jobscout-mcp',
    version: '1.0.0',
  });

  server.tool('get_market_summary', 'Get live JobScout global role counts, companies covered, and 8 industry hubs.', {}, async () => ({
    content: [{ type: 'text', text: JSON.stringify(await getMarketSummary(), null, 2) }],
  }));

  server.tool(
    'search_talent_markets',
    'Search live global jobs by keyword, hub, country, city, remote, freshness, or salary.',
    {
      q: z.string().optional(),
      hub: z.string().optional(),
      country: z.string().optional(),
      city: z.string().optional(),
      remote: z.boolean().optional(),
      postedDays: z.number().optional(),
      hasSalary: z.boolean().optional(),
      limit: z.number().optional(),
    },
    async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await searchTalentMarkets(args), null, 2) }],
    })
  );

  server.tool(
    'list_hiring_companies',
    'List active hiring companies and their open role counts.',
    {
      country: z.string().optional(),
      q: z.string().optional(),
      limit: z.number().optional(),
    },
    async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await listHiringCompanies(args), null, 2) }],
    })
  );

  server.tool(
    'match_candidate_skills',
    'Match candidate skills against live roles and identify top missing market skills.',
    {
      skills: z.array(z.string()).min(1),
      role: z.string().optional(),
      country: z.string().optional(),
      remote: z.boolean().optional(),
    },
    async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await matchCandidateSkills(args), null, 2) }],
    })
  );

  server.tool(
    'get_placement_insights',
    'Get organization and global hiring velocity insights (supports x-api-key).',
    {},
    async () => ({
      content: [{ type: 'text', text: JSON.stringify(await getPlacementInsights(apiKey), null, 2) }],
    })
  );

  return server;
}

const app = express();
app.use(express.json({ limit: '512kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'jobscout-mcp', tools: 5 });
});

// Stateless Streamable HTTP MCP Endpoint (POST /mcp)
app.post('/mcp', async (req, res) => {
  const apiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined;
  const server = createMcpServer(apiKey);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'MCP request failed' });
    }
  }
});

// Built-in Groq Tool-Calling API Agent (POST /api/agent/ask)
app.post('/api/agent/ask', async (req, res) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (prompt.length < 3) {
    return res.status(400).json({ error: 'Please enter a question (at least 3 characters).' });
  }
  const apiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined;
  try {
    const result = await runJobScoutAgent(prompt, apiKey);
    return res.json(result);
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Agent request failed' });
  }
});

app.listen(PORT, () => {
  console.log(`[jobscout-mcp] listening on :${PORT} (MCP + Groq API Agent)`);
});
