// Live SRE operations dashboard displaying service health, active incidents with one-click AI triage,
// and searchable runbooks backed by the MCP server state.

import type { OpsSnapshot } from '../../server/store.ts';

interface DashboardProps {
  snapshot: OpsSnapshot | null;
  loading: boolean;
  onInvestigate: (prompt: string) => void;
  onReset: () => void;
}

export function Dashboard({ snapshot, loading, onInvestigate, onReset }: DashboardProps) {
  if (loading || !snapshot) {
    return <section className="panel-card"><p className="muted">Loading live platform telemetry…</p></section>;
  }

  const activeIncidents = snapshot.incidents.filter((inc) => inc.status === 'investigating');

  return (
    <div className="ops-grid">
      <section className="panel-card">
        <div className="section-head section-head-left">
          <div>
            <h2>Production Services</h2>
            <p className="muted">Live telemetry exposed read-only via MCP; rollbacks require visitor approval.</p>
          </div>
          <button type="button" className="btn-ghost" onClick={onReset}>
            Reset scenario
          </button>
        </div>
        <div className="service-grid">
          {snapshot.services.map((svc) => (
            <article key={svc.id} className={`service-card status-${svc.status}`}>
              <div className="service-head">
                <div className="service-identity">
                  <h3>{svc.name}</h3>
                  <div className="service-meta">
                    <code>{svc.id}</code>
                    <span className="region-tag">{svc.region}</span>
                  </div>
                </div>
                <span className={`pill pill-${svc.status}`}>{svc.status}</span>
              </div>
              <dl className="metrics">
                <div>
                  <dt>Release</dt>
                  <dd>{svc.version}</dd>
                </div>
                <div>
                  <dt>p99</dt>
                  <dd>{svc.p99Ms} ms</dd>
                </div>
                <div>
                  <dt>Errors</dt>
                  <dd>{svc.errorRatePct}%</dd>
                </div>
              </dl>
              <div className="service-foot">
                <span className="muted">Owner: {svc.owner}</span>
                {svc.status !== 'healthy' ? (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => onInvestigate(`Investigate ${svc.id} and recommend whether to roll back from ${svc.version} to ${svc.previousVersion}.`)}
                  >
                    Triage with AI →
                  </button>
                ) : (
                  <span className="muted">Prev: {svc.previousVersion}</span>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel-card">
        <div className="section-head">
          <div>
            <h2>Active Incidents ({activeIncidents.length})</h2>
            <p className="muted">Click any incident to launch a grounded MCP investigation in your AI account.</p>
          </div>
        </div>
        <div className="incident-list">
          {snapshot.incidents.map((inc) => (
            <article key={inc.id} className="incident-card">
              <div className="service-head">
                <div className="incident-title-row">
                  <span className={`pill pill-${inc.status === 'mitigated' ? 'healthy' : 'incident'}`}>
                    {inc.severity}
                  </span>
                  <strong>{inc.id}</strong>
                  <span className="muted">{inc.startedAt}</span>
                </div>
                <span className={`pill pill-${inc.status === 'mitigated' ? 'healthy' : 'degraded'}`}>
                  {inc.status}
                </span>
              </div>
              <h3>{inc.title}</h3>
              <p className="muted">{inc.summary}</p>
              <code className="error-sig">{inc.errorSignature}</code>
              <div className="timeline">
                {inc.timeline.map((entry, idx) => (
                  <div key={`${inc.id}-${idx}`} className="timeline-item">
                    <span className="timeline-time">{entry.at}</span>
                    <span className="timeline-author">{entry.author}</span>
                    <span>{entry.note}</span>
                  </div>
                ))}
              </div>
              <div className="incident-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onInvestigate(`Read ${inc.id}, match its error signature against runbooks, and tell me the safest mitigation.`)}
                >
                  Investigate {inc.id}
                </button>
                {inc.status !== 'mitigated' ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => onInvestigate(`Check the runbook for ${inc.serviceId}. If rollback is safe, trigger a rollback for ${inc.serviceId} to mitigate ${inc.id}.`)}
                  >
                    Propose rollback
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel-card">
        <div className="section-head">
          <div>
            <h2>Operational Runbooks ({snapshot.runbooks.length})</h2>
            <p className="muted">Indexed by the MCP server&apos;s runbook search tool.</p>
          </div>
        </div>
        <div className="runbook-grid">
          {snapshot.runbooks.map((rb) => (
            <article key={rb.id} className="runbook-card">
              <div className="service-head">
                <strong>{rb.id}</strong>
                <span className={`pill ${rb.safeToRollback ? 'pill-healthy' : 'pill-degraded'}`}>
                  {rb.safeToRollback ? 'Rollback safe' : 'Manual only'}
                </span>
              </div>
              <h3>{rb.title}</h3>
              <ol className="runbook-steps">
                {rb.steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
