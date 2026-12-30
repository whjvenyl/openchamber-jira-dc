// Create-issue dialog for the Jira panel. Loads Jira create metadata for the
// selected project and issue type, renders its fields, and submits through the
// editing-token service so the panel never sees the PAT.

import type { EditCreateData, EditCreateField, EditCreateMetaData } from '../../src/shared/edit-contract.ts';
import type { PanelClient } from '../client/api.ts';
import { el } from '../ui/dom.ts';
import { mountButton } from '@openchamber/sdk/ui';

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
    let controls: Array<{ def: EditCreateField; read: () => unknown }> = [];
    let loadSeq = 0;
    let submitting = false;
    let closed = false;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const close = (): void => {
      if (closed) return;
      closed = true;
      loadSeq += 1;
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      closeDialog = null;
    };
    document.addEventListener('keydown', onKeyDown, true);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    closeDialog = close;

    const setError = (message: string | null): void => {
      errorLine.textContent = message ?? '';
      errorLine.classList.toggle('oc-hidden', message === null || message.trim() === '');
    };

    const renderField = (def: EditCreateField): HTMLElement => {
      const field = el('label', 'oc-create-field');
      const label = el('span', 'oc-create-field-label', def.name);
      if (def.required) label.append(el('span', 'oc-create-required', ' *'));
      field.append(label);
      if (def.kind === 'textarea') {
        const area = document.createElement('textarea');
        area.className = 'oc-sdk-input';
        area.rows = 4;
        area.value = def.value;
        area.placeholder = def.name;
        field.append(area);
        controls.push({ def, read: () => area.value });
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
        controls.push({ def, read: () => select.value });
        return field;
      }
      if (def.kind === 'multiselect') {
        const select = document.createElement('select');
        select.className = 'oc-sdk-input';
        select.multiple = true;
        select.size = Math.min(4, Math.max(2, def.options.length));
        for (const option of def.options) {
          const node = document.createElement('option');
          node.value = option.id;
          node.textContent = option.name;
          if (def.selected.includes(option.id)) node.selected = true;
          select.append(node);
        }
        field.append(select);
        controls.push({
          def,
          read: () => Array.from(select.options).filter((option) => option.selected).map((option) => option.value),
        });
        return field;
      }
      const input = document.createElement('input');
      input.className = 'oc-sdk-input';
      input.type = def.kind === 'date' ? 'date' : def.kind === 'number' ? 'number' : 'text';
      input.value = def.value;
      input.placeholder = def.kind === 'user' ? 'Username' : def.name;
      field.append(input);
      controls.push({ def, read: () => input.value });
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
        if (Array.isArray(value)) {
          if (value.length > 0 || control.def.required) fields[control.def.id] = value;
        } else if (typeof value === 'string') {
          if (value.trim() !== '' || control.def.required) fields[control.def.id] = value;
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
