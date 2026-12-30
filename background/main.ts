// Hidden background frame for the /jira slash command and chat link actions.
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

const keysInText = (text: string): string[] => {
  const matches = text.match(/\b[A-Za-z][A-Za-z0-9_]*-\d+\b/g) ?? [];
  return [...new Set(matches.map((value) => value.toUpperCase()))].slice(0, 5);
};

const runAction = async (item: GuestActionItem) => {
  await readyPromise;
  if (item.action !== 'link-jira-issue' && item.action !== 'link-jira-issues-in-message') {
    throw new Error(`Unknown Jira action "${item.action}".`);
  }
  const text = 'text' in item && typeof item.text === 'string' ? item.text : '';
  const keys = keysInText(text);
  if (keys.length === 0) throw new Error('No Jira issue key found. Select an issue key like PROJ-123.');
  const attached: string[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const result = await host.tracker.get(key);
    if (!result.connected) throw notConnected();
    if (!result.item) {
      missing.push(key);
      continue;
    }
    await host.attach(chipOf(result.item));
    attached.push(result.item.identifier);
  }
  if (attached.length === 0) throw new Error(`No visible Jira issue found for ${missing.join(', ')}.`);
  const suffix = missing.length > 0 ? ` (${missing.length} not found)` : '';
  await host.toast({
    kind: missing.length > 0 ? 'info' : 'success',
    message: attached.length === 1 ? `Linked ${attached[0]}${suffix}` : `Linked ${attached.length} Jira issues${suffix}`,
  });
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
