import {
  TRACKER_PROVIDER_CONTAINERS_MAX,
  TRACKER_PROVIDER_ERROR_MESSAGE_MAX,
  TRACKER_PROVIDER_HEALTH_REASON_MAX,
  TRACKER_PROVIDER_LIST_MAX,
  TRACKER_PROVIDER_LIVE_SUMMARIES_MAX,
  TRACKER_PROVIDER_RESPONSE_MAX,
  TrackerOutboundError,
  isTrackerProviderWriteMethod,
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
  escapeJqlString,
  isRecord,
  mapPriorityName,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  parseProjectKeyList,
  queryMentionsPriority,
  textOf,
  truncate,
} from './jira.ts';
import {
  EMPTY_SITE_FIELDS,
  type SiteFieldIds,
  explainFieldErrors,
  isCustomFieldId,
  itemRowsOf,
  jiraFieldNames,
  jiraFieldSearchName,
  parseSiteFieldIds,
  rowFieldsFor,
} from './fields.ts';
import { markdownToWiki, wikiToMarkdown, type WikiToMarkdownOptions } from './wiki.ts';
import {
  avatarDataUrl,
  fetchAvatarBytes,
  initialsAvatarDataUrl,
  smallAvatarUrl,
  type AvatarFetcher,
} from './avatar.ts';
import {
  boardContainerOf,
  boardIdOf,
  createJiraAgile,
  isBoardContainer,
  isSprintContainer,
  sprintContainerOf,
  sprintIdOf,
} from './agile.ts';

const ISSUE_FIELDS = 'summary,status,priority,labels,assignee,reporter,project,updated,created,description,parent,subtasks,issuetype,attachment';
const LIST_FIELDS = 'summary,status,priority,labels,assignee,reporter,issuetype,project,created,updated';
const PAGE_SIZE = 50;
const COMMENT_MAX = 100;
const PRIORITY_CACHE_TTL_MS = 5 * 60 * 1_000;

const RESPONSE_SAFE_BYTES = TRACKER_PROVIDER_RESPONSE_MAX - 150_000;
const serializedBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

const clipToBytes = (value: string, maxBytes: number): string => {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(value.slice(0, middle), 'utf8') <= maxBytes) low = middle;
    else high = middle - 1;
  }
  return value.slice(0, low);
};

const fitItemBase = (item: TrackerProviderItem): void => {
  if (serializedBytes(item) <= RESPONSE_SAFE_BYTES) return;
  if (item.children) {
    while (item.children.length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      const nextLength = Math.max(0, Math.floor(item.children.length / 2));
      item.children = item.children.slice(0, nextLength === item.children.length ? nextLength - 1 : nextLength);
      item.childrenMore = true;
    }
    if (item.children.length === 0) {
      delete item.children;
      delete item.progress;
    } else {
      item.progress = {
        total: item.children.length,
        done: item.children.filter((child) => child.state?.category === 'done').length,
        more: true,
      };
    }
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES && item.description) {
    const original = item.description;
    let length = Math.floor(original.length / 2);
    while (length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      item.description = `${original.slice(0, length)}… (truncated)`;
      length = Math.floor(length / 2);
    }
    if (serializedBytes(item) > RESPONSE_SAFE_BYTES) item.description = null;
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES) {
    delete item.parent;
    delete item.fields;
    delete item.labels;
  }
};

const itemUrl = (instance: string, key: string): string => `${instance.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`;
const seg = encodeURIComponent;

const absoluteJiraUrl = (instance: string, raw: string | null): string | null => {
  if (raw === null) return null;
  try {
    const base = instance.trim() === '' ? null : new URL(instance.endsWith('/') ? instance : `${instance}/`);
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href.length <= 2_048 ? url.href : null;
  } catch {
    return null;
  }
};

const avatarUrlOf = (instance: string, person: Record<string, unknown>): string | null => {
  const avatars = isRecord(person.avatarUrls) ? person.avatarUrls : {};
  const raw = textOf(avatars['48x48']) ?? textOf(avatars['32x32']) ?? textOf(avatars['24x24']) ?? textOf(avatars['16x16']);
  // Jira answers relative /secure/useravatar paths. Resolve them against the
  // Jira origin so the host does not request them from its own origin.
  return absoluteJiraUrl(instance, raw);
};

const personOf = (person: JiraPerson | null | undefined): TrackerProviderPerson | null => {
  if (!isRecord(person)) return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress) ?? jiraTextOf(person.name);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: name === null ? null : initialsAvatarDataUrl(name),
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
  const name = textOf(project.name)?.trim() ?? null;
  if (!id || !name) return null;
  return { id, key, name: truncate(name, 256), kind: 'project' };
};

const epicLinkOf = (value: unknown): string | null => {
  const direct = textOf(value);
  if (direct) return normalizeIssueKey(direct);
  if (isRecord(value)) {
    const key = textOf(value.key);
    if (key) return normalizeIssueKey(key);
  }
  return null;
};

const isEpicIssue = (fields: Record<string, unknown>, ids: SiteFieldIds): boolean => {
  const type = isRecord(fields.issuetype) ? textOf(fields.issuetype.name)?.trim().toLowerCase() : null;
  if (type === 'epic' || type === 'epik') return true;
  return ids.epicName !== null && textOf(fields[ids.epicName]) !== null;
};

const attachmentsOf = (instance: string, value: unknown): Map<string, string> => {
  const map = new Map<string, string>();
  if (!Array.isArray(value)) return map;
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const filename = textOf(raw.filename)?.trim();
    const content = textOf(raw.content);
    if (!filename || !content) continue;
    const url = absoluteJiraUrl(instance, content);
    if (url) map.set(filename, url);
  }
  return map;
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

const summaryOf = (
  instance: string,
  issue: JiraIssue,
  includeParent = false,
  siteFields: SiteFieldIds = EMPTY_SITE_FIELDS,
): TrackerProviderItemSummary | null => {
  if (!isRecord(issue)) return null;
  const key = textOf(issue.key) ?? (typeof issue.id === 'number' || typeof issue.id === 'string' ? String(issue.id) : null);
  if (!key) return null;
  const fields = isRecord(issue.fields) ? issue.fields : {};
  const labels = labelsOf(fields.labels);
  const parent = includeParent && isRecord(fields.parent) ? summaryOf(instance, fields.parent as JiraIssue, false, siteFields) : null;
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
  const rows = itemRowsOf(fields, siteFields);
  if (rows.length > 0) summary.fields = rows;
  const updatedAt = textOf(fields.updated);
  if (updatedAt) summary.updatedAt = updatedAt;
  if (parent) summary.parent = parent;
  return summary;
};

const commentOf = (
  comment: JiraComment,
  wikiOptions: WikiToMarkdownOptions = {},
): TrackerProviderComment | null => {
  if (!isRecord(comment)) return null;
  const id = comment.id === undefined || comment.id === null ? null : String(comment.id);
  if (!id) return null;
  const rawBody = textOf(comment.body) ?? '';
  const body = wikiToMarkdown(rawBody, wikiOptions);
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

const createHandlers = (client: JiraClient, avatarFetch: AvatarFetcher, readSettings?: () => Promise<Record<string, string>>): Handlers => {
  const priorityCache = new Map<string, { names: string[]; expiresAt: number }>();
  const issueProjectCache = new Map<string, { projects: JiraProject[]; expiresAt: number }>();
  const fieldCache = new Map<string, { ids: SiteFieldIds; names: Map<string, string>; expiresAt: number }>();
  const fieldSearchCache = new Map<string, { name: string | null; expiresAt: number }>();
  const agile = createJiraAgile(client);

  const pinnedProjects = async (): Promise<string[]> => {
    if (!readSettings) return [];
    try {
      const settings = await readSettings();
      return parseProjectKeyList(settings['pinned-projects']);
    } catch {
      return [];
    }
  };

  const loadAgileContainers = async (call: Call, budget: number): Promise<TrackerProviderContainer[]> => {
    if (budget <= 0) return [];
    const boards = await agile.siteBoards(call, budget);
    const containers: TrackerProviderContainer[] = [];
    for (const board of boards) {
      if (containers.length >= budget) break;
      const parent = board.projectKey !== null && board.projectName !== null
        ? { id: truncate(board.projectKey, 1_024), key: board.projectKey, name: truncate(board.projectName, 256) }
        : null;
      containers.push({
        id: boardContainerOf(board.id),
        key: null,
        name: truncate(board.name, 256),
        kind: 'board',
        ...(parent ? { parent } : {}),
      });
    }
    const withSprints = boards.filter((board) => board.type !== 'simple' && board.type !== 'kanban');
    for (let start = 0; start < withSprints.length && containers.length < budget; start += 5) {
      const batch = withSprints.slice(start, start + 5);
      const sprintsPerBoard = await Promise.all(batch.map((board) => agile.boardSprints(call, board)));
      for (let index = 0; index < batch.length && containers.length < budget; index += 1) {
        const board = batch[index];
        if (!board) continue;
        for (const sprint of sprintsPerBoard[index] ?? []) {
          if (containers.length >= budget) break;
          containers.push({
            id: sprintContainerOf(sprint.id),
            key: null,
            name: truncate(sprint.name, 256),
            kind: 'sprint',
            parent: { id: boardContainerOf(board.id), key: null, name: truncate(board.name, 256) },
          });
        }
      }
    }
    return containers;
  };

  const containerProjectKey = async (call: Call, containerId: string): Promise<string | null> => {
    if (isSprintContainer(containerId)) {
      const boardId = await agile.sprintBoardId(call, sprintIdOf(containerId));
      return boardId === null ? null : await agile.boardProjectKey(call, boardId);
    }
    if (isBoardContainer(containerId)) return agile.boardProjectKey(call, boardIdOf(containerId));
    return normalizeProjectKey(containerId);
  };

  const priorityNames = async (call: Call): Promise<string[]> => {
    const cached = priorityCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now()) return cached.names;
    const names = priorityNamesOf(await client.request<unknown>(call, 'GET', '/rest/api/2/priority'));
    priorityCache.set(call.instance, { names, expiresAt: Date.now() + PRIORITY_CACHE_TTL_MS });
    return names;
  };

  const fieldCatalog = async (call: Call): Promise<{ ids: SiteFieldIds; names: Map<string, string> }> => {
    const cached = fieldCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now()) return { ids: cached.ids, names: cached.names };
    let ids = EMPTY_SITE_FIELDS;
    let names = new Map<string, string>();
    let read = false;
    try {
      const payload = await client.request<unknown>(call, 'GET', '/rest/api/2/field');
      ids = parseSiteFieldIds(payload);
      names = jiraFieldNames(payload);
      read = true;
    } catch {
      ids = EMPTY_SITE_FIELDS;
      names = new Map();
    }
    const found = ids.sprint !== null || ids.storyPoints !== null || ids.epicLink !== null;
    fieldCache.set(call.instance, {
      ids,
      names,
      expiresAt: Date.now() + (read && found ? PRIORITY_CACHE_TTL_MS : 60_000),
    });
    return { ids, names };
  };

  const siteFields = async (call: Call): Promise<SiteFieldIds> => (await fieldCatalog(call)).ids;

  const searchedFieldNames = async (call: Call, ids: readonly string[]): Promise<Map<string, string>> => {
    const names = new Map<string, string>();
    const wanted = [...new Set(ids)].filter(isCustomFieldId).slice(0, 10);
    for (const id of wanted) {
      const key = `${call.instance}\0${id}`;
      const cached = fieldSearchCache.get(key);
      let name: string | null;
      if (cached && cached.expiresAt > Date.now()) {
        name = cached.name;
      } else {
        try {
          const payload = await client.request<unknown>(call, 'GET', '/rest/api/2/field/search', { query: { query: id } });
          name = jiraFieldSearchName(payload, id);
        } catch {
          name = null;
        }
        fieldSearchCache.set(key, { name, expiresAt: Date.now() + 60_000 });
      }
      if (name) names.set(id, name);
    }
    return names;
  };

  const explainFailureFields = async (call: Call, error: CallError): Promise<CallError> => {
    if (error.fields.length === 0) return error;
    const searched = await searchedFieldNames(call, error.fields);
    const catalog = await fieldCatalog(call);
    const names = new Map([...catalog.names, ...searched]);
    if (names.size === 0) return error;
    return new CallError(explainFieldErrors(error.message, error.fields, names), error.status, {
      code: error.code,
      fields: error.fields,
    });
  };

  const listProjects = async (call: Call): Promise<JiraProject[]> => {
    const collected: JiraProject[] = [];
    let startAt = 0;
    for (let page = 0; page < 100; page += 1) {
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/project/search', {
        query: { startAt: String(startAt), maxResults: '100' },
      });
      if (!isRecord(answer) || !Array.isArray(answer.values)) {
        throw new CallError('Jira answered an invalid project list.', 502, { code: 'JIRA_MALFORMED' });
      }
      const values = answer.values.filter(isRecord) as JiraProject[];
      collected.push(...values);
      const total = typeof answer.total === 'number' && Number.isFinite(answer.total) && answer.total >= 0 ? answer.total : null;
      startAt += values.length;
      if (values.length === 0) break;
      if (total !== null ? startAt >= total : answer.isLast === true) break;
      if (total === null && answer.isLast === undefined && values.length < 100) break;
    }
    return collected;
  };

  const issueProjects = async (call: Call, key: string, jql: string): Promise<JiraProject[]> => {
    const cacheKey = `${call.instance}\0${key}`;
    const cached = issueProjectCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.projects;
    try {
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/search', {
        query: { jql, maxResults: '100', fields: 'project' },
      });
      if (!isRecord(answer) || !Array.isArray(answer.issues)) return [];
      const projects: JiraProject[] = [];
      for (const issue of answer.issues.filter(isRecord)) {
        const fields = isRecord(issue.fields) ? issue.fields : {};
        if (isRecord(fields.project)) projects.push(fields.project as JiraProject);
      }
      issueProjectCache.set(cacheKey, { projects, expiresAt: Date.now() + 5 * 60 * 1_000 });
      return projects;
    } catch {
      return [];
    }
  };

  const viewedProjects = (call: Call): Promise<JiraProject[]> =>
    issueProjects(call, 'viewed', 'lastViewed >= -180d ORDER BY lastViewed DESC');

  const activityProjects = (call: Call): Promise<JiraProject[]> =>
    issueProjects(
      call,
      'activity',
      '(assignee = currentUser() OR reporter = currentUser() OR creator = currentUser()) ORDER BY updated DESC',
    );

  const recentProjects = async (call: Call): Promise<JiraProject[]> => {
    try {
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/project/recent');
      const values = Array.isArray(answer)
        ? answer
        : isRecord(answer) && Array.isArray(answer.values)
          ? answer.values
          : [];
      return values.filter(isRecord) as JiraProject[];
    } catch {
      return [];
    }
  };

  const projectOwnedBy = (project: JiraProject, call: Call): boolean => {
    const account = call.account;
    const lead = isRecord(project.lead) ? project.lead : null;
    if (!account || !lead) return false;
    const ids = [account.id, account.login].filter((value): value is string => typeof value === 'string' && value.trim() !== '').map((value) => value.trim().toLowerCase());
    for (const value of [lead.key, lead.name, lead.accountId]) {
      if (typeof value === 'string' && ids.includes(value.trim().toLowerCase())) return true;
    }
    return false;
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
    const ids = await siteFields(call);
    const extra = [
      ...rowFieldsFor(ids),
      ...(ids.epicLink ? [ids.epicLink] : []),
      ...(ids.epicName ? [ids.epicName] : []),
    ];
    const uniqueExtra = [...new Set(extra)];
    const requestedFields = uniqueExtra.length > 0 ? `${ISSUE_FIELDS},${uniqueExtra.join(',')}` : ISSUE_FIELDS;
    const issue = await client.orNull(client.request<JiraIssue>(call, 'GET', `/rest/api/2/issue/${seg(key)}`, {
      query: { fields: requestedFields },
    }));
    if (!issue || !isRecord(issue)) return null;
    const summary = summaryOf(call.instance, issue, true, ids);
    if (!summary) return null;
    const fields = isRecord(issue.fields) ? issue.fields : {};
    const attachments = attachmentsOf(call.instance, fields.attachment);
    const wikiOptions: WikiToMarkdownOptions = { baseUrl: call.instance, attachments };
    const description = textOf(fields.description);
    const item: TrackerProviderItem = {
      ...summary,
      description: description === null ? null : truncate(wikiToMarkdown(description, wikiOptions), 65_536),
    };

    if (!item.parent && ids.epicLink) {
      const epicKey = epicLinkOf(fields[ids.epicLink]);
      if (epicKey && epicKey !== key) {
        const epic = await client.orNull(client.request<JiraIssue>(call, 'GET', `/rest/api/2/issue/${seg(epicKey)}`, {
          query: { fields: requestedFields },
        }));
        if (epic && isRecord(epic)) {
          const parent = summaryOf(call.instance, epic, false, ids);
          if (parent) item.parent = parent;
        }
      }
    }

    const children: TrackerProviderItemSummary[] = [];
    const seen = new Set<string>();
    const addChild = (candidate: JiraIssue) => {
      const mapped = summaryOf(call.instance, candidate, false, ids);
      if (!mapped || seen.has(mapped.id) || mapped.id === summary.id) return;
      seen.add(mapped.id);
      children.push(mapped);
    };
    for (const child of Array.isArray(fields.subtasks) ? fields.subtasks.filter(isRecord) as JiraIssue[] : []) {
      addChild(child);
    }

    let moreChildren = false;
    if (isEpicIssue(fields, ids)) {
      const conditions: string[] = [];
      if (ids.epicLink) {
        const numeric = /^customfield_(\d+)$/.exec(ids.epicLink)?.[1];
        if (numeric) conditions.push(`cf[${numeric}] = "${escapeJqlString(key)}"`);
      }
      conditions.push(`parent = "${escapeJqlString(key)}"`);
      try {
        const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/search', {
          query: {
            jql: `(${conditions.join(' OR ')}) ORDER BY updated DESC`,
            startAt: '0',
            maxResults: '100',
            fields: uniqueExtra.length > 0 ? `${LIST_FIELDS},${uniqueExtra.join(',')}` : LIST_FIELDS,
          },
        });
        const found = issueListOf(answer);
        for (const child of found) addChild(child);
        const total = isRecord(answer) && typeof answer.total === 'number' && Number.isFinite(answer.total) ? answer.total : found.length;
        if (found.length >= 100 || total > found.length) moreChildren = true;
      } catch {
        // Subtasks and parent still stand when the epic children query fails.
      }
    }

    const shown = children.slice(0, 100);
    if (shown.length > 0) item.children = shown;
    const truncated = moreChildren || children.length > shown.length;
    if (truncated) item.childrenMore = true;
    if (shown.length > 0) {
      item.progress = {
        total: shown.length,
        done: shown.filter((child) => child.state?.category === 'done').length,
        more: truncated,
      };
    }

    fitItemBase(item);
    if (withComments) {
      const answer = await client.orNull(client.request<unknown>(call, 'GET', `/rest/api/2/issue/${seg(key)}/comment`, {
        query: { maxResults: String(COMMENT_MAX), orderBy: '-created' },
      }));
      const rawComments = isRecord(answer) && Array.isArray(answer.comments) ? answer.comments : [];
      const newestFirst = rawComments
        .filter(isRecord)
        .map((comment) => commentOf(comment as JiraComment, wikiOptions))
        .filter((comment): comment is TrackerProviderComment => comment !== null);
      let remaining = RESPONSE_SAFE_BYTES - serializedBytes(item) - 4_096;
      const kept: TrackerProviderComment[] = [];
      for (const comment of newestFirst) {
        const size = serializedBytes(comment) + 2;
        if (size <= remaining) {
          kept.push(comment);
          remaining -= size;
          continue;
        }
        if (kept.length === 0 && remaining > 1_024) {
          const suffix = '… (truncated)';
          const empty = serializedBytes({ ...comment, body: '' }) + 2;
          const maxBody = remaining - empty - 16;
          if (maxBody > 0) {
            const clipped: TrackerProviderComment = {
              ...comment,
              body: `${clipToBytes(comment.body, Math.max(0, maxBody - Buffer.byteLength(suffix, 'utf8')))}${suffix}`,
            };
            if (serializedBytes(clipped) + 2 <= remaining) kept.push(clipped);
          }
        }
        break;
      }
      if (kept.length > 0) {
        item.comments = kept.reverse();
        while (item.comments.length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) item.comments.shift();
        if (item.comments.length === 0) delete item.comments;
      }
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
      const sourceUrl = avatarUrlOf(call.instance, me as Record<string, unknown>);
      let avatarUrl: string | null = null;
      if (sourceUrl) {
        const fetched = await avatarFetch(sourceUrl, call.instance);
        if (fetched) {
          avatarUrl = avatarDataUrl(fetched);
          if (avatarUrl === null) {
            const smaller = smallAvatarUrl(sourceUrl);
            if (smaller) {
              const small = await avatarFetch(smaller, call.instance);
              if (small) avatarUrl = avatarDataUrl(small);
            }
          }
        }
      }
      account.avatarUrl = avatarUrl ?? initialsAvatarDataUrl(name ?? login ?? id);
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
      let boardFilter: string | null = null;
      if (input.containerId !== null && input.containerId !== undefined) {
        const rawContainer = String(input.containerId).trim();
        if (isBoardContainer(rawContainer)) {
          const filterId = await agile.boardFilterId(call, boardIdOf(rawContainer));
          if (filterId === null) {
            throw new CallError(
              'This Jira board has no filter this account can read. Choose one of its sprints, or its project, instead.',
              400,
              { code: 'INVALID' },
            );
          }
          boardFilter = filterId;
        } else if (isSprintContainer(rawContainer)) {
          containerId = rawContainer;
        } else {
          containerId = normalizeProjectKey(rawContainer);
          if (!containerId) throw new CallError(`"${rawContainer}" is not a Jira project key, sprint, or board.`, 400, { code: 'INVALID' });
        }
      }
      let savedFilter: string | null = null;
      if (input.savedFilter !== undefined && input.savedFilter !== null) {
        const raw = typeof input.savedFilter === 'string' ? input.savedFilter.trim() : '';
        if (!/^\d+$/.test(raw)) throw new CallError('A saved filter id is a number.', 400, { code: 'INVALID' });
        savedFilter = raw;
      }
      let startAt = 0;
      const rawCursor = typeof input.cursor === 'string' ? input.cursor.trim() : '';
      if (rawCursor !== '') {
        if (!/^\d+$/.test(rawCursor)) throw new CallError('Invalid pagination cursor.', 400, { code: 'INVALID' });
        startAt = Number(rawCursor);
        if (!Number.isSafeInteger(startAt) || startAt < 0) throw new CallError('Invalid pagination cursor.', 400, { code: 'INVALID' });
      }
      const queryText = typeof input.query === 'string' ? input.query : '';
      const needsPriorities = (priority !== 'all' && priority !== 'none') || queryMentionsPriority(queryText);
      const names = needsPriorities ? await priorityNames(call) : [];
      const filters: JiraListFilters = {
        state,
        people,
        priority,
        containerId,
        ...(savedFilter !== null ? { savedFilter } : {}),
        ...(boardFilter !== null ? { boardFilter } : {}),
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
      const ids = await siteFields(call);
      const extra = rowFieldsFor(ids);
      const answer = await client.request<unknown>(call, 'GET', '/rest/api/2/search', {
        query: {
          jql,
          startAt: String(startAt),
          maxResults: String(Math.min(PAGE_SIZE, TRACKER_PROVIDER_LIST_MAX)),
          fields: extra.length > 0 ? `${LIST_FIELDS},${extra.join(',')}` : LIST_FIELDS,
        },
      });
      const issues = issueListOf(answer);
      const mapped = issues.flatMap((issue) => {
        const summary = summaryOf(call.instance, issue, false, ids);
        return summary ? [summary] : [];
      });
      let items = mapped;
      let next = startAt + issues.length;
      while (items.length > 1 && serializedBytes(items) > RESPONSE_SAFE_BYTES) {
        items = items.slice(0, Math.floor(items.length / 2));
      }
      if (items.length < issues.length) next = startAt + items.length;
      const record = answer as JiraSearch;
      const total = typeof record.total === 'number' && Number.isFinite(record.total) && record.total >= 0
        ? record.total
        : startAt + issues.length;
      const hasMore = items.length > 0 && next < total;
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
      try {
        await client.request<unknown>(call, 'POST', `/rest/api/2/issue/${seg(key)}/transitions`, {
          body: { transition: { id: String(transition.id) } },
        });
      } catch (error) {
        if (error instanceof CallError) throw await explainFailureFields(call, error);
        throw error;
      }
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
        const projectKey = await containerProjectKey(call, rawContainer);
        if (!projectKey) throw new CallError(`"${rawContainer}" is not a Jira project key, sprint, or board.`, 400, { code: 'INVALID' });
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
      let projects: JiraProject[];
      try {
        projects = await listProjects(call);
      } catch (error) {
        if (!(error instanceof CallError) || error.status !== 404) throw error;
        projects = projectsOf(await client.request<unknown>(call, 'GET', '/rest/api/2/project'));
      }
      const recent = await recentProjects(call);
      const viewed = await viewedProjects(call);
      const activity = await activityProjects(call);
      const pinnedRanks = new Map((await pinnedProjects()).map((key, index) => [key, index]));
      type Entry = { container: TrackerProviderContainer; recentRank: number | null; activityRank: number | null; mine: boolean; archived: boolean };
      const entries = new Map<string, Entry>();
      const remember = (project: JiraProject, recentRank: number | null, activityRank: number | null) => {
        const container = containerOf(project);
        if (!container) return;
        const existing = entries.get(container.id);
        if (existing) {
          if (recentRank !== null && (existing.recentRank === null || recentRank < existing.recentRank)) existing.recentRank = recentRank;
          if (activityRank !== null && (existing.activityRank === null || activityRank < existing.activityRank)) existing.activityRank = activityRank;
          return;
        }
        entries.set(container.id, {
          container,
          recentRank,
          activityRank,
          mine: projectOwnedBy(project, call),
          archived: project.archived === true,
        });
      };
      recent.forEach((project, index) => remember(project, index, null));
      viewed.forEach((project, index) => remember(project, recent.length + index, null));
      activity.forEach((project, index) => remember(project, null, index));
      projects.forEach((project) => remember(project, null, null));
      const sorted = [...entries.values()]
        .sort((left, right) => {
          const leftPinned = pinnedRanks.get(left.container.id) ?? null;
          const rightPinned = pinnedRanks.get(right.container.id) ?? null;
          if (leftPinned !== null || rightPinned !== null) {
            if (leftPinned === null) return 1;
            if (rightPinned === null) return -1;
            if (leftPinned !== rightPinned) return leftPinned - rightPinned;
          }
          if (left.recentRank !== null || right.recentRank !== null) {
            if (left.recentRank === null) return 1;
            if (right.recentRank === null) return -1;
            if (left.recentRank !== right.recentRank) return left.recentRank - right.recentRank;
          }
          if (left.activityRank !== null || right.activityRank !== null) {
            if (left.activityRank === null) return 1;
            if (right.activityRank === null) return -1;
            if (left.activityRank !== right.activityRank) return left.activityRank - right.activityRank;
          }
          if (left.archived !== right.archived) return left.archived ? 1 : -1;
          if (left.mine !== right.mine) return left.mine ? -1 : 1;
          return left.container.name.localeCompare(right.container.name) || left.container.id.localeCompare(right.container.id);
        })
        .map((entry) => entry.container);
      const projectCap = 400;
      const projectContainers = sorted.slice(0, projectCap);
      let agileContainers: TrackerProviderContainer[] = [];
      try {
        agileContainers = await loadAgileContainers(call, TRACKER_PROVIDER_CONTAINERS_MAX - projectContainers.length);
      } catch {
        agileContainers = [];
      }
      const remaining = TRACKER_PROVIDER_CONTAINERS_MAX - projectContainers.length - agileContainers.length;
      if (remaining > 0 && sorted.length > projectCap) {
        projectContainers.push(...sorted.slice(projectCap, projectCap + remaining));
      }
      return { containers: [...projectContainers, ...agileContainers] };
    },

    'filters.list': async (call): Promise<TrackerProviderDataByMethod['filters.list']> => {
      let payload: unknown;
      try {
        payload = await client.request<unknown>(call, 'GET', '/rest/api/2/filter/favourite');
      } catch (error) {
        if (!(error instanceof CallError) || error.status !== 404) throw error;
        payload = await client.request<unknown>(call, 'GET', '/rest/api/2/filter/my');
      }
      const values = Array.isArray(payload)
        ? payload
        : isRecord(payload) && Array.isArray(payload.values)
          ? payload.values
          : [];
      const filters: TrackerProviderDataByMethod['filters.list']['filters'] = [];
      const seen = new Set<string>();
      for (const value of values.filter(isRecord)) {
        const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
        const name = textOf(value.name)?.trim() ?? null;
        if (!rawId || !name) continue;
        const id = rawId.trim();
        if (id === '' || seen.has(id)) continue;
        seen.add(id);
        filters.push({ id: truncate(id, 1_024), name: truncate(name, 256) });
        if (filters.length >= 100) break;
      }
      return { filters };
    },

    'comments.create': async (call, input): Promise<TrackerProviderDataByMethod['comments.create']> => {
      const key = normalizeIssueKey(input.identifier);
      const markdown = typeof input.body === 'string' ? input.body.trim() : '';
      if (!key || markdown === '') throw new CallError('A valid issue key and comment body are required.', 400, { code: 'INVALID' });
      const body = markdownToWiki(markdown).trim() || markdown;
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

const HEALTH_METHODS: ReadonlySet<TrackerProviderMethod> = new Set<TrackerProviderMethod>([
  'items.list',
  'items.get',
  'items.updateState',
  'items.liveSummaries',
  'states.list',
  'containers.list',
  'comments.create',
]);

export const createJiraTrackerProvider = (options: {
  outbound: TrackerOutbound;
  avatarFetch?: AvatarFetcher;
  readSettings?: () => Promise<Record<string, string>>;
}): JiraTrackerProvider => {
  const client = createJiraClient(options.outbound);
  const handlers = createHandlers(client, options.avatarFetch ?? fetchAvatarBytes, options.readSettings);
  const healthNotes = new Map<string, string>();

  const answer = async (request: TrackerProviderRequest): Promise<TrackerProviderResult> => {
    const call: Call = {
      instance: request.session.instance ?? '',
      handle: request.session.handle,
      account: request.session.account ?? null,
    };
    const method = request.method as TrackerProviderMethod;
    const accountId = call.account?.id ?? null;
    const healthKey = accountId === null ? null : `${call.instance}\0${accountId}`;
    try {
      const handler = handlers[method] as (value: Call, input: unknown) => Promise<SourceControlJsonObject>;
      const data = await handler(call, request.input);
      if (healthKey === null || !HEALTH_METHODS.has(method)) return { ok: true, data };
      const note = healthNotes.get(healthKey);
      if (isTrackerProviderWriteMethod(method)) {
        if (note === undefined) return { ok: true, data };
        healthNotes.delete(healthKey);
        return { ok: true, data, health: { state: 'ok' } };
      }
      if (note === undefined) return { ok: true, data };
      return { ok: true, data, health: { state: 'needs-attention', reason: note } };
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      const status = failure instanceof CallError
        ? failure.status
        : failure instanceof TrackerOutboundError
          ? failure.status
          : 0;
      if (healthKey !== null && status === 403 && isTrackerProviderWriteMethod(method)) {
        healthNotes.set(healthKey, truncate(failure.message, TRACKER_PROVIDER_HEALTH_REASON_MAX) || 'Jira refused the change.');
      }
      return { ok: false, error: failureOf(failure) };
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

