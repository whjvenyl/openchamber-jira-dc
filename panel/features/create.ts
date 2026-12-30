// Create-issue dialog for the Jira panel. Loads Jira create metadata for the
// selected project and issue type, renders its fields, and submits through the
// editing-token service so the panel never sees the PAT.

import type { EditCreateData, EditCreateField, EditCreateMetaData } from '../../src/shared/edit-contract.ts';
import type { PanelClient } from '../client/api.ts';
import { el } from '../ui/dom.ts';
import { mountButton } from '@openchamber/sdk/ui';
import { openChoicePopover, type ChoiceOption } from '../ui/choice-popover.ts';
import { focusableElements, pushOverlay } from '../ui/keyboard.ts';

export type CreateControllerOptions = {
  api: PanelClient;
  isConnected: () => boolean;
  getIssueUrl: () => string | null;
  getDefaultProject: () => string | null;
  toast: (options: { kind: 'info' | 'success' | 'error'; message: string }) => Promise<void> | void;
  onCreated: (result: EditCreateData) => Promise<void> | void;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createCreateController = (options: CreateControllerOptions) => {
  let closeDialog: (() => void) | null = null;

  const open = (): void => {
    if (closeDialog) return;
    if (!options.isConnected()) {
      void Promise.resolve(options.toast({ kind: 'error', message: 'Connect Jira before creating an issue.' })).catch(() => {});
      return;
    }
    const issueUrl = options.getIssueUrl();
    if (!issueUrl) {
      void Promise.resolve(options.toast({ kind: 'error', message: 'Load a Jira issue first so the panel knows your Jira server.' })).catch(() => {});
      return;
    }

    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let unregisterOverlay = (): void => {};
    const overlay = el('div', 'oc-create-overlay');
    const dialog = el('div', 'oc-create-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Create Jira issue');
    const header = el('div', 'oc-create-head');
    header.append(el('h2', 'oc-create-title', 'Create Jira issue'));
    const closeButton = mountButton(header, {
      label: 'Close',
      variant: 'ghost',
      size: 'xs',
      onClick: () => close(),
    });
    const body = el('div', 'oc-create-body');
    const selects = el('div', 'oc-create-selects');
    const projectField = el('label', 'oc-create-field');
    projectField.append(el('span', 'oc-create-field-label', 'Project'));
    const projectSelect = document.createElement('select');
    projectSelect.className = 'oc-sdk-input';
    projectSelect.setAttribute('aria-label', 'Project');
    projectField.append(projectSelect);
    const typeField = el('label', 'oc-create-field');
    typeField.append(el('span', 'oc-create-field-label', 'Issue type'));
    const typeSelect = document.createElement('select');
    typeSelect.className = 'oc-sdk-input';
    typeSelect.setAttribute('aria-label', 'Issue type');
    typeField.append(typeSelect);
    selects.append(projectField, typeField);
    const loadingLine = el('p', 'oc-muted oc-hidden', 'Loading create fields…');
    const fieldsBox = el('div', 'oc-create-fields');
    const errorLine = el('p', 'oc-inline-error oc-hidden');
    body.append(selects, loadingLine, fieldsBox, errorLine);
    const actions = el('div', 'oc-create-actions');
    const createButton = mountButton(actions, {
      label: 'Create issue',
      size: 'sm',
      disabled: true,
      onClick: () => void submit(),
    });
    mountButton(actions, {
      label: 'Cancel',
      variant: 'ghost',
      size: 'sm',
      onClick: () => close(),
    });
    dialog.append(header, body, actions);
    overlay.append(dialog);
    document.body.append(overlay);

    let meta: EditCreateMetaData | null = null;
    let controls: Array<{ def: EditCreateField; read: () => unknown; focus?: () => void }> = [];
    let loadSeq = 0;
    let submitting = false;
    let closed = false;

    const close = (): void => {
      if (closed) return;
      closed = true;
      loadSeq += 1;
      unregisterOverlay();
      overlay.remove();
      closeDialog = null;
      if (opener && opener.isConnected) opener.focus();
    };
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    unregisterOverlay = pushOverlay({
      id: 'create-issue',
      getFocusable: () => focusableElements(dialog),
      onEscape: close,
    });
    closeDialog = close;

    const setError = (message: string | null): void => {
      errorLine.textContent = message ?? '';
      errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
    };

    const onFieldKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        void submit();
      }
    };

    const renderField = (def: EditCreateField): HTMLElement => {
      const field = el('label', 'oc-create-field');
      const label = el('span', 'oc-create-field-label', def.name);
      if (def.required) label.append(el('span', 'oc-create-required', ' *'));
      field.append(label);

      if (def.id === 'labels') {
        let selectedLabels = def.selected.length > 0
          ? [...def.selected]
          : def.value.split(',').map((value) => value.trim()).filter((value) => value !== '');
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'oc-sdk-input oc-create-picker';
        trigger.dataset.createField = 'labels';
        const paint = (): void => {
          trigger.textContent = selectedLabels.length > 0 ? selectedLabels.join(', ') : 'Choose labels';
          trigger.dataset.empty = selectedLabels.length > 0 ? 'false' : 'true';
        };
        paint();
        trigger.addEventListener('click', () => {
          void (async () => {
            const isSelected = (labelName: string): boolean =>
              selectedLabels.some((entry) => entry.toLowerCase() === labelName.toLowerCase());
            const labelOptions: ChoiceOption[] = selectedLabels.map((labelName) => ({
              id: labelName, label: labelName, selected: true,
            }));
            try {
              const answer = await options.api.labels({ issueUrl, query: '' });
              for (const labelName of answer.labels) {
                const trimmed = labelName.trim();
                if (trimmed === '' || labelOptions.some((entry) => entry.id.toLowerCase() === trimmed.toLowerCase())) continue;
                labelOptions.push({ id: trimmed, label: trimmed, selected: isSelected(trimmed) });
              }
            } catch {
              // Existing selections are still editable when label suggestions fail.
            }
            openChoicePopover({
              anchor: trigger,
              placeholder: 'Search labels',
              emptyText: 'No labels found',
              multi: true,
              allowCreate: true,
              options: labelOptions,
              remoteSearch: async (query) => {
                const trimmed = query.trim();
                if (trimmed === '') return [];
                try {
                  const answer = await options.api.labels({ issueUrl, query: trimmed });
                  return answer.labels
                    .map((labelName) => labelName.trim())
                    .filter((labelName) => labelName !== '')
                    .map((labelName) => ({ id: labelName, label: labelName, selected: isSelected(labelName) }));
                } catch {
                  return [];
                }
              },
              onSave: (ids) => {
                selectedLabels = [...new Set(ids.map((id) => id.trim()).filter((id) => id !== ''))];
                paint();
              },
            });
          })();
        });
        field.append(trigger);
        controls.push({
          def,
          read: () => [...selectedLabels],
          focus: () => trigger.focus(),
        });
        return field;
      }

      if (def.kind === 'textarea') {
        const area = document.createElement('textarea');
        area.className = 'oc-sdk-input';
        area.rows = 4;
        area.value = def.value;
        area.placeholder = def.name;
        area.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void submit();
          }
        });
        field.append(area);
        controls.push({ def, read: () => area.value, focus: () => area.focus() });
        return field;
      }

      if (def.kind === 'select') {
        const select = document.createElement('select');
        select.className = 'oc-sdk-input';
        if (!def.required) {
          const blank = document.createElement('option');
          blank.value = '';
          blank.textContent = 'None';
          select.append(blank);
        }
        for (const option of def.options) {
          const node = document.createElement('option');
          node.value = option.id;
          node.textContent = option.name;
          if (option.id === def.value) node.selected = true;
          select.append(node);
        }
        if (def.value !== '' && !def.options.some((option) => option.id === def.value)) {
          const node = document.createElement('option');
          node.value = def.value;
          node.textContent = def.value;
          node.selected = true;
          select.append(node);
        }
        field.append(select);
        controls.push({ def, read: () => select.value, focus: () => select.focus() });
        return field;
      }

      if (def.kind === 'multiselect') {
        const group = el('div', 'oc-create-checkboxes');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', def.name);
        if (def.options.length === 0) {
          group.append(el('span', 'oc-muted', 'No options available.'));
        }
        for (const option of def.options) {
          const row = el('label', 'oc-create-check');
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = option.id;
          checkbox.checked = def.selected.includes(option.id);
          row.append(checkbox, el('span', undefined, option.name));
          group.append(row);
        }
        field.append(group);
        controls.push({
          def,
          read: () => Array.from(group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
            .filter((checkbox) => checkbox.checked)
            .map((checkbox) => checkbox.value),
          focus: () => group.querySelector<HTMLInputElement>('input[type="checkbox"]')?.focus(),
        });
        return field;
      }

      if (def.kind === 'user') {
        const wrap = el('div', 'oc-create-user');
        const input = document.createElement('input');
        input.className = 'oc-sdk-input';
        input.type = 'text';
        input.value = def.value;
        input.placeholder = 'Username';
        input.addEventListener('keydown', onFieldKeyDown);
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'oc-link-btn oc-create-pick';
        pick.textContent = 'Pick';
        pick.title = `Pick ${def.name}`;
        pick.setAttribute('aria-label', `Pick ${def.name}`);
        pick.addEventListener('click', (event) => {
          event.preventDefault();
          void (async () => {
            pick.disabled = true;
            try {
              const project = projectSelect.value || undefined;
              const toOption = (person: { username: string; name: string }): ChoiceOption => ({
                id: `user:${person.username}`,
                label: person.name,
                hint: person.username,
                selected: person.username.toLowerCase() === input.value.trim().toLowerCase(),
              });
              const answer = await options.api.people({ issueUrl, ...(project ? { project } : {}), query: '' });
              openChoicePopover({
                anchor: pick,
                placeholder: 'Search people',
                emptyText: 'No people found',
                options: answer.people.map(toOption),
                remoteSearch: async (query) => {
                  const trimmed = query.trim();
                  if (trimmed === '') return [];
                  try {
                    const found = await options.api.people({ issueUrl, ...(project ? { project } : {}), query: trimmed });
                    return found.people.map(toOption);
                  } catch {
                    return [];
                  }
                },
                onPick: (option) => {
                  input.value = option.id.replace(/^user:/, '');
                  input.dispatchEvent(new Event('input', { bubbles: true }));
                },
              });
            } catch (error) {
              setError(errorText(error));
            } finally {
              pick.disabled = false;
            }
          })();
        });
        wrap.append(input, pick);
        field.append(wrap);
        controls.push({ def, read: () => input.value, focus: () => input.focus() });
        return field;
      }

      const input = document.createElement('input');
      input.className = 'oc-sdk-input';
      input.type = def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : 'text';
      input.value = def.value;
      input.placeholder = def.name;
      input.addEventListener('keydown', onFieldKeyDown);
      field.append(input);
      controls.push({ def, read: () => input.value, focus: () => input.focus() });
      return field;
    };

    const renderMeta = (): void => {
      if (!meta) return;
      projectSelect.replaceChildren();
      for (const project of meta.projects) {
        const node = document.createElement('option');
        node.value = project.key;
        node.textContent = `${project.key} — ${project.name}`;
        if (project.key === meta.projectKey) node.selected = true;
        projectSelect.append(node);
      }
      typeSelect.replaceChildren();
      for (const type of meta.issueTypes) {
        const node = document.createElement('option');
        node.value = type.id;
        node.textContent = type.name;
        if (type.id === meta.issueTypeId) node.selected = true;
        typeSelect.append(node);
      }
      projectSelect.disabled = false;
      typeSelect.disabled = false;
      fieldsBox.replaceChildren();
      controls = [];
      for (const def of meta.fields) fieldsBox.append(renderField(def));
      createButton.update({ disabled: meta.fields.length === 0 });
    };

    const loadMeta = async (project?: string, issueType?: string): Promise<void> => {
      const seq = ++loadSeq;
      setError(null);
      loadingLine.classList.remove('oc-hidden');
      fieldsBox.replaceChildren();
      controls = [];
      projectSelect.disabled = true;
      typeSelect.disabled = true;
      createButton.update({ disabled: true });
      const request = {
        issueUrl,
        ...(project && project.trim() !== '' ? { project } : {}),
        ...(issueType && issueType.trim() !== '' ? { issueType } : {}),
      };
      try {
        const answer = await options.api.createMeta(request);
        if (closed || seq !== loadSeq) return;
        meta = answer;
        renderMeta();
      } catch (error) {
        if (closed || seq !== loadSeq) return;
        meta = null;
        setError(errorText(error));
      } finally {
        if (!closed && seq === loadSeq) {
          loadingLine.classList.add('oc-hidden');
          if (meta && meta.fields.length === 0) createButton.update({ disabled: false });
        }
      }
    };

    projectSelect.addEventListener('change', () => {
      if (submitting) return;
      void loadMeta(projectSelect.value);
    });
    typeSelect.addEventListener('change', () => {
      if (submitting) return;
      void loadMeta(projectSelect.value || meta?.projectKey || undefined, typeSelect.value);
    });

    const submit = async (): Promise<void> => {
      if (submitting || !meta) return;
      const project = projectSelect.value;
      const issueType = typeSelect.value;
      if (project === '' || issueType === '') {
        setError('Choose a project and issue type.');
        return;
      }
      const fields: Record<string, unknown> = {};
      for (const control of controls) {
        const value = control.read();
        const empty = Array.isArray(value) ? value.length === 0 : String(value ?? '').trim() === '';
        if (control.def.required && empty) {
          setError(`${control.def.name} is required.`);
          control.focus?.();
          return;
        }
        if (Array.isArray(value)) {
          if (value.length > 0) fields[control.def.id] = value;
        } else if (typeof value === 'string' && value.trim() !== '') {
          fields[control.def.id] = value;
        }
      }
      submitting = true;
      setError(null);
      createButton.update({ loading: true, disabled: true });
      closeButton.update({ disabled: true });
      try {
        const result = await options.api.create({ issueUrl, project, issueType, fields });
        if (closed) return;
        close();
        await Promise.resolve(options.toast({ kind: 'success', message: `Created ${result.identifier}` })).catch(() => {});
        await options.onCreated(result);
      } catch (error) {
        if (closed) return;
        setError(errorText(error));
        submitting = false;
        createButton.update({ loading: false, disabled: false });
        closeButton.update({ disabled: false });
      }
    };

    void loadMeta(options.getDefaultProject() ?? undefined);
  };

  return { open, isOpen: () => closeDialog !== null };
};

export type CreateController = ReturnType<typeof createCreateController>;
