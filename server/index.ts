// Stateless Streamable HTTP MCP server (/api/mcp), SEP-2127 discovery endpoints, live dashboard
// state endpoints (/api/state, /api/reset), and optional static asset server for production builds.

import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { checkToolResult } from '@tensorpass/aiconnect/guards';
import { serveDiscovery } from './discovery.ts';
import { INCIDENT_GUARDS } from './policy.ts';
import { createOpsStore, OPS_TOOLS } from './store.ts';

const PORT = Number(process.env.PORT ?? 4701);
const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url));
const store = createOpsStore();

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function createMcpServer() {
  const server = new Server(
    { name: 'incident-copilot', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: OPS_TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const outcome = store.callTool(params.name, args);
    if (!outcome.ok) {
      return { isError: true, content: [{ type: 'text', text: outcome.error }] };
    }
    const serialized = JSON.stringify(outcome.data);
    // Run AI Connect's answer guard on tool output before it leaves the MCP server.
    const checked = checkToolResult(serialized, INCIDENT_GUARDS);
    if (!checked.ok) {
      return { isError: true, content: [{ type: 'text', text: 'Tool output blocked by site guard policy.' }] };
    }
    return { content: [{ type: 'text', text: serialized }] };
  });

  return server;
}

async function handleMcp(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'POST') {
    response.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  const parsedBody = (request as IncomingMessage & { body?: unknown }).body;
  await transport.handleRequest(request, response, parsedBody);
}

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(`${JSON.stringify(payload)}\n`);
}

async function serveStatic(pathname: string, response: ServerResponse) {
  const safePath = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = join(DIST_DIR, safePath);
  try {
    const info = await stat(fullPath);
    if (info.isFile()) {
      const content = await readFile(fullPath);
      const mime = MIME_TYPES[extname(fullPath)] ?? 'application/octet-stream';
      response.writeHead(200, { 'content-type': mime }).end(content);
      return;
    }
  } catch {
    // Fall through to SPA index.html if built.
  }
  try {
    const indexHtml = await readFile(join(DIST_DIR, 'index.html'));
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(indexHtml);
  } catch {
    sendJson(response, 200, {
      service: 'aiconnect-incident-copilot',
      mcp: '/api/mcp',
      serverCard: '/mcp/server-card',
      aiCatalog: '/.well-known/ai-catalog.json',
      hint: 'Run npm run dev for the Vite UI on http://localhost:4700, or npm run build && npm start.',
    });
  }
}

export async function handleAppRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: { serveStaticFallback?: boolean } = {},
): Promise<void> {
  const url = new URL(request.url ?? '/', `http://localhost:${PORT}`);
  const pathname = url.searchParams.get('__path') ?? url.pathname;
  if (serveDiscovery(request, response, pathname, PORT)) {
    return;
  }
  if (pathname === '/api/state' && request.method === 'GET') {
    sendJson(response, 200, store.snapshot());
    return;
  }
  if (pathname === '/api/reset' && request.method === 'POST') {
    store.reset();
    sendJson(response, 200, store.snapshot());
    return;
  }
  if (pathname === '/api/mcp') {
    await handleMcp(request, response);
    return;
  }
  if (options.serveStaticFallback !== false) {
    await serveStatic(pathname, response);
    return;
  }
  response.writeHead(404).end();
}

export function createAppServer() {
  return createServer((request, response) => {
    handleAppRequest(request, response, { serveStaticFallback: true }).catch((error) => {
      console.error(error);
      if (!response.headersSent) {
        response.writeHead(500).end();
      }
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createAppServer().listen(PORT, () => {
    console.log(`Incident Copilot MCP server listening on http://localhost:${PORT}`);
  });
}
