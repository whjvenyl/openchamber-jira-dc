// Lightweight anchored mention suggestions for the comment composer. The
// textarea keeps focus and owns the keyboard; this renders the list and handles
// pointer selection.

export type MentionOption = { id: string; label: string; hint?: string };

export type MentionPopupProps = {
  anchor: HTMLElement;
  options: MentionOption[];
  activeIndex: number;
  emptyText?: string;
  onPick: (option: MentionOption) => void;
  onClose: () => void;
};

export type MentionPopupHandle = {
  update: (options: MentionOption[], activeIndex: number) => void;
  close: () => void;
  contains: (node: Node | null) => boolean;
};

const makeButton = (className: string): HTMLButtonElement => {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  return node;
};

export const openMentionPopup = (props: MentionPopupProps): MentionPopupHandle => {
  let options = props.options;
  let activeIndex = props.activeIndex;
  let closed = false;
  const popup = document.createElement('div');
  popup.className = 'oc-sdk oc-sdk-popup oc-mention-popup';
  const listbox = document.createElement('div');
  listbox.className = 'oc-mention-list';
  listbox.setAttribute('role', 'listbox');
  popup.append(listbox);

  let anchorObserver: MutationObserver | null = null;
  const position = (): void => {
    if (closed) return;
    const rect = props.anchor.getBoundingClientRect();
    const bounds = props.anchor.closest('.oc-panel, .board-detail')?.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const width = popup.offsetWidth || 280;
    const height = popup.offsetHeight || 0;
    const minLeft = bounds ? Math.max(8, bounds.left + 8) : 8;
    const maxLeft = Math.max(minLeft, bounds ? bounds.right - width - 8 : viewportWidth - width - 8);
    popup.style.left = `${Math.round(Math.max(minLeft, Math.min(rect.left, maxLeft)))}px`;
    const minTop = bounds ? Math.max(8, bounds.top + 8) : 8;
    const maxTop = Math.max(minTop, (bounds ? Math.min(bounds.bottom, viewportHeight) : viewportHeight) - height - 8);
    const roomBelow = (bounds ? Math.min(bounds.bottom, viewportHeight) : viewportHeight) - rect.bottom - 8;
    const roomAbove = rect.top - minTop;
    let top = rect.bottom + 4;
    if (height > roomBelow && roomAbove > roomBelow) top = rect.top - height - 4;
    popup.style.top = `${Math.round(Math.max(minTop, Math.min(top, maxTop)))}px`;
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    anchorObserver?.disconnect();
    anchorObserver = null;
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', onScroll, true);
    popup.remove();
    props.onClose();
  };
  const onResize = (): void => position();

  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && (popup.contains(event.target) || props.anchor.contains(event.target))) return;
    close();
  };
  const onScroll = (event: Event): void => {
    if (event.target instanceof Node && popup.contains(event.target)) return;
    close();
  };

  const setActive = (index: number): void => {
    activeIndex = index;
    Array.from(listbox.children).forEach((child, childIndex) => {
      if (child instanceof HTMLElement && child.classList.contains('oc-sdk-option')) {
        child.dataset.active = childIndex === activeIndex ? 'true' : 'false';
      }
    });
  };

  const paint = (): void => {
    while (listbox.firstChild) listbox.removeChild(listbox.firstChild);
    if (options.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'oc-sdk-popup-empty';
      empty.textContent = props.emptyText ?? 'No people found';
      listbox.append(empty);
    }
    options.forEach((option, index) => {
      const node = makeButton('oc-sdk-option');
      node.dataset.optionIndex = String(index);
      node.dataset.active = index === activeIndex ? 'true' : 'false';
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
      node.addEventListener('pointerenter', () => {
        setActive(index);
      });
      node.addEventListener('pointerdown', (event) => {
        event.preventDefault();
      });
      node.addEventListener('click', () => props.onPick(option));
      listbox.append(node);
    });
  };

  document.body.append(popup);
  paint();
  position();
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', onScroll, true);
  const Observer = popup.ownerDocument.defaultView?.MutationObserver
    ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined);
  if (Observer) {
    anchorObserver = new Observer(() => position());
    anchorObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  return {
    update: (nextOptions, nextActive) => {
      options = nextOptions;
      activeIndex = nextActive;
      paint();
      position();
    },
    close,
    contains: (node) => node !== null && popup.contains(node),
  };
};
