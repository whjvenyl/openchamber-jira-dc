import { EDIT_ROUTES, type EditBoardScopesData, type EditContainer } from '../../src/shared/edit-contract.ts';
import { isRecord, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import type { EditingContext } from './context.ts';
import { instanceFromIssueUrl } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

const BOARD_PAGE_SIZE = 50;
const PROJECT_PAGE_SIZE = 100;
const SPRINT_BOARD_BUDGET = 5;
const MAX_QUERY = 128;

const idOf = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.trim() : '';
};

const fold = (value: string): string => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const parseBoard = (raw: unknown): { container: EditContainer; projectKey: string | null; type: string } | null => {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  const name = textOf(raw.name)?.trim() ?? '';
  if (!/^\d+$/.test(id) || name === '') return null;
  const location = isRecord(raw.location) ? raw.location : null;
  const projectKey = location ? normalizeProjectKey(location.projectKey) : null;
  const projectName = location ? textOf(location.projectName)?.trim() ?? null : null;
  const parent = projectKey !== null || projectName !== null
    ? { id: projectKey ?? name, key: projectKey, name: projectName ?? projectKey ?? name }
    : null;
  return {
    container: {
      id: `board-${id}`,
      key: null,
      name: truncate(name, 256),
      kind: 'board',
      ...(parent ? { parent } : {}),
    },
    projectKey,
    type: textOf(raw.type)?.trim() ?? '',
  };
};

const parseSprint = (raw: unknown, board: EditContainer): EditContainer | null => {
  if (!isRecord(raw)) return null;
  const id = idOf(raw.id);
  const name = textOf(raw.name)?.trim() ?? '';
  if (!/^\d+$/.test(id) || name === '') return null;
  return {
    id: `sprint-${id}`,
    key: null,
    name: truncate(name, 256),
    kind: 'sprint',
    parent: { id: board.id, key: null, name: board.name },
  };
};

export const createBoardScopeHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken, loadProjects } = ctx;

  const boardScopes = async (input: unknown): Promise<EditBoardScopesData> => {
    if (!isRecord(input)) throw new EditingError('Invalid board scope request.', 400, 'BAD_REQUEST');
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const query = typeof input.query === 'string' ? input.query.trim().slice(0, MAX_QUERY) : '';
    const rawStart = typeof input.startAt === 'number' && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const issuePath = typeof input.issueUrl === 'string' ? (() => { try { return new URL(input.issueUrl).pathname; } catch { return ''; } })() : '';
    const issueKeyMatch = /\/browse\/([A-Za-z][A-Za-z0-9_]*)-(\d+)\/?$/i.exec(issuePath);
    const issueProjectKey = issueKeyMatch?.[1] ? normalizeProjectKey(issueKeyMatch[1]) : null;
    const token = await readToken(server);

    const [projectsResult, boardResult] = await Promise.allSettled([
      loadProjects(server, token),
      api(server, token, 'GET', '/rest/agile/1.0/board', {
        query: {
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE),
          ...(query !== '' ? { name: query } : {}),
        },
      }),
    ]);

    let projectList = projectsResult.status === 'fulfilled' ? projectsResult.value : [];
    if (issueProjectKey && !projectList.some((project) => project.key === issueProjectKey)) {
      try {
        const raw = await api(server, token, 'GET', `/rest/api/2/project/${encodeURIComponent(issueProjectKey)}`);
        const key = isRecord(raw) ? normalizeProjectKey(raw.key) : null;
        const name = isRecord(raw) ? textOf(raw.name)?.trim() ?? '' : '';
        projectList = [{ key: key ?? issueProjectKey, name: truncate(name || issueProjectKey, 256) }, ...projectList];
      } catch {
        projectList = [{ key: issueProjectKey, name: issueProjectKey }, ...projectList];
      }
    }
    const foldedQuery = fold(query);
    const tokens = foldedQuery.split(/\s+/).filter((tokenText) => tokenText !== '');
    const matchingProjects = projectList
      .filter((project) => tokens.length === 0 || tokens.every((tokenText) => fold(`${project.key} ${project.name}`).includes(tokenText)))
      .sort((left, right) => {
        if (issueProjectKey && left.key === issueProjectKey) return -1;
        if (issueProjectKey && right.key === issueProjectKey) return 1;
        return left.key.localeCompare(right.key);
      });
    const projects: EditContainer[] = matchingProjects.slice(0, PROJECT_PAGE_SIZE).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: 'project',
    }));

    const parsedBoards: Array<{ container: EditContainer; projectKey: string | null; type: string }> = [];
    let hasMoreBoards = false;
    let nextBoardStartAt: number | null = null;
    if (boardResult.status === 'fulfilled') {
      const payload = boardResult.value;
      const values = isRecord(payload) && Array.isArray(payload.values) ? payload.values : [];
      for (const raw of values) {
        const board = parseBoard(raw);
        if (board) parsedBoards.push(board);
      }
      if (isRecord(payload)) {
        if (typeof payload.isLast === 'boolean') hasMoreBoards = !payload.isLast;
        else if (typeof payload.total === 'number' && Number.isFinite(payload.total)) hasMoreBoards = startAt + values.length < payload.total;
        else hasMoreBoards = values.length >= BOARD_PAGE_SIZE;
      }
      if (hasMoreBoards && values.length > 0) nextBoardStartAt = startAt + values.length;
      else hasMoreBoards = false;
    } else if (projectsResult.status === 'rejected' && startAt === 0) {
      throw boardResult.reason instanceof EditingError
        ? boardResult.reason
        : new EditingError('Jira did not return boards for this scope.', 502, 'JIRA_MALFORMED');
    }

    const scrumBoards = parsedBoards
      .filter((board) => board.type !== 'simple' && board.type !== 'kanban')
      .sort((left, right) => {
        const leftFocus = issueProjectKey !== null && left.projectKey === issueProjectKey ? 0 : 1;
        const rightFocus = issueProjectKey !== null && right.projectKey === issueProjectKey ? 0 : 1;
        return leftFocus - rightFocus;
      })
      .slice(0, SPRINT_BOARD_BUDGET);
    const sprintLists = await Promise.all(scrumBoards.map(async (board) => {
      try {
        const payload = await api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(board.container.id.slice('board-'.length))}/sprint`, {
          query: { state: 'active', maxResults: '50' },
        });
        if (!isRecord(payload) || !Array.isArray(payload.values)) return [];
        return payload.values
          .map((raw) => parseSprint(raw, board.container))
          .filter((sprint): sprint is EditContainer => sprint !== null);
      } catch {
        return [];
      }
    }));
    const sprints = sprintLists.flat();

    return {
      boards: parsedBoards.map((board) => board.container),
      sprints,
      projects,
      hasMoreBoards,
      nextBoardStartAt,
    };
  };

  return { [EDIT_ROUTES.boardScopes]: boardScopes };
};
