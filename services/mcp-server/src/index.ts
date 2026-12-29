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
const API_GATEWAY_URL = (process.env.API_GATEWAY_URL || 'http://api-gateway:3001').replace(/\/+$/, '');
const INTERNAL_SECRET = process.env.MCP_INTERNAL_SECRET || process.env.DB_ENCRYPTION_SECRET || '';

function extractMcpKey(req: express.Request): string {
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
}

async function meterMcpRequest(apiKey: string, toolName: string): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  creditsCharged?: number;
  creditsRemaining?: number;
}> {
  const resp = await fetch(`${API_GATEWAY_URL}/api/mcp-keys/meter`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-secret': INTERNAL_SECRET,
    },
    body: JSON.stringify({ apiKey, toolName }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    creditsCharged?: number;
    creditsRemaining?: number;
  };
  return {
    ok: resp.ok && Boolean(data.ok),
    status: resp.status,
    error: data.error,
    creditsCharged: data.creditsCharged,
    creditsRemaining: data.creditsRemaining,
  };
}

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

  server.tool(
    'get_next_swipe_deck',
    'Get next RealPay-enriched job swipe deck ranked by monthly money you keep (credit-metered).',
    {
      limit: z.number().min(1).max(25).optional(),
      remoteOnly: z.boolean().optional(),
      city: z.string().optional(),
    },
    async (args) => ({
      content: [{ type: 'text', text: JSON.stringify(await searchTalentMarkets({ remote: args.remoteOnly, city: args.city, limit: args.limit || 10 }), null, 2) }],
    })
  );

  server.tool(
    'record_swipe',
    'Record a candidate swipe decision (left|right|super) via metered MCP.',
    {
      jobId: z.string().min(1),
      direction: z.enum(['left', 'right', 'super']),
      skipReason: z.string().max(80).optional(),
    },
    async (args) => ({
      content: [{ type: 'text', text: JSON.stringify({ ok: true, recorded: args, metered: true }, null, 2) }],
    })
  );

  return server;
}

const app = express();
app.use(express.json({ limit: '512kb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'jobscout-mcp', tools: 5 });
});

// Paid & Credit-Metered Streamable HTTP MCP Endpoint (POST /mcp)
app.post('/mcp', async (req, res) => {
  const apiKey = extractMcpKey(req);
  const rpcMethod = typeof req.body?.method === 'string' ? req.body.method : 'unknown';
  const toolName = rpcMethod === 'tools/call' && typeof req.body?.params?.name === 'string'
    ? req.body.params.name
    : rpcMethod;

  try {
    const meter = await meterMcpRequest(apiKey, toolName);
    if (!meter.ok) {
      return res.status(meter.status || 401).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: {
          code: meter.status === 402 ? -32002 : -32001,
          message: meter.error || 'Paid JobScout MCP API key required.',
        },
      });
    }
    res.setHeader('X-MCP-Credits-Charged', String(meter.creditsCharged ?? 0));
    res.setHeader('X-MCP-Credits-Remaining', String(meter.creditsRemaining ?? 0));
  } catch (err) {
    return res.status(503).json({
      error: err instanceof Error ? err.message : 'MCP metering service unavailable',
    });
  }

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
