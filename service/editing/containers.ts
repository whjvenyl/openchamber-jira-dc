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
    const issueKeyMatch = typeof issueUrl === 'string'
      ? /\/browse\/([A-Za-z][A-Za-z0-9_]*)-\d+\/?$/i.exec((() => {
        try { return new URL(issueUrl).pathname; } catch { return ''; }
      })())
      : null;
    const issueProjectKey = issueKeyMatch?.[1] ? normalizeProjectKey(issueKeyMatch[1]) : null;
    const loadedProjects = await loadProjects(server, token);
    const projectList = [...loadedProjects];
    if (issueProjectKey && !projectList.some((project) => project.key === issueProjectKey)) {
      try {
        const raw = await api(server, token, 'GET', `/rest/api/2/project/${encodeURIComponent(issueProjectKey)}`);
        const key = isRecord(raw) ? normalizeProjectKey(raw.key) : null;
        const name = isRecord(raw) ? textOf(raw.name)?.trim() ?? '' : '';
        if (key && name !== '') projectList.unshift({ key, name: truncate(name, 256) });
        else projectList.unshift({ key: issueProjectKey, name: issueProjectKey });
      } catch {
        // Keep the known project scope from the issue key even if the project
        // endpoint hides it from this token.
        projectList.unshift({ key: issueProjectKey, name: issueProjectKey });
      }
    }
    const result: EditContainer[] = projectList.slice(0, 500).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: 'project' as const,
    }));
    type BoardRow = { id: string; name: string; type: string; projectKey: string | null; projectName: string | null; focus?: boolean };
    const boards: BoardRow[] = [];
    const addBoards = (payload: unknown, focus = false): void => {
      if (!isRecord(payload) || !Array.isArray(payload.values)) return;
      for (const raw of payload.values) {
        if (!isRecord(raw)) continue;
        const rawId = typeof raw.id === 'number' ? String(raw.id) : textOf(raw.id);
        const id = rawId?.trim() ?? '';
        const name = textOf(raw.name)?.trim() ?? '';
        if (!/^\d+$/.test(id) || name === '') continue;
        const existing = boards.find((board) => board.id === id);
        if (existing) {
          if (focus) existing.focus = true;
          continue;
        }
        const location = isRecord(raw.location) ? raw.location : null;
        boards.push({
          id,
          name: truncate(name, 256),
          type: textOf(raw.type)?.trim() ?? '',
          projectKey: location ? normalizeProjectKey(location.projectKey) : null,
          projectName: location ? textOf(location.projectName)?.trim() ?? null : null,
          ...(focus ? { focus: true } : {}),
        });
        if (boards.length >= 300) break;
      }
    };
    for (let startAt = 0; startAt < 300 && boards.length < 300; startAt += 50) {
      let payload: unknown;
      try {
        payload = await api(server, token, 'GET', '/rest/agile/1.0/board', {
          query: { startAt: String(startAt), maxResults: '50' },
        });
      } catch {
        break;
      }
      addBoards(payload);
      if (!isRecord(payload) || !Array.isArray(payload.values) || payload.values.length < 50 || payload.isLast === true) break;
    }
    if (issueProjectKey) {
      try {
        const focusPayload = await api(server, token, 'GET', '/rest/agile/1.0/board', {
          query: { projectKeyOrId: issueProjectKey, startAt: '0', maxResults: '50' },
        });
        addBoards(focusPayload, true);
      } catch {
        // Boards for this project are optional; the project scope still works.
      }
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
    const scrumCandidates = boards.filter((board) => board.type !== 'simple' && board.type !== 'kanban');
    const focusScrum = scrumCandidates.filter((board) => board.focus || (issueProjectKey !== null && board.projectKey === issueProjectKey));
    const previousScrum = scrumCandidates.slice(0, 25);
    const scrumBoards = [...new Map([...focusScrum, ...previousScrum].map((board) => [board.id, board])).values()].slice(0, 40);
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
    const projectsOnly = result.filter((container) => container.kind === 'project').slice(0, 500);
    const containers = [...agile, ...projectsOnly];
    rememberCapped(containerCache, server, { containers, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { containers };
  };

  return { [EDIT_ROUTES.containers]: containers };
};
