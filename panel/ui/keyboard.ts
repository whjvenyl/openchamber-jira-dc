// Shared keyboard helpers and overlay router for the panel and Jira Board.
// Overlays register in an ordered stack; a single document keydown router
// gives the topmost overlay Escape/Tab/focus-trap priority before global
// shortcuts, palette and list navigation run.

export const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return type !== 'checkbox' && type !== 'radio' && type !== 'button';
  }
  return false;
};

/** Match a single Ctrl/Cmd + key shortcut (OpenChamber's `mod+…` convention). */
export const isModShortcut = (event: KeyboardEvent, key: string): boolean => {
  if (event.altKey || event.shiftKey) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  return event.key.toLowerCase() === key.toLowerCase();
};

export type KeyboardOverlay = {
  id?: string;
  getFocusable?: () => HTMLElement[];
  onKeyDown?: (event: KeyboardEvent) => boolean;
  onEscape?: () => void;
  onTab?: (event: KeyboardEvent) => boolean;
};

type StackEntry = KeyboardOverlay & { owner: Document };

const FOCUSABLE_SELECTOR = 'a[href], button, input, select, textarea, [tabindex]';
const overlayStack: StackEntry[] = [];

const isFocusable = (node: HTMLElement): boolean => {
  if (node.hasAttribute('disabled') || node.hidden) return false;
  if (node.getAttribute('aria-hidden') === 'true') return false;
  if (node.closest('.oc-hidden, [hidden]')) return false;
  const tabindex = node.getAttribute('tabindex');
  if (tabindex !== null && Number(tabindex) < 0) return false;
  if (node.tagName === 'INPUT' && (node as HTMLInputElement).type === 'hidden') return false;
  return true;
};

export const focusableElements = (root: ParentNode): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusable);

export const pushOverlay = (overlay: KeyboardOverlay, owner: Document = document): (() => void) => {
  const entry: StackEntry = { ...overlay, owner };
  overlayStack.push(entry);
  return () => {
    const index = overlayStack.lastIndexOf(entry);
    if (index >= 0) overlayStack.splice(index, 1);
  };
};

export const clearOverlays = (owner?: Document): void => {
  if (!owner) {
    overlayStack.length = 0;
    return;
  }
  for (let index = overlayStack.length - 1; index >= 0; index -= 1) {
    if (overlayStack[index]?.owner === owner) overlayStack.splice(index, 1);
  }
};

const topOverlay = (owner: Document): StackEntry | null => {
  for (let index = overlayStack.length - 1; index >= 0; index -= 1) {
    const entry = overlayStack[index];
    if (entry && entry.owner === owner) return entry;
  }
  return null;
};

export const cycleFocusIn = (
  event: KeyboardEvent,
  focusables: readonly HTMLElement[],
  owner: Document,
): boolean => {
  if (event.key !== 'Tab') return false;
  event.preventDefault();
  if (focusables.length === 0) return true;
  const active = owner.activeElement instanceof HTMLElement ? owner.activeElement : null;
  let index = active ? focusables.findIndex((node) => node === active || node.contains(active)) : -1;
  if (index < 0) {
    index = event.shiftKey ? focusables.length - 1 : 0;
  } else if (event.shiftKey) {
    index = (index - 1 + focusables.length) % focusables.length;
  } else {
    index = (index + 1) % focusables.length;
  }
  focusables[index]?.focus();
  return true;
};

export const cycleFocus = (event: KeyboardEvent, root: ParentNode): boolean => {
  const owner = root instanceof Document ? root : (root.ownerDocument ?? document);
  return cycleFocusIn(event, focusableElements(root), owner);
};

export type KeyboardRouterHandlers = {
  isTypingTarget?: (target: EventTarget | null) => boolean;
  isIgnoredTarget?: (target: EventTarget | null) => boolean;
  onShortcut?: (event: KeyboardEvent) => boolean;
  onSlash?: (event: KeyboardEvent) => boolean;
  onEscape?: (event: KeyboardEvent) => boolean;
  onListKey?: (event: KeyboardEvent) => boolean;
  onTab?: (event: KeyboardEvent) => boolean;
};

export const createKeyboardRouter = (
  handlers: KeyboardRouterHandlers = {},
  owner: Document = document,
): ((event: KeyboardEvent) => void) => (event: KeyboardEvent): void => {
  if (event.defaultPrevented || event.altKey) return;
  const top = topOverlay(owner);
  if (top) {
    if (top.onKeyDown?.(event)) return;
    if (event.key === 'Escape' || event.key === 'Esc') {
      if (top.onEscape) {
        event.preventDefault();
        top.onEscape();
      }
      return;
    }
    if (event.key === 'Tab') {
      if (top.onTab?.(event)) return;
      const focusables = top.getFocusable?.() ?? [];
      cycleFocusIn(event, focusables, owner);
      return;
    }
    return;
  }
  if (handlers.onShortcut?.(event)) return;
  const typing = (handlers.isTypingTarget ?? isTypingTarget)(event.target);
  if (typing) return;
  if (handlers.isIgnoredTarget?.(event.target)) return;
  if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
    if (handlers.onSlash?.(event)) return;
  }
  if (event.key === 'Escape' || event.key === 'Esc') {
    if (handlers.onEscape?.(event)) return;
  }
  if (handlers.onListKey?.(event)) return;
  if (event.key === 'Tab' && handlers.onTab?.(event)) return;
};

export const installKeyboardRouter = (
  handlers: KeyboardRouterHandlers = {},
  owner: Document = document,
): (() => void) => {
  const router = createKeyboardRouter(handlers, owner);
  owner.addEventListener('keydown', router);
  return () => owner.removeEventListener('keydown', router);
};
