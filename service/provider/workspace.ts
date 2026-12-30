import {
  TRACKER_PROVIDER_CONTAINERS_MAX,
  type TrackerProviderContainer,
  type TrackerProviderContainersData,
  type TrackerProviderDataByMethod,
  type TrackerProviderWorkflowState,
} from '@openchamber/sdk';
import {
  CallError,
  type JiraProject,
  type JiraProjectStatuses,
  type JiraStatus,
} from '../jira/api.ts';
import {
  isRecord,
  mapStatusCategory,
  textOf,
  truncate,
} from '../jira/rules.ts';
import { containerOf, projectsOf } from './mappers.ts';
import type { ProviderContext } from './context.ts';
import type { ProviderHandlerMap } from './types.ts';

export const createWorkspaceHandlers = (ctx: ProviderContext): ProviderHandlerMap => {
  const seg = encodeURIComponent;
  const {
    client,
    pinnedProjects,
    loadAgileContainers,
    containerProjectKey,
    listProjects,
    recentProjects,
    viewedProjects,
    activityProjects,
    projectOwnedBy,
  } = ctx;
  return {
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

  };
};
