// Shared Start agent dialog for the rail panel and the Jira Board: asks which
// OpenChamber project to run in, lets the user adjust the worktree branch,
// starts a real session with issue context as the first prompt and stores the
// issue <-> session link used by both surfaces.

import type { GuestProject, HostClient, JsonValue } from '@openchamber/sdk';
import { mountButton } from '@openchamber/sdk/ui';

import {
  agentProjectMemoryKey,
  issueLinkKey,
  jiraProjectKeyOf,
  type AgentSessionLink,
} from '../../src/shared/agent-links.ts';
import { el } from '../ui/dom.ts';
import { mountGroupedSelect } from '../ui/select.ts';
import { focusableElements, pushOverlay } from '../ui/keyboard.ts';

export type AgentStartIssue = {
  identifier: string;
  title: string;
  url: string;
  providerId: string;
  branchHint: string;
  prompt: () => Promise<string> | string;
};

export type AgentStartControllerOptions = {
  host: Pick<HostClient, 'startSession' | 'storage' | 'toast' | 'writeClipboard'>;
  getProjects: () => readonly GuestProject[];
  getContextProjectId: () => string | null;
  getFallbackProjectId?: () => string | null;
  onStarted?: (result: { issue: AgentStartIssue; link: AgentSessionLink; projectId: string | null }) => void;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createAgentStartController = (options: AgentStartControllerOptions) => {
  const projectOptions = (projects: readonly GuestProject[]) => [
    { id: '__current__', label: 'Current workspace' },
    ...projects.map((project) => ({ id: project.id, label: project.name, hint: project.directory })),
  ];

  const open = async (issue: AgentStartIssue): Promise<void> => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const projects = options.getProjects();
    const jiraKey = jiraProjectKeyOf(issue.identifier);
    let remembered = '';
    if (jiraKey) {
      try {
        const stored = await options.host.storage.get(agentProjectMemoryKey(jiraKey));
        if (typeof stored === 'string') remembered = stored;
      } catch {
        remembered = '';
      }
    }
    const contextProject = options.getContextProjectId();
    const fallback = options.getFallbackProjectId?.() ?? null;
    const hasProject = (id: string | null): id is string => id !== null && projects.some((project) => project.id === id);
    let choice = hasProject(contextProject)
      ? contextProject
      : hasProject(remembered)
        ? remembered
        : hasProject(fallback)
          ? fallback
          : (projects[0]?.id ?? '__current__');
    let branch = issue.branchHint;
    let starting = false;

    const overlay = el('div', 'oc-create-overlay');
    const dialog = el('div', 'oc-create-dialog oc-agent-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Start agent');
    const header = el('div', 'oc-create-head');
    header.append(el('h2', 'oc-create-title', 'Start agent'));
    const body = el('div', 'oc-create-body');
    body.append(el('p', 'oc-agent-issue', `${issue.identifier} · ${issue.title}`));
    const projectField = el('label', 'oc-create-field');
    projectField.append(el('span', 'oc-create-field-label', 'Run the agent in project'));
    const projectWrap = el('div');
    projectField.append(projectWrap);
    body.append(projectField);
    mountGroupedSelect(projectWrap, {
      label: '',
      value: choice,
      options: projectOptions(projects),
      searchable: true,
      searchPlaceholder: 'Search OpenChamber projects',
      onChange: (id) => {
        if (id.startsWith('group:')) return;
        choice = id;
      },
    });
    const branchField = el('label', 'oc-create-field');
    branchField.append(el('span', 'oc-create-field-label', 'Worktree branch'));
    const branchInput = document.createElement('input');
    branchInput.className = 'oc-sdk-input';
    branchInput.value = branch;
    branchInput.placeholder = issue.branchHint;
    branchInput.addEventListener('input', () => { branch = branchInput.value; });
    branchField.append(branchInput);
    body.append(branchField, el('p', 'oc-agent-note', 'A new worktree branch is created and the issue context is sent as the first message.'));
    const errorLine = el('p', 'oc-inline-error oc-hidden');
    body.append(errorLine);

    let closed = false;
    let unregisterOverlay = (): void => {};
    const close = (): void => {
      if (closed) return;
      closed = true;
      unregisterOverlay();
      overlay.remove();
      if (opener && opener.isConnected) opener.focus();
    };
    let startHandle: ReturnType<typeof mountButton>;
    const start = async (): Promise<void> => {
      if (starting) return;
      starting = true;
      errorLine.classList.add('oc-hidden');
      startHandle.update({ loading: true, disabled: true });
      const branchName = branch.trim() || issue.branchHint;
      const projectId = choice === '__current__' ? '' : choice;
      try {
        const prompt = await issue.prompt();
        const started = await options.host.startSession({
          providerId: issue.providerId,
          id: issue.identifier,
          title: issue.title,
          url: issue.url,
          kind: 'issue',
          text: prompt,
          ...(projectId !== '' ? { projectId } : {}),
          worktree: { kind: 'new', name: branchName },
          navigation: 'open',
        });
        if (started.sessionId === null) {
          throw new Error(`Worktree ${started.directory} was created, but the session could not start (${started.failure}).`);
        }
        const link: AgentSessionLink = {
          identifier: issue.identifier,
          url: issue.url,
          sessionId: started.sessionId,
          projectId: projectId === '' ? null : projectId,
          directory: started.directory ?? null,
          startedAt: Date.now(),
        };
        const storageKey = issueLinkKey(issue.url, issue.identifier);
        await options.host.storage.set(storageKey, link as unknown as JsonValue).catch(() => {});
        if (jiraKey && projectId !== '') {
          await options.host.storage.set(agentProjectMemoryKey(jiraKey), projectId).catch(() => {});
        }
        close();
        const linkedFailed = started.linked === false;
        if (started.sent !== 'sent' || linkedFailed) {
          const reason = started.sent !== 'sent'
            ? `the issue context was not sent (${started.sent})`
            : 'the host did not save the issue link';
          await options.host.toast({ kind: 'info', message: `Started ${branchName}, but ${reason}.` });
        } else {
          await options.host.toast({ kind: 'success', message: `Started ${branchName}` });
        }
        options.onStarted?.({ issue, link, projectId: link.projectId });
      } catch (error) {
        starting = false;
        startHandle.update({ loading: false, disabled: false });
        errorLine.textContent = errorText(error);
        errorLine.classList.remove('oc-hidden');
      }
    };
    const actions = el('div', 'oc-create-actions');
    mountButton(actions, {
      label: 'Copy branch',
      variant: 'ghost',
      size: 'sm',
      onClick: () => {
        const branchName = branch.trim() || issue.branchHint;
        void options.host.writeClipboard(branchName)
          .then(() => options.host.toast({ kind: 'success', message: `Copied ${branchName}` }))
          .catch(() => options.host.toast({ kind: 'error', message: 'Could not copy branch name' }));
      },
    });
    mountButton(actions, {
      label: 'Cancel',
      variant: 'ghost',
      size: 'sm',
      onClick: close,
    });
    startHandle = mountButton(actions, {
      label: 'Start agent',
      size: 'sm',
      disabled: starting,
      onClick: () => void start(),
    });
    dialog.append(header, body, actions);
    overlay.append(dialog);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    document.body.append(overlay);
    unregisterOverlay = pushOverlay({
      id: 'start-agent',
      getFocusable: () => focusableElements(dialog),
      onEscape: close,
    });
    setTimeout(() => projectWrap.querySelector<HTMLButtonElement>('.oc-sdk-trigger')?.focus(), 0);
  };

  return { open };
};

export type AgentStartController = ReturnType<typeof createAgentStartController>;
