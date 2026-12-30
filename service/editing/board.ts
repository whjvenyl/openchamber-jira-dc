import { EDIT_ROUTES, type EditBoardColumn, type EditBoardData, type EditBoardIssue, type EditBoardPaging } from '../../src/shared/edit-contract.ts';
import { mapStatusCategory, normalizeIssueKey, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import { wikiToMarkdown } from '../jira/wiki.ts';
import { rememberCapped } from './cache.ts';
import { PROJECT_CACHE_TTL_MS } from './constants.ts';
import type { EditingContext } from './context.ts';
import { instanceFromIssueUrl } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

const BOARD_FIELDS = 'summary,status,priority,assignee,reporter,labels,issuetype,updated,description,parent,comment,attachment';
const BOARD_PAGE_SIZE = 100;
const MAX_COLUMNS = 20;
const BOARD_CACHE_TTL_MS = 120_000;
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const idOf = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.trim() : '';
};
const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'column';

const categoryFallbackColumns = (): EditBoardColumn[] => [
  { id: 'todo', name: 'To Do', statusIds: [], statusNames: [], categories: ['todo', 'backlog', 'triage'] },
  { id: 'in-progress', name: 'In Progress', statusIds: [], statusNames: [], categories: ['in-progress'] },
  { id: 'done', name: 'Done', statusIds: [], statusNames: [], categories: ['done', 'canceled'] },
];

const parseColumns = (raw: unknown): EditBoardColumn[] => {
  const config = isRecord(raw) && isRecord(raw.columnConfig) ? raw.columnConfig : null;
  const columns = config && Array.isArray(config.columns) ? config.columns : [];
  const result: EditBoardColumn[] = [];
  for (const entry of columns) {
    if (!isRecord(entry)) continue;
    const name = textOf(entry.name)?.trim() || `Column ${result.length + 1}`;
    const statuses = Array.isArray(entry.statuses) ? entry.statuses : [];
    const statusIds: string[] = [];
    for (const status of statuses) {
      const id = isRecord(status) ? idOf(status.id) : '';
      if (id !== '' && !statusIds.includes(id)) statusIds.push(id);
    }
    result.push({
      id: slug(name) || `column-${result.length + 1}`,
      name: truncate(name, 128),
      statusIds,
      statusNames: [],
      categories: [],
    });
    if (result.length >= MAX_COLUMNS) break;
  }
  return result;
};

const parseIssue = (raw: unknown, server: string): EditBoardIssue | null => {
  if (!isRecord(raw)) return null;
  const key = normalizeIssueKey(raw.key);
  if (!key) return null;
  const fields = isRecord(raw.fields) ? raw.fields : {};
  const status = isRecord(fields.status) ? fields.status : {};
  const stateName = textOf(status.name)?.trim() || 'Unknown';
  const stateId = idOf(status.id) || stateName;
  const priority = isRecord(fields.priority) ? textOf(fields.priority.name)?.trim() ?? null : null;
  const assigneeRaw = isRecord(fields.assignee) ? fields.assignee : null;
  const assignee = assigneeRaw
    ? textOf(assigneeRaw.displayName)?.trim() ?? textOf(assigneeRaw.name)?.trim() ?? null
    : null;
  const assigneeUsername = assigneeRaw
    ? textOf(assigneeRaw.name)?.trim() ?? textOf(assigneeRaw.key)?.trim() ?? null
    : null;
  const reporterRaw = isRecord(fields.reporter) ? fields.reporter : null;
  const reporter = reporterRaw
    ? textOf(reporterRaw.displayName)?.trim() ?? textOf(reporterRaw.name)?.trim() ?? null
    : null;
  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '').slice(0, 30)
    : [];
  const issueType = isRecord(fields.issuetype) ? textOf(fields.issuetype.name)?.trim() ?? 'Issue' : 'Issue';
  const parentRaw = isRecord(fields.parent) ? fields.parent : null;
  const parentKey = parentRaw ? normalizeIssueKey(parentRaw.key) : null;
  const parentFields = parentRaw && isRecord(parentRaw.fields) ? parentRaw.fields : {};
  const parent = parentKey
    ? { identifier: parentKey, title: truncate(textOf(parentFields.summary)?.trim() ?? parentKey, 512) }
    : null;
  const comments = isRecord(fields.comment) && typeof fields.comment.total === 'number' && Number.isFinite(fields.comment.total)
    ? Math.max(0, Math.floor(fields.comment.total))
    : Array.isArray(fields.comment) ? fields.comment.length : 0;
  const attachments = Array.isArray(fields.attachment) ? fields.attachment.length : 0;
  const description = truncate(wikiToMarkdown(textOf(fields.description) ?? ''), 12_000);
  return {
    identifier: key,
    title: truncate(textOf(fields.summary)?.trim() || key, 1_024),
    url: `${server.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`,
    state: { id: stateId, name: truncate(stateName, 128), category: mapStatusCategory(status.statusCategory) },
    issueType: truncate(issueType, 128),
    priority: priority ? truncate(priority, 128) : null,
    assignee: assignee ? truncate(assignee, 128) : null,
    assigneeUsername: assigneeUsername ? truncate(assigneeUsername, 128) : null,
    reporter: reporter ? truncate(reporter, 128) : null,
    labels: labels.map((label) => truncate(label, 128)),
    updatedAt: textOf(fields.updated),
    description,
    commentCount: Math.min(comments, 9_999),
    attachmentCount: Math.min(attachments, 9_999),
    parent,
  };
};

const nonNegativeInt = (value: unknown): number | null => (
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
);

const issuePageOf = (raw: unknown, server: string, requestedStartAt: number): { issues: EditBoardIssue[]; paging: EditBoardPaging } => {
  const record = isRecord(raw) ? raw : null;
  const list = record && Array.isArray(record.issues) ? record.issues : [];
  const visible = list.slice(0, BOARD_PAGE_SIZE);
  const issues: EditBoardIssue[] = [];
  for (const entry of visible) {
    const issue = parseIssue(entry, server);
    if (issue) issues.push(issue);
  }
  const startAt = nonNegativeInt(record?.startAt) ?? requestedStartAt;
  const reportedMax = nonNegativeInt(record?.maxResults);
  const maxResults = reportedMax !== null && reportedMax > 0 ? reportedMax : BOARD_PAGE_SIZE;
  const total = nonNegativeInt(record?.total);
  const nextStartAt = startAt + visible.length;
  let hasMore = false;
  if (visible.length > 0) {
    if (total !== null) hasMore = nextStartAt < total;
    else if (record?.isLast === true) hasMore = false;
    else if (record?.isLast === false) hasMore = true;
    else hasMore = visible.length >= Math.min(maxResults, BOARD_PAGE_SIZE);
  }
  return {
    issues,
    paging: {
      startAt,
      maxResults,
      total,
      hasMore,
      nextStartAt: hasMore ? nextStartAt : null,
    },
  };
};

const enrichColumns = (columns: EditBoardColumn[], issues: EditBoardIssue[]): EditBoardColumn[] => {
  const statusById = new Map<string, { name: string; category: string | null }>();
  for (const issue of issues) {
    if (!statusById.has(issue.state.id)) statusById.set(issue.state.id, { name: issue.state.name, category: issue.state.category });
  }
  const next = columns.map((column) => {
    const categories = new Set<string>(column.categories);
    const names: string[] = [];
    for (const id of column.statusIds) {
      const status = statusById.get(id);
      if (!status) continue;
      if (!names.includes(status.name)) names.push(status.name);
      if (status.category) categories.add(status.category);
    }
    return { ...column, statusNames: names, categories: [...categories] };
  });
  const covered = new Set(next.flatMap((column) => column.statusIds));
  const uncategorized = issues.filter((issue) => !covered.has(issue.state.id));
  if (uncategorized.length > 0) {
    const statusIds: string[] = [];
    const statusNames: string[] = [];
    const categories: string[] = [];
    for (const issue of uncategorized) {
      if (!statusIds.includes(issue.state.id)) statusIds.push(issue.state.id);
      if (!statusNames.includes(issue.state.name)) statusNames.push(issue.state.name);
      if (issue.state.category && !categories.includes(issue.state.category)) categories.push(issue.state.category);
    }
    next.push({ id: 'other', name: 'Other', statusIds, statusNames, categories });
  }
  return next;
};

const dominantProjectKeyOf = (issues: readonly EditBoardIssue[]): string | null => {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const prefix = /^([A-Z][A-Z0-9_]+)-\d+$/.exec(issue.identifier)?.[1];
    if (!prefix) continue;
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
};

const finalJql = (base: string, extra: unknown, defaultOrder = 'ORDER BY updated DESC'): string => {
  const raw = typeof extra === 'string' ? extra.trim().slice(0, 4_000) : '';
  const orderMatch = /\border\s+by\b([\s\S]*)$/i.exec(raw);
  const order = orderMatch ? `ORDER BY ${orderMatch[1]!.trim()}` : defaultOrder;
  const condition = (orderMatch ? raw.slice(0, orderMatch.index) : raw).trim();
  const parts = [base.trim(), condition !== '' ? `(${condition})` : ''].filter((part) => part !== '');
  return parts.length > 0 ? `${parts.join(' AND ')} ${order}` : order;
};

export const createBoardHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken } = ctx;
  const configCache = new Map<string, { raw: unknown; expiresAt: number }>();
  const boardCache = new Map<string, { data: EditBoardData; expiresAt: number }>();

  const boardConfig = async (server: string, token: string, boardId: string): Promise<unknown> => {
    const key = `${server}\0${boardId}`;
    const cached = configCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.raw;
    const raw = await api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(boardId)}/configuration`);
    rememberCapped(configCache, key, { raw, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return raw;
  };

  const board = async (input: unknown): Promise<EditBoardData> => {
    if (!isRecord(input)) throw new EditingError('Invalid board request.', 400, 'BAD_REQUEST');
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const containerId = typeof input.containerId === 'string' ? input.containerId.trim() : '';
    if (containerId === '') throw new EditingError('Choose a Jira board, sprint or project.', 400, 'INVALID');
    const containerName = isRecord(input) && typeof input.containerName === 'string' ? input.containerName.trim() : '';
    const queryJql = isRecord(input) && typeof input.queryJql === 'string' ? input.queryJql : '';
    const fresh = isRecord(input) && input.fresh === true;
    const rawStart = isRecord(input) && typeof input.startAt === 'number' && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const token = await readToken(server);
    const cachePrefix = `${server}\0${containerId}\0${queryJql.trim()}\0`;
    const cacheKey = `${cachePrefix}${startAt}`;
    if (!fresh) {
      const cached = boardCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.data;
    } else {
      for (const key of [...boardCache.keys()]) {
        if (key.startsWith(cachePrefix)) boardCache.delete(key);
      }
    }
    const remember = (data: EditBoardData): EditBoardData => {
      rememberCapped(boardCache, cacheKey, { data, expiresAt: Date.now() + BOARD_CACHE_TTL_MS });
      return data;
    };
    const boardMatch = /^board-(\d+)$/.exec(containerId);
    const sprintMatch = /^sprint-(\d+)$/.exec(containerId);
    const filterMatch = /^filter-(\d+)$/.exec(containerId);

    if (boardMatch) {
      const boardId = boardMatch[1]!;
      const extra = queryJql.trim() === '' ? undefined : finalJql('', queryJql);
      const [config, info, issuePayload] = await Promise.all([
        boardConfig(server, token, boardId),
        api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(boardId)}`).catch(() => null),
        api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(boardId)}/issue`, {
          query: {
            startAt: String(startAt),
            maxResults: String(BOARD_PAGE_SIZE),
            fields: BOARD_FIELDS,
            ...(extra ? { jql: extra } : {}),
          },
        }),
      ]);
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const configured = parseColumns(config);
      const columns = enrichColumns(configured.length > 0 ? configured : categoryFallbackColumns(), issues);
      const name = (isRecord(info) ? textOf(info.name)?.trim() : null) || containerName || `Board ${boardId}`;
      const location = isRecord(info) && isRecord(info.location) ? info.location : null;
      const scopeProjectKey = location ? normalizeProjectKey(location.projectKey) : null;
      return remember({ scope: { id: containerId, name: truncate(name, 256), kind: 'board', projectKey: scopeProjectKey }, columns, issues, paging: page.paging });
    }

    if (sprintMatch) {
      const sprintId = sprintMatch[1]!;
      const sprint = await api(server, token, 'GET', `/rest/agile/1.0/sprint/${encodeURIComponent(sprintId)}`);
      const originBoard = isRecord(sprint) ? idOf(sprint.originBoardId) : '';
      const extra = queryJql.trim() === '' ? undefined : finalJql('', queryJql);
      const [config, info, issuePayload] = await Promise.all([
        originBoard !== '' ? boardConfig(server, token, originBoard).catch(() => null) : Promise.resolve(null),
        originBoard !== '' ? api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(originBoard)}`).catch(() => null) : Promise.resolve(null),
        api(server, token, 'GET', `/rest/agile/1.0/sprint/${encodeURIComponent(sprintId)}/issue`, {
          query: {
            startAt: String(startAt),
            maxResults: String(BOARD_PAGE_SIZE),
            fields: BOARD_FIELDS,
            ...(extra ? { jql: extra } : {}),
          },
        }),
      ]);
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const configured = parseColumns(config);
      const columns = enrichColumns(configured.length > 0 ? configured : categoryFallbackColumns(), issues);
      const name = (isRecord(sprint) ? textOf(sprint.name)?.trim() : null) || containerName || `Sprint ${sprintId}`;
      const location = isRecord(info) && isRecord(info.location) ? info.location : null;
      const scopeProjectKey = location ? normalizeProjectKey(location.projectKey) : null;
      return remember({ scope: { id: containerId, name: truncate(name, 256), kind: 'sprint', projectKey: scopeProjectKey }, columns, issues, paging: page.paging });
    }

    const projectKey = normalizeProjectKey(containerId);
    if (filterMatch || containerId === 'all') {
      const filterId = filterMatch ? filterMatch[1]! : null;
      const base = filterId ? `filter = ${filterId}` : '';
      const issuePayload = await api(server, token, 'GET', '/rest/api/2/search', {
        query: {
          jql: finalJql(base, queryJql),
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE),
          fields: BOARD_FIELDS,
        },
      });
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const columns = enrichColumns(categoryFallbackColumns(), issues);
      const fallbackName = filterId ? `Filter ${filterId}` : 'All issues';
      return remember({
        scope: {
          id: containerId,
          name: truncate(containerName || fallbackName, 256),
          kind: filterId ? 'filter' : 'all',
          projectKey: dominantProjectKeyOf(issues),
        },
        columns,
        issues,
        paging: page.paging,
      });
    }
    if (!projectKey) throw new EditingError('Choose a valid Jira board, sprint or project.', 400, 'INVALID');
    const [statusPayload, issuePayload] = await Promise.all([
      api(server, token, 'GET', `/rest/api/2/project/${encodeURIComponent(projectKey)}/statuses`).catch(() => null),
      api(server, token, 'GET', '/rest/api/2/search', {
        query: {
          jql: finalJql(`project = ${projectKey}`, queryJql),
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE),
          fields: BOARD_FIELDS,
        },
      }),
    ]);
    const page = issuePageOf(issuePayload, server, startAt);
    const issues = page.issues;
    const statuses: Array<{ id: string; name: string; category: string | null }> = [];
    if (Array.isArray(statusPayload)) {
      for (const issueType of statusPayload) {
        if (!isRecord(issueType) || !Array.isArray(issueType.statuses)) continue;
        for (const raw of issueType.statuses) {
          if (!isRecord(raw)) continue;
          const id = idOf(raw.id);
          if (id === '' || statuses.some((status) => status.id === id)) continue;
          const name = textOf(raw.name)?.trim() || id;
          statuses.push({ id, name: truncate(name, 128), category: mapStatusCategory(raw.statusCategory) });
        }
      }
    }
    const columns = categoryFallbackColumns().map((column) => {
      const matches = statuses.filter((status) => status.category !== null && column.categories.includes(status.category));
      return {
        ...column,
        statusIds: matches.map((status) => status.id),
        statusNames: matches.map((status) => status.name),
      };
    });
    const projectName = containerName || projectKey;
    return remember({
      scope: { id: projectKey, name: truncate(projectName, 256), kind: 'project', projectKey },
      columns: enrichColumns(columns, issues),
      issues,
      paging: page.paging,
    });
  };

  return { [EDIT_ROUTES.board]: board };
};
