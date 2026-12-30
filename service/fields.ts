import type { TrackerProviderField } from '@openchamber/sdk';

import { isRecord, textOf, truncate } from './jira.ts';

// Jira custom-field discovery and the neutral item rows OpenChamber draws for
// what its own shapes do not carry: sprint, story points, due date, components
// and fix version. Field ids are discovered by stable schema prefixes first so
// localized field names keep working; a name fallback covers sites that use a
// plain number field for story points.

export type SiteFieldIds = {
  sprint: string | null;
  storyPoints: string | null;
  epicLink: string | null;
  epicName: string | null;
};

export const EMPTY_SITE_FIELDS: SiteFieldIds = { sprint: null, storyPoints: null, epicLink: null, epicName: null };

type FieldDef = {
  id: string;
  name: string;
  custom: string;
  type: string;
  customField: boolean;
};

const fieldDefs = (payload: unknown): FieldDef[] => {
  if (!Array.isArray(payload)) return [];
  const result: FieldDef[] = [];
  for (const raw of payload) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id.trim() === '') continue;
    const schema = isRecord(raw.schema) ? raw.schema : {};
    result.push({
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name.trim() : '',
      custom: typeof schema.custom === 'string' ? schema.custom : '',
      type: typeof schema.type === 'string' ? schema.type : '',
      customField: /^customfield_\d+$/.test(raw.id),
    });
  }
  return result;
};

const bySchema = (fields: readonly FieldDef[], prefix: string): string | null =>
  fields.find((field) => field.custom.startsWith(prefix))?.id ?? null;

const byExactName = (fields: readonly FieldDef[], names: readonly string[], preferNumeric = false): string | null => {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const matches = fields.filter((field) => field.customField && wanted.has(field.name.toLowerCase()));
  if (preferNumeric) {
    const numeric = matches.find((field) => field.type === 'number');
    if (numeric) return numeric.id;
  }
  return (matches.find((field) => !preferNumeric || field.type === 'string') ?? matches[0])?.id ?? null;
};

export const parseSiteFieldIds = (payload: unknown): SiteFieldIds => {
  const fields = fieldDefs(payload);
  const sprint = bySchema(fields, 'com.pyxis.greenhopper.jira:gh-sprint')
    ?? bySchema(fields, 'com.pyxis.greenhopper.jira:jsw-sprint')
    ?? byExactName(fields, ['Sprint']);
  const storyPoints = bySchema(fields, 'com.pyxis.greenhopper.jira:jsw-story-points')
    ?? bySchema(fields, 'com.pyxis.greenhopper.jira:gh-estimate')
    ?? bySchema(fields, 'com.pyxis.greenhopper.jira:gh-story-points')
    ?? byExactName(fields, ['Story Points', 'Story points', 'Story-Points', 'Story Point Estimate'], true);
  const epicLink = bySchema(fields, 'com.pyxis.greenhopper.jira:gh-epic-link')
    ?? byExactName(fields, ['Epic Link']);
  const epicName = bySchema(fields, 'com.pyxis.greenhopper.jira:gh-epic-label')
    ?? byExactName(fields, ['Epic Name']);
  return { sprint, storyPoints, epicLink, epicName };
};

export const rowFieldsFor = (ids: SiteFieldIds): string[] => [
  'duedate',
  'components',
  'fixVersions',
  ...(ids.epicName ? [ids.epicName] : []),
  ...(ids.sprint ? [ids.sprint] : []),
  ...(ids.storyPoints ? [ids.storyPoints] : []),
];

const valueText = (value: unknown): string | null => {
  if (typeof value === 'string') return textOf(value.trim());
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
};

const namesOf = (value: unknown): string | null => {
  if (Array.isArray(value)) {
    const names = value.flatMap((entry) => {
      if (typeof entry === 'string') {
        const text = textOf(entry.trim());
        return text === null ? [] : [text];
      }
      if (isRecord(entry)) {
        const name = valueText(entry.name);
        return name === null ? [] : [name];
      }
      return [];
    });
    return names.length > 0 ? names.join(', ') : null;
  }
  if (isRecord(value)) return valueText(value.name);
  return valueText(value);
};

const personName = (value: unknown): string | null => {
  if (!isRecord(value)) return valueText(value);
  return valueText(value.displayName) ?? valueText(value.emailAddress) ?? valueText(value.name);
};

const dateText = (value: unknown): string | null => {
  const raw = valueText(value);
  if (raw === null) return null;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return raw;
  return `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
};

export const itemRowsOf = (issueFields: Record<string, unknown>, ids: SiteFieldIds): TrackerProviderField[] => {
  const rows: TrackerProviderField[] = [];
  const push = (id: string, label: string, value: string | null): void => {
    const text = value === null ? null : value.trim();
    if (text === null || text === '') return;
    rows.push({ id, label, value: truncate(text, 1_024) });
  };
  const issueType = isRecord(issueFields.issuetype) ? valueText(issueFields.issuetype.name) : null;
  push('issue-type', 'Type', issueType);
  if (ids.epicName) push('epic-name', 'Epic name', valueText(issueFields[ids.epicName]));
  if (ids.sprint) push('sprint', 'Sprint', namesOf(issueFields[ids.sprint]));
  if (ids.storyPoints) push('story-points', 'Story points', valueText(issueFields[ids.storyPoints]));
  push('due-date', 'Due date', valueText(issueFields.duedate));
  push('components', 'Components', namesOf(issueFields.components));
  push('fix-version', 'Fix version', namesOf(issueFields.fixVersions));
  push('reporter', 'Reporter', personName(issueFields.reporter));
  push('created', 'Created', dateText(issueFields.created));
  push('updated', 'Updated', dateText(issueFields.updated));
  return rows;
};

const CUSTOM_FIELD = /^customfield_\d+$/;

export const isCustomFieldId = (value: string): boolean => CUSTOM_FIELD.test(value);

/** The display names of every field a site reports, by id. */
export const jiraFieldNames = (payload: unknown): Map<string, string> => {
  const names = new Map<string, string>();
  for (const field of fieldDefs(payload)) {
    if (field.name === '' || field.name === field.id) continue;
    names.set(field.id, field.name);
  }
  return names;
};

/** The display name of the field with `id` in a `/field/search` answer. */
export const jiraFieldSearchName = (payload: unknown, id: string): string | null => {
  if (!isRecord(payload) || !Array.isArray(payload.values)) return null;
  for (const value of payload.values) {
    if (!isRecord(value) || value.id !== id) continue;
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    if (name !== '' && name !== id) return name;
  }
  return null;
};

/** Rewrite custom-field ids in a Jira error as display names, keeping the id. */
export const explainFieldErrors = (message: string, ids: readonly string[], names: ReadonlyMap<string, string>): string => {
  let explained = message;
  for (const id of ids) {
    if (!isCustomFieldId(id)) continue;
    const name = names.get(id);
    if (!name || name === id) continue;
    explained = explained.split(`${id}: `).join(`${name} (${id}): `);
  }
  return explained;
};
