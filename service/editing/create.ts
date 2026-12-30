import { explainFieldErrors, isCustomFieldId } from '../jira/fields.ts';
import { isRecord, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import { markdownToWiki } from '../jira/wiki.ts';
import {
  EDIT_ROUTES,
  type EditCreateData,
  type EditCreateField,
  type EditCreateMetaData,
  type EditOption,
  type EditProject,
} from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import { fieldDefinitionOf, fieldValueOf, serializeFieldValue } from './fields-schema.ts';
import { parseLabels } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

const CORE_FIELD_ORDER = ['summary', 'description', 'priority', 'assignee', 'reporter', 'labels', 'duedate', 'components', 'fixVersions'];
const EXCLUDED_FIELDS = new Set(['project', 'issuetype', 'attachment', 'comment', 'worklog']);

type CreateType = { id: string; name: string; fields: Record<string, unknown> };

const parseCreateTypes = (payload: unknown, projectKey: string): CreateType[] => {
  if (!isRecord(payload) || !Array.isArray(payload.projects)) {
    throw new EditingError('Jira answered an invalid create metadata response.', 502, 'JIRA_MALFORMED');
  }
  const project = payload.projects.filter(isRecord).find((entry) => {
    const key = textOf(entry.key);
    return key !== null && key.toUpperCase() === projectKey;
  }) ?? payload.projects.filter(isRecord)[0];
  const rawTypes = isRecord(project) && Array.isArray(project.issuetypes) ? project.issuetypes : null;
  if (!rawTypes) throw new EditingError('Jira answered no issue types for this project.', 502, 'JIRA_MALFORMED');
  const types: CreateType[] = [];
  for (const raw of rawTypes) {
    if (!isRecord(raw)) continue;
    const id = raw.id === undefined || raw.id === null ? '' : String(raw.id).trim();
    const name = textOf(raw.name)?.trim() ?? '';
    if (id === '' || name === '') continue;
    types.push({ id, name, fields: isRecord(raw.fields) ? raw.fields : {} });
    if (types.length >= 100) break;
  }
  if (types.length === 0) throw new EditingError('Jira answered no issue types for this project.', 502, 'JIRA_MALFORMED');
  return types;
};

const typeValuesOf = (payload: unknown): unknown[] | null => {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  if (Array.isArray(payload.values)) return payload.values;
  if (Array.isArray(payload.issueTypes)) return payload.issueTypes;
  if (isRecord(payload.issueTypes) && Array.isArray(payload.issueTypes.values)) return payload.issueTypes.values;
  return null;
};

const fieldValuesOf = (payload: unknown): unknown[] | null => {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return null;
  if (Array.isArray(payload.values)) return payload.values;
  if (Array.isArray(payload.fields)) return payload.fields;
  if (Array.isArray(payload.results)) return payload.results;
  return null;
};

const pageFlags = (payload: unknown, received: number): { last: boolean; total: number | null } => {
  if (!isRecord(payload)) return { last: received < 50, total: null };
  const total = typeof payload.total === 'number' && Number.isFinite(payload.total) && payload.total >= 0 ? payload.total : null;
  const last = payload.isLast === true || payload.last === true;
  return { last: last || (total === null && received < 50), total };
};

const parseTypeSummaries = (payload: unknown): EditOption[] | null => {
  const values = typeValuesOf(payload);
  if (!values) return null;
  const seen = new Set<string>();
  const list: EditOption[] = [];
  for (const raw of values) {
    if (!isRecord(raw)) continue;
    const id = raw.id === undefined || raw.id === null ? '' : String(raw.id).trim();
    const name = textOf(raw.name)?.trim() ?? '';
    if (id === '' || name === '' || seen.has(id)) continue;
    seen.add(id);
    list.push({ id, name: truncate(name, 256) });
    if (list.length >= 100) break;
  }
  return list;
};

const parseNewFields = (payload: unknown): Record<string, unknown> | null => {
  if (isRecord(payload) && isRecord(payload.fields)) return payload.fields;
  const values = fieldValuesOf(payload);
  if (!values) return null;
  const fields: Record<string, unknown> = {};
  for (const raw of values) {
    if (!isRecord(raw)) continue;
    const id = raw.fieldId !== undefined && raw.fieldId !== null ? String(raw.fieldId).trim() : (textOf(raw.key) ?? textOf(raw.id) ?? '');
    if (id === '' || id in fields) continue;
    fields[id] = raw;
    if (Object.keys(fields).length >= 500) break;
  }
  return fields;
};

const pickType = (types: readonly CreateType[], requested: string): CreateType | null => {
  const raw = requested.trim();
  if (raw === '') return types[0] ?? null;
  return types.find((type) => type.id === raw)
    ?? types.find((type) => type.name.toLowerCase() === raw.toLowerCase())
    ?? null;
};

const pickTypeOption = (types: readonly EditOption[], requested: string): EditOption | null => {
  const raw = requested.trim();
  if (raw === '') return types[0] ?? null;
  return types.find((type) => type.id === raw)
    ?? types.find((type) => type.name.toLowerCase() === raw.toLowerCase())
    ?? null;
};

const createFieldName = (id: string, raw: unknown, names: ReadonlyMap<string, string>): string => {
  const direct = isRecord(raw) ? textOf(raw.name) : null;
  if (direct) return direct;
  const fallback = names.get(id) ?? id;
  return id === 'summary' ? 'Summary' : id === 'description' ? 'Description' : id === 'duedate' ? 'Due date' : fallback;
};

export const createCreateHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, parseServer, readToken, loadFieldCatalog, loadProjects } = ctx;

  const loadOldTypes = async (server: string, token: string, projectKey: string): Promise<CreateType[]> => {
    const payload = await api(server, token, 'GET', '/rest/api/2/issue/createmeta', {
      query: { projectKeys: projectKey, expand: 'projects.issuetypes.fields' },
    });
    return parseCreateTypes(payload, projectKey);
  };

  // Jira 9 removed the old /issue/createmeta?projectKeys route (it answers
  // 404 "Issue Does Not Exist") in favour of two paginated endpoints.
  const loadNewIssueTypes = async (server: string, token: string, projectKey: string): Promise<EditOption[]> => {
    const base = `/rest/api/2/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`;
    const types: EditOption[] = [];
    const seen = new Set<string>();
    let startAt = 0;
    for (let page = 0; page < 4; page += 1) {
      const payload = await api(server, token, 'GET', base, {
        query: { startAt: String(startAt), maxResults: '50' },
      });
      const pageTypes = parseTypeSummaries(payload);
      if (!pageTypes) throw new EditingError('Jira answered invalid create metadata for this project.', 502, 'JIRA_MALFORMED');
      for (const type of pageTypes) {
        if (seen.has(type.id)) continue;
        seen.add(type.id);
        types.push(type);
        if (types.length >= 100) break;
      }
      if (types.length >= 100) break;
      const flags = pageFlags(payload, pageTypes.length);
      const received = Array.isArray(typeValuesOf(payload)) ? (typeValuesOf(payload)?.length ?? 0) : 0;
      startAt += received;
      if (received === 0 || flags.last || (flags.total !== null ? startAt >= flags.total : received < 50)) break;
    }
    if (types.length === 0) {
      throw new EditingError(
        `Jira returned no issue types for ${projectKey}. Check that the editing token has Create Issues permission in this project.`,
        403,
        'NO_CREATE_PERMISSION',
      );
    }
    return types;
  };

  const loadNewFields = async (
    server: string,
    token: string,
    projectKey: string,
    issueTypeId: string,
  ): Promise<Record<string, unknown>> => {
    const path = `/rest/api/2/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}`;
    const fields: Record<string, unknown> = {};
    let startAt = 0;
    for (let page = 0; page < 8; page += 1) {
      const payload = await api(server, token, 'GET', path, {
        query: { startAt: String(startAt), maxResults: '50' },
      });
      const parsed = parseNewFields(payload);
      if (!parsed) throw new EditingError('Jira answered invalid create fields for this issue type.', 502, 'JIRA_MALFORMED');
      const objectPayload = isRecord(payload) && isRecord(payload.fields);
      let received = 0;
      let added = 0;
      for (const [id, raw] of Object.entries(parsed)) {
        received += 1;
        if (id in fields) continue;
        fields[id] = raw;
        added += 1;
        if (Object.keys(fields).length >= 500) break;
      }
      if (Object.keys(fields).length >= 500 || objectPayload) break;
      const flags = pageFlags(payload, received);
      startAt += received;
      if (received === 0 || flags.last || (flags.total !== null ? startAt >= flags.total : received < 50)) break;
      if (added === 0) break;
    }
    return fields;
  };

  const loadSelection = async (
    server: string,
    token: string,
    projectKey: string,
    requestedType: string,
  ): Promise<{ issueTypes: EditOption[]; selectedType: CreateType }> => {
    let legacy: CreateType[] | null = null;
    try {
      legacy = await loadOldTypes(server, token, projectKey);
    } catch (error) {
      if (!(error instanceof EditingError) || (error.status !== 404 && error.status !== 405)) throw error;
    }
    if (legacy) {
      const selectedType = pickType(legacy, requestedType);
      if (!selectedType) throw new EditingError('That Jira issue type is not available in this project.', 400, 'INVALID');
      return {
        issueTypes: legacy.map((type) => ({ id: type.id, name: type.name })),
        selectedType,
      };
    }
    const issueTypes = await loadNewIssueTypes(server, token, projectKey);
    const selected = pickTypeOption(issueTypes, requestedType);
    if (!selected) throw new EditingError('That Jira issue type is not available in this project.', 400, 'INVALID');
    const fields = await loadNewFields(server, token, projectKey, selected.id);
    return {
      issueTypes,
      selectedType: { id: selected.id, name: selected.name, fields },
    };
  };

  const createMeta = async (input: unknown): Promise<EditCreateMetaData> => {
    const server = parseServer(input);
    const token = await readToken(server);
    const [projects, catalog] = await Promise.all([
      loadProjects(server, token),
      loadFieldCatalog(server, token),
    ]);
    const requestedProject = isRecord(input) && typeof input.project === 'string' ? normalizeProjectKey(input.project) : null;
    const requestedType = isRecord(input) && typeof input.issueType === 'string' ? input.issueType : '';
    let project: EditProject | null = null;
    let projectList = [...projects];
    let selection: { issueTypes: EditOption[]; selectedType: CreateType } | null = null;
    if (requestedProject) {
      project = projects.find((entry) => entry.key === requestedProject) ?? null;
      if (project) {
        selection = await loadSelection(server, token, project.key, requestedType);
      } else {
        // `/rest/api/2/project` can omit projects the token cannot browse or
        // truncate a very large site. Ask createmeta directly for the project
        // the issue came from before giving up on it.
        try {
          selection = await loadSelection(server, token, requestedProject, requestedType);
          project = { key: requestedProject, name: requestedProject };
          projectList = [...projects, project].sort((left, right) => left.key.localeCompare(right.key));
        } catch (error) {
          if (projects.length === 0) throw error;
          project = projects[0] ?? null;
          if (!project) throw error;
          selection = await loadSelection(server, token, project.key, requestedType);
        }
      }
    } else {
      project = projects[0] ?? null;
      if (!project) throw new EditingError('Jira returned no projects this account can create issues in.', 400, 'NO_PROJECTS');
      selection = await loadSelection(server, token, project.key, requestedType);
    }
    if (!project || !selection) throw new EditingError('Jira returned no projects this account can create issues in.', 400, 'NO_PROJECTS');
    const { issueTypes, selectedType } = selection;

    const fields: EditCreateField[] = [];
    const rawFields = selectedType.fields;
    for (const [id, raw] of Object.entries(rawFields)) {
      if (EXCLUDED_FIELDS.has(id) || id === 'project' || id === 'issuetype') continue;
      const isRequired = isRecord(raw) && raw.required === true;
      const isCore = CORE_FIELD_ORDER.includes(id);
      const isCustom = isCustomFieldId(id);
      if (!isRequired && !isCore && !isCustom) continue;
      const definition = fieldDefinitionOf(raw, id, catalog.names.get(id));
      const value = fieldValueOf(definition, isRecord(raw) ? raw.defaultValue : undefined);
      fields.push({
        id,
        name: createFieldName(id, raw, catalog.names),
        kind: definition.kind,
        required: definition.required,
        value: value.value,
        selected: value.selected,
        options: definition.options,
      });
    }
    // Make sure summary is always available to the form.
    if (!fields.some((field) => field.id === 'summary')) {
      fields.unshift({ id: 'summary', name: 'Summary', kind: 'text', required: true, value: '', selected: [], options: [] });
    }
    const rank = (field: EditCreateField): number => {
      if (field.id === 'summary') return -2;
      if (field.required) return -1;
      const index = CORE_FIELD_ORDER.indexOf(field.id);
      return index >= 0 ? index : 100;
    };
    fields.sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    if (fields.length > 80) fields.length = 80;

    return {
      projects: projectList.map((entry: EditProject) => ({ key: entry.key, name: entry.name })),
      projectKey: project.key,
      issueTypes,
      issueTypeId: selectedType.id,
      fields,
    };
  };

  const create = async (input: unknown): Promise<EditCreateData> => {
    if (!isRecord(input)) throw new EditingError('Invalid create request.', 400, 'BAD_REQUEST');
    const server = parseServer(input);
    const token = await readToken(server);
    const projectKey = normalizeProjectKey(input.project);
    if (!projectKey) throw new EditingError('Choose a Jira project.', 400, 'INVALID');
    const issueTypeId = typeof input.issueType === 'string' ? input.issueType.trim() : '';
    if (issueTypeId === '') throw new EditingError('Choose an issue type.', 400, 'INVALID');
    const rawFields = isRecord(input.fields) ? input.fields : {};

    const [selection, catalog] = await Promise.all([
      loadSelection(server, token, projectKey, issueTypeId),
      loadFieldCatalog(server, token),
    ]);
    const selectedType = selection.selectedType;
    const typeFields = selectedType.fields;
    const payload: Record<string, unknown> = {
      project: { key: projectKey },
      issuetype: { id: selectedType.id },
    };
    const names = new Map(catalog.names);
    for (const [id, raw] of Object.entries(typeFields)) {
      if (!isCustomFieldId(id)) continue;
      const name = isRecord(raw) ? textOf(raw.name) : null;
      if (name) names.set(id, name);
    }

    for (const [id, rawValue] of Object.entries(rawFields)) {
      if (id === 'project' || id === 'issuetype') continue;
      const rawDef = typeFields[id];
      if (!rawDef) {
        if (id === 'summary') {
          const summary = typeof rawValue === 'string' ? rawValue.trim() : '';
          if (summary === '') throw new EditingError('Summary is required.', 400, 'INVALID');
          payload.summary = truncate(summary, 4_096);
          continue;
        }
        throw new EditingError(`Field ${id} is not on the create screen for this issue type.`, 400, 'INVALID');
      }
      const definition = fieldDefinitionOf(rawDef, id, catalog.names.get(id));
      const label = createFieldName(id, rawDef, catalog.names);
      if (id === 'summary') {
        const summary = typeof rawValue === 'string' ? rawValue.trim() : '';
        if (summary === '') throw new EditingError('Summary is required.', 400, 'INVALID');
        payload.summary = truncate(summary, 4_096);
      } else if (id === 'description') {
        const markdown = typeof rawValue === 'string' ? rawValue.trim() : '';
        payload.description = markdown === '' ? null : markdownToWiki(markdown);
      } else if (id === 'labels') {
        payload.labels = parseLabels(rawValue);
      } else if (id === 'components' || id === 'fixVersions') {
        const ids = Array.isArray(rawValue)
          ? rawValue.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
          : [];
        payload[id] = ids.map((value) => ({ id: truncate(value.trim(), 128) }));
      } else {
        try {
          payload[id] = serializeFieldValue(definition, rawValue);
        } catch (error) {
          if (error instanceof EditingError && error.code === 'INVALID' && error.message.startsWith(label)) throw error;
          if (error instanceof EditingError) throw new EditingError(`${label}: ${error.message}`, error.status, error.code);
          throw error;
        }
      }
    }

    for (const [id, rawDef] of Object.entries(typeFields)) {
      if (EXCLUDED_FIELDS.has(id) || id === 'project' || id === 'issuetype') continue;
      if (!isRecord(rawDef) || rawDef.required !== true) continue;
      if (isRecord(rawDef) && rawDef.hasDefaultValue === true) continue;
      const present = id in rawFields && (() => {
        const value = rawFields[id];
        if (Array.isArray(value)) return value.length > 0;
        return value !== null && value !== undefined && String(value).trim() !== '';
      })();
      if (present) continue;
      if (id === 'summary') throw new EditingError('Summary is required.', 400, 'INVALID');
      throw new EditingError(`${createFieldName(id, rawDef, catalog.names)} is required.`, 400, 'INVALID');
    }

    try {
      const created = await api(server, token, 'POST', '/rest/api/2/issue', { body: { fields: payload } });
      const key = isRecord(created) ? textOf(created.key) : null;
      if (!key) throw new EditingError('Jira created the issue but answered no key.', 502, 'JIRA_MALFORMED');
      const normalizedKey = key.trim().toUpperCase();
      const base = server.replace(/\/+$/, '');
      return { identifier: normalizedKey, key: normalizedKey, url: `${base}/browse/${encodeURIComponent(normalizedKey)}` };
    } catch (error) {
      if (error instanceof EditingError && error.code === 'JIRA_REJECTED') {
        const detail = error.message.replace(/^Jira answered \d+: /, '');
        const customIds = [...error.fields].filter(isCustomFieldId);
        const explained = customIds.length > 0 && names.size > 0 ? explainFieldErrors(detail, customIds, names) : detail;
        throw new EditingError(`Jira rejected the new issue: ${explained}`, error.status, error.code);
      }
      throw error;
    }
  };

  return {
    [EDIT_ROUTES.createMeta]: createMeta,
    [EDIT_ROUTES.create]: create,
  };
};
