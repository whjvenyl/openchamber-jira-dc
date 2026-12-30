// Inline issue field editing, field pickers and editmeta cache for the issue
// preview. Owns the editing state so the panel root only renders its result.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';
import { mountButton, mountTextField } from '@openchamber/sdk/ui';

import type { EditCustomField, EditMeta } from '../../src/shared/edit-contract.ts';
import type { PanelClient } from '../client/api.ts';
import { openChoicePopover, type ChoiceOption } from '../ui/choice-popover.ts';
import { el, svgNode, PENCIL_ICON } from '../ui/dom.ts';
import { personOptionsFrom, type PersonOption } from '../model/index.ts';

export type InlineField = 'summary' | 'description' | 'priority' | 'dueDate' | 'storyPoints';
export type PopoverField = 'assignee' | 'labels' | 'components' | 'fixVersions';
export type EditableField = InlineField | PopoverField | `custom:${string}`;
export type InlineEdit = { field: EditableField; value: string; selected: string[]; meta: EditMeta };

export type EditingUser = { username: string; name: string };

export type EditingControllerOptions = {
  api: PanelClient;
  isConnected: () => boolean;
  getSelected: () => GuestTrackerItem | null;
  getItems: () => readonly GuestTrackerItemSummary[];
  getKnownIssueUrl: () => string | null;
  detailScroll: HTMLElement;
  loadPeopleCatalog: () => Promise<void>;
  getPeopleCatalog: () => readonly PersonOption[];
  onPeopleFound: (incoming: PersonOption[]) => void;
  getPeopleProject: () => { project?: string };
  getRecentPeople: () => Array<{ username: string; name: string }>;
  rememberPerson: (person: { username: string; name: string }) => void;
  toast: (options: { kind: 'info' | 'success' | 'error'; message: string }) => Promise<void> | void;
  onRepaint: () => void;
  onUpdated: (item: GuestTrackerItem) => Promise<void>;
  invalidatePreview: (identifier: string) => void;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const customFieldIdOf = (field: string): string | null =>
  field.startsWith('custom:') ? field.slice('custom:'.length) : null;

export const customFieldOf = (meta: EditMeta | null | undefined, field: string): EditCustomField | null => {
  const id = customFieldIdOf(field);
  if (!id || !meta) return null;
  return meta.customFields.find((entry) => entry.id === id) ?? null;
};

export const inlineFieldLabel = (field: EditableField, meta?: EditMeta | null): string => {
  const custom = customFieldOf(meta, field);
  if (custom) return custom.name;
  switch (field) {
    case 'summary': return 'Summary';
    case 'description': return 'Description';
    case 'assignee': return 'Assignee';
    case 'priority': return 'Priority';
    case 'labels': return 'Labels';
    case 'dueDate': return 'Due date';
    case 'components': return 'Components';
    case 'fixVersions': return 'Fix versions';
    case 'storyPoints': return 'Story points';
    default: return field;
  }
};

export const isPopoverField = (field: EditableField): field is PopoverField =>
  field === 'assignee' || field === 'labels' || field === 'components' || field === 'fixVersions';

export const inlineFieldForRow = (row: ReturnType<typeof import('../model/index.ts').detailMetaRows>[number]): EditableField | null => {
  if (row.kind === 'assignee') return 'assignee';
  if (row.kind === 'labels') return 'labels';
  if (row.kind !== 'text') return null;
  if (row.fieldId?.startsWith('custom:')) return row.fieldId as EditableField;
  if (row.fieldId && /^customfield_\d+$/.test(row.fieldId)) return `custom:${row.fieldId}` as EditableField;
  if (row.fieldId === 'components') return 'components';
  if (row.fieldId === 'fix-version') return 'fixVersions';
  if (row.fieldId === 'story-points') return 'storyPoints';
  if (row.fieldId === 'due-date' || row.label === 'Due date') return 'dueDate';
  if (row.fieldId === 'priority' || row.label === 'Priority') return 'priority';
  return null;
};

export const fieldPencilButton = (label: string, onClick: (anchor: HTMLButtonElement) => void): HTMLButtonElement => {
  const button = el('button', 'oc-field-pencil') as HTMLButtonElement;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(svgNode(PENCIL_ICON));
  button.addEventListener('click', () => onClick(button));
  return button;
};

export const createEditingController = (options: EditingControllerOptions) => {
  let inlineEdit: InlineEdit | null = null;
  let inlineSaving = false;
  let inlineError: string | null = null;
  let inlineMetaKey: string | null = null;
  let inlineMeta: EditMeta | null = null;
  let pencilEntries: Array<{ field: EditableField; button: HTMLButtonElement }> = [];
  const metaRequests = new Map<string, Promise<EditMeta | null>>();
  const metaFailed = new Set<string>();
  let currentUser: EditingUser | null = null;
  let currentUserKey: string | null = null;
  const toast = (settings: { kind: 'info' | 'success' | 'error'; message: string }): Promise<void> => Promise.resolve(options.toast(settings));

  const inlineFieldValue = (meta: EditMeta, field: EditableField): string => {
    const custom = customFieldOf(meta, field);
    if (custom) return custom.value;
    switch (field) {
      case 'summary': return meta.summary;
      case 'description': return meta.description;
      case 'priority': return meta.priority;
      case 'dueDate': return meta.dueDate;
      case 'storyPoints': return meta.storyPoints?.value ?? '';
      default: return '';
    }
  };

  const inlineFieldSelected = (meta: EditMeta, field: EditableField): string[] => {
    const custom = customFieldOf(meta, field);
    return custom ? [...custom.selected] : [];
  };

  const isFieldEditable = (meta: EditMeta, field: EditableField): boolean => {
    const custom = customFieldOf(meta, field);
    if (custom) return custom.editable;
    const key = field as keyof EditMeta['editable'];
    return meta.editable[key] === true;
  };

  const loadInlineMeta = async (item: GuestTrackerItem): Promise<EditMeta | null> => {
    if (inlineMetaKey === item.identifier && inlineMeta) return inlineMeta;
    try {
      const meta = await options.api.meta(item);
      inlineMetaKey = item.identifier;
      inlineMeta = meta;
      return meta;
    } catch (error) {
      await toast({ kind: 'error', message: errorText(error) }).catch(() => {});
      return null;
    }
  };

  const cancelInlineEdit = (): void => {
    if (inlineSaving) return;
    inlineEdit = null;
    inlineError = null;
    options.onRepaint();
  };

  const openInlineEdit = async (item: GuestTrackerItem, field: EditableField): Promise<void> => {
    if (!options.isConnected() || !options.getSelected() || inlineSaving) return;
    const meta = await loadInlineMeta(item);
    const selected = options.getSelected();
    if (!meta || !selected || selected.identifier !== item.identifier) return;
    if (!isFieldEditable(meta, field)) {
      await toast({ kind: 'error', message: `${inlineFieldLabel(field, meta)} is not editable for this issue.` }).catch(() => {});
      return;
    }
    inlineEdit = { field, value: inlineFieldValue(meta, field), selected: inlineFieldSelected(meta, field), meta };
    inlineError = null;
    options.onRepaint();
    setTimeout(() => {
      options.detailScroll.querySelector<HTMLElement>('[data-inline-input="true"]')?.focus();
    }, 0);
  };

  const saveInlineEdit = async (): Promise<void> => {
    const selected = options.getSelected();
    if (!selected || !inlineEdit || inlineSaving) return;
    const item = selected;
    const edit = inlineEdit;
    inlineSaving = true;
    inlineError = null;
    options.onRepaint();
    try {
      const customId = customFieldIdOf(edit.field);
      const custom = customFieldOf(edit.meta, edit.field);
      const payload = customId
        ? { customFields: { [customId]: custom?.kind === 'multiselect' ? edit.selected : edit.value } }
        : { [edit.field]: edit.value };
      await options.api.update(item, payload);
      inlineSaving = false;
      inlineEdit = null;
      inlineError = null;
      inlineMeta = null;
      inlineMetaKey = null;
      metaFailed.delete(item.identifier);
      options.invalidatePreview(item.identifier);
      await toast({ kind: 'success', message: `Updated ${inlineFieldLabel(edit.field, edit.meta).toLowerCase()}` });
      await options.onUpdated(item);
    } catch (error) {
      inlineSaving = false;
      inlineError = errorText(error);
      options.onRepaint();
    }
  };

  const applyFieldUpdate = async (
    item: GuestTrackerItem,
    field: EditableField,
    value: unknown,
    label = inlineFieldLabel(field).toLowerCase(),
  ): Promise<void> => {
    await options.api.update(item, { [field]: value });
    inlineMeta = null;
    inlineMetaKey = null;
    options.invalidatePreview(item.identifier);
    await toast({ kind: 'success', message: `Updated ${label}` });
    await options.onUpdated(item);
  };

  const serverKeyOf = (item: GuestTrackerItem): string => {
    try {
      const url = new URL(item.url);
      const lower = url.pathname.toLowerCase();
      const browse = lower.indexOf('/browse/');
      return `${url.origin}${browse >= 0 ? url.pathname.slice(0, browse) : ''}`;
    } catch {
      return item.url;
    }
  };

  const loadCurrentUser = async (item: GuestTrackerItem): Promise<{ username: string; name: string } | null> => {
    const key = serverKeyOf(item);
    if (currentUser && currentUserKey === key) return currentUser;
    try {
      const answer = await options.api.me(item.url);
      currentUser = answer.user;
      currentUserKey = key;
      return currentUser;
    } catch {
      return null;
    }
  };

  const openPopoverField = async (item: GuestTrackerItem, field: PopoverField, anchor: HTMLElement): Promise<void> => {
    if (!options.isConnected()) return;
    const selected = options.getSelected();
    if (!selected) return;
    const meta = await loadInlineMeta(item);
    if (!meta || options.getSelected()?.identifier !== item.identifier) return;
    if (!meta.editable[field]) {
      await toast({ kind: 'error', message: `${inlineFieldLabel(field, meta)} is not editable for this issue.` }).catch(() => {});
      return;
    }
    if (field === 'assignee') {
      await options.loadPeopleCatalog();
      const me = await loadCurrentUser(item);
      const meLower = me?.username.toLowerCase() ?? null;
      const currentLower = meta.assignee.toLowerCase();
      const pinned: ChoiceOption[] = [];
      if (me) {
        pinned.push({
          id: '__me__',
          label: 'Assigned to me',
          hint: me.name,
          selected: meta.assignee !== '' && currentLower === meLower,
        });
      }
      pinned.push({ id: '__unassigned__', label: 'Unassigned', selected: meta.assignee === '' });

      const recentOptions: ChoiceOption[] = [];
      const seenPeople = new Set<string>();
      if (meLower) seenPeople.add(`user:${meLower}`);
      for (const person of options.getRecentPeople()) {
        const id = `user:${person.username}`;
        if (seenPeople.has(id.toLowerCase())) continue;
        seenPeople.add(id.toLowerCase());
        recentOptions.push({
          id,
          label: person.name,
          hint: person.username,
          selected: meta.assignee !== '' && person.username.toLowerCase() === currentLower,
        });
        if (recentOptions.length >= 5) break;
      }
      const peopleOptions: ChoiceOption[] = options.getPeopleCatalog()
        .filter((option) => option.id.startsWith('user:'))
        .filter((option) => !seenPeople.has(option.id.toLowerCase()))
        .map((option) => ({
          ...option,
          selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
        }));
      if (meta.assignee !== '' && !pinned.some((option) => option.selected)
        && !recentOptions.some((option) => option.selected)
        && !peopleOptions.some((option) => option.selected)) {
        peopleOptions.unshift({
          id: `user:${meta.assignee}`,
          label: meta.assigneeLabel ?? meta.assignee,
          hint: meta.assignee,
          selected: true,
        });
      }
      const choices: ChoiceOption[] = [];
      const pushGroup = (id: string, label: string, entries: ChoiceOption[]): void => {
        if (entries.length === 0) return;
        choices.push({ id: `group:${id}`, label, disabled: true }, ...entries);
      };
      pushGroup('pinned', 'Pinned', pinned);
      pushGroup('recent', 'Recently used', recentOptions);
      pushGroup('people', 'People', peopleOptions);

      openChoicePopover({
        anchor,
        placeholder: 'Search people',
        emptyText: 'No people found',
        options: choices,
        remoteSearch: async (query) => {
          const issueUrl = selected?.url ?? options.getItems()[0]?.url ?? options.getKnownIssueUrl();
          if (!issueUrl) return [];
          const tokens = query.trim().split(/\s+/).filter((token) => token !== '');
          const remoteQuery = tokens.length > 1
            ? [...tokens].sort((left, right) => right.length - left.length)[0] ?? query.trim()
            : query.trim();
          if (remoteQuery === '') return [];
          try {
            const answer = await options.api.people({
              issueUrl,
              ...options.getPeopleProject(),
              query: remoteQuery,
            });
            const incoming = personOptionsFrom(answer.people);
            if (incoming.length > 0) {
              options.onPeopleFound(incoming);
            }
            return incoming.map((option) => ({
              ...option,
              selected: meta.assignee !== '' && option.id.slice(5).toLowerCase() === currentLower,
            }));
          } catch {
            return [];
          }
        },
        onPick: (option) => {
          let username = '';
          let personName = '';
          if (option.id === '__unassigned__') {
            username = '';
          } else if (option.id === '__me__') {
            if (!me) return;
            username = me.username;
            personName = me.name;
          } else {
            username = option.id.replace(/^user:/, '');
            personName = option.label;
          }
          if (username !== '' && (!me || username.toLowerCase() !== me.username.toLowerCase())) {
            options.rememberPerson({ username, name: personName || username });
          }
          void applyFieldUpdate(item, 'assignee', username, 'assignee').catch((error) => {
            void toast({ kind: 'error', message: errorText(error) }).catch(() => {});
          });
        },
      });
      return;
    }
    if (field === 'labels') {
      const currentLabels = meta.labels.split(',').map((label) => label.trim()).filter((label) => label !== '');
      const isSelected = (label: string): boolean =>
        currentLabels.some((entry) => entry.toLowerCase() === label.toLowerCase());
      const known = new Map<string, string>();
      for (const label of currentLabels) known.set(label.toLowerCase(), label);
      for (const loaded of options.getItems()) {
        for (const label of loaded.labels ?? []) {
          if (label.name.trim() !== '') known.set(label.name.toLowerCase(), label.name);
        }
      }
      const choices: ChoiceOption[] = [...known.values()]
        .sort((left, right) => left.localeCompare(right))
        .map((label) => ({ id: label, label, selected: isSelected(label) }));
      openChoicePopover({
        anchor,
        placeholder: 'Search labels',
        emptyText: 'No labels found',
        multi: true,
        allowCreate: true,
        options: choices,
        remoteSearch: async (query) => {
          const issueUrl = item.url ?? options.getKnownIssueUrl();
          if (!issueUrl || query.trim() === '') return [];
          try {
            const answer = await options.api.labels({ issueUrl, identifier: item.identifier, query: query.trim() });
            return answer.labels
              .filter((label) => label.trim() !== '')
              .map((label) => ({ id: label, label, selected: isSelected(label) }));
          } catch {
            return [];
          }
        },
        onSave: async (selectedIds) => {
          await applyFieldUpdate(item, 'labels', selectedIds, 'labels');
        },
      });
      return;
    }
    const isComponents = field === 'components';
    const source = isComponents ? meta.components : meta.fixVersions;
    const choices: ChoiceOption[] = source.options.map((option) => ({
      id: option.id,
      label: option.name,
      selected: source.selected.includes(option.id),
    }));
    openChoicePopover({
      anchor,
      placeholder: isComponents ? 'Search components' : 'Search fix versions',
      emptyText: isComponents ? 'No components found' : 'No fix versions found',
      multi: true,
      options: choices,
      onSave: async (selectedIds) => {
        await applyFieldUpdate(item, field, selectedIds, isComponents ? 'components' : 'fix versions');
      },
    });
  };

  const renderInlineFieldEditor = (field: EditableField, edit: InlineEdit): HTMLElement => {
    const wrap = el('div', field === 'summary' ? 'oc-inline-field oc-inline-title' : 'oc-inline-field');
    const setValue = (value: string): void => {
      if (inlineEdit && inlineEdit.field === field) inlineEdit.value = value;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelInlineEdit();
      } else if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void saveInlineEdit();
      }
    };
    const actions = el('div', 'oc-inline-actions');
    mountButton(actions, {
      label: 'Save',
      size: 'xs',
      loading: inlineSaving,
      onClick: () => void saveInlineEdit(),
    });
    mountButton(actions, {
      label: 'Cancel',
      variant: 'ghost',
      size: 'xs',
      disabled: inlineSaving,
      onClick: () => cancelInlineEdit(),
    });
    const customField = customFieldOf(edit.meta, field);
    if (customField) {
      const wrap = el('div', 'oc-inline-field');
      const setText = (value: string): void => {
        if (inlineEdit && inlineEdit.field === field) inlineEdit.value = value;
      };
      const setSelected = (values: string[]): void => {
        if (inlineEdit && inlineEdit.field === field) inlineEdit.selected = values;
      };
      if (customField.kind === 'textarea') {
        const fieldWrap = el('div');
        wrap.append(fieldWrap);
        mountTextField(fieldWrap, {
          label: customField.name,
          value: edit.value,
          multiline: true,
          rows: 5,
          placeholder: customField.name,
          helper: 'Markdown is converted to Jira wiki markup on save.',
          disabled: inlineSaving,
          onChange: setText,
        });
        const area = fieldWrap.querySelector('textarea');
        if (area) {
          area.dataset.inlineInput = 'true';
          area.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelInlineEdit();
            } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void saveInlineEdit();
            }
          });
        }
        if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
        wrap.append(actions);
        return wrap;
      }
      const row = el('div', 'oc-inline-row');
      if (customField.kind === 'select') {
        const select = el('select', 'oc-sdk-input') as HTMLSelectElement;
        select.dataset.inlineInput = 'true';
        select.disabled = inlineSaving;
        if (!customField.required) {
          const blank = document.createElement('option');
          blank.value = '';
          blank.textContent = 'None';
          select.append(blank);
        }
        for (const option of customField.options) {
          const node = document.createElement('option');
          node.value = option.id;
          node.textContent = option.name;
          if (option.id === edit.value) node.selected = true;
          select.append(node);
        }
        if (edit.value !== '' && !customField.options.some((option) => option.id === edit.value)) {
          const node = document.createElement('option');
          node.value = edit.value;
          node.textContent = edit.value;
          node.selected = true;
          select.append(node);
        }
        select.addEventListener('change', () => setText(select.value));
        select.addEventListener('keydown', onKeyDown);
        row.append(select);
      } else if (customField.kind === 'multiselect') {
        const select = el('select', 'oc-sdk-input') as HTMLSelectElement;
        select.multiple = true;
        select.dataset.inlineInput = 'true';
        select.disabled = inlineSaving;
        select.size = Math.min(4, Math.max(2, customField.options.length));
        for (const option of customField.options) {
          const node = document.createElement('option');
          node.value = option.id;
          node.textContent = option.name;
          if (edit.selected.includes(option.id)) node.selected = true;
          select.append(node);
        }
        select.addEventListener('change', () => {
          const values = Array.from(select.options).filter((option) => option.selected).map((option) => option.value);
          setSelected(values);
        });
        select.addEventListener('keydown', onKeyDown);
        row.append(select);
      } else {
        const input = el('input', 'oc-sdk-input') as HTMLInputElement;
        input.type = customField.kind === 'date' ? 'date' : customField.kind === 'number' ? 'number' : 'text';
        input.value = edit.value;
        input.disabled = inlineSaving;
        input.dataset.inlineInput = 'true';
        input.placeholder = customField.kind === 'user' ? 'Username' : customField.name;
        input.addEventListener('input', () => setText(input.value));
        input.addEventListener('keydown', onKeyDown);
        row.append(input);
      }
      row.append(actions);
      wrap.append(row);
      if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
      return wrap;
    }
    if (field === 'description') {
      const fieldWrap = el('div');
      wrap.append(fieldWrap);
      mountTextField(fieldWrap, {
        label: 'Description',
        value: edit.value,
        multiline: true,
        rows: 8,
        placeholder: 'Markdown',
        helper: 'Markdown is converted to Jira wiki markup on save.',
        disabled: inlineSaving,
        onChange: setValue,
      });
      const area = fieldWrap.querySelector('textarea');
      if (area) {
        area.dataset.inlineInput = 'true';
        area.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            cancelInlineEdit();
          } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void saveInlineEdit();
          }
        });
      }
      if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
      wrap.append(actions);
      return wrap;
    }
    const row = el('div', 'oc-inline-row');
    if (field === 'priority') {
      const select = el('select', 'oc-sdk-input') as HTMLSelectElement;
      select.dataset.inlineInput = 'true';
      select.disabled = inlineSaving;
      for (const option of edit.meta.priorityOptions) {
        const node = document.createElement('option');
        node.value = option.id;
        node.textContent = option.name;
        if (option.id === edit.value) node.selected = true;
        select.append(node);
      }
      select.addEventListener('change', () => setValue(select.value));
      select.addEventListener('keydown', onKeyDown);
      row.append(select);
    } else {
      const input = el('input', 'oc-sdk-input') as HTMLInputElement;
      input.type = 'text';
      input.value = edit.value;
      input.disabled = inlineSaving;
      input.dataset.inlineInput = 'true';
      input.placeholder = field === 'storyPoints'
        ? 'Number'
        : (field === 'dueDate' ? 'YYYY-MM-DD' : 'Summary');
      if (field === 'storyPoints') input.title = 'Leave blank to clear';
      input.addEventListener('input', () => setValue(input.value));
      input.addEventListener('keydown', onKeyDown);
      row.append(input);
    }
    row.append(actions);
    wrap.append(row);
    if (inlineError) wrap.append(el('p', 'oc-inline-error', inlineError));
    return wrap;
  };

  const syncPencilVisibility = (): void => {
    const selected = options.getSelected();
    const meta = selected && inlineMetaKey === selected.identifier ? inlineMeta : null;
    for (const entry of pencilEntries) {
      const editable = meta !== null && isFieldEditable(meta, entry.field);
      entry.button.classList.toggle('oc-hidden', !editable);
    }
  };

  const ensureEditMeta = async (item: GuestTrackerItem): Promise<void> => {
    if (!options.isConnected()) return;
    if (inlineMetaKey === item.identifier && inlineMeta) {
      syncPencilVisibility();
      return;
    }
    if (metaFailed.has(item.identifier)) {
      syncPencilVisibility();
      return;
    }
    let pending = metaRequests.get(item.identifier);
    if (!pending) {
      pending = options.api.meta(item).then((meta) => {
        if (options.getSelected()?.identifier === item.identifier) {
          inlineMetaKey = item.identifier;
          inlineMeta = meta;
          metaFailed.delete(item.identifier);
          syncPencilVisibility();
          if (meta.customFields.length > 0) options.onRepaint();
        }
        return meta;
      }).catch(() => {
        metaFailed.add(item.identifier);
        return null;
      }).finally(() => {
        metaRequests.delete(item.identifier);
        if (options.getSelected()?.identifier === item.identifier) syncPencilVisibility();
      });
      metaRequests.set(item.identifier, pending);
    }
    await pending;
  };
  return {
    get inlineEdit() { return inlineEdit; },
    get inlineMeta() { return inlineMeta; },
    get inlineMetaKey() { return inlineMetaKey; },
    get pencilEntries() { return pencilEntries; },
    getCurrentUser: () => currentUser,
    beginPencils: () => { pencilEntries = []; },
    registerPencil: (field: EditableField, button: HTMLButtonElement): HTMLButtonElement => {
      pencilEntries.push({ field, button });
      return button;
    },
    resetEditState: () => {
      inlineEdit = null;
      inlineError = null;
      inlineSaving = false;
    },
    resetIssue: () => {
      inlineEdit = null;
      inlineError = null;
      inlineSaving = false;
      inlineMeta = null;
      inlineMetaKey = null;
    },
    invalidateMeta: (identifier: string) => {
      inlineMeta = null;
      inlineMetaKey = null;
      metaFailed.delete(identifier);
    },
    loadInlineMeta,
    cancelInlineEdit,
    openInlineEdit,
    saveInlineEdit,
    applyFieldUpdate,
    openPopoverField,
    renderInlineFieldEditor,
    syncPencilVisibility,
    ensureEditMeta,
  };
};

export type EditingController = ReturnType<typeof createEditingController>;
