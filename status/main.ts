// Compact Jira card for Work Status: the Jira issues linked to the current
// session (click opens the native issue detail) and how many open Jira issues
// are assigned to the signed-in account. Read-only; no duplicate board.

import {
  connectHost,
  type GuestSessionRecord,
  type GuestSessionsSnapshot,
  type GuestTrackerItem,
  type HostReadyContext,
  type SessionSnapshot,
} from '@openchamber/sdk';
import { applyHostReady } from '@openchamber/sdk/ui';

import { linkedJiraIssuesOf, projectIdForDirectory, type LinkedJiraIssue } from './logic.ts';

const host = connectHost();
const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('Missing #root');

const style = document.createElement('style');
style.textContent = `
  :root { color-scheme: light dark; }
  html, body { margin: 0; background: transparent; color: var(--oc-fg); font-family: var(--oc-font); font-size: var(--oc-font-size, 13px); line-height: 1.4; }
  .oc-status { display: flex; flex-direction: column; gap: 2px; padding: 6px 10px 8px; box-sizing: border-box; }
  .oc-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; border: 0; border-radius: 4px; padding: 2px 4px; margin: 0 -4px; background: none; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .oc-row:hover { background: var(--oc-hover); }
  .oc-key { flex: none; font-family: var(--oc-mono); color: var(--oc-primary-text); }
  .oc-title { min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-state { flex: none; font-size: 11px; color: var(--oc-muted); }
  .oc-muted { font-size: 12px; color: var(--oc-muted); }
  .oc-row.oc-muted-row { cursor: default; }
  .oc-row.oc-muted-row:hover { background: none; }
`;
document.head.append(style);

const panel = document.createElement('div');
panel.className = 'oc-status';
root.append(panel);

new ResizeObserver(() => {
  void host.setHeight(Math.ceil(root.getBoundingClientRect().height)).catch(() => {});
}).observe(root);

let connected = false;
let directory: string | null = null;
let session: SessionSnapshot | null = null;
let sessionsSnapshot: GuestSessionsSnapshot | null = null;
let projectsSnapshot: ReadonlyArray<{ id: string; directory: string }> = [];
let projectId: string | null = null;
let sessionRecord: GuestSessionRecord | null = null;
let unsubscribeSessions: (() => void) | null = null;
let linkedIssues: LinkedJiraIssue[] = [];
let linkedItems: Array<GuestTrackerItem | null> = [];
let lastLinksKey = '';
let assignedCount: string | null = null;
let linkGeneration = 0;

const row = (label: string, title: string, meta: string | null, onClick?: () => void): HTMLButtonElement => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = onClick ? 'oc-row' : 'oc-row oc-muted-row';
  const key = document.createElement('span');
  key.className = 'oc-key';
  key.textContent = label;
  button.append(key);
  const titleNode = document.createElement('span');
  titleNode.className = 'oc-title';
  titleNode.textContent = title;
  button.append(titleNode);
  if (meta) {
    const state = document.createElement('span');
    state.className = 'oc-state';
    state.textContent = meta;
    button.append(state);
  }
  if (onClick) button.addEventListener('click', onClick);
  else button.disabled = true;
  return button;
};

const render = () => {
  panel.replaceChildren();
  if (!connected) {
    const note = document.createElement('div');
    note.className = 'oc-muted';
    note.textContent = 'Jira Data Center is not connected.';
    panel.append(note);
    return;
  }
  if (linkedIssues.length > 0) {
    linkedIssues.slice(0, 3).forEach((link, index) => {
      const item = linkedItems[index] ?? null;
      panel.append(row(
        link.identifier,
        item?.title ?? link.title,
        item?.state?.name ?? null,
        () => void host.openUrl(item?.url ?? link.url),
      ));
    });
  } else {
    const note = document.createElement('div');
    note.className = 'oc-muted';
    note.textContent = 'No Jira issues linked to this session.';
    panel.append(note);
  }
  if (assignedCount !== null) {
    const note = document.createElement('div');
    note.className = 'oc-muted';
    note.textContent = `Assigned to you: ${assignedCount} open`;
    panel.append(note);
  }
};

const refreshAssigned = async () => {
  if (!connected) {
    assignedCount = null;
    render();
    return;
  }
  try {
    const answer = await host.tracker.list({ state: 'open', people: 'me', priority: 'all' });
    if (!answer.connected) {
      assignedCount = null;
    } else {
      assignedCount = `${answer.items.length}${answer.hasMore ? '+' : ''}`;
    }
  } catch {
    assignedCount = null;
  }
  render();
};

const refreshLinked = async () => {
  const links = linkedJiraIssuesOf(sessionRecord);
  const key = links.map((link) => `${link.identifier}|${link.url}`).join(',');
  if (key === lastLinksKey) return;
  lastLinksKey = key;
  linkedIssues = links;
  linkedItems = [];
  const generation = ++linkGeneration;
  render();
  if (links.length === 0 || !connected) return;
  const items = await Promise.all(links.slice(0, 3).map((link) =>
    host.tracker.get(link.identifier).then((answer) => (answer.connected ? answer.item : null)).catch(() => null)));
  if (generation !== linkGeneration) return;
  linkedItems = items;
  render();
};

const syncSessionRecord = () => {
  const record = session?.id && sessionsSnapshot
    ? sessionsSnapshot.sessions.find((candidate) => candidate.id === session?.id) ?? null
    : null;
  sessionRecord = record;
  void refreshLinked();
};

const applyProject = (id: string | null) => {
  if (id === projectId) return;
  projectId = id;
  if (unsubscribeSessions) {
    unsubscribeSessions();
    unsubscribeSessions = null;
  }
  sessionsSnapshot = null;
  sessionRecord = null;
  void refreshLinked();
  if (!id) return;
  const requested = id;
  void host.onSessions(requested, (snapshot) => {
    if (projectId !== requested) return;
    sessionsSnapshot = snapshot;
    syncSessionRecord();
  }).then((unsubscribe) => {
    if (projectId === requested) unsubscribeSessions = unsubscribe;
    else unsubscribe();
  }).catch(() => {});
};

const applyProjects = (projects: ReadonlyArray<{ id: string; directory: string }>) => {
  projectsSnapshot = projects;
  applyProject(projectIdForDirectory(projectsSnapshot, directory));
};

host.onReady((context: HostReadyContext) => {
  applyHostReady(context, document.documentElement);
  directory = context.directory;
  session = context.session;
  connected = context.connection.connected;
  if (connected) void refreshAssigned();
  void host.onProjects((snapshot) => {
    if (snapshot.state === 'ready' || snapshot.state === 'loading') applyProjects(snapshot.projects);
  }).catch(() => {});
  syncSessionRecord();
  render();
});

host.onDirectory((next) => {
  directory = next;
  applyProject(projectIdForDirectory(projectsSnapshot, directory));
});

host.onSession((next) => {
  session = next;
  syncSessionRecord();
});

host.onConnection((connection) => {
  connected = connection.connected;
  if (!connected) {
    assignedCount = null;
    linkedItems = [];
    render();
    return;
  }
  void refreshAssigned();
  void refreshLinked();
});
