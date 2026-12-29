import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOpsStore, OPS_TOOLS, TOOL_NAMES } from './store.ts';

test('OPS_TOOLS declares read-only hints on inspection tools and write/destructive hints on mutating tools', () => {
  const byName = new Map(OPS_TOOLS.map((tool) => [tool.name, tool]));
  assert.equal(byName.get(TOOL_NAMES.listServices)?.annotations.readOnlyHint, true);
  assert.equal(byName.get(TOOL_NAMES.getIncident)?.annotations.readOnlyHint, true);
  assert.equal(byName.get(TOOL_NAMES.searchRunbooks)?.annotations.readOnlyHint, true);
  assert.equal(byName.get(TOOL_NAMES.createIncidentNote)?.annotations.readOnlyHint, false);
  assert.equal(byName.get(TOOL_NAMES.createIncidentNote)?.annotations.destructiveHint, false);
  assert.equal(byName.get(TOOL_NAMES.triggerRollback)?.annotations.readOnlyHint, false);
  assert.equal(byName.get(TOOL_NAMES.triggerRollback)?.annotations.destructiveHint, true);
});

test('list_services filters by status and rejects invalid status values', () => {
  const store = createOpsStore();
  const all = store.callTool(TOOL_NAMES.listServices, {});
  assert.equal(all.ok, true);
  assert.equal((all.data as { services: unknown[] }).services.length, 4);

  const incident = store.callTool(TOOL_NAMES.listServices, { status: 'incident' });
  assert.equal(incident.ok, true);
  assert.equal((incident.data as { services: { id: string }[] }).services[0]?.id, 'payments-api');

  const bad = store.callTool(TOOL_NAMES.listServices, { status: 'offline' });
  assert.equal(bad.ok, false);
});

test('get_incident and search_runbooks find correlated operational context', () => {
  const store = createOpsStore();
  const inc = store.callTool(TOOL_NAMES.getIncident, { incidentId: 'inc-402' });
  assert.equal(inc.ok, true);
  assert.equal((inc.data as { incident: { serviceId: string } }).incident.serviceId, 'payments-api');

  const runbooks = store.callTool(TOOL_NAMES.searchRunbooks, { query: 'pool' });
  assert.equal(runbooks.ok, true);
  assert.equal((runbooks.data as { runbooks: { id: string }[] }).runbooks[0]?.id, 'RB-PAY-01');
});

test('create_incident_note appends a timeline entry and validates note length', () => {
  const store = createOpsStore();
  const tooLong = store.callTool(TOOL_NAMES.createIncidentNote, { incidentId: 'INC-402', note: 'x'.repeat(281) });
  assert.equal(tooLong.ok, false);

  const added = store.callTool(TOOL_NAMES.createIncidentNote, {
    incidentId: 'INC-402',
    note: 'Confirmed pool exhaustion correlates with commit c91a4f2.',
  });
  assert.equal(added.ok, true);
  assert.equal((added.data as { totalNotes: number }).totalNotes, 3);
});

test('trigger_rollback restores previous version, mitigates linked incident, and blocks duplicate rollback', () => {
  const store = createOpsStore();
  const rolled = store.callTool(TOOL_NAMES.triggerRollback, {
    serviceId: 'payments-api',
    reason: 'Mitigate SEV-1 connection pool exhaustion per RB-PAY-01',
  });
  assert.equal(rolled.ok, true);
  assert.deepEqual(rolled.data, {
    serviceId: 'payments-api',
    fromVersion: 'v2.14.3',
    toVersion: 'v2.14.2',
    newStatus: 'healthy',
    newErrorRatePct: 0.08,
    mitigatedIncident: 'INC-402',
  });

  const snap = store.snapshot();
  assert.equal(snap.rollbackCount, 1);
  assert.equal(snap.incidents.find((i) => i.id === 'INC-402')?.status, 'mitigated');

  const duplicate = store.callTool(TOOL_NAMES.triggerRollback, {
    serviceId: 'payments-api',
    reason: 'Second attempt',
  });
  assert.equal(duplicate.ok, false);
});
