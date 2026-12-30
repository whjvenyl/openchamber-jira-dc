import type { TrackerProviderComment, TrackerProviderContainer, TrackerProviderItem, TrackerProviderItemSummary } from '@openchamber/sdk';
import {
  type Call,
  type JiraComment,
  type JiraIssue,
  type JiraProject,
  CallError,
  type JiraClient,
} from '../jira/api.ts';
import {
  escapeJqlString,
  isRecord,
  normalizeProjectKey,
  parseProjectKeyList,
  textOf,
  truncate,
} from '../jira/rules.ts';
import {
  EMPTY_SITE_FIELDS,
  type SiteFieldIds,
  explainFieldErrors,
  isCustomFieldId,
  jiraFieldNames,
  jiraFieldSearchName,
  parseSiteFieldIds,
  rowFieldsFor,
} from '../jira/fields.ts';
import { wikiToMarkdown, type WikiToMarkdownOptions } from '../jira/wiki.ts';
import type { AvatarFetcher } from '../jira/avatar.ts';
import {
  boardContainerOf,
  boardIdOf,
  createJiraAgile,
  isBoardContainer,
  isSprintContainer,
  sprintContainerOf,
  sprintIdOf,
} from '../jira/agile.ts';
import {
  COMMENT_MAX,
  ISSUE_FIELDS,
  LIST_FIELDS,
  PRIORITY_CACHE_TTL_MS,
  RESPONSE_SAFE_BYTES,
  attachmentsOf,
  clipToBytes,
  commentOf,
  epicLinkOf,
  fitItemBase,
  isEpicIssue,
  issueListOf,
  priorityNamesOf,
  projectsOf,
  serializedBytes,
  summaryOf,
} from './mappers.ts';

const seg = encodeURIComponent;

export const createProviderContext = (
  client: JiraClient,
  avatarFetch: AvatarFetcher,
  readSettings?: () => Promise<Record<string, string>>,
) => {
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

    const commentsPromise = withComments
      ? client.orNull(client.request<unknown>(call, 'GET', `/rest/api/2/issue/${seg(key)}/comment`, {
        query: { maxResults: String(COMMENT_MAX), orderBy: '-created' },
      })).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      : null;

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
    if (commentsPromise) {
      const fetched = await commentsPromise;
      if (!fetched.ok) throw fetched.error;
      const answer = fetched.value;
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
    client,
    agile,
    avatarFetch,
    readSettings,
    pinnedProjects,
    loadAgileContainers,
    containerProjectKey,
    priorityNames,
    fieldCatalog,
    siteFields,
    searchedFieldNames,
    explainFailureFields,
    listProjects,
    issueProjects,
    viewedProjects,
    activityProjects,
    recentProjects,
    projectOwnedBy,
    hasBrowseableProject,
    loadItem,
  };
};

export type ProviderContext = ReturnType<typeof createProviderContext>;
