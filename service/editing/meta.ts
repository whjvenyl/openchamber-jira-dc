import { explainFieldErrors, isCustomFieldId } from '../jira/fields.ts';
import { isRecord, normalizeProjectKey, textOf, truncate } from '../jira/rules.ts';
import { markdownToWiki, wikiToMarkdown } from '../jira/wiki.ts';
import { EDIT_ROUTES, type EditCustomField, type EditMeta, type EditUpdateData } from '../../src/shared/edit-contract.ts';
import type { EditingContext } from './context.ts';
import { fieldDefinitionOf, fieldValueOf, serializeFieldValue } from './fields-schema.ts';
import { idsOf, optionsOf, parseLabels } from './parsing.ts';
import { EditingError, type EditHandler } from './types.ts';

export const createIssueFieldHandlers = (ctx: EditingContext): Record<string, EditHandler> => {
  const { api, parseTarget, readToken, loadFieldCatalog } = ctx;

  const meta = async (input: unknown): Promise<EditMeta> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const [catalog, editmetaRaw] = await Promise.all([
      loadFieldCatalog(server, token),
      api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`),
    ]);
    const editFields = isRecord(editmetaRaw) && isRecord(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const customIds = Object.keys(editFields)
      .filter(isCustomFieldId)
      .filter((id) => id !== catalog.ids.storyPoints && id !== catalog.ids.sprint && id !== catalog.ids.epicLink && id !== catalog.ids.epicName)
      .slice(0, 80);
    const fields = [
      'summary', 'description', 'assignee', 'priority', 'labels', 'duedate', 'components', 'fixVersions', 'project',
      ...(catalog.ids.storyPoints ? [catalog.ids.storyPoints] : []),
      ...customIds,
    ].join(',');
    const issueRaw = await api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}`, { query: { fields } });
    const issueFields = isRecord(issueRaw) && isRecord(issueRaw.fields) ? issueRaw.fields : {};
    const projectKey = (isRecord(issueFields.project) ? normalizeProjectKey(issueFields.project.key) : null)
      ?? normalizeProjectKey(key.split('-')[0] ?? '');

    const isEditable = (field: string): boolean => isRecord(editFields[field]);
    const allowedOf = (field: string): unknown => {
      const entry = editFields[field];
      return isRecord(entry) ? entry.allowedValues : undefined;
    };
    const fallback = async (path: string): Promise<unknown> => {
      try {
        return await api(server, token, 'GET', path);
      } catch {
        return [];
      }
    };

    let priorityOptions = optionsOf(allowedOf('priority'));
    if (priorityOptions.length === 0) {
      const priorities = await fallback('/rest/api/2/priority');
      priorityOptions = optionsOf(Array.isArray(priorities) ? priorities : []);
    }
    let componentOptions = optionsOf(allowedOf('components'));
    if (componentOptions.length === 0 && projectKey) {
      const components = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/components`);
      componentOptions = optionsOf(Array.isArray(components) ? components : []);
    }
    let versionOptions = optionsOf(allowedOf('fixVersions'));
    if (versionOptions.length === 0 && projectKey) {
      const versions = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/versions`);
      versionOptions = optionsOf(Array.isArray(versions) ? versions : []);
    }

    const storyPointsField = catalog.ids.storyPoints;
    const storyPointsEditable = storyPointsField !== null && isRecord(editFields[storyPointsField]);
    const editable = {
      summary: isEditable('summary'),
      description: isEditable('description'),
      assignee: isEditable('assignee'),
      priority: isEditable('priority'),
      labels: isEditable('labels'),
      dueDate: isEditable('duedate'),
      components: isEditable('components'),
      fixVersions: isEditable('fixVersions'),
      storyPoints: storyPointsEditable,
    };

    const customFields: EditCustomField[] = [];
    for (const id of customIds) {
      const raw = editFields[id];
      const definition = fieldDefinitionOf(raw, id, catalog.names.get(id));
      const value = fieldValueOf(definition, issueFields[id]);
      customFields.push({
        id,
        name: definition.name,
        kind: definition.kind,
        required: definition.required,
        value: value.value,
        selected: value.selected,
        options: definition.options,
        editable: isRecord(raw),
      });
    }
    if (!Object.values(editable).some(Boolean) && !customFields.some((field) => field.editable)) {
      throw new EditingError(`Jira does not allow this account to edit issue ${key}.`, 403, 'NO_EDIT_PERMISSION');
    }

    const assigneeRaw = isRecord(issueFields.assignee) ? issueFields.assignee : null;
    const assigneeName = assigneeRaw
      ? textOf(assigneeRaw.name) ?? textOf(assigneeRaw.key) ?? textOf(assigneeRaw.accountId) ?? ''
      : '';
    const assigneeLabel = assigneeRaw
      ? textOf(assigneeRaw.displayName) ?? textOf(assigneeRaw.name) ?? null
      : null;
    const storyRaw = storyPointsField ? issueFields[storyPointsField] : null;
    const storyValue = typeof storyRaw === 'number' && Number.isFinite(storyRaw)
      ? String(storyRaw)
      : textOf(storyRaw) ?? '';

    return {
      identifier: key,
      summary: textOf(issueFields.summary) ?? '',
      description: wikiToMarkdown(textOf(issueFields.description) ?? ''),
      assignee: assigneeName,
      assigneeLabel,
      priority: isRecord(issueFields.priority) && issueFields.priority.id !== undefined ? String(issueFields.priority.id) : '',
      priorityOptions,
      labels: parseLabels(issueFields.labels).join(', '),
      dueDate: textOf(issueFields.duedate) ?? '',
      components: { selected: idsOf(issueFields.components), options: componentOptions },
      fixVersions: { selected: idsOf(issueFields.fixVersions), options: versionOptions },
      storyPoints: storyPointsEditable
        ? { label: catalog.names.get(storyPointsField) ?? 'Story points', value: storyValue }
        : null,
      editable,
      customFields,
    };
  };

  const update = async (input: unknown): Promise<EditUpdateData> => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const fields = isRecord(input) && isRecord(input.fields) ? input.fields : null;
    const customFields = isRecord(input) && isRecord(input.customFields) ? input.customFields : {};
    if (!fields && Object.keys(customFields).length === 0) {
      throw new EditingError('The edit payload is missing fields.', 400, 'BAD_REQUEST');
    }

    const [editmetaRaw, catalog] = await Promise.all([
      api(server, token, 'GET', `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`),
      loadFieldCatalog(server, token),
    ]);
    const editFields = isRecord(editmetaRaw) && isRecord(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const isEditable = (field: string): boolean => isRecord(editFields[field]);
    const payload: Record<string, unknown> = {};

    if (fields) {
      if ('summary' in fields) {
        if (!isEditable('summary')) throw new EditingError('Summary is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const summary = typeof fields.summary === 'string' ? fields.summary.trim() : '';
        if (summary === '') throw new EditingError('Summary cannot be empty.', 400, 'INVALID');
        payload.summary = truncate(summary, 4_096);
      }
      if ('description' in fields) {
        if (!isEditable('description')) throw new EditingError('Description is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const description = typeof fields.description === 'string' ? fields.description.trim() : '';
        payload.description = description === '' ? null : markdownToWiki(description);
      }
      if ('assignee' in fields) {
        if (!isEditable('assignee')) throw new EditingError('Assignee is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const assignee = typeof fields.assignee === 'string' ? fields.assignee.trim() : '';
        payload.assignee = assignee === '' ? null : { name: assignee };
      }
      if ('priority' in fields) {
        if (!isEditable('priority')) throw new EditingError('Priority is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const priority = typeof fields.priority === 'string' ? fields.priority.trim() : '';
        if (priority === '') throw new EditingError('Choose a priority.', 400, 'INVALID');
        payload.priority = { id: priority };
      }
      if ('labels' in fields) {
        if (!isEditable('labels')) throw new EditingError('Labels are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        payload.labels = parseLabels(fields.labels);
      }
      if ('dueDate' in fields) {
        if (!isEditable('duedate')) throw new EditingError('Due date is not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const dueDate = typeof fields.dueDate === 'string' ? fields.dueDate.trim() : '';
        if (dueDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
          throw new EditingError('Due date must be YYYY-MM-DD.', 400, 'INVALID');
        }
        payload.duedate = dueDate === '' ? null : dueDate;
      }
      if ('components' in fields) {
        if (!isEditable('components')) throw new EditingError('Components are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const ids = Array.isArray(fields.components) ? fields.components.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
        payload.components = ids.map((id) => ({ id }));
      }
      if ('fixVersions' in fields) {
        if (!isEditable('fixVersions')) throw new EditingError('Fix versions are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        const ids = Array.isArray(fields.fixVersions) ? fields.fixVersions.filter((value): value is string => typeof value === 'string' && value.trim() !== '') : [];
        payload.fixVersions = ids.map((id) => ({ id }));
      }
      if ('storyPoints' in fields) {
        const storyPointsField = catalog.ids.storyPoints;
        if (!storyPointsField || !isEditable(storyPointsField)) {
          throw new EditingError('Story points are not editable for this issue.', 400, 'FIELD_NOT_EDITABLE');
        }
        const raw = fields.storyPoints;
        if (raw === null || raw === '' || (typeof raw === 'string' && raw.trim() === '')) {
          payload[storyPointsField] = null;
        } else {
          const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
          if (!Number.isFinite(value)) throw new EditingError('Story points must be a number.', 400, 'INVALID');
          payload[storyPointsField] = value;
        }
      }
    }

    for (const [id, raw] of Object.entries(customFields)) {
      if (!isCustomFieldId(id)) throw new EditingError('Only Jira custom fields can be sent as custom fields.', 400, 'INVALID');
      const definition = fieldDefinitionOf(editFields[id], id, catalog.names.get(id));
      if (!isEditable(id)) {
        throw new EditingError(`${definition.name} is not editable for this issue.`, 400, 'FIELD_NOT_EDITABLE');
      }
      payload[id] = serializeFieldValue(definition, raw);
    }
    if (Object.keys(payload).length === 0) throw new EditingError('No editable fields were sent.', 400, 'INVALID');

    const knownNames = new Map(catalog.names);
    for (const [id, raw] of Object.entries(editFields)) {
      if (!isCustomFieldId(id)) continue;
      const name = isRecord(raw) ? textOf(raw.name) : null;
      if (name && !knownNames.has(id)) knownNames.set(id, name);
    }
    try {
      await api(server, token, 'PUT', `/rest/api/2/issue/${encodeURIComponent(key)}`, { body: { fields: payload } });
    } catch (error) {
      if (error instanceof EditingError && error.code === 'JIRA_REJECTED') {
        const detail = error.message.replace(/^Jira answered \d+: /, '');
        const customIds = [...error.fields].filter(isCustomFieldId);
        if (customIds.length > 0 && knownNames.size > 0) {
          const explained = explainFieldErrors(detail, customIds, knownNames);
          throw new EditingError(`Jira rejected the edit: ${explained}`, error.status, error.code);
        }
        throw new EditingError(`Jira rejected the edit: ${detail}`, error.status, error.code);
      }
      throw error;
    }
    return { identifier: key, updated: true };
  };

  return {
    [EDIT_ROUTES.meta]: meta,
    [EDIT_ROUTES.update]: update,
  };
};
