// In-memory SRE ops data store and pure MCP tool handlers for services, active incidents, runbooks,
// triage notes, and service rollbacks.

export type ServiceStatus = 'healthy' | 'degraded' | 'incident';
export type IncidentSeverity = 'SEV-1' | 'SEV-2' | 'SEV-3';

export interface ServiceRecord {
  id: string;
  name: string;
  region: string;
  status: ServiceStatus;
  version: string;
  previousVersion: string;
  p99Ms: number;
  errorRatePct: number;
  owner: string;
}

export interface TimelineEntry {
  at: string;
  author: string;
  note: string;
}

export interface IncidentRecord {
  id: string;
  title: string;
  serviceId: string;
  severity: IncidentSeverity;
  status: 'investigating' | 'mitigated';
  startedAt: string;
  summary: string;
  suspectedCommit: string;
  errorSignature: string;
  timeline: TimelineEntry[];
}

export interface RunbookRecord {
  id: string;
  serviceId: string;
  title: string;
  symptoms: string[];
  steps: string[];
  safeToRollback: boolean;
}

export interface OpsSnapshot {
  services: ServiceRecord[];
  incidents: IncidentRecord[];
  runbooks: RunbookRecord[];
  rollbackCount: number;
}

export interface McpToolSpec {
  name: string;
  title: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const TOOL_NAMES = {
  listServices: 'list_services',
  getIncident: 'get_incident',
  searchRunbooks: 'search_runbooks',
  createIncidentNote: 'create_incident_note',
  triggerRollback: 'trigger_rollback',
} as const;

export const OPS_TOOLS: McpToolSpec[] = [
  {
    name: TOOL_NAMES.listServices,
    title: 'Inspect service health',
    description: 'Return current health, version, p99 latency, and error rate for production services. Optional status filter.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['healthy', 'degraded', 'incident'],
          description: 'Filter services by health status. Omit to list all services.',
        },
      },
    },
  },
  {
    name: TOOL_NAMES.getIncident,
    title: 'Read incident details',
    description: 'Get full incident details, suspected commit, error signature, and timeline by incident ID (e.g. INC-402) or service ID.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        incidentId: { type: 'string', description: 'Incident identifier such as INC-402.' },
        serviceId: { type: 'string', description: 'Service identifier such as payments-api.' },
      },
    },
  },
  {
    name: TOOL_NAMES.searchRunbooks,
    title: 'Search operational runbooks',
    description: 'Search runbooks by service ID or keyword matching symptoms and remediation steps.',
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword such as timeout, pool, 502, or cache.' },
        serviceId: { type: 'string', description: 'Service identifier to narrow results.' },
      },
    },
  },
  {
    name: TOOL_NAMES.createIncidentNote,
    title: 'Post an incident timeline note',
    description: 'Append a triage note to an active incident timeline. Requires explicit visitor approval before writing.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        incidentId: { type: 'string', description: 'Target incident ID (e.g. INC-402).' },
        note: { type: 'string', description: 'Concise operational triage update (max 280 chars).' },
      },
      required: ['incidentId', 'note'],
    },
  },
  {
    name: TOOL_NAMES.triggerRollback,
    title: 'Roll back a service release',
    description: 'Roll back a degraded service to its previous known-good release version. Destructive action requiring explicit visitor approval.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        serviceId: {
          type: 'string',
          enum: ['payments-api', 'auth-gateway', 'search-indexer', 'checkout-worker'],
          description: 'Service to roll back.',
        },
        reason: { type: 'string', description: 'Short justification recorded in the audit timeline.' },
      },
      required: ['serviceId', 'reason'],
    },
  },
];

function createInitialState(): OpsSnapshot {
  return {
    rollbackCount: 0,
    services: [
      {
        id: 'payments-api',
        name: 'Payments API',
        region: 'eu-west-3',
        status: 'incident',
        version: 'v2.14.3',
        previousVersion: 'v2.14.2',
        p99Ms: 1840,
        errorRatePct: 14.8,
        owner: 'Core Checkout',
      },
      {
        id: 'auth-gateway',
        name: 'Auth Gateway',
        region: 'eu-west-3',
        status: 'healthy',
        version: 'v4.8.1',
        previousVersion: 'v4.8.0',
        p99Ms: 42,
        errorRatePct: 0.04,
        owner: 'Identity Platform',
      },
      {
        id: 'search-indexer',
        name: 'Search Indexer',
        region: 'us-east-1',
        status: 'degraded',
        version: 'v1.9.7',
        previousVersion: 'v1.9.6',
        p99Ms: 690,
        errorRatePct: 3.1,
        owner: 'Discovery',
      },
      {
        id: 'checkout-worker',
        name: 'Checkout Worker',
        region: 'eu-west-3',
        status: 'healthy',
        version: 'v3.2.0',
        previousVersion: 'v3.1.9',
        p99Ms: 95,
        errorRatePct: 0.12,
        owner: 'Core Checkout',
      },
    ],
    incidents: [
      {
        id: 'INC-402',
        title: 'Elevated HTTP 502s & connection pool exhaustion on payments-api',
        serviceId: 'payments-api',
        severity: 'SEV-1',
        status: 'investigating',
        startedAt: '14:12 UTC',
        summary: 'Checkout authorization requests began timing out 6 minutes after deploying v2.14.3.',
        suspectedCommit: 'c91a4f2 — Enable pipelined ledger writes without max idle cap',
        errorSignature: 'PGPoolExhaustedError: timeout acquiring client after 1500ms (active=64/64)',
        timeline: [
          { at: '14:06 UTC', author: 'deploy-bot', note: 'Rolled out payments-api v2.14.3 to eu-west-3 (100% traffic).' },
          { at: '14:12 UTC', author: 'alertmanager', note: 'SEV-1 triggered: error rate crossed 10% (p99 1,840 ms).' },
        ],
      },
      {
        id: 'INC-405',
        title: 'Elevated tail latency on search-indexer batch flush',
        serviceId: 'search-indexer',
        severity: 'SEV-2',
        status: 'investigating',
        startedAt: '14:28 UTC',
        summary: 'Bulk catalog re-indexing increased shard GC pauses in us-east-1.',
        suspectedCommit: 'b38e10c — Increase bulk batch size from 500 to 2000 docs',
        errorSignature: 'ShardBackpressureWarning: flush queue depth 412 (>250 threshold)',
        timeline: [
          { at: '14:20 UTC', author: 'deploy-bot', note: 'Deployed search-indexer v1.9.7 to us-east-1.' },
          { at: '14:28 UTC', author: 'alertmanager', note: 'SEV-2 triggered: p99 latency > 600 ms for 5m.' },
        ],
      },
    ],
    runbooks: [
      {
        id: 'RB-PAY-01',
        serviceId: 'payments-api',
        title: 'Payments API PostgreSQL Pool Exhaustion (502 / Acquire Timeout)',
        symptoms: ['PGPoolExhaustedError', '502', 'timeout', 'pool', 'payments'],
        steps: [
          'Verify whether error spike started within 15 minutes of a deployment.',
          'Confirm active pool connections hit the 64/64 ceiling in eu-west-3.',
          'Roll back payments-api to the previous known-good release (v2.14.2) — schema is backward-compatible.',
          'Post a triage note to the incident timeline once error rate drops below 0.5%.',
        ],
        safeToRollback: true,
      },
      {
        id: 'RB-SRCH-02',
        serviceId: 'search-indexer',
        title: 'Search Indexer Flush Queue Backpressure',
        symptoms: ['ShardBackpressureWarning', 'latency', 'flush', 'gc', 'search'],
        steps: [
          'Check whether a recent deploy increased bulk indexing batch size.',
          'Either throttle ingestion or roll back to v1.9.6 to restore 500-doc batches.',
          'Monitor flush queue depth until below 100.',
        ],
        safeToRollback: true,
      },
      {
        id: 'RB-AUTH-03',
        serviceId: 'auth-gateway',
        title: 'Auth Gateway Token Verification Latency',
        symptoms: ['jwks', '401', 'jwt', 'auth'],
        steps: [
          'Check JWKS cache hit ratio and Redis replica health.',
          'Avoid rolling back during key rotation windows.',
        ],
        safeToRollback: false,
      },
    ],
  };
}

export interface OpsStore {
  snapshot(): OpsSnapshot;
  reset(): void;
  callTool(name: string, args: Record<string, unknown>): { ok: true; data: unknown } | { ok: false; error: string };
}

export function createOpsStore(): OpsStore {
  let state = createInitialState();

  function listServices(args: Record<string, unknown>) {
    const status = typeof args.status === 'string' ? args.status.trim().toLowerCase() : '';
    if (status && !['healthy', 'degraded', 'incident'].includes(status)) {
      return { ok: false as const, error: `Unknown status filter ${JSON.stringify(status)}. Use healthy, degraded, or incident.` };
    }
    const services = status ? state.services.filter((s) => s.status === status) : state.services;
    return { ok: true as const, data: { services } };
  }

  function getIncident(args: Record<string, unknown>) {
    const incidentId = typeof args.incidentId === 'string' ? args.incidentId.trim().toUpperCase() : '';
    const serviceId = typeof args.serviceId === 'string' ? args.serviceId.trim().toLowerCase() : '';
    if (!incidentId && !serviceId) {
      return { ok: true as const, data: { incidents: state.incidents } };
    }
    const match = state.incidents.find(
      (inc) => (incidentId && inc.id.toUpperCase() === incidentId)
        || (serviceId && inc.serviceId.toLowerCase() === serviceId),
    );
    if (!match) {
      return { ok: false as const, error: `No incident found for ${incidentId || serviceId}.` };
    }
    return { ok: true as const, data: { incident: match } };
  }

  function searchRunbooks(args: Record<string, unknown>) {
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
    const serviceId = typeof args.serviceId === 'string' ? args.serviceId.trim().toLowerCase() : '';
    const matches = state.runbooks.filter((rb) => {
      if (serviceId && rb.serviceId !== serviceId) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = `${rb.title} ${rb.serviceId} ${rb.symptoms.join(' ')} ${rb.steps.join(' ')}`.toLowerCase();
      return haystack.includes(query);
    });
    return { ok: true as const, data: { runbooks: matches } };
  }

  function createIncidentNote(args: Record<string, unknown>) {
    const incidentId = typeof args.incidentId === 'string' ? args.incidentId.trim().toUpperCase() : '';
    const note = typeof args.note === 'string' ? args.note.trim() : '';
    if (!incidentId || !note) {
      return { ok: false as const, error: 'Both incidentId and a non-empty note are required.' };
    }
    if (note.length > 280) {
      return { ok: false as const, error: 'Incident notes must be 280 characters or fewer.' };
    }
    const incident = state.incidents.find((inc) => inc.id.toUpperCase() === incidentId);
    if (!incident) {
      return { ok: false as const, error: `Incident ${incidentId} does not exist.` };
    }
    const entry: TimelineEntry = {
      at: `${new Date().toISOString().slice(11, 16)} UTC`,
      author: 'ai-copilot (approved)',
      note,
    };
    incident.timeline.push(entry);
    return { ok: true as const, data: { incidentId: incident.id, added: entry, totalNotes: incident.timeline.length } };
  }

  function triggerRollback(args: Record<string, unknown>) {
    const serviceId = typeof args.serviceId === 'string' ? args.serviceId.trim().toLowerCase() : '';
    const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
    if (!serviceId || !reason) {
      return { ok: false as const, error: 'Both serviceId and reason are required to execute a rollback.' };
    }
    const service = state.services.find((s) => s.id === serviceId);
    if (!service) {
      return { ok: false as const, error: `Unknown service ${JSON.stringify(serviceId)}.` };
    }
    if (service.version === service.previousVersion) {
      return { ok: false as const, error: `${service.id} is already running ${service.previousVersion}.` };
    }
    const fromVersion = service.version;
    const toVersion = service.previousVersion;
    service.version = toVersion;
    service.status = 'healthy';
    service.p99Ms = Math.max(48, Math.round(service.p99Ms * 0.08));
    service.errorRatePct = 0.08;
    state.rollbackCount += 1;

    const related = state.incidents.find((inc) => inc.serviceId === service.id && inc.status === 'investigating');
    if (related) {
      related.status = 'mitigated';
      related.timeline.push({
        at: `${new Date().toISOString().slice(11, 16)} UTC`,
        author: 'rollback-controller (approved)',
        note: `Rolled back ${service.id} from ${fromVersion} to ${toVersion}: ${reason}`,
      });
    }

    return {
      ok: true as const,
      data: {
        serviceId: service.id,
        fromVersion,
        toVersion,
        newStatus: service.status,
        newErrorRatePct: service.errorRatePct,
        mitigatedIncident: related?.id ?? null,
      },
    };
  }

  return {
    snapshot: () => structuredClone(state),
    reset: () => {
      state = createInitialState();
    },
    callTool(name, args) {
      switch (name) {
        case TOOL_NAMES.listServices:
          return listServices(args);
        case TOOL_NAMES.getIncident:
          return getIncident(args);
        case TOOL_NAMES.searchRunbooks:
          return searchRunbooks(args);
        case TOOL_NAMES.createIncidentNote:
          return createIncidentNote(args);
        case TOOL_NAMES.triggerRollback:
          return triggerRollback(args);
        default:
          return { ok: false, error: `Unknown tool ${name}` };
      }
    },
  };
}
