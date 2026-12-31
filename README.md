# Incident Copilot — Built with TensorPass AI Connect + MCP

**Live Demo:** https://aiconnect-incident-copilot.vercel.app  
**MCP Endpoint:** `https://aiconnect-incident-copilot.vercel.app/api/mcp` · **Server Card:** [`/mcp/server-card`](https://aiconnect-incident-copilot.vercel.app/mcp/server-card) · **AI Catalog:** [`/.well-known/ai-catalog.json`](https://aiconnect-incident-copilot.vercel.app/.well-known/ai-catalog.json)

A **zero-backend-inference** Cloud Incident & Runbook Copilot built with [`@tensorpass/aiconnect`](https://github.com/tensorpass/aiconnect), [`@tensorpass/aiconnect-react`](https://github.com/tensorpass/aiconnect), and a stateless **Streamable HTTP MCP server**.

Every triage question, runbook lookup, and visitor-approved service rollback runs on the **visitor's own AI account** (ChatGPT, Claude, Gemini, or OpenRouter via AI Wallet or the TensorPass app) — **no server-side LLM API keys and $0 inference bill for the site**.

## Architecture

```mermaid
flowchart LR
  Visitor["Visitor Browser (React + AI Connect)"] -- "AI inference (visitor's own account)" --> Wallet["AI Wallet / TensorPass App / OpenRouter"]
  Visitor -- "Streamable HTTP MCP (/api/mcp)" --> MCP["Stateless MCP Server (Node.js)"]
  MCP -- "checkToolResult(GuardPolicy)" --> Store["In-Memory Ops Store (Services, Incidents, Runbooks)"]
  Visitor -- "Auto-discovery" --> Discovery["/mcp/server-card & /.well-known/ai-catalog.json"]
```

## What It Demonstrates

1. **All Four AI Connect Interface Modules (`v0.1.30`)** — Switch live between `AiChatPanel`, `AiChatInline`, `AiChatPopup`, and `AiSearch` with shared conversation state, light/dark `data-aic-theme` sync, and programmatic `AiModuleHandle.ask()` triggers from incident cards.
2. **Stateless Streamable HTTP MCP Server (`/api/mcp`)** — Exposes 5 annotated tools following MCP safety hints:
   | Tool | Annotations | Behavior |
   | --- | --- | --- |
   | `list_services` | `readOnlyHint: true` | Inspects service health, release versions, p99 latency, and error rates |
   | `get_incident` | `readOnlyHint: true` | Reads incident timeline, suspected commit, and error signature |
   | `search_runbooks` | `readOnlyHint: true` | Matches symptoms to operational runbooks |
   | `create_incident_note` | `readOnlyHint: false` | Pauses for **visitor approval** before appending a triage update |
   | `trigger_rollback` | `readOnlyHint: false`, `destructiveHint: true` | Pauses for **explicit visitor approval** with a custom release-diff preview (`v2.14.3 → v2.14.2`) and updates the dashboard live |
3. **Custom Tool & Approval UI** — Uses `renderToolResults` to draw live service/incident telemetry badges inside answers, and `approvalDetails` to render destructive rollback diffs before the visitor approves execution.
4. **Defense-in-Depth Guards** — Shares a single `GuardPolicy` (`server/policy.ts`) between the React chat modules and server-side `checkToolResult` in `server/index.ts`.
5. **SEP-2127 MCP Discovery** — Publishes `<link rel="mcp" href="/mcp/server-card" />`, `/mcp/server-card`, and `/.well-known/ai-catalog.json` so the TensorPass app can discover `/api/mcp` with zero configuration.

## Quickstart

```bash
npm install
npm run dev
```

Open **http://localhost:4700** (Vite UI) with the MCP server running on **http://localhost:4701**.

To run a production build on a single port:

```bash
npm run build
npm start
```

### Optional: Site Key

To enable TensorPass free answers and Sign in with TensorPass, create a site key and add it to `.env.local`:

```bash
npx @tensorpass/aiconnect site-key your-domain.example
```

```env
VITE_TENSORPASS_SITE_KEY=tpk_...
```

Without a site key, the app still works via AI Wallet or OpenRouter sign-in.

## Verification

```bash
npm run typecheck
npm test
npm run build
```
