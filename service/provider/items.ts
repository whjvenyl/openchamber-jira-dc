import {
  TRACKER_PROVIDER_LIST_MAX,
  TRACKER_PROVIDER_LIVE_SUMMARIES_MAX,
  type TrackerProviderItemData,
  type TrackerProviderListData,
  type TrackerProviderLiveSummariesData,
  type TrackerProviderDataByMethod,
} from '@openchamber/sdk';
import {
  CallError,
  type JiraIssue,
  type JiraSearch,
  type JiraStatus,
  type JiraTransition,
  type JiraTransitions,
} from '../jira/api.ts';
import {
  buildJql,
  isRecord,
  mapStatusCategory,
  normalizeIssueKey,
  normalizeProjectKey,
  queryMentionsPriority,
  rawJqlFromQuery,
  textOf,
  truncate,
  type JiraListFilters,
} from '../jira/rules.ts';
import { rowFieldsFor } from '../jira/fields.ts';
import { markdownToWiki } from '../jira/wiki.ts';
import {
  LIST_FIELDS,
  PAGE_SIZE,
  RESPONSE_SAFE_BYTES,
  issueListOf,
  serializedBytes,
  summaryOf,
} from './mappers.ts';
import { isBoardContainer, boardIdOf, isSprintContainer } from '../jira/agile.ts';
import type { ProviderContext } from './context.ts';
import type { ProviderHandlerMap } from './types.ts';

export const createItemHandlers = (ctx: ProviderContext): ProviderHandlerMap => {
  const { client, agile, loadItem, siteFields, priorityNames, explainFailureFields } = ctx;
  const seg = encodeURIComponent;
  return {
    'items.list': async (call, input): Promise<TrackerProviderListData> => {
      const state = typeof input.state === 'string' ? input.state : 'open';
      const people: JiraListFilters['people'] = input.people === 'me' || input.people === 'created' ? input.people : 'any';
      const priority = typeof input.priority === 'string' ? input.priority as JiraListFilters['priority'] : 'all';
      let containerId: string | null = null;
      let boardFilter: string | null = null;
      let savedFilter: string | null = null;
      if (input.containerId !== null && input.containerId !== undefined) {
        const rawContainer = String(input.containerId).trim();
        if (/^filter-\d+$/.test(rawContainer)) {
          savedFilter = rawContainer.slice('filter-'.length);
        } else if (isBoardContainer(rawContainer)) {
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
      const rawJql = rawJqlFromQuery(queryText) !== null;
      const needsPriorities = !rawJql && ((priority !== 'all' && priority !== 'none') || queryMentionsPriority(queryText));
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
        const allowed = options.flatMap((entry) => {
          const to = isRecord(entry.to) ? entry.to : null;
          const label = (to ? textOf(to.name) : null) ?? textOf(entry.name);
          return label ? [label] : [];
        });
        const suffix = allowed.length > 0 ? ` Allowed from the current status: ${allowed.join(', ')}.` : '';
        throw new CallError(`No workflow transition from the current status to that state.${suffix}`, 409, { code: 'TRANSITION_NOT_FOUND' });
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
      const rawIdentifiers = Array.isArray(input.identifiers) ? input.identifiers as unknown[] : [];
      const keys = [...new Set(rawIdentifiers
        .filter((value: unknown): value is string => typeof value === 'string')
        .map((value) => normalizeIssueKey(value))
        .filter((value): value is string => value !== null))]
        .slice(0, TRACKER_PROVIDER_LIVE_SUMMARIES_MAX);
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
