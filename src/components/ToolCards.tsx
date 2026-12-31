// Custom AI Connect renderToolResults and approvalDetails renderers for the Incident Copilot:
// renders live service health cards, rollback confirmations, and release-diff approval previews
// before visitor-approved rollbacks or incident timeline updates run.

import type { ReactNode } from 'react';
import type { ToolCall } from '@tensorpass/aiconnect';
import type { ChatTurn } from '@tensorpass/aiconnect-react';
import type { IncidentRecord, OpsSnapshot, ServiceRecord } from '../../server/store.ts';
import { TOOL_NAMES } from '../../server/store.ts';

interface RollbackOutcome {
  serviceId: string;
  fromVersion: string;
  toVersion: string;
  newStatus: string;
  newErrorRatePct: number;
  mitigatedIncident: string | null;
}

function parseRollbacks(turn: ChatTurn): RollbackOutcome[] {
  const results: RollbackOutcome[] = [];
  for (const { call, result } of turn.tools) {
    if (call.name !== TOOL_NAMES.triggerRollback || !result || result.startsWith('Tool error:')) {
      continue;
    }
    try {
      const parsed = JSON.parse(result) as Partial<RollbackOutcome>;
      if (parsed.serviceId && parsed.toVersion) {
        results.push(parsed as RollbackOutcome);
      }
    } catch {
      // Ignore non-JSON tool results.
    }
  }
  return results;
}

function parseServices(turn: ChatTurn): ServiceRecord[] {
  const seen = new Map<string, ServiceRecord>();
  for (const { call, result } of turn.tools) {
    if (call.name !== TOOL_NAMES.listServices || !result || result.startsWith('Tool error:')) {
      continue;
    }
    try {
      const parsed = JSON.parse(result) as { services?: ServiceRecord[] };
      for (const svc of parsed.services ?? []) {
        seen.set(svc.id, svc);
      }
    } catch {
      // Ignore non-JSON tool results.
    }
  }
  return [...seen.values()];
}

function parseIncidents(turn: ChatTurn): IncidentRecord[] {
  const seen = new Map<string, IncidentRecord>();
  for (const { call, result } of turn.tools) {
    if (call.name !== TOOL_NAMES.getIncident || !result || result.startsWith('Tool error:')) {
      continue;
    }
    try {
      const parsed = JSON.parse(result) as { incident?: IncidentRecord; incidents?: IncidentRecord[] };
      const list = parsed.incident ? [parsed.incident] : (parsed.incidents ?? []);
      for (const inc of list) {
        seen.set(inc.id, inc);
      }
    } catch {
      // Ignore non-JSON tool results.
    }
  }
  return [...seen.values()];
}

export function renderOpsToolResults(turn: ChatTurn): ReactNode {
  const answerLower = turn.answer.toLowerCase();
  const rollbacks = parseRollbacks(turn);
  const rolledBackServices = new Set(rollbacks.map((r) => r.serviceId));
  const mitigatedIncidents = new Set(rollbacks.map((r) => r.mitigatedIncident).filter(Boolean));

  // Avoid showing stale pre-rollback status cards for services/incidents mitigated in this same turn.
  const services = parseServices(turn).filter(
    (svc) => !rolledBackServices.has(svc.id)
      && (answerLower.includes(svc.id.toLowerCase()) || answerLower.includes(svc.name.toLowerCase())),
  );
  const incidents = parseIncidents(turn).filter(
    (inc) => !mitigatedIncidents.has(inc.id)
      && (answerLower.includes(inc.id.toLowerCase()) || answerLower.includes(inc.serviceId.toLowerCase())),
  );
  if (rollbacks.length === 0 && services.length === 0 && incidents.length === 0) {
    return null;
  }
  return (
    <div className="tool-card-stack">
      {rollbacks.map((rb) => (
        <div key={`${rb.serviceId}-${rb.toVersion}`} className="tool-card">
          <div className="tool-card-row">
            <strong>{rb.serviceId}</strong>
            <span className="pill pill-healthy">{rb.newStatus}</span>
          </div>
          <div className="tool-card-meta">
            <span>{rb.fromVersion} → {rb.toVersion}</span>
            <span>{rb.newErrorRatePct}% err</span>
            {rb.mitigatedIncident ? <span>{rb.mitigatedIncident} mitigated</span> : null}
          </div>
        </div>
      ))}
      {services.map((svc) => (
        <div key={svc.id} className="tool-card">
          <div className="tool-card-row">
            <strong>{svc.id}</strong>
            <span className={`pill pill-${svc.status}`}>{svc.status}</span>
          </div>
          <div className="tool-card-meta">
            <span>{svc.version}</span>
            <span>p99 {svc.p99Ms} ms</span>
            <span>{svc.errorRatePct}% err</span>
          </div>
        </div>
      ))}
      {incidents.map((inc) => (
        <div key={inc.id} className="tool-card">
          <div className="tool-card-row">
            <strong>{inc.id} · {inc.serviceId}</strong>
            <span className={`pill pill-${inc.status === 'mitigated' ? 'healthy' : 'incident'}`}>
              {inc.severity} · {inc.status}
            </span>
          </div>
          <p className="tool-card-sub">{inc.errorSignature}</p>
        </div>
      ))}
    </div>
  );
}

export function createApprovalDetails(snapshot: OpsSnapshot | null) {
  return (call: ToolCall): ReactNode => {
    if (call.name === TOOL_NAMES.triggerRollback) {
      const serviceId = String(call.arguments.serviceId ?? '');
      const reason = String(call.arguments.reason ?? '');
      const svc = snapshot?.services.find((s) => s.id === serviceId);
      return (
        <div className="approval-preview approval-destructive">
          <div className="approval-badge">Destructive release change</div>
          <div className="approval-diff">
            <strong>{svc?.name ?? serviceId}</strong>
            {svc ? (
              <code>{svc.version} → {svc.previousVersion} ({svc.region})</code>
            ) : null}
          </div>
          {reason ? <p className="approval-reason">{reason}</p> : null}
        </div>
      );
    }

    if (call.name === TOOL_NAMES.createIncidentNote) {
      const incidentId = String(call.arguments.incidentId ?? '');
      const note = String(call.arguments.note ?? '');
      return (
        <div className="approval-preview">
          <div className="approval-badge">Timeline update · {incidentId}</div>
          <p className="approval-reason">{note}</p>
        </div>
      );
    }

    return undefined;
  };
}
