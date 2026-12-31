import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiConnect, McpToolSource } from '@tensorpass/aiconnect';
import type { ToolSource } from '@tensorpass/aiconnect';
import {
  AiChatInline, AiChatPanel, AiChatPopup, AiConnectProvider, AiSearch, BrandMark, ConnectButton, useAiConnect,
} from '@tensorpass/aiconnect-react';
import type { AiModuleHandle } from '@tensorpass/aiconnect-react';
import { DEFAULT_APPROVAL, INCIDENT_GUARDS, SUGGESTIONS, SYSTEM_PROMPT, TOOL_LABELS } from '../server/policy.ts';
import type { OpsSnapshot } from '../server/store.ts';
import { TOOL_NAMES } from '../server/store.ts';
import { Dashboard } from './components/Dashboard.tsx';
import { createApprovalDetails, renderOpsToolResults } from './components/ToolCards.tsx';

type ModuleKind = 'panel' | 'inline' | 'popup' | 'search';
type ThemeKind = 'dark' | 'light';

const MODULE_OPTIONS: { id: ModuleKind; label: string }[] = [
  { id: 'panel', label: 'Side Panel' },
  { id: 'inline', label: 'Inline' },
  { id: 'popup', label: 'Popup' },
  { id: 'search', label: 'AI Search' },
];

const MUTATING_TOOLS = new Set<string>([TOOL_NAMES.createIncidentNote, TOOL_NAMES.triggerRollback]);

const siteKey = (import.meta.env.VITE_TENSORPASS_SITE_KEY as string | undefined)?.trim();

const aiClient = new AiConnect({
  ...(siteKey ? { siteKey } : {}),
});

function ConnectionPill({ mcpCalls, rollbacks }: { mcpCalls: number; rollbacks: number }) {
  const { state, client } = useAiConnect();
  const label = state.status === 'connected'
    ? `${state.providerName}${state.model ? ` · ${state.model}` : ''}`
    : 'No AI account connected';

  return (
    <div className="telemetry-strip">
      <div className="telemetry-item">
        <span className="telemetry-label">Inference engine</span>
        <strong>{label}</strong>
      </div>
      <div className="telemetry-item">
        <span className="telemetry-label">Site API spend</span>
        <strong className="spend-zero">$0.00 (Visitor-funded)</strong>
      </div>
      <div className="telemetry-item">
        <span className="telemetry-label">MCP calls</span>
        <strong>{mcpCalls}</strong>
      </div>
      <div className="telemetry-item">
        <span className="telemetry-label">Approved rollbacks</span>
        <strong>{rollbacks}</strong>
      </div>
      <div className="telemetry-action">
        {state.status === 'connected' ? (
          <button type="button" className="btn-ghost" onClick={() => client.disconnect()}>
            {state.account ? 'Sign out' : 'Disconnect'}
          </button>
        ) : (
          <ConnectButton />
        )}
      </div>
    </div>
  );
}

export function App() {
  const [moduleKind, setModuleKind] = useState<ModuleKind>('panel');
  const [theme, setTheme] = useState<ThemeKind>('dark');
  const [snapshot, setSnapshot] = useState<OpsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [mcpCalls, setMcpCalls] = useState(0);
  const moduleRef = useRef<AiModuleHandle>(null);
  const moduleSlotRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.documentElement.dataset.aicTheme = theme;
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const refreshState = useCallback(async () => {
    try {
      const response = await fetch('/api/state');
      if (response.ok) {
        setSnapshot((await response.json()) as OpsSnapshot);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  const handleReset = useCallback(async () => {
    const response = await fetch('/api/reset', { method: 'POST' });
    if (response.ok) {
      setSnapshot((await response.json()) as OpsSnapshot);
      setMcpCalls(0);
    }
  }, []);

  // Wraps McpToolSource('/api/mcp') so every call runs over Streamable HTTP MCP while keeping the
  // dashboard state and call counter live after visitor-approved writes.
  const tools = useMemo<ToolSource>(() => {
    const source = new McpToolSource('/api/mcp', 'incident-copilot');
    return {
      listTools: (options) => source.listTools(options),
      async callTool(name, args, options) {
        setMcpCalls((count) => count + 1);
        const result = await source.callTool(name, args, options);
        if (MUTATING_TOOLS.has(name)) {
          void refreshState();
        }
        return result;
      },
    };
  }, [refreshState]);

  const approvalDetails = useMemo(() => createApprovalDetails(snapshot), [snapshot]);

  const sharedModuleProps = {
    ref: moduleRef,
    system: SYSTEM_PROMPT,
    tools,
    guards: INCIDENT_GUARDS,
    approval: DEFAULT_APPROVAL,
    approvalDetails,
    renderToolResults: renderOpsToolResults,
    toolLabels: TOOL_LABELS,
    suggestions: SUGGESTIONS,
    title: 'Incident Copilot',
    intro: 'Inspect services, read incidents, or execute visitor-approved rollbacks on your own AI account.',
    placeholder: 'Ask about INC-402, search runbooks, or propose a rollback…',
    credit: true as const,
  };

  const handleInvestigate = useCallback((prompt: string) => {
    if (moduleKind === 'inline' || moduleKind === 'search') {
      moduleSlotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    moduleRef.current?.ask(prompt);
  }, [moduleKind]);

  return (
    <AiConnectProvider client={aiClient}>
      <div className="app-shell">
        <header className="top-bar">
          <div className="brand">
            <BrandMark className="brand-mark" />
            <div>
              <h1>Incident Copilot</h1>
              <span className="muted">Zero-backend-inference SRE desk · TensorPass AI Connect + MCP</span>
            </div>
          </div>

          <div className="controls">
            <div className="segmented" role="group" aria-label="AI Connect module">
              {MODULE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={moduleKind === opt.id ? 'active' : ''}
                  onClick={() => setModuleKind(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            >
              {theme === 'dark' ? 'Light theme' : 'Dark theme'}
            </button>
            {moduleKind === 'panel' ? (
              <AiChatPanel {...sharedModuleProps} launcherLabel="Ask Copilot" />
            ) : null}
          </div>
        </header>

        <main className="main-content">
          <ConnectionPill mcpCalls={mcpCalls} rollbacks={snapshot?.rollbackCount ?? 0} />

          {moduleKind === 'search' ? (
            <section ref={moduleSlotRef} className="panel-card module-slot">
              <AiSearch {...sharedModuleProps} />
            </section>
          ) : null}

          {moduleKind === 'inline' ? (
            <section ref={moduleSlotRef} className="panel-card module-slot">
              <AiChatInline {...sharedModuleProps} />
            </section>
          ) : null}

          <Dashboard
            snapshot={snapshot}
            loading={loading}
            onInvestigate={handleInvestigate}
            onReset={() => void handleReset()}
          />

          <footer className="page-footer">
            <span>Built with <code>@tensorpass/aiconnect</code> v0.1.30 + Streamable HTTP MCP</span>
            <nav className="footer-links" aria-label="Discovery and source links">
              <a href="/mcp/server-card" target="_blank" rel="noreferrer">MCP Server Card</a>
              <a href="/.well-known/ai-catalog.json" target="_blank" rel="noreferrer">AI Catalog</a>
              <a href="https://github.com/Bhaskar-786/aiconnect-incident-copilot" target="_blank" rel="noreferrer">
                GitHub Source
              </a>
            </nav>
          </footer>
        </main>

        {moduleKind === 'popup' ? (
          <AiChatPopup {...sharedModuleProps} launcherLabel="Incident Copilot" />
        ) : null}
      </div>
    </AiConnectProvider>
  );
}
