import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AI_CATALOG_PATH, AI_CATALOG_TYPE, SERVER_CARD_PATH, SERVER_CARD_TYPE, serveDiscovery,
} from './discovery.ts';

function runDiscovery(method: string, pathname: string, headers: Record<string, string> = {}) {
  let status = 0;
  let responseHeaders: Record<string, string> = {};
  let body = '';
  const req = { method, headers, socket: {} } as unknown as IncomingMessage;
  const res = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      responseHeaders = hdrs;
      return this;
    },
    end(chunk = '') {
      body = String(chunk);
    },
  } as unknown as ServerResponse;
  const handled = serveDiscovery(req, res, pathname, 4701);
  return { handled, status, headers: responseHeaders, body };
}

test('serves SEP-2127 MCP Server Card with derived Streamable HTTP endpoint', () => {
  const res = runDiscovery('GET', SERVER_CARD_PATH, {
    host: 'ops.example.com',
    'x-forwarded-proto': 'https',
  });
  assert.equal(res.handled, true);
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], `${SERVER_CARD_TYPE}; charset=utf-8`);
  const parsed = JSON.parse(res.body) as { remotes: { url: string }[] };
  assert.equal(parsed.remotes[0]?.url, 'https://ops.example.com/api/mcp');
});

test('serves AI Catalog pointing to the Server Card and rejects POST with 405', () => {
  const ok = runDiscovery('GET', AI_CATALOG_PATH);
  assert.equal(ok.handled, true);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], `${AI_CATALOG_TYPE}; charset=utf-8`);
  const parsed = JSON.parse(ok.body) as { entries: { url: string }[] };
  assert.equal(parsed.entries[0]?.url, SERVER_CARD_PATH);

  const denied = runDiscovery('POST', AI_CATALOG_PATH);
  assert.equal(denied.handled, true);
  assert.equal(denied.status, 405);
});
