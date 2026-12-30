// Grouped searchable select for the Jira panel. Mirrors the OpenChamber SDK
// select markup and popup behavior, with token/order-independent matching over
// label, hint and id so names like "Rivera Alex" match "alex riv", plus a
// callback for on-demand remote searches (the SDK select filters locally only).

export type GroupedSelectOption = {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
};

export type GroupedSelectProps = {
  label?: string;
  value: string | null;
  options: GroupedSelectOption[];
  onChange: (id: string) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  onSearch?: (query: string) => void;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  loadMoreLabel?: string;
  onClose?: () => void;
};

export type GroupedSelectHandle = {
  update: (next: Partial<GroupedSelectProps>) => void;
  dispose: () => void;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const CHEVRON_PATH = 'M12 13.172l4.95-4.95 1.414 1.414L12 16 5.636 9.636 7.05 8.222z';
const CHECK_PATH = 'M10 15.172l9.192-9.193 1.415 1.414L10 18l-6.364-6.364 1.414-1.414z';

const fold = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const optionSearchText = (option: GroupedSelectOption, headerLabel = ''): string =>
  fold(`${option.label} ${option.hint ?? ''} ${headerLabel} ${option.id.replace(/^(?:user|group):/, '')}`);

export const filterGroupedSelectOptions = (
  options: readonly GroupedSelectOption[],
  query: string,
): GroupedSelectOption[] => {
  const tokens = fold(query).split(/\s+/).filter((token) => token !== '');
  if (tokens.length === 0) return [...options];
  const result: GroupedSelectOption[] = [];
  let header: GroupedSelectOption | null = null;
  let headerAdded = false;
  for (const option of options) {
    if (option.disabled) {
      header = option;
      headerAdded = false;
      continue;
    }
    const text = optionSearchText(option, header?.label ?? '');
    if (!tokens.every((token) => text.includes(token))) continue;
    if (header && !headerAdded) {
      result.push(header);
      headerAdded = true;
    }
    result.push(option);
  }
  return result;
};

let selectCount = 0;

const svgIcon = (pathData: string, className: string, size: number): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', pathData);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
};

const clearNode = (node: Element): void => {
  while (node.firstChild) node.removeChild(node.firstChild);
};

const setText = (node: Element, text: string | null | undefined): void => {
  const next = text ?? '';
  if (node.textContent !== next) node.textContent = next;
};

const makeButton = (className: string): HTMLButtonElement => {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  return node;
};

const placePopup = (popup: HTMLElement, trigger: HTMLElement): void => {
  const rect = trigger.getBoundingClientRect();
  popup.style.minWidth = `${Math.round(rect.width)}px`;
  popup.style.left = `${Math.round(rect.left)}px`;
  popup.style.top = `${Math.round(rect.bottom + 4)}px`;
  const height = popup.offsetHeight;
  const roomBelow = window.innerHeight - rect.bottom - 8;
  if (height > roomBelow && rect.top - 8 > roomBelow) {
    popup.style.top = `${Math.max(8, Math.round(rect.top - 4 - height))}px`;
  }
  const overflow = rect.left + popup.offsetWidth - window.innerWidth + 8;
  if (overflow > 0) {
    popup.style.left = `${Math.max(8, Math.round(rect.left - overflow))}px`;
  }
};

const openPopup = (
  host: Element,
  trigger: HTMLElement,
  popup: HTMLElement,
  close: () => void,
): (() => void) => {
  host.append(popup);
  placePopup(popup, trigger);
  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && host.contains(event.target)) return;
    close();
  };
  const onResize = (): void => close();
  const onScroll = (event: Event): void => {
    if (event.target instanceof Node && popup.contains(event.target)) return;
    close();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', onScroll, true);
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', onScroll, true);
    popup.remove();
  };
};

export const mountGroupedSelect = (root: Element, initial: GroupedSelectProps): GroupedSelectHandle => {
  let props = initial;
  const uid = `oc-panel-select-${selectCount += 1}`;
  const wrap = document.createElement('div');
  wrap.className = 'oc-sdk oc-sdk-select';
  const caption = document.createElement('span');
  caption.className = 'oc-sdk-field-label';
  caption.id = `${uid}-label`;
  const trigger = makeButton('oc-sdk-trigger');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-labelledby', caption.id);
  const value = document.createElement('span');
  value.className = 'oc-sdk-trigger-value';
  trigger.append(value, svgIcon(CHEVRON_PATH, 'oc-sdk-trigger-chevron', 14));
  wrap.append(caption, trigger);
  root.append(wrap);

  let query = '';
  let activeId: string | null = null;
  let closePopup: (() => void) | null = null;
  const popup = document.createElement('div');
  popup.className = 'oc-sdk oc-sdk-popup';
  const searchSlot = document.createElement('div');
  searchSlot.className = 'oc-sdk-popup-search';
  const search = document.createElement('input');
  search.className = 'oc-sdk-input';
  search.type = 'text';
  search.autocomplete = 'off';
  search.spellcheck = false;
  searchSlot.append(search);
  const listbox = document.createElement('div');
  listbox.setAttribute('role', 'listbox');
  listbox.tabIndex = -1;
  popup.append(listbox);
  const loadMore = makeButton('oc-sdk-load-more');
  loadMore.textContent = 'Load more';
  loadMore.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!props.loadingMore) props.onLoadMore?.();
  });
  popup.append(loadMore);

  const visible = (): GroupedSelectOption[] =>
    filterGroupedSelectOptions(props.options, props.searchable ? query : '');
  const focusOwner = (): HTMLElement => (props.searchable ? search : listbox);

  const setActive = (id: string | null): void => {
    activeId = id;
    let activeNode: HTMLElement | null = null;
    for (const child of Array.from(listbox.children)) {
      if (!(child instanceof HTMLElement) || !child.classList.contains('oc-sdk-option')) continue;
      const on = child.dataset.optionId === id;
      child.dataset.active = on ? 'true' : 'false';
      if (on) activeNode = child;
    }
    const owner = focusOwner();
    if (activeNode) {
      owner.setAttribute('aria-activedescendant', activeNode.id);
      activeNode.scrollIntoView?.({ block: 'nearest' });
    } else {
      owner.removeAttribute('aria-activedescendant');
    }
  };

  const pick = (id: string): void => {
    close();
    trigger.focus();
    if (id !== props.value) props.onChange(id);
  };

  const createOption = (option: GroupedSelectOption): HTMLButtonElement => {
    const node = makeButton('oc-sdk-option');
    node.id = `${uid}-${option.id}`;
    node.dataset.optionId = option.id;
    node.setAttribute('role', 'option');
    node.tabIndex = -1;
    node.disabled = Boolean(option.disabled);
    node.setAttribute('aria-selected', option.id === props.value ? 'true' : 'false');
    node.dataset.mark = 'check';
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
    const check = document.createElement('span');
    check.className = 'oc-sdk-option-check';
    check.append(svgIcon(CHECK_PATH, '', 14));
    node.append(check);
    if (!option.disabled) {
      node.addEventListener('pointerenter', () => setActive(option.id));
      node.addEventListener('click', () => pick(option.id));
    }
    return node;
  };

  const paintOptions = (): void => {
    clearNode(listbox);
    const options = visible();
    if (options.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'oc-sdk-popup-empty';
      empty.textContent = 'No matches';
      listbox.append(empty);
    } else {
      for (const option of options) listbox.append(createOption(option));
    }
    const enabled = options.filter((option) => !option.disabled);
    const keepActive = activeId !== null && enabled.some((option) => option.id === activeId);
    const next = keepActive
      ? activeId
      : (enabled.find((option) => option.id === props.value)?.id ?? enabled[0]?.id ?? null);
    setActive(next);
  };

  const close = (): void => {
    const wasOpen = closePopup !== null;
    const dispose = closePopup;
    closePopup = null;
    dispose?.();
    query = '';
    search.value = '';
    trigger.setAttribute('aria-expanded', 'false');
    if (wasOpen) props.onClose?.();
  };

  const open = (): void => {
    if (closePopup || props.disabled) return;
    activeId = props.value;
    search.placeholder = props.searchPlaceholder ?? 'Search';
    search.setAttribute('aria-label', props.searchPlaceholder ?? props.label ?? 'Search');
    if (props.searchable) popup.prepend(searchSlot);
    else searchSlot.remove();
    paintOptions();
    closePopup = openPopup(wrap, trigger, popup, close);
    trigger.setAttribute('aria-expanded', 'true');
    focusOwner().focus();
  };

  const onTriggerClick = (): void => {
    if (closePopup) close();
    else open();
  };

  const onTriggerKey = (event: KeyboardEvent): void => {
    if (!closePopup && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      open();
    }
  };

  const moveActive = (dir: 'next' | 'previous' | 'first' | 'last'): void => {
    const enabled = visible().filter((option) => !option.disabled);
    if (enabled.length === 0) return;
    if (dir === 'first') {
      setActive(enabled[0]?.id ?? null);
      return;
    }
    if (dir === 'last') {
      setActive(enabled[enabled.length - 1]?.id ?? null);
      return;
    }
    const index = enabled.findIndex((option) => option.id === activeId);
    const nextIndex = index < 0
      ? (dir === 'next' ? 0 : enabled.length - 1)
      : Math.min(enabled.length - 1, Math.max(0, index + (dir === 'next' ? 1 : -1)));
    setActive(enabled[nextIndex]?.id ?? null);
  };

  const onPopupKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || (event.ctrlKey && event.key.toLowerCase() === 'n')) {
      event.preventDefault();
      moveActive('next');
    } else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key.toLowerCase() === 'p')) {
      event.preventDefault();
      moveActive('previous');
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveActive('first');
    } else if (event.key === 'End') {
      event.preventDefault();
      moveActive('last');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeId) pick(activeId);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
      trigger.focus();
    } else if (props.searchable && event.target !== search && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      search.focus();
    }
  };

  const onSearchInput = (): void => {
    query = search.value;
    paintOptions();
    props.onSearch?.(query);
  };

  const onFocusOut = (event: FocusEvent): void => {
    if (closePopup && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget))) close();
  };

  const paint = (): void => {
    setText(caption, props.label);
    caption.hidden = !props.label;
    const current = props.options.find((option) => option.id === props.value);
    setText(value, current?.label ?? props.placeholder ?? 'Select');
    value.dataset.empty = current ? 'false' : 'true';
    trigger.disabled = Boolean(props.disabled);
    loadMore.hidden = !props.onLoadMore;
    loadMore.disabled = Boolean(props.loadingMore);
    loadMore.textContent = props.loadingMore ? 'Loading…' : (props.loadMoreLabel ?? 'Load more');
    if (closePopup) paintOptions();
  };

  trigger.addEventListener('click', onTriggerClick);
  trigger.addEventListener('keydown', onTriggerKey);
  popup.addEventListener('keydown', onPopupKey);
  search.addEventListener('input', onSearchInput);
  wrap.addEventListener('focusout', onFocusOut);
  paint();

  return {
    update: (next) => {
      props = { ...props, ...next };
      paint();
    },
    dispose: () => {
      close();
      trigger.removeEventListener('click', onTriggerClick);
      trigger.removeEventListener('keydown', onTriggerKey);
      popup.removeEventListener('keydown', onPopupKey);
      search.removeEventListener('input', onSearchInput);
      wrap.removeEventListener('focusout', onFocusOut);
      wrap.remove();
    },
  };
};
