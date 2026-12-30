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
import { EDIT_ROUTES } from '../src/shared/edit-contract.ts';
import { branchHintFor, createIssueSummary, detectKeys, summarizeForChat } from './helpers.ts';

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

const actionText = (item: GuestActionItem): string =>
  'text' in item && typeof item.text === 'string' ? item.text : '';

const serviceCall = async <T,>(path: string, payload: unknown): Promise<T> => {
  const response = await host.serviceRequest({ method: 'POST', path, body: JSON.stringify(payload) });
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(response.body) as unknown;
  } catch {
    throw new Error('The Jira service answered something invalid.');
  }
  if (response.status >= 200 && response.status < 300 && parsed && typeof parsed === 'object' && 'ok' in parsed && (parsed as { ok: unknown }).ok === true) {
    return (parsed as unknown as { data: T }).data;
  }
  const message = parsed && typeof parsed === 'object' && 'error' in parsed
    ? (parsed as { error?: { message?: unknown } }).error?.message
    : null;
  throw new Error(typeof message === 'string' && message !== '' ? message : `Jira edit failed (HTTP ${response.status}).`);
};

const runAction = async (item: GuestActionItem) => {
  const context = await readyPromise;
  const text = actionText(item);
  if (item.action === 'create-jira-issue') {
    const summary = createIssueSummary(actionText(item));
    if (summary === '') throw new Error('Select text to use as the Jira issue summary.');
    const listed = await host.tracker.list({ state: 'all', people: 'any', priority: 'all' });
    if (!listed.connected) throw notConnected();
    const anchor = listed.items[0];
    if (!anchor) {
      throw new Error('No visible Jira issue identifies the Jira server. Open the Jira panel and use New to create this issue.');
    }
    const meta = await serviceCall<{ projectKey: string | null; issueTypeId: string | null }>(EDIT_ROUTES.createMeta, {
      issueUrl: anchor.url,
      project: anchor.container?.key && /^[A-Z][A-Z0-9_]+$/.test(anchor.container.key) ? anchor.container.key : undefined,
    });
    if (!meta.projectKey || !meta.issueTypeId) throw new Error('Jira did not return a project and issue type for creating issues.');
    const created = await serviceCall<{ identifier: string; key: string; url: string }>(EDIT_ROUTES.create, {
      issueUrl: anchor.url,
      project: meta.projectKey,
      issueType: meta.issueTypeId,
      fields: { summary },
    });
    await host.toast({ kind: 'success', message: `Created ${created.identifier}` });
    try {
      await host.attach({
        providerId: anchor.provider,
        id: created.identifier,
        title: summary,
        url: created.url,
        kind: 'issue',
      });
    } catch {
      // The issue exists even if attaching its chip is refused.
    }
    return;
  }
  if (item.action === 'link-jira-issue' || item.action === 'link-jira-issues-in-message') {
    const keys = detectKeys(text).slice(0, 5);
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
    return;
  }
  if (item.action === 'copy-jira-branch' || item.action === 'summarize-jira-issue' || item.action === 'start-session-from-jira') {
    const keys = detectKeys(text);
    if (keys.length === 0) throw new Error('No Jira issue key found. Select an issue key like PROJ-123.');
    const key = keys[0];
    if (!key) throw new Error('No Jira issue key found.');
    const result = await host.tracker.get(key);
    if (!result.connected) throw notConnected();
    if (!result.item) throw new Error(`Jira issue ${key} was not found or is not visible.`);
    if (item.action === 'copy-jira-branch') {
      const hint = branchHintFor(result.item);
      await host.writeClipboard(hint);
      await host.toast({ kind: 'success', message: `Copied ${hint}` });
      return;
    }
    if (item.action === 'start-session-from-jira') {
      if (!context.directory) throw new Error('Open a project before starting a session from a Jira issue.');
      const hint = branchHintFor(result.item);
      const started = await host.startSession({
        ...chipOf(result.item),
        worktree: { kind: 'new', name: hint },
        navigation: 'open',
      });
      if (started.sessionId === null) {
        throw new Error(`Worktree ${started.directory} was created, but the session could not start (${started.failure}).`);
      }
      await host.toast({
        kind: started.linked === false ? 'info' : 'success',
        message: started.linked === false ? `Started ${hint}, but the issue link was not saved` : `Started ${hint}`,
      });
      return;
    }
    const summary = summarizeForChat(result.item);
    await host.compose({ text: summary, mode: 'append' });
    await host.toast({ kind: 'success', message: `Added ${result.item.identifier} to the composer` });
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
