// Jira Software's Agile API: the boards an account can see, their active
// sprints, and the resolution of a board or sprint container to the JQL filter
// or project it belongs to. Sites without Jira Software answer 404 to /board,
// so everything here fails soft and the project containers still work.

import {
  type Call,
  CallError,
  type JiraClient,
} from './jira-api.ts';
import { textOf } from './jira.ts';

const AGILE_PAGE_MAX = 50;
const CACHE_TTL_MS = 5 * 60 * 1_000;
const seg = encodeURIComponent;

export type AgileBoard = {
  id: string;
  name: string;
  type: string;
  projectKey: string | null;
  projectName: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const boardOf = (value: unknown): AgileBoard | null => {
  if (!isRecord(value)) return null;
  const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
  const id = rawId === null ? null : rawId.trim();
  const name = textOf(value.name)?.trim() ?? null;
  if (!id || !name) return null;
  const location = isRecord(value.location) ? value.location : null;
  return {
    id,
    name,
    type: textOf(value.type)?.trim() ?? '',
    projectKey: location ? textOf(location.projectKey)?.trim() ?? null : null,
    projectName: location ? textOf(location.projectName)?.trim() ?? null : null,
  };
};

const isSprintless = (board: AgileBoard): boolean => board.type === 'simple' || board.type === 'kanban';

const soft = (error: unknown, statuses: readonly number[]): boolean =>
  error instanceof CallError && statuses.includes(error.status);

export const isBoardContainer = (id: string): boolean => /^board-\d+$/.test(id);
export const isSprintContainer = (id: string): boolean => /^sprint-\d+$/.test(id);
export const boardContainerOf = (boardId: string): string => `board-${boardId}`;
export const sprintContainerOf = (sprintId: string): string => `sprint-${sprintId}`;
export const boardIdOf = (containerId: string): string => containerId.slice('board-'.length);
export const sprintIdOf = (containerId: string): string => containerId.slice('sprint-'.length);

export type JiraAgile = {
  siteBoards: (call: Call, budget: number) => Promise<AgileBoard[]>;
  boardSprints: (call: Call, board: AgileBoard) => Promise<Array<{ id: string; name: string }>>;
  boardFilterId: (call: Call, boardId: string) => Promise<string | null>;
  boardProjectKey: (call: Call, boardId: string) => Promise<string | null>;
  sprintBoardId: (call: Call, sprintId: string) => Promise<string | null>;
};

export const createJiraAgile = (client: JiraClient): JiraAgile => {
  const boardFilterCache = new Map<string, { id: string | null; expiresAt: number }>();
  const boardProjectCache = new Map<string, { key: string | null; expiresAt: number }>();

  const siteBoards = async (call: Call, budget: number): Promise<AgileBoard[]> => {
    const boards: AgileBoard[] = [];
    let startAt = 0;
    while (boards.length < budget) {
      let answer: { values?: unknown; isLast?: unknown };
      try {
        answer = await client.request<{ values?: unknown; isLast?: unknown }>(call, 'GET', '/rest/agile/1.0/board', {
          query: { startAt: String(startAt), maxResults: String(AGILE_PAGE_MAX) },
        });
      } catch (error) {
        if (soft(error, [400, 401, 403, 404])) return boards;
        throw error;
      }
      if (!isRecord(answer)) throw new CallError('Jira answered an invalid board list.', 502, { code: 'JIRA_MALFORMED' });
      const values = Array.isArray(answer.values) ? answer.values : [];
      for (const value of values) {
        const board = boardOf(value);
        if (board) boards.push(board);
        if (boards.length >= budget) break;
      }
      if (values.length === 0 || answer.isLast === true || values.length < AGILE_PAGE_MAX) break;
      startAt += values.length;
    }
    return boards;
  };

  const boardSprints = async (call: Call, board: AgileBoard): Promise<Array<{ id: string; name: string }>> => {
    if (isSprintless(board)) return [];
    let answer: { values?: unknown };
    try {
      answer = await client.request<{ values?: unknown }>(call, 'GET', `/rest/agile/1.0/board/${seg(board.id)}/sprint`, {
        query: { state: 'active', maxResults: String(AGILE_PAGE_MAX) },
      });
    } catch (error) {
      if (soft(error, [400, 403, 404])) return [];
      throw error;
    }
    if (!isRecord(answer)) return [];
    const values = Array.isArray(answer.values) ? answer.values : [];
    const sprints: Array<{ id: string; name: string }> = [];
    for (const value of values.slice(0, AGILE_PAGE_MAX)) {
      if (!isRecord(value)) continue;
      const rawId = typeof value.id === 'number' ? String(value.id) : textOf(value.id);
      const id = rawId === null ? null : rawId.trim();
      const name = textOf(value.name)?.trim() ?? null;
      if (!id || !name) continue;
      sprints.push({ id, name });
    }
    return sprints;
  };

  const boardFilterId = async (call: Call, boardId: string): Promise<string | null> => {
    const cacheKey = `${call.instance}\0${boardId}`;
    const cached = boardFilterCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.id;
    let id: string | null = null;
    try {
      const config = await client.request<unknown>(call, 'GET', `/rest/agile/1.0/board/${seg(boardId)}/configuration`);
      if (isRecord(config) && isRecord(config.filter)) {
        const raw = typeof config.filter.id === 'number' ? String(config.filter.id) : textOf(config.filter.id);
        id = raw === null ? null : raw.trim() || null;
      }
    } catch {
      id = null;
    }
    boardFilterCache.set(cacheKey, { id, expiresAt: Date.now() + CACHE_TTL_MS });
    return id;
  };

  const boardProjectKey = async (call: Call, boardId: string): Promise<string | null> => {
    const cacheKey = `${call.instance}\0${boardId}`;
    const cached = boardProjectCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.key;
    let key: string | null = null;
    try {
      const answer = await client.request<unknown>(call, 'GET', `/rest/agile/1.0/board/${seg(boardId)}`);
      const board = boardOf(answer);
      key = board?.projectKey ?? null;
    } catch {
      key = null;
    }
    boardProjectCache.set(cacheKey, { key, expiresAt: Date.now() + CACHE_TTL_MS });
    return key;
  };

  const sprintBoardId = async (call: Call, sprintId: string): Promise<string | null> => {
    try {
      const sprint = await client.request<unknown>(call, 'GET', `/rest/agile/1.0/sprint/${seg(sprintId)}`);
      if (!isRecord(sprint)) return null;
      const raw = typeof sprint.originBoardId === 'number' ? String(sprint.originBoardId) : textOf(sprint.originBoardId);
      const id = raw === null ? null : raw.trim();
      return id && id !== '' ? id : null;
    } catch {
      return null;
    }
  };

  return { siteBoards, boardSprints, boardFilterId, boardProjectKey, sprintBoardId };
};
