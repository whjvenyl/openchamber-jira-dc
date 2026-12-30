// Shared issue <-> OpenChamber session link shape and keys. Used by both the
// rail panel and the Jira Board so a session started from either surface is
// visible on the other.

export const AGENT_LINK_PREFIX = 'jira-board-link:';

export type AgentSessionLink = {
  identifier: string;
  url: string;
  sessionId: string;
  projectId: string | null;
  directory: string | null;
  startedAt: number;
};

export const issueLinkKey = (issueUrl: string, identifier: string): string => {
  let host = '';
  try {
    host = new URL(issueUrl).host.toLowerCase().replace(/[^a-z0-9.-]/g, '');
  } catch {
    host = '';
  }
  const suffix = host === '' ? identifier : `${host}:${identifier}`;
  return `${AGENT_LINK_PREFIX}${suffix}`.slice(0, 120);
};

export const jiraProjectKeyOf = (identifier: string): string | null =>
  /^([A-Z][A-Z0-9_]+)-\d+$/i.exec(identifier.trim())?.[1]?.toUpperCase() ?? null;

export const agentProjectMemoryKey = (jiraProjectKey: string): string =>
  `jira-agent-project:${jiraProjectKey.slice(0, 64).toUpperCase()}`;

export const parseAgentSessionLink = (raw: unknown): AgentSessionLink | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.identifier !== 'string' || typeof value.url !== 'string' || typeof value.sessionId !== 'string') return null;
  return {
    identifier: value.identifier,
    url: value.url,
    sessionId: value.sessionId,
    projectId: typeof value.projectId === 'string' ? value.projectId : null,
    directory: typeof value.directory === 'string' ? value.directory : null,
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : Date.now(),
  };
};
