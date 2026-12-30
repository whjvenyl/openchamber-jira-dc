// Hidden background frame for the /jira slash command and session actions.
// It reads the extension's tracker through the host (`host.tracker`), so the
// credential stays in OpenChamber. Each invocation gets one action or resolve
// request and the frame is removed when the handler settles.

import {
  connectHost,
  type AttachIssueRequest,
  type GuestActionItem,
  type GuestTrackerItemSummary,
  type HostReadyContext,
  type ResolveRequest,
} from '@openchamber/sdk';

const host = connectHost();
let ready: HostReadyContext | null = null;
let settleReady: (context: HostReadyContext) => void = () => {};
const readyPromise = new Promise<HostReadyContext>((resolve) => {
  settleReady = resolve;
});

host.onReady((context) => {
  if (ready) return;
  ready = context;
  settleReady(context);
});

const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

const chipOf = (item: GuestTrackerItemSummary): AttachIssueRequest => ({
  providerId: item.provider,
  id: item.identifier,
  title: item.title,
  url: item.url,
  kind: 'issue',
});

const notConnected = () =>
  new Error('Jira Data Center is not connected. Connect an account in Settings → Integrations → Extension accounts.');

const resolveIssue = async (args: string): Promise<AttachIssueRequest> => {
  const query = args.trim();
  if (query === '') throw new Error('Usage: /jira PROJ-123 or /jira search words');
  if (ISSUE_KEY.test(query)) {
    const found = await host.tracker.get(query.toUpperCase());
    if (!found.connected) throw notConnected();
    if (found.item) return chipOf(found.item);
  }
  const listed = await host.tracker.list({
    query,
    state: 'open',
    people: 'any',
    priority: 'all',
  });
  if (!listed.connected) throw notConnected();
  const first = listed.items[0];
  if (!first) throw new Error(`No open Jira issue matches "${query}".`);
  return chipOf(first);
};

const runAction = async (item: GuestActionItem) => {
  await readyPromise;
  if (item.action === 'open-jira') {
    await host.openSurface('plugin:jira-datacenter');
    return;
  }
  throw new Error(`Unknown Jira action "${item.action}".`);
};

host.onAction(async (item) => {
  try {
    await runAction(item);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
});

host.onResolve(async (request: ResolveRequest): Promise<AttachIssueRequest | null> => {
  if (request.command !== 'jira') throw new Error(`Unknown Jira command "${request.command}".`);
  try {
    await readyPromise;
    return await resolveIssue(request.args);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
});
