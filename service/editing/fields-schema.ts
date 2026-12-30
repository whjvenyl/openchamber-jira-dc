import type { EditFieldDef, EditFieldKind, EditOption } from '../../src/shared/edit-contract.ts';
import { isRecord, textOf, truncate } from '../jira/rules.ts';
import { markdownToWiki, wikiToMarkdown } from '../jira/wiki.ts';
import { optionsOf } from './parsing.ts';
import { EditingError } from './types.ts';

export type JiraFieldDefinition = {
  name: string;
  kind: EditFieldKind;
  required: boolean;
  options: EditOption[];
};

const customType = (raw: unknown): string => {
  if (!isRecord(raw) || !isRecord(raw.schema)) return '';
  return typeof raw.schema.custom === 'string' ? raw.schema.custom.toLowerCase() : '';
};

export const mapFieldKind = (raw: unknown): EditFieldKind => {
  if (!isRecord(raw)) return 'text';
  const schema = isRecord(raw.schema) ? raw.schema : {};
  const type = typeof schema.type === 'string' ? schema.type.toLowerCase() : '';
  const custom = customType(raw);
  const items = isRecord(schema.items) && typeof schema.items.type === 'string' ? schema.items.type.toLowerCase() : '';
  const itemsCustom = isRecord(schema.items) ? customType({ schema: schema.items }) : '';
  if (custom.includes('textarea')) return 'textarea';
  if (custom.includes('multiselect') || custom.includes('multicheckboxes')) return 'multiselect';
  if (custom.includes('select') || custom.includes('radiobuttons')) return 'select';
  if (custom.includes('userpicker')) return 'user';
  if (type === 'array') {
    if (items === 'option' || items === 'component' || items === 'version' || items === 'user' || itemsCustom !== '') {
      return items === 'string' || items === 'number' ? 'text' : 'multiselect';
    }
    return 'multiselect';
  }
  if (type === 'option' || type === 'priority') return 'select';
  if (type === 'number') return 'number';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'user') return 'user';
  if (type === 'string') return custom.includes('textfield') ? 'text' : 'text';
  return 'text';
};

export const fieldDefinitionOf = (raw: unknown, id: string, fallbackName?: string): JiraFieldDefinition => {
  const name = (isRecord(raw) ? textOf(raw.name) : null) ?? fallbackName ?? id;
  const required = isRecord(raw) && raw.required === true;
  const options = optionsOf(isRecord(raw) ? raw.allowedValues : undefined);
  return { name: truncate(name, 256), kind: mapFieldKind(raw), required, options };
};

const valueOfRecord = (raw: unknown): string => {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (isRecord(raw)) {
    return textOf(raw.id) ?? textOf(raw.name) ?? textOf(raw.key) ?? textOf(raw.displayName) ?? textOf(raw.value) ?? '';
  }
  return '';
};

const optionIdFor = (options: readonly EditOption[], rawId: string, rawName?: string): string => {
  const direct = options.find((option) => option.id === rawId);
  if (direct) return direct.id;
  if (rawName) {
    const byName = options.find((option) => option.name.toLowerCase() === rawName.toLowerCase());
    if (byName) return byName.id;
  }
  return rawId;
};

export const fieldValueOf = (definition: Pick<EditFieldDef, 'kind' | 'options'>, raw: unknown): { value: string; selected: string[] } => {
  if (raw === null || raw === undefined) return { value: '', selected: [] };
  if (definition.kind === 'multiselect') {
    const entries = Array.isArray(raw) ? raw : [raw];
    const selected: string[] = [];
    for (const entry of entries) {
      const id = valueOfRecord(entry).trim();
      if (id === '') continue;
      const name = isRecord(entry) ? textOf(entry.name) ?? undefined : undefined;
      const resolved = optionIdFor(definition.options, id, name);
      if (!selected.includes(resolved)) selected.push(resolved);
      if (selected.length >= 100) break;
    }
    return { value: truncate(selected.join(', '), 4_000), selected };
  }
  if (definition.kind === 'select') {
    const name = isRecord(raw) ? textOf(raw.name) ?? undefined : undefined;
    const id = valueOfRecord(raw).trim();
    return { value: id === '' ? '' : truncate(optionIdFor(definition.options, id, name), 128), selected: [] };
  }
  if (definition.kind === 'user') {
    return { value: truncate(valueOfRecord(raw).trim(), 128), selected: [] };
  }
  if (definition.kind === 'date') {
    const value = valueOfRecord(raw).trim();
    return { value: value.length >= 10 ? value.slice(0, 10) : value, selected: [] };
  }
  if (definition.kind === 'textarea') {
    return { value: truncate(wikiToMarkdown(valueOfRecord(raw)), 32_767), selected: [] };
  }
  return { value: truncate(valueOfRecord(raw), 32_767), selected: [] };
};

export const fieldDefOf = (
  id: string,
  raw: unknown,
  fallbackName?: string,
): EditFieldDef & { name: string } => {
  const definition = fieldDefinitionOf(raw, id, fallbackName);
  return {
    id,
    name: definition.name,
    kind: definition.kind,
    required: definition.required,
    value: '',
    selected: [],
    options: definition.options,
  };
};

export const serializeFieldValue = (definition: JiraFieldDefinition, raw: unknown): unknown => {
  const missing = (): never => {
    throw new EditingError(`${definition.name} is required.`, 400, 'INVALID');
  };
  const empty = raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
  if (definition.kind === 'multiselect') {
    const values = Array.isArray(raw)
      ? raw.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      : (typeof raw === 'string' && raw.trim() !== '' ? [raw.trim()] : []);
    if (values.length === 0 && definition.required) missing();
    return values.map((id) => ({ id: truncate(id.trim(), 128) }));
  }
  if (empty) {
    if (definition.required) missing();
    return null;
  }
  if (definition.kind === 'select') {
    const id = typeof raw === 'number' ? String(raw) : String(raw).trim();
    if (id === '') missing();
    return { id: truncate(id, 128) };
  }
  if (definition.kind === 'user') {
    const username = String(raw).trim();
    if (username === '') missing();
    return { name: truncate(username, 128) };
  }
  if (definition.kind === 'number') {
    const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
    if (!Number.isFinite(value)) throw new EditingError(`${definition.name} must be a number.`, 400, 'INVALID');
    return value;
  }
  if (definition.kind === 'date') {
    const value = String(raw).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new EditingError(`${definition.name} must be a date in YYYY-MM-DD format.`, 400, 'INVALID');
    }
    return value;
  }
  const text = String(raw).trim();
  if (text === '') missing();
  if (definition.kind === 'textarea') return truncate(markdownToWiki(text).trim() || text, 32_767);
  return truncate(text, 32_767);
};
