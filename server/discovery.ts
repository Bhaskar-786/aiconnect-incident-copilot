// Publishes the SEP-2127 MCP Server Card (/mcp/server-card) and AI Catalog (/.well-known/ai-catalog.json)
// so AI Connect / TensorPass apps can auto-discover the /api/mcp Streamable HTTP endpoint.

import type { IncomingMessage, ServerResponse } from 'node:http';

export const MCP_PATH = '/api/mcp';
export const SERVER_CARD_PATH = '/mcp/server-card';
export const AI_CATALOG_PATH = '/.well-known/ai-catalog.json';
export const SERVER_CARD_TYPE = 'application/mcp-server-card+json';
export const AI_CATALOG_TYPE = 'application/ai-catalog+json';

const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';

function forwardedProto(request: IncomingMessage): string | null {
  const header = request.headers['x-forwarded-proto'];
  if (typeof header !== 'string') {
    return null;
  }
  const first = header.split(',')[0].trim().toLowerCase();
  return first === 'https' || first === 'http' ? first : null;
}

export function requestOrigin(request: IncomingMessage, fallbackPort = 4701): string {
  const encrypted = 'encrypted' in request.socket && Boolean(request.socket.encrypted);
  const scheme = encrypted || forwardedProto(request) === 'https' ? 'https' : 'http';
  const host = typeof request.headers.host === 'string' ? request.headers.host.trim() : '';
  if (host && !/[\s/@?#\\]/.test(host)) {
    try {
      const parsed = new URL(`${scheme}://${host}`);
      if (parsed.origin !== 'null' && parsed.hostname && parsed.pathname === '/' && !parsed.search && !parsed.hash) {
        return parsed.origin;
      }
    } catch {
      // Fall through to localhost fallback.
    }
  }
  return `http://localhost:${fallbackPort}`;
}

export function serverCard(origin: string) {
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: 'incident-copilot',
    title: 'Cloud Incident & Runbook Copilot',
    version: '0.1.0',
    description: 'Inspect service health, read active incidents, search runbooks, and execute visitor-approved rollbacks.',
    remotes: [{ type: 'streamable-http', url: new URL(MCP_PATH, origin).href }],
  };
}

export function aiCatalog() {
  return {
    specVersion: '1.0',
    entries: [
      {
        identifier: 'urn:air:incident-copilot:mcp:ops',
        type: SERVER_CARD_TYPE,
        url: SERVER_CARD_PATH,
      },
    ],
  };
}

export function serveDiscovery(
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  fallbackPort = 4701,
): boolean {
  let contentType: string;
  let document: unknown;
  if (pathname === SERVER_CARD_PATH) {
    contentType = SERVER_CARD_TYPE;
    document = serverCard(requestOrigin(request, fallbackPort));
  } else if (pathname === AI_CATALOG_PATH) {
    contentType = AI_CATALOG_TYPE;
    document = aiCatalog();
  } else {
    return false;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return true;
  }

  const body = `${JSON.stringify(document, null, 2)}\n`;
  response.writeHead(200, { 'content-type': `${contentType}; charset=utf-8` });
  if (request.method === 'HEAD') {
    response.end();
  } else {
    response.end(body);
  }
  return true;
}
