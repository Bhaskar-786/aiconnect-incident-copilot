// server/index.ts
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { checkToolResult } from "@tensorpass/aiconnect/guards";

// server/discovery.ts
var MCP_PATH = "/api/mcp";
var SERVER_CARD_PATH = "/mcp/server-card";
var AI_CATALOG_PATH = "/.well-known/ai-catalog.json";
var SERVER_CARD_TYPE = "application/mcp-server-card+json";
var AI_CATALOG_TYPE = "application/ai-catalog+json";
var SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
function forwardedProto(request) {
  const header = request.headers["x-forwarded-proto"];
  if (typeof header !== "string") {
    return null;
  }
  const first = header.split(",")[0].trim().toLowerCase();
  return first === "https" || first === "http" ? first : null;
}
function requestOrigin(request, fallbackPort = 4701) {
  const encrypted = "encrypted" in request.socket && Boolean(request.socket.encrypted);
  const scheme = encrypted || forwardedProto(request) === "https" ? "https" : "http";
  const host = typeof request.headers.host === "string" ? request.headers.host.trim() : "";
  if (host && !/[\s/@?#\\]/.test(host)) {
    try {
      const parsed = new URL(`${scheme}://${host}`);
      if (parsed.origin !== "null" && parsed.hostname && parsed.pathname === "/" && !parsed.search && !parsed.hash) {
        return parsed.origin;
      }
    } catch {
    }
  }
  return `http://localhost:${fallbackPort}`;
}
function serverCard(origin) {
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: "incident-copilot",
    title: "Cloud Incident & Runbook Copilot",
    version: "0.1.0",
    description: "Inspect service health, read active incidents, search runbooks, and execute visitor-approved rollbacks.",
    remotes: [{ type: "streamable-http", url: new URL(MCP_PATH, origin).href }]
  };
}
function aiCatalog() {
  return {
    specVersion: "1.0",
    entries: [
      {
        identifier: "urn:air:incident-copilot:mcp:ops",
        type: SERVER_CARD_TYPE,
        url: SERVER_CARD_PATH
      }
    ]
  };
}
function serveDiscovery(request, response, pathname, fallbackPort = 4701) {
  let contentType;
  let document;
  if (pathname === SERVER_CARD_PATH) {
    contentType = SERVER_CARD_TYPE;
    document = serverCard(requestOrigin(request, fallbackPort));
  } else if (pathname === AI_CATALOG_PATH) {
    contentType = AI_CATALOG_TYPE;
    document = aiCatalog();
  } else {
    return false;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return true;
  }
  const body = `${JSON.stringify(document, null, 2)}
`;
  response.writeHead(200, { "content-type": `${contentType}; charset=utf-8` });
  if (request.method === "HEAD") {
    response.end();
  } else {
    response.end(body);
  }
  return true;
}

// server/store.ts
var TOOL_NAMES = {
  listServices: "list_services",
  getIncident: "get_incident",
  searchRunbooks: "search_runbooks",
  createIncidentNote: "create_incident_note",
  triggerRollback: "trigger_rollback"
};
var OPS_TOOLS = [
  {
    name: TOOL_NAMES.listServices,
    title: "Inspect service health",
    description: "Return current health, version, p99 latency, and error rate for production services. Optional status filter.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["healthy", "degraded", "incident"],
          description: "Filter services by health status. Omit to list all services."
        }
      }
    }
  },
  {
    name: TOOL_NAMES.getIncident,
    title: "Read incident details",
    description: "Get full incident details, suspected commit, error signature, and timeline by incident ID (e.g. INC-402) or service ID.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        incidentId: { type: "string", description: "Incident identifier such as INC-402." },
        serviceId: { type: "string", description: "Service identifier such as payments-api." }
      }
    }
  },
  {
    name: TOOL_NAMES.searchRunbooks,
    title: "Search operational runbooks",
    description: "Search runbooks by service ID or keyword matching symptoms and remediation steps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keyword such as timeout, pool, 502, or cache." },
        serviceId: { type: "string", description: "Service identifier to narrow results." }
      }
    }
  },
  {
    name: TOOL_NAMES.createIncidentNote,
    title: "Post an incident timeline note",
    description: "Append a triage note to an active incident timeline. Requires explicit visitor approval before writing.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        incidentId: { type: "string", description: "Target incident ID (e.g. INC-402)." },
        note: { type: "string", description: "Concise operational triage update (max 280 chars)." }
      },
      required: ["incidentId", "note"]
    }
  },
  {
    name: TOOL_NAMES.triggerRollback,
    title: "Roll back a service release",
    description: "Roll back a degraded service to its previous known-good release version. Destructive action requiring explicit visitor approval.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        serviceId: {
          type: "string",
          enum: ["payments-api", "auth-gateway", "search-indexer", "checkout-worker"],
          description: "Service to roll back."
        },
        reason: { type: "string", description: "Short justification recorded in the audit timeline." }
      },
      required: ["serviceId", "reason"]
    }
  }
];
function createInitialState() {
  return {
    rollbackCount: 0,
    services: [
      {
        id: "payments-api",
        name: "Payments API",
        region: "eu-west-3",
        status: "incident",
        version: "v2.14.3",
        previousVersion: "v2.14.2",
        p99Ms: 1840,
        errorRatePct: 14.8,
        owner: "Core Checkout"
      },
      {
        id: "auth-gateway",
        name: "Auth Gateway",
        region: "eu-west-3",
        status: "healthy",
        version: "v4.8.1",
        previousVersion: "v4.8.0",
        p99Ms: 42,
        errorRatePct: 0.04,
        owner: "Identity Platform"
      },
      {
        id: "search-indexer",
        name: "Search Indexer",
        region: "us-east-1",
        status: "degraded",
        version: "v1.9.7",
        previousVersion: "v1.9.6",
        p99Ms: 690,
        errorRatePct: 3.1,
        owner: "Discovery"
      },
      {
        id: "checkout-worker",
        name: "Checkout Worker",
        region: "eu-west-3",
        status: "healthy",
        version: "v3.2.0",
        previousVersion: "v3.1.9",
        p99Ms: 95,
        errorRatePct: 0.12,
        owner: "Core Checkout"
      }
    ],
    incidents: [
      {
        id: "INC-402",
        title: "Elevated HTTP 502s & connection pool exhaustion on payments-api",
        serviceId: "payments-api",
        severity: "SEV-1",
        status: "investigating",
        startedAt: "14:12 UTC",
        summary: "Checkout authorization requests began timing out 6 minutes after deploying v2.14.3.",
        suspectedCommit: "c91a4f2 \u2014 Enable pipelined ledger writes without max idle cap",
        errorSignature: "PGPoolExhaustedError: timeout acquiring client after 1500ms (active=64/64)",
        timeline: [
          { at: "14:06 UTC", author: "deploy-bot", note: "Rolled out payments-api v2.14.3 to eu-west-3 (100% traffic)." },
          { at: "14:12 UTC", author: "alertmanager", note: "SEV-1 triggered: error rate crossed 10% (p99 1,840 ms)." }
        ]
      },
      {
        id: "INC-405",
        title: "Elevated tail latency on search-indexer batch flush",
        serviceId: "search-indexer",
        severity: "SEV-2",
        status: "investigating",
        startedAt: "14:28 UTC",
        summary: "Bulk catalog re-indexing increased shard GC pauses in us-east-1.",
        suspectedCommit: "b38e10c \u2014 Increase bulk batch size from 500 to 2000 docs",
        errorSignature: "ShardBackpressureWarning: flush queue depth 412 (>250 threshold)",
        timeline: [
          { at: "14:20 UTC", author: "deploy-bot", note: "Deployed search-indexer v1.9.7 to us-east-1." },
          { at: "14:28 UTC", author: "alertmanager", note: "SEV-2 triggered: p99 latency > 600 ms for 5m." }
        ]
      }
    ],
    runbooks: [
      {
        id: "RB-PAY-01",
        serviceId: "payments-api",
        title: "Payments API PostgreSQL Pool Exhaustion (502 / Acquire Timeout)",
        symptoms: ["PGPoolExhaustedError", "502", "timeout", "pool", "payments"],
        steps: [
          "Verify whether error spike started within 15 minutes of a deployment.",
          "Confirm active pool connections hit the 64/64 ceiling in eu-west-3.",
          "Roll back payments-api to the previous known-good release (v2.14.2) \u2014 schema is backward-compatible.",
          "Post a triage note to the incident timeline once error rate drops below 0.5%."
        ],
        safeToRollback: true
      },
      {
        id: "RB-SRCH-02",
        serviceId: "search-indexer",
        title: "Search Indexer Flush Queue Backpressure",
        symptoms: ["ShardBackpressureWarning", "latency", "flush", "gc", "search"],
        steps: [
          "Check whether a recent deploy increased bulk indexing batch size.",
          "Either throttle ingestion or roll back to v1.9.6 to restore 500-doc batches.",
          "Monitor flush queue depth until below 100."
        ],
        safeToRollback: true
      },
      {
        id: "RB-AUTH-03",
        serviceId: "auth-gateway",
        title: "Auth Gateway Token Verification Latency",
        symptoms: ["jwks", "401", "jwt", "auth"],
        steps: [
          "Check JWKS cache hit ratio and Redis replica health.",
          "Avoid rolling back during key rotation windows."
        ],
        safeToRollback: false
      }
    ]
  };
}
function createOpsStore() {
  let state = createInitialState();
  function listServices(args) {
    const status = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
    if (status && !["healthy", "degraded", "incident"].includes(status)) {
      return { ok: false, error: `Unknown status filter ${JSON.stringify(status)}. Use healthy, degraded, or incident.` };
    }
    const services = status ? state.services.filter((s) => s.status === status) : state.services;
    return { ok: true, data: { services } };
  }
  function getIncident(args) {
    const incidentId = typeof args.incidentId === "string" ? args.incidentId.trim().toUpperCase() : "";
    const serviceId = typeof args.serviceId === "string" ? args.serviceId.trim().toLowerCase() : "";
    if (!incidentId && !serviceId) {
      return { ok: true, data: { incidents: state.incidents } };
    }
    const match = state.incidents.find(
      (inc) => incidentId && inc.id.toUpperCase() === incidentId || serviceId && inc.serviceId.toLowerCase() === serviceId
    );
    if (!match) {
      return { ok: false, error: `No incident found for ${incidentId || serviceId}.` };
    }
    return { ok: true, data: { incident: match } };
  }
  function searchRunbooks(args) {
    const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
    const serviceId = typeof args.serviceId === "string" ? args.serviceId.trim().toLowerCase() : "";
    const matches = state.runbooks.filter((rb) => {
      if (serviceId && rb.serviceId !== serviceId) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = `${rb.title} ${rb.serviceId} ${rb.symptoms.join(" ")} ${rb.steps.join(" ")}`.toLowerCase();
      return haystack.includes(query);
    });
    return { ok: true, data: { runbooks: matches } };
  }
  function createIncidentNote(args) {
    const incidentId = typeof args.incidentId === "string" ? args.incidentId.trim().toUpperCase() : "";
    const note = typeof args.note === "string" ? args.note.trim() : "";
    if (!incidentId || !note) {
      return { ok: false, error: "Both incidentId and a non-empty note are required." };
    }
    if (note.length > 280) {
      return { ok: false, error: "Incident notes must be 280 characters or fewer." };
    }
    const incident = state.incidents.find((inc) => inc.id.toUpperCase() === incidentId);
    if (!incident) {
      return { ok: false, error: `Incident ${incidentId} does not exist.` };
    }
    const entry = {
      at: `${(/* @__PURE__ */ new Date()).toISOString().slice(11, 16)} UTC`,
      author: "ai-copilot (approved)",
      note
    };
    incident.timeline.push(entry);
    return { ok: true, data: { incidentId: incident.id, added: entry, totalNotes: incident.timeline.length } };
  }
  function triggerRollback(args) {
    const serviceId = typeof args.serviceId === "string" ? args.serviceId.trim().toLowerCase() : "";
    const reason = typeof args.reason === "string" ? args.reason.trim() : "";
    if (!serviceId || !reason) {
      return { ok: false, error: "Both serviceId and reason are required to execute a rollback." };
    }
    const service = state.services.find((s) => s.id === serviceId);
    if (!service) {
      return { ok: false, error: `Unknown service ${JSON.stringify(serviceId)}.` };
    }
    if (service.version === service.previousVersion) {
      return { ok: false, error: `${service.id} is already running ${service.previousVersion}.` };
    }
    const fromVersion = service.version;
    const toVersion = service.previousVersion;
    service.version = toVersion;
    service.status = "healthy";
    service.p99Ms = Math.max(48, Math.round(service.p99Ms * 0.08));
    service.errorRatePct = 0.08;
    state.rollbackCount += 1;
    const related = state.incidents.find((inc) => inc.serviceId === service.id && inc.status === "investigating");
    if (related) {
      related.status = "mitigated";
      related.timeline.push({
        at: `${(/* @__PURE__ */ new Date()).toISOString().slice(11, 16)} UTC`,
        author: "rollback-controller (approved)",
        note: `Rolled back ${service.id} from ${fromVersion} to ${toVersion}: ${reason}`
      });
    }
    return {
      ok: true,
      data: {
        serviceId: service.id,
        fromVersion,
        toVersion,
        newStatus: service.status,
        newErrorRatePct: service.errorRatePct,
        mitigatedIncident: related?.id ?? null
      }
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
    }
  };
}

// server/policy.ts
var SYSTEM_PROMPT = [
  "You are the Incident & Runbook Copilot for a cloud platform status desk.",
  "Always inspect live service health, incident timelines, or runbooks using your tools before giving a diagnosis.",
  "Cite exact service IDs, release versions, commit hashes, and runbook IDs from tool results.",
  "Before calling a write action (posting an incident note or rolling back a release), explain the blast radius briefly; the visitor will see an approval card to confirm or decline.",
  "Keep answers concise, structured, and grounded strictly in tool output."
].join(" ");
var INCIDENT_GUARDS = {
  scope: "production service health, active incidents, operational runbooks, triage notes, and service rollbacks",
  denyPatterns: Object.values(TOOL_NAMES)
};
var TOOL_LABELS = {
  [TOOL_NAMES.listServices]: "Checking service health",
  [TOOL_NAMES.getIncident]: "Reading incident timeline",
  [TOOL_NAMES.searchRunbooks]: "Searching operational runbooks",
  [TOOL_NAMES.createIncidentNote]: "Post incident timeline note",
  [TOOL_NAMES.triggerRollback]: "Roll back service release"
};
var DEFAULT_APPROVAL = {
  mode: "ask",
  rules: [
    { tool: TOOL_NAMES.triggerRollback, effect: "ask" },
    { tool: TOOL_NAMES.createIncidentNote, effect: "ask" }
  ]
};

// server/index.ts
var PORT = Number(process.env.PORT ?? 4701);
var DIST_DIR = fileURLToPath(new URL("../dist", import.meta.url));
var store = createOpsStore();
var MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".woff2": "font/woff2"
};
function createMcpServer() {
  const server = new Server(
    { name: "incident-copilot", version: "0.1.0" },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: OPS_TOOLS
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = params.arguments ?? {};
    const outcome = store.callTool(params.name, args);
    if (!outcome.ok) {
      return { isError: true, content: [{ type: "text", text: outcome.error }] };
    }
    const serialized = JSON.stringify(outcome.data);
    const checked = checkToolResult(serialized, INCIDENT_GUARDS);
    if (!checked.ok) {
      return { isError: true, content: [{ type: "text", text: "Tool output blocked by site guard policy." }] };
    }
    return { content: [{ type: "text", text: serialized }] };
  });
  return server;
}
async function handleMcp(request, response) {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return;
  }
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: void 0 });
  response.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  const parsedBody = request.body;
  await transport.handleRequest(request, response, parsedBody);
}
function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(`${JSON.stringify(payload)}
`);
}
async function serveStatic(pathname, response) {
  const safePath = normalize(pathname === "/" ? "/index.html" : pathname).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = join(DIST_DIR, safePath);
  try {
    const info = await stat(fullPath);
    if (info.isFile()) {
      const content = await readFile(fullPath);
      const mime = MIME_TYPES[extname(fullPath)] ?? "application/octet-stream";
      response.writeHead(200, { "content-type": mime }).end(content);
      return;
    }
  } catch {
  }
  try {
    const indexHtml = await readFile(join(DIST_DIR, "index.html"));
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(indexHtml);
  } catch {
    sendJson(response, 200, {
      service: "aiconnect-incident-copilot",
      mcp: "/api/mcp",
      serverCard: "/mcp/server-card",
      aiCatalog: "/.well-known/ai-catalog.json",
      hint: "Run npm run dev for the Vite UI on http://localhost:4700, or npm run build && npm start."
    });
  }
}
async function handleAppRequest(request, response, options = {}) {
  const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
  const pathname = url.searchParams.get("__path") ?? url.pathname;
  if (serveDiscovery(request, response, pathname, PORT)) {
    return;
  }
  if (pathname === "/api/state" && request.method === "GET") {
    sendJson(response, 200, store.snapshot());
    return;
  }
  if (pathname === "/api/reset" && request.method === "POST") {
    store.reset();
    sendJson(response, 200, store.snapshot());
    return;
  }
  if (pathname === "/api/mcp") {
    await handleMcp(request, response);
    return;
  }
  if (options.serveStaticFallback !== false) {
    await serveStatic(pathname, response);
    return;
  }
  response.writeHead(404).end();
}
function createAppServer() {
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

// server/vercelHandler.ts
async function handler(request, response) {
  try {
    await handleAppRequest(request, response, { serveStaticFallback: false });
  } catch (error) {
    console.error(error);
    if (!response.headersSent) {
      response.writeHead(500).end();
    }
  }
}
export {
  handler as default
};
