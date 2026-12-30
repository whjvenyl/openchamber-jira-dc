// Anchored searchable single/multi-select popover for the issue view's pencil
// editors (assignee, labels, components, fix versions). Reuses the SDK popup
// styling and the grouped select's token matching, with an optional remote
// search and free-text creation for labels.

import { filterGroupedSelectOptions, type GroupedSelectOption } from './select.ts';

export type ChoiceOption = GroupedSelectOption & { selected?: boolean; category?: string | null };

export type ChoicePopoverProps = {
  anchor: HTMLElement;
  placeholder?: string;
  emptyText?: string;
  options: ChoiceOption[];
  multi?: boolean;
  allowCreate?: boolean;
  remoteSearch?: (query: string) => Promise<ChoiceOption[]>;
  onPick?: (option: ChoiceOption) => void;
  onSave?: (selectedIds: string[]) => Promise<void> | void;
  searchable?: boolean;
  variant?: 'default' | 'state';
  renderIcon?: (option: ChoiceOption) => Node | null;
};

export type ChoicePopoverHandle = {
  close: () => void;
  update: (next: Partial<ChoicePopoverProps>) => void;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHECK_PATH = 'M10 15.172l9.192-9.193 1.415 1.414L10 18l-6.364-6.364 1.414-1.414z';
let popupCount = 0;
let activeClose: (() => void) | null = null;

const checkIcon = (): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', CHECK_PATH);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
};

const makeButton = (className: string): HTMLButtonElement => {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  return node;
};

const place = (popup: HTMLElement, anchor: HTMLElement): void => {
  const rect = anchor.getBoundingClientRect();
  popup.style.left = `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8)))}px`;
  popup.style.top = `${Math.round(rect.bottom + 4)}px`;
  const roomBelow = window.innerHeight - rect.bottom - 8;
  if (popup.offsetHeight > roomBelow && rect.top - 8 > roomBelow) {
    popup.style.top = `${Math.max(8, Math.round(rect.top - popup.offsetHeight - 4))}px`;
  }
};

export const openChoicePopover = (initial: ChoicePopoverProps): ChoicePopoverHandle => {
  activeClose?.();
  let props = initial;
  const uid = `oc-choice-${popupCount += 1}`;
  let query = '';
  let activeId: string | null = null;
  let remoteSeq = 0;
  let remoteTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let options: ChoiceOption[] = initial.options.map((option) => ({ ...option }));
  const selected = new Set(options.filter((option) => option.selected).map((option) => option.id));

  const popup = document.createElement('div');
  popup.className = 'oc-sdk oc-sdk-popup oc-choice-popup';
  const variant = initial.variant ?? 'default';
  const searchable = initial.searchable ?? true;
  if (variant !== 'default') popup.dataset.variant = variant;
  const searchSlot = document.createElement('div');
  searchSlot.className = 'oc-sdk-popup-search';
  const search = document.createElement('input');
  search.className = 'oc-sdk-input';
  search.type = 'text';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.placeholder = props.placeholder ?? 'Search';
  search.setAttribute('aria-label', props.placeholder ?? 'Search');
  searchSlot.append(search);
  const listbox = document.createElement('div');
  listbox.className = 'oc-choice-list';
  listbox.setAttribute('role', variant === 'state' ? 'menu' : 'listbox');
  if (variant !== 'state') listbox.setAttribute('aria-multiselectable', props.multi ? 'true' : 'false');
  listbox.tabIndex = 0;
  if (searchable) popup.append(searchSlot);
  popup.append(listbox);

  const footer = document.createElement('div');
  footer.className = 'oc-choice-footer';
  const errorLine = document.createElement('span');
  errorLine.className = 'oc-choice-error';
  const saveButton = makeButton('oc-sdk-btn');
  saveButton.dataset.size = 'xs';
  saveButton.dataset.variant = 'default';
  const saveLabel = document.createElement('span');
  saveLabel.className = 'oc-sdk-btn-label';
  saveLabel.textContent = 'Save';
  saveButton.append(saveLabel);
  const cancelButton = makeButton('oc-sdk-btn');
  cancelButton.dataset.size = 'xs';
  cancelButton.dataset.variant = 'ghost';
  const cancelLabel = document.createElement('span');
  cancelLabel.className = 'oc-sdk-btn-label';
  cancelLabel.textContent = 'Cancel';
  cancelButton.append(cancelLabel);
  if (props.multi) popup.append(footer);

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (activeClose === close) activeClose = null;
    if (remoteTimer) clearTimeout(remoteTimer);
    remoteSeq += 1;
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
    popup.remove();
  };

  const setActive = (id: string | null): void => {
    activeId = id;
    for (const child of Array.from(listbox.children)) {
      if (!(child instanceof HTMLElement) || !child.classList.contains('oc-sdk-option')) continue;
      child.dataset.active = child.dataset.optionId === id ? 'true' : 'false';
    }
  };

  const pick = (option: ChoiceOption): void => {
    if (props.multi) {
      if (selected.has(option.id)) selected.delete(option.id);
      else selected.add(option.id);
      activeId = option.id;
      paintOptions();
      search.focus();
      return;
    }
    close();
    props.onPick?.(option);
  };

  const createRow = (label: string): HTMLButtonElement => {
    const button = makeButton('oc-sdk-option oc-choice-create');
    button.dataset.optionId = `create:${label}`;
    const span = document.createElement('span');
    span.className = 'oc-sdk-option-label';
    span.textContent = `Create “${label}”`;
    button.append(span);
    button.addEventListener('click', () => {
      if (props.multi) {
        selected.add(label);
        if (!options.some((option) => option.id === label)) {
          options = [...options, { id: label, label }];
        }
        query = '';
        search.value = '';
        paintOptions();
        search.focus();
      } else {
        close();
        props.onPick?.({ id: label, label });
      }
    });
    return button;
  };

  const paintOptions = (): void => {
    while (listbox.firstChild) listbox.removeChild(listbox.firstChild);
    const visible = filterGroupedSelectOptions(options, query);
    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'oc-sdk-popup-empty';
      empty.textContent = props.emptyText ?? 'No matches';
      listbox.append(empty);
    }
    for (const option of visible) {
      const node = makeButton('oc-sdk-option');
      node.id = `${uid}-${option.id}`;
      node.dataset.optionId = option.id;
      const isState = variant === 'state';
      node.setAttribute('role', isState ? 'menuitem' : 'option');
      node.tabIndex = -1;
      node.disabled = Boolean(option.disabled);
      const original = options.find((entry) => entry.id === option.id);
      const isSelected = props.multi ? selected.has(option.id) : Boolean(original?.selected);
      if (!isState) node.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (!isState) node.dataset.mark = 'check';
      if (isState) {
        const iconSlot = document.createElement('span');
        iconSlot.className = 'oc-choice-icon';
        const rendered = props.renderIcon?.(option) ?? null;
        if (rendered) iconSlot.append(rendered);
        node.append(iconSlot);
      }
      const label = document.createElement('span');
      label.className = 'oc-sdk-option-label';
      label.textContent = option.label;
      node.append(label);
      if (option.hint) {
        const hint = document.createElement('span');
        hint.className = 'oc-sdk-option-hint';
        hint.textContent = option.hint;
        node.append(hint);
      }
      if (!isState) {
        const check = document.createElement('span');
        check.className = 'oc-sdk-option-check';
        check.append(checkIcon());
        node.append(check);
      }
      if (!option.disabled) {
        node.addEventListener('pointerenter', () => setActive(option.id));
      }
      node.addEventListener('click', () => pick(option));
      listbox.append(node);
    }
    const trimmed = query.trim();
    const hasExact = options.some((option) => option.label.toLowerCase() === trimmed.toLowerCase());
    if (props.allowCreate && trimmed !== '' && !hasExact) {
      listbox.append(createRow(trimmed));
    }
    const enabled = visible.filter((option) => !option.disabled);
    if (activeId && enabled.some((option) => option.id === activeId)) setActive(activeId);
    else setActive(enabled[0]?.id ?? null);
  };

  const emitRemote = (value: string): void => {
    if (!props.remoteSearch) return;
    if (remoteTimer) clearTimeout(remoteTimer);
    const seq = ++remoteSeq;
    const trimmed = value.trim();
    if (trimmed === '') return;
    remoteTimer = setTimeout(async () => {
      if (seq !== remoteSeq || closed) return;
      try {
        const extra = await props.remoteSearch?.(trimmed);
        if (!extra || seq !== remoteSeq || closed) return;
        let changed = false;
        for (const option of extra) {
          if (!options.some((existing) => existing.id === option.id)) {
            options = [...options, option];
            changed = true;
          }
        }
        if (changed) paintOptions();
      } catch {
        // Keep local options when remote lookup fails.
      }
    }, 180);
  };

  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && popup.contains(event.target)) return;
    if (event.target instanceof Node && props.anchor.contains(event.target)) return;
    close();
  };
  const onScroll = (event: Event): void => {
    if (event.target instanceof Node && popup.contains(event.target)) return;
    close();
  };

  const onSearchInput = (): void => {
    query = search.value;
    paintOptions();
    emitRemote(query);
  };
  const onSearchKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      props.anchor.focus();
      return;
    }
    const enabled = filterGroupedSelectOptions(options, query).filter((option) => !option.disabled);
    if (enabled.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = enabled.findIndex((option) => option.id === activeId);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = index < 0
        ? (delta > 0 ? 0 : enabled.length - 1)
        : Math.min(enabled.length - 1, Math.max(0, index + delta));
      setActive(enabled[nextIndex]?.id ?? null);
      const nextId = enabled[nextIndex]?.id ?? null;
      const node = Array.from(listbox.children).find((child): child is HTMLElement =>
        child instanceof HTMLElement && child.dataset.optionId === nextId);
      node?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter' && activeId) {
      event.preventDefault();
      const option = enabled.find((entry) => entry.id === activeId);
      if (option) pick(option);
    }
  };

  saveButton.addEventListener('click', () => {
    saveButton.disabled = true;
    errorLine.textContent = '';
    const result = props.onSave?.([...selected]);
    if (result && typeof result.then === 'function') {
      result.then(() => close()).catch((error) => {
        saveButton.disabled = false;
        errorLine.textContent = error instanceof Error ? error.message : 'Could not save.';
      });
    } else {
      close();
    }
  });
  cancelButton.addEventListener('click', () => {
    close();
    props.anchor.focus();
  });

  if (props.multi) {
    const spacer = document.createElement('span');
    spacer.className = 'oc-choice-spacer';
    footer.append(errorLine, spacer, saveButton, cancelButton);
  }
  if (searchable) {
    search.addEventListener('input', onSearchInput);
    search.addEventListener('keydown', onSearchKey);
  }
  listbox.addEventListener('keydown', onSearchKey);
  document.body.append(popup);
  paintOptions();
  place(popup, props.anchor);
  activeClose = close;
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', onScroll, true);
  if (searchable) search.focus();
  else listbox.focus();

  return {
    close,
    update: (next) => {
      props = { ...props, ...next };
      if (next.options) {
        options = next.options.map((option) => ({ ...option }));
        selected.clear();
        for (const option of options) if (option.selected) selected.add(option.id);
      }
      if (next.placeholder) search.placeholder = next.placeholder;
      paintOptions();
    },
  };
};
