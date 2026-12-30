import { isRecord, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import {
  EDIT_ROUTES,
  type EditContainer,
  type EditContainersData,
} from '../../src/shared/edit-contract.ts';
import { rememberCapped } from './cache.ts';
import { PROJECT_CACHE_TTL_MS } from './constants.ts';
import type { EditingContext } from './context.ts';
import { instanceFromIssueUrl } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createContainerHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, readToken, loadProjects } = ctx;
  const containerCache = new Map<string, { containers: EditContainer[]; expiresAt: number }>();

  const containers = async (input: unknown): Promise<EditContainersData> => {
    const issueUrl = isRecord(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server) throw new EditingError('The issue URL is not a Jira issue URL.', 400, 'INVALID');
    const cached = containerCache.get(server);
    if (cached && cached.expiresAt > Date.now()) return { containers: cached.containers };
    const token = await readToken(server);
    const projectList = await loadProjects(server, token);
    const result: EditContainer[] = projectList.slice(0, 400).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: 'project' as const,
    }));
    const boards: Array<{ id: string; name: string; type: string; projectKey: string | null; projectName: string | null }> = [];
    for (let startAt = 0; startAt < 100 && boards.length < 100; startAt += 50) {
      let payload: unknown;
      try {
        payload = await api(server, token, 'GET', '/rest/agile/1.0/board', {
          query: { startAt: String(startAt), maxResults: '50' },
        });
      } catch {
        break;
      }
      if (!isRecord(payload) || !Array.isArray(payload.values)) break;
      for (const raw of payload.values) {
        if (!isRecord(raw)) continue;
        const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
        const id = rawId?.trim() ?? '';
        const name = textOf(raw.name)?.trim() ?? '';
        if (!/^\d+$/.test(id) || name === '') continue;
        const location = isRecord(raw.location) ? raw.location : null;
        boards.push({
          id,
          name: truncate(name, 256),
          type: textOf(raw.type)?.trim() ?? '',
          projectKey: location ? normalizeProjectKey(location.projectKey) : null,
          projectName: location ? textOf(location.projectName)?.trim() ?? null : null,
        });
        if (boards.length >= 100) break;
      }
      if (payload.values.length < 50 || payload.isLast === true) break;
    }
    for (const board of boards) {
      const parent = board.projectKey !== null || board.projectName !== null
        ? {
          id: board.projectKey ?? board.name,
          key: board.projectKey,
          name: board.projectName ?? board.projectKey ?? board.name,
        }
        : null;
      result.push({
        id: `board-${board.id}`,
        key: null,
        name: board.name,
        kind: 'board',
        ...(parent ? { parent } : {}),
      });
    }
    const scrumBoards = boards.filter((board) => board.type !== 'simple' && board.type !== 'kanban').slice(0, 25);
    const sprintLists = await Promise.all(scrumBoards.map(async (board) => {
      try {
        const payload = await api(server, token, 'GET', `/rest/agile/1.0/board/${encodeURIComponent(board.id)}/sprint`, {
          query: { state: 'active', maxResults: '50' },
        });
        if (!isRecord(payload) || !Array.isArray(payload.values)) return [];
        const sprints: Array<{ id: string; name: string }> = [];
        for (const raw of payload.values) {
          if (!isRecord(raw)) continue;
          const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
          const id = rawId?.trim() ?? '';
          const name = textOf(raw.name)?.trim() ?? '';
          if (!/^\d+$/.test(id) || name === '') continue;
          sprints.push({ id, name: truncate(name, 256) });
          if (sprints.length >= 50) break;
        }
        return sprints;
      } catch {
        return [];
      }
    }));
    for (let index = 0; index < scrumBoards.length; index += 1) {
      const board = scrumBoards[index];
      if (!board) continue;
      for (const sprint of sprintLists[index] ?? []) {
        result.push({
          id: `sprint-${sprint.id}`,
          key: null,
          name: sprint.name,
          kind: 'sprint',
          parent: { id: `board-${board.id}`, key: null, name: board.name },
        });
      }
    }
    const agile = result.filter((container) => container.kind !== 'project');
    const projectsOnly = result.filter((container) => container.kind === 'project').slice(0, 400);
    const containers = [...agile, ...projectsOnly];
    rememberCapped(containerCache, server, { containers, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { containers };
  };

  return { [EDIT_ROUTES.containers]: containers };
};
