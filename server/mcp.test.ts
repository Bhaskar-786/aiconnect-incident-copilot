import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { McpToolSource } from '@tensorpass/aiconnect';
import { createAppServer } from './index.ts';
import { TOOL_NAMES } from './store.ts';

test('McpToolSource discovers all 5 tools over Streamable HTTP and executes read + rollback end-to-end', async () => {
  const server = createAppServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const source = new McpToolSource(`${baseUrl}/api/mcp`, 'incident-copilot');
    const tools = await source.listTools();
    assert.deepEqual(
      tools.map((tool) => tool.name).sort(),
      Object.values(TOOL_NAMES).sort(),
    );

    const servicesRaw = await source.callTool(TOOL_NAMES.listServices, { status: 'incident' });
    const servicesJson = JSON.parse(String(servicesRaw)) as { services: { id: string; version: string }[] };
    assert.equal(servicesJson.services[0]?.id, 'payments-api');
    assert.equal(servicesJson.services[0]?.version, 'v2.14.3');

    const rollbackRaw = await source.callTool(TOOL_NAMES.triggerRollback, {
      serviceId: 'payments-api',
      reason: 'E2E verification rollback',
    });
    const rollbackJson = JSON.parse(String(rollbackRaw)) as { toVersion: string; mitigatedIncident: string };
    assert.equal(rollbackJson.toVersion, 'v2.14.2');
    assert.equal(rollbackJson.mitigatedIncident, 'INC-402');

    const stateRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as { rollbackCount: number };
    assert.equal(state.rollbackCount, 1);

    const cardRes = await fetch(`${baseUrl}/mcp/server-card`);
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as { remotes: { url: string }[] };
    assert.equal(card.remotes[0]?.url, `${baseUrl}/api/mcp`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
