// Shared instructions, GuardPolicy, tool labels, and ApprovalSetting used by both the MCP server
// (server-side checkToolResult) and the React interface modules.

import type { ApprovalSetting, GuardPolicy } from '@tensorpass/aiconnect';
import { TOOL_NAMES } from './store.ts';

export const SYSTEM_PROMPT = [
  'You are the Incident & Runbook Copilot for a cloud platform status desk.',
  'Always inspect live service health, incident timelines, or runbooks using your tools before giving a diagnosis.',
  'Cite exact service IDs, release versions, commit hashes, and runbook IDs from tool results.',
  'Before calling a write action (posting an incident note or rolling back a release), explain the blast radius briefly; the visitor will see an approval card to confirm or decline.',
  'Keep answers concise, structured, and grounded strictly in tool output.',
].join(' ');

export const INCIDENT_GUARDS: GuardPolicy = {
  scope: 'production service health, active incidents, operational runbooks, triage notes, and service rollbacks',
  denyPatterns: Object.values(TOOL_NAMES),
};

export const TOOL_LABELS: Record<string, string> = {
  [TOOL_NAMES.listServices]: 'Checking service health',
  [TOOL_NAMES.getIncident]: 'Reading incident timeline',
  [TOOL_NAMES.searchRunbooks]: 'Searching operational runbooks',
  [TOOL_NAMES.createIncidentNote]: 'Post incident timeline note',
  [TOOL_NAMES.triggerRollback]: 'Roll back service release',
};

export const SUGGESTIONS = [
  'Which services are degraded or in an active incident right now?',
  'Investigate INC-402 on payments-api and check its runbook',
  'Roll back payments-api to v2.14.2 and explain the impact first',
  'Post a short triage note to INC-405 summarizing the batch size regression',
];

// Read-only tools run immediately; write & destructive tools always pause for explicit visitor approval.
export const DEFAULT_APPROVAL: ApprovalSetting = {
  mode: 'ask',
  rules: [
    { tool: TOOL_NAMES.triggerRollback, effect: 'ask' },
    { tool: TOOL_NAMES.createIncidentNote, effect: 'ask' },
  ],
};
