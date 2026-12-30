import {
  TRACKER_PROVIDER_CONTAINERS_MAX,
  TRACKER_PROVIDER_ERROR_MESSAGE_MAX,
  TRACKER_PROVIDER_LIST_MAX,
  TRACKER_PROVIDER_LIVE_SUMMARIES_MAX,
  TrackerOutboundError,
  readTrackerProviderRequest,
  type SourceControlJsonObject,
  type SourceControlOutboundResponse,
  type TrackerOutbound,
  type TrackerProviderAccountData,
  type TrackerProviderComment,
  type TrackerProviderContainer,
  type TrackerProviderContainersData,
  type TrackerProviderDataByMethod,
  type TrackerProviderError,
  type TrackerProviderInputs,
  type TrackerProviderItem,
  type TrackerProviderItemData,
  type TrackerProviderItemSummary,
  type TrackerProviderListData,
  type TrackerProviderLiveSummariesData,
  type TrackerProviderMethod,
  type TrackerProviderPerson,
  type TrackerProviderRequest,
  type TrackerProviderResult,
  type TrackerProviderWorkflowState,
} from '@openchamber/sdk';

import {
  type Call,
  type JiraComment,
  type JiraIssue,
  type JiraPerson,
  type JiraProject,
  type JiraProjectStatuses,
  type JiraSearch,
  type JiraStatus,
  type JiraTransition,
  type JiraTransitions,
  CallError,
  createJiraClient,
  type JiraClient,
  jiraTextOf,
} from './jira-api.ts';
import {
  type JiraListFilters,
  buildJql,
  isRecord,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  textOf,
  truncate,
} from './jira.ts';

const ISSUE_FIELDS = 'summary,status,priority,labels,assignee,reporter,project,updated,created,description,parent,subtasks,issuetype';
const LIST_FIELDS = 'summary,status,priority,labels,assignee,project,updated';
const PAGE_SIZE = 50;
const COMMENT_MAX = 100;
const PRIORITY_CACHE_TTL_MS = 5 * 60 * 1_000;

const itemUrl = (instance: string, key: string): string => `${instance.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`;
const seg = encodeURIComponent;

const personOf = (person: JiraPerson | null | undefined): TrackerProviderPerson | null => {
  if (!isRecord(person)) return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress) ?? jiraTextOf(person.name);
  const avatars = isRecord(person.avatarUrls) ? person.avatarUrls : {};
  const avatar = textOf(avatars['48x48']) ?? textOf(avatars['24x24']);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: avatar === null ? null : truncate(avatar, 2_048),
  };
};

const stateOf = (status: JiraStatus | undefined): TrackerProviderItemSummary['state'] => {
  if (!isRecord(status)) return null;
  const id = textOf(status.id) ?? (typeof status.id === 'number' ? String(status.id) : null);
  const name = textOf(status.name);
  if (!name) return null;
  return {
    id,
    name: truncate(name, 256),
    category: mapStatusCategory(status.statusCategory),
  };
};

const containerOf = (project: JiraProject | null | undefined): TrackerProviderContainer | null => {
  if (!isRecord(project)) return null;
  const key = textOf(project.key);
  const id = key ?? textOf(project.id) ?? (typeof project.id === 'number' ? String(project.id) : null);
  const name = textOf(project.name);
  if (!id || !name) return null;
  return { id, key, name: truncate(name, 256), kind: 'project' };
};

const labelsOf = (labels: unknown): NonNullable<TrackerProviderItemSummary['labels']> => {
  if (!Array.isArray(labels)) return [];
  const seen = new Set<string>();
  const result: NonNullable<TrackerProviderItemSummary['labels']> = [];
  for (const value of labels) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    const name = truncate(value.trim(), 256);
    if (seen.has(name)) continue;
    seen.add(name);
    result.push({ id: truncate(value.trim(), 1_024), name, color: null });
    if (result.length >= 100) break;
  }
  return result;
};

const summaryOf = (instance: string, issue: JiraIssue, includeParent = false): TrackerProviderItemSummary | null => {
  if (!isRecord(issue)) return null;
  const key = textOf(issue.key) ?? (typeof issue.id === 'number' || typeof issue.id === 'string' ? String(issue.id) : null);
  if (!key) return null;
  const fields = isRecord(issue.fields) ? issue.fields : {};
  const labels = labelsOf(fields.labels);
  const parent = includeParent && isRecord(fields.parent) ? summaryOf(instance, fields.parent as JiraIssue, false) : null;
  const summary: TrackerProviderItemSummary = {
    id: truncate(key, 1_024),
    identifier: truncate(key, 128),
    title: truncate(textOf(fields.summary) ?? '(no summary)', 4_096),
    url: itemUrl(instance, key),
    state: stateOf(isRecord(fields.status) ? fields.status as JiraStatus : undefined),
    priority: isRecord(fields.priority) ? mapPriorityName(fields.priority.name) : 'none',
    assignee: personOf(isRecord(fields.assignee) ? fields.assignee as JiraPerson : null),
    container: containerOf(isRecord(fields.project) ? fields.project as JiraProject : null),
  };
  if (labels.length > 0) summary.labels = labels;
  const updatedAt = textOf(fields.updated);
  if (updatedAt) summary.updatedAt = updatedAt;
  if (parent) summary.parent = parent;
  return summary;
};

const commentOf = (comment: JiraComment): TrackerProviderComment | null => {
  if (!isRecord(comment)) return null;
  const id = comment.id === undefined || comment.id === null ? null : String(comment.id);
  if (!id) return null;
  const body = textOf(comment.body) ?? '';
  return {
    id: truncate(id, 1_024),
    body: truncate(body, 65_536),
    createdAt: textOf(comment.created),
    author: personOf(isRecord(comment.author) ? comment.author as JiraPerson : null),
  };
};

const priorityNamesOf = (payload: unknown): string[] => {
  const values = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.values)
      ? payload.values
      : [];
  return values.flatMap((value) => (isRecord(value) && typeof value.name === 'string' && value.name.trim() !== '' ? [value.name] : []));
};

const projectsOf = (payload: unknown): JiraProject[] => {
  const values = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.values)
      ? payload.values
      : null;
  if (!values) throw new CallError('Jira answered an invalid project list.', 502, { code: 'JIRA_MALFORMED' });
  return values.filter(isRecord) as JiraProject[];
};

const issueListOf = (payload: unknown): JiraIssue[] => {
  if (!isRecord(payload) || !Array.isArray(payload.issues)) {
    throw new CallError('Jira answered an invalid search result.', 502, { code: 'JIRA_MALFORMED' });
  }
  return payload.issues.filter(isRecord) as JiraIssue[];
};

type Handlers = {
  [M in TrackerProviderMethod]: (call: Call, input: TrackerProviderInputs[M]) => Promise<TrackerProviderDataByMethod[M]>;
};

const createHandlers = (client: JiraClient): Handlers => {
  const priorityCache = new Map<string, { names: string[]; expiresAt: number }>();

  const priorityNames = async (call: Call): Promise<string[]> => {
    const cached = priorityCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now()) return cached.names;
    const names = priorityNamesOf(await client.request<unknown>(call, 'GET', '/rest/api/2/priority'));
    priorityCache.set(call.instance, { names, expiresAt: Date.now() + PRIORITY_CACHE_TTL_MS });
    return names;
  };

  const hasBrowseableProject = async (call: Call): Promise<boolean> => {
    try {
      const page = await client.request<unknown>(call, 'GET', '/rest/api/2/project/search', { query: { maxResults: '1' } });
      const values = isRecord(page) && Array.isArray(page.values) ? page.values : null;
      if (values) return values.length > 0;
    } catch (error) {
      if (!(error instanceof CallError) || error.status !== 404) throw error;
    }
    const projects = projectsOf(await client.request<unknown>(call, 'GET', '/rest/api/2/project'));
    return projects.length > 0;
  };

  const loadItem = async (call: Call, key: string, withComments: boolean): Promise<TrackerProviderItem | null> => {
    const issue = await client.orNull(client.request<JiraIssue>(call, 'GET', `/rest/api/2/issue/${seg(key)}`, {
      query: { fields: ISSUE_FIELDS },
    }));
    if (!issue || !isRecord(issue)) return null;
    const summary = summaryOf(call.instance, issue, true);
    if (!summary) return null;
    const fields = isRecord(issue.fields) ? issue.fields : {};
    const item: TrackerProviderItem = {
      ...summary,
      description: textOf(fields.description) ?? null,
    };

    const children: TrackerProviderItemSummary[] = [];
    const seen = new Set<string>();
    for (const child of Array.isArray(fields.subtasks) ? fields.subtasks.filter(isRecord) as JiraIssue[] : []) {
      const mapped = summaryOf(call.instance, child, false);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      children.push(mapped);
    }
    const shown = children.slice(0, 100);
    if (shown.length > 0) item.children = shown;
    if (children.length > shown.length) item.childrenMore = true;
    if (shown.length > 0) {
      item.progress = {
        total: shown.length,
        done: shown.filter((child) => child.state?.category === 'done').length,
        more: children.length > shown.length,
      };
    }

    if (withComments) {
      const answer = await client.orNull(client.request<unknown>(call, 'GET', `/rest/api/2/issue/${seg(key)}/comment`, {
        query: { maxResults: String(COMMENT_MAX), orderBy: '-created' },
      }));
      const rawComments = isRecord(answer) && Array.isArray(answer.comments) ? answer.comments : [];
      const comments = rawComments
        .filter(isRecord)
        .map((comment) => commentOf(comment as JiraComment))
        .filter((comment): comment is TrackerProviderComment => comment !== null)
        .reverse();
      if (comments.length > 0) item.comments = comments;
    }
    return item;
  };

  return {
    'auth.probe': async (call): Promise<TrackerProviderDataByMethod['auth.probe']> => {
      let response: SourceControlOutboundResponse;
      try {
        response = await client.raw(call, { method: 'GET', path: '/rest/api/2/serverInfo', headers: { accept: 'application/json' } });
      } catch (error) {
        return {
          supported: false,
          message: `${call.instance} could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`,
        };
      }
      if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
        return { supported: true, message: 'Jira is reachable; connect the account.' };
      }
      if (response.status !== 200) {
        return { supported: false, message: `${call.instance} answered ${response.status} to /rest/api/2/serverInfo.` };
      }
      let info: unknown;
      try {
        info = JSON.parse(response.body);
      } catch {
        return { supported: false, message: `${call.instance} answered something other than JSON from /rest/api/2/serverInfo.` };
      }
      if (!isRecord(info)) return { supported: false, message: `${call.instance} is not a Jira server.` };
      const deploymentType = textOf(info.deploymentType);
      if (deploymentType && deploymentType.toLowerCase() === 'cloud') {
        return { supported: false, message: 'This is a Jira Cloud site; connect a Jira Data Center or Server URL instead.' };
      }
      const version = textOf(info.version);
      return { supported: true, ...(version ? { version } : {}) };
    },

    'auth.verify': async (call): Promise<TrackerProviderAccountData> => {
      const info = await client.request<unknown>(call, 'GET', '/rest/api/2/serverInfo');
      if (isRecord(info) && typeof info.deploymentType === 'string' && info.deploymentType.toLowerCase() === 'cloud') {
        throw new CallError('Only Jira Data Center and Server are supported; this is a Jira Cloud site.', 400, { code: 'UNSUPPORTED_SITE' });
      }
      const me = await client.request<JiraPerson>(call, 'GET', '/rest/api/2/myself');
      if (!isRecord(me)) throw new CallError('Jira answered an invalid user record.', 502, { code: 'JIRA_MALFORMED' });
      const id = textOf(me.key) ?? textOf(me.accountId) ?? textOf(me.name);
      if (!id) throw new CallError('Jira answered no account id for this credential.', 502, { code: 'JIRA_MALFORMED' });
      if (!(await hasBrowseableProject(call))) {
        throw new CallError(
          'This Jira account cannot browse any project. Add it to a project, then connect again.',
          403,
          { code: 'NO_PROJECT_ACCESS' },
        );
      }
      const login = textOf(me.name) ?? textOf(me.emailAddress) ?? textOf(me.displayName) ?? id;
      const account: TrackerProviderAccountData['account'] = { id, login };
      const name = textOf(me.displayName);
      if (name) account.name = truncate(name, 256);
      const avatars = isRecord(me.avatarUrls) ? me.avatarUrls : {};
      const avatarUrl = textOf(avatars['48x48']) ?? textOf(avatars['24x24']);
      if (avatarUrl) account.avatarUrl = truncate(avatarUrl, 2_048);
      return { account };
    },

    // Only sent when a tracker declares auth.login; this extension uses an
    // account connected on the Settings card.
    'auth.status': async (): Promise<TrackerProviderDataByMethod['auth.status']> => ({ account: null }),

    'items.list': async (call, input): Promise<TrackerProviderListData> => {
      const state = typeof input.state === 'string' ? input.state : 'open';
      const people: JiraListFilters['people'] = input.people === 'me' || input.people === 'created' ? input.people : 'any';
      const priority = typeof input.priority === 'string' ? input.priority as JiraListFilters['priority'] : 'all';
      let containerId: string | null = null;
      if (input.containerId !== null && input.containerId !== undefined) {
        containerId = normalizeProjectKey(input.containerId);
        if (!containerId) throw new CallError(`"${String(input.containerId)}" is not a Jira project key.`, 400, { code: 'INVALID' });
      }
      if (input.savedFilter !== undefined && input.savedFilter !== null) {
        throw new CallError('Jira saved filters are not supported by this extension.', 400, { code: 'INVALID' });
      }
      let startAt = 0;
      const rawCursor = typeof input.cursor === 'string' ? input.cursor.trim() : '';
      if (rawCursor !== '') {
        if (!/^\d+$/.test(rawCursor)) throw new CallError('Invalid pagination cursor.', 400, { code: 'INVALID' });
        startAt = Number(rawCursor);
        if (!Number.isSafeInteger(startAt) || startAt < 0) throw new CallError('Invalid pagination cursor.', 400, { code: 'INVALID' });
      }
      const needsPriorities = priority !== 'all' && priority !== 'none';
      const names = needsPriorities ? await priorityNames(call) : [];
      const filters: JiraListFilters = {
        state,
        people,
        priority,
        containerId,
        ...(typeof input.query === 'string' && input.query.trim() !== '' ? { query: input.query } : {}),
      };
      let jql: string;
      try {
        const built = buildJql(filters, names);
        if (built.matchesNothing) return { items: [], cursor: null, hasMore: false };
        jql = built.jql;
      } catch (error) {
        throw new CallError(error instanceof Error ? error.message : 'Invalid Jira filter.', 400, { code: 'INVALID' });
      }
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/search', {
        query: {
          jql,
          startAt: String(startAt),
          maxResults: String(Math.min(PAGE_SIZE, TRACKER_PROVIDER_LIST_MAX)),
          fields: LIST_FIELDS,
        },
      });
      const issues = issueListOf(answer);
      const items = issues.flatMap((issue) => {
        const summary = summaryOf(call.instance, issue, false);
        return summary ? [summary] : [];
      });
      const record = answer as JiraSearch;
      const total = typeof record.total === 'number' && Number.isFinite(record.total) && record.total >= 0
        ? record.total
        : startAt + issues.length;
      const next = startAt + issues.length;
      const hasMore = issues.length > 0 && next < total;
      return { items, cursor: hasMore ? String(next) : null, hasMore };
    },

    'items.get': async (call, input): Promise<TrackerProviderItemData> => {
      const key = normalizeIssueKey(input.id);
      if (!key) return { item: null };
      return { item: await loadItem(call, key, true) };
    },

    'items.updateState': async (call, input): Promise<TrackerProviderItemData> => {
      const key = normalizeIssueKey(input.id);
      const stateId = typeof input.stateId === 'string' ? input.stateId.trim() : '';
      if (!key || !stateId) throw new CallError('A valid issue key and state are required.', 400, { code: 'INVALID' });
      const current = await client.orNull(client.request<JiraIssue>(call, 'GET', `/rest/api/2/issue/${seg(key)}`, {
        query: { fields: 'status' },
      }));
      if (!current || !isRecord(current)) return { item: null };
      const fields = isRecord(current.fields) ? current.fields : {};
      const currentId = isRecord(fields.status) ? textOf((fields.status as JiraStatus).id) : null;
      if (currentId === stateId) return { item: await loadItem(call, key, true) };

      const transitions = await client.orNull(client.request<JiraTransitions>(call, 'GET', `/rest/api/2/issue/${seg(key)}/transitions`));
      const options = transitions && Array.isArray(transitions.transitions) ? transitions.transitions.filter(isRecord) as JiraTransition[] : [];
      const transition = options.find((entry) => isRecord(entry.to) && textOf(entry.to.id) === stateId);
      if (!transition || transition.id === undefined || transition.id === null) {
        throw new CallError('No workflow transition from the current status to that state.', 409, { code: 'TRANSITION_NOT_FOUND' });
      }
      await client.request<unknown>(call, 'POST', `/rest/api/2/issue/${seg(key)}/transitions`, {
        body: { transition: { id: String(transition.id) } },
      });
      return { item: await loadItem(call, key, true) };
    },

    'items.liveSummaries': async (call, input): Promise<TrackerProviderLiveSummariesData> => {
      const keys = Array.isArray(input.identifiers)
        ? [...new Set(input.identifiers.filter((value): value is string => typeof value === 'string').map(normalizeIssueKey).filter((value): value is string => value !== null))]
          .slice(0, TRACKER_PROVIDER_LIVE_SUMMARIES_MAX)
        : [];
      if (keys.length === 0) return { items: [] };
      const jql = `key in (${keys.map((key) => `"${key}"`).join(', ')})`;
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/search', {
        query: { jql, maxResults: String(keys.length), fields: 'summary,status' },
      });
      const byKey = new Map<string, JiraIssue>();
      for (const issue of issueListOf(answer)) {
        const key = normalizeIssueKey(issue.key);
        if (key) byKey.set(key, issue);
      }
      const items = keys.flatMap((key) => {
        const issue = byKey.get(key);
        if (!issue) return [];
        const fields = isRecord(issue.fields) ? issue.fields : {};
        const title = textOf(fields.summary) ?? '(no summary)';
        const status = isRecord(fields.status) ? fields.status as JiraStatus : undefined;
        const name = textOf(status?.name);
        if (!name) return [];
        const category = mapStatusCategory(status?.statusCategory) ?? 'todo';
        return [{ identifier: key, title: truncate(title, 4_096), state: { name: truncate(name, 256), category } }];
      });
      return { items };
    },

    'states.list': async (call, input): Promise<TrackerProviderDataByMethod['states.list']> => {
      const rawContainer = typeof input.containerId === 'string' ? input.containerId.trim() : '';
      let statuses: JiraStatus[] = [];
      if (rawContainer !== '') {
        const projectKey = normalizeProjectKey(rawContainer);
        if (!projectKey) throw new CallError(`"${rawContainer}" is not a Jira project key.`, 400, { code: 'INVALID' });
        const groups = await client.request<unknown>(call, 'GET', `/rest/api/2/project/${seg(projectKey)}/statuses`);
        if (!Array.isArray(groups)) throw new CallError('Jira answered invalid project statuses.', 502, { code: 'JIRA_MALFORMED' });
        for (const group of groups.filter(isRecord) as JiraProjectStatuses) {
          if (Array.isArray(group.statuses)) statuses.push(...group.statuses.filter(isRecord) as JiraStatus[]);
        }
      } else {
        const list = await client.request<unknown>(call, 'GET', '/rest/api/2/status');
        if (!Array.isArray(list)) throw new CallError('Jira answered an invalid status list.', 502, { code: 'JIRA_MALFORMED' });
        statuses = list.filter(isRecord) as JiraStatus[];
      }
      const seen = new Set<string>();
      const states: TrackerProviderWorkflowState[] = [];
      for (const status of statuses) {
        const id = textOf(status.id) ?? (typeof status.id === 'number' ? String(status.id) : null);
        const name = textOf(status.name);
        if (!id || !name || seen.has(id)) continue;
        seen.add(id);
        states.push({
          id: truncate(id, 1_024),
          name: truncate(name, 256),
          category: mapStatusCategory(status.statusCategory),
          position: states.length,
        });
      }
      return { states };
    },

    'containers.list': async (call): Promise<TrackerProviderContainersData> => {
      const projects = projectsOf(await client.request<unknown>(call, 'GET', '/rest/api/2/project'));
      const containers: TrackerProviderContainer[] = [];
      const seen = new Set<string>();
      for (const project of projects) {
        const container = containerOf(project);
        if (!container || seen.has(container.id)) continue;
        seen.add(container.id);
        containers.push(container);
      }
      containers.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
      return { containers: containers.slice(0, TRACKER_PROVIDER_CONTAINERS_MAX) };
    },

    'filters.list': async (): Promise<TrackerProviderDataByMethod['filters.list']> => ({ filters: [] }),

    'comments.create': async (call, input): Promise<TrackerProviderDataByMethod['comments.create']> => {
      const key = normalizeIssueKey(input.identifier);
      const body = typeof input.body === 'string' ? input.body.trim() : '';
      if (!key || body === '') throw new CallError('A valid issue key and comment body are required.', 400, { code: 'INVALID' });
      const comment = await client.orNull(client.request<unknown>(call, 'POST', `/rest/api/2/issue/${seg(key)}/comment`, {
        body: { body },
      }));
      if (!comment) return { comment: null };
      if (!isRecord(comment)) throw new CallError('Jira answered an invalid comment record.', 502, { code: 'JIRA_MALFORMED' });
      const id = comment.id === undefined || comment.id === null ? '' : String(comment.id);
      if (!id) throw new CallError('Jira created the comment but answered no id.', 502, { code: 'JIRA_MALFORMED' });
      return { comment: { id: truncate(id, 1_024) } };
    },
  };
};

const failureOf = (error: unknown): TrackerProviderError => {
  const failure: TrackerProviderError = {
    message: truncate(error instanceof Error ? error.message : String(error), TRACKER_PROVIDER_ERROR_MESSAGE_MAX) || 'Unexpected failure',
  };
  if (error instanceof TrackerOutboundError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (/^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  } else if (error instanceof CallError) {
    if (error.status >= 400 && error.status <= 599) failure.status = error.status;
    if (error.code && /^[A-Z_]{1,64}$/.test(error.code)) failure.code = error.code;
  }
  return failure;
};

export type JiraTrackerProvider = {
  answer: (request: TrackerProviderRequest) => Promise<TrackerProviderResult>;
  handle: (body: string) => Promise<TrackerProviderResult | null>;
};

export const createJiraTrackerProvider = (options: { outbound: TrackerOutbound }): JiraTrackerProvider => {
  const client = createJiraClient(options.outbound);
  const handlers = createHandlers(client);

  const answer = async (request: TrackerProviderRequest): Promise<TrackerProviderResult> => {
    const call: Call = {
      instance: request.session.instance ?? '',
      handle: request.session.handle,
      account: request.session.account ?? null,
    };
    try {
      const handler = handlers[request.method as TrackerProviderMethod] as (value: Call, input: unknown) => Promise<SourceControlJsonObject>;
      const data = await handler(call, request.input);
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: failureOf(error) };
    }
  };

  return {
    answer,
    handle: async (body) => {
      const request = readTrackerProviderRequest(body);
      return request ? answer(request) : null;
    },
  };
};

