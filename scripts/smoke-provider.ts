// Read-only smoke test of the Jira Data Center tracker provider against a real
// server. It never prints the token and never writes.
//
//   JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 \
//     bun run smoke:provider

import type { SourceControlOutboundResponse, TrackerOutbound, TrackerProviderRequest, TrackerProviderResult } from '@openchamber/sdk';

import { requestHttp } from '../service/http.ts';
import { createJiraTrackerProvider } from '../service/provider.ts';

const server = (process.env.JIRA_SERVER ?? '').trim().replace(/\/+$/, '');
const token = (process.env.JIRA_PAT ?? '').trim();
const issueKey = (process.env.JIRA_ISSUE ?? 'PROJ-1').trim();
if (!server || !token) {
  console.error('Set JIRA_SERVER and JIRA_PAT.');
  process.exit(2);
}

const outbound: TrackerOutbound = {
  request: async (_handle, request): Promise<SourceControlOutboundResponse> => {
    const url = new URL(`${server}${request.path}`);
    for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
    try {
      const answer = await requestHttp(url, {
        method: request.method,
        headers: { ...(request.headers ?? {}), authorization: `Bearer ${token}` },
        ...(request.body !== undefined ? { body: request.body } : {}),
        maxBytes: 8_000_000,
      });
      return {
        status: answer.status,
        headers: { 'content-type': String(answer.headers['content-type'] ?? 'application/json') },
        body: answer.body.toString('utf8'),
      };
    } catch (error) {
      return {
        status: 502,
        headers: {},
        body: JSON.stringify({ errorMessages: [error instanceof Error ? error.message : String(error)] }),
      };
    }
  },
};

const provider = createJiraTrackerProvider({ outbound, avatarFetch: async () => null });
const session = { instance: server, handle: 'smoke', account: null };

const call = async (method: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
  const result: TrackerProviderResult | null = await provider.handle(JSON.stringify({
    v: 1,
    requestId: 'smoke',
    provider: 'ext-jira-datacenter',
    method,
    session,
    input,
  } as unknown as TrackerProviderRequest));
  if (!result?.ok) throw new Error(`${method}: ${JSON.stringify(result?.error ?? 'no answer')}`);
  return result.data as Record<string, unknown>;
};

const main = async () => {
  const probe = await call('auth.probe');
  console.log('probe:', probe.supported ? `supported ${String(probe.version ?? '')}`.trim() : String(probe.message ?? 'unsupported'));
  const verified = await call('auth.verify');
  console.log('account:', Boolean(verified.account), 'verified');
  const containers = await call('containers.list');
  const containerList = Array.isArray(containers.containers) ? containers.containers as Array<{ kind?: string }> : [];
  const counts = containerList.reduce<Record<string, number>>((result, entry) => {
    const kind = entry.kind ?? 'project';
    result[kind] = (result[kind] ?? 0) + 1;
    return result;
  }, {});
  console.log('containers:', counts);
  const issues = await call('items.list', { state: 'open', people: 'any', priority: 'all', containerId: null });
  console.log('open issues on first page:', Array.isArray(issues.items) ? issues.items.length : 0);
  const detail = await call('items.get', { id: issueKey });
  console.log('issue detail:', detail.item ? 'ok' : 'not visible');
  if (detail.item) {
    const item = detail.item as { fields?: unknown[]; comments?: unknown[]; attachment?: unknown };
    console.log('fields:', Array.isArray(item.fields) ? item.fields.length : 0, 'comments:', Array.isArray(item.comments) ? item.comments.length : 0);
  }
};

await main();
