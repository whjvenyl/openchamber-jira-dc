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

export type MentionPopupPlacement = { left: number; top: number; maxHeight: number };

export const computeMentionPopupPlacement = (input: {
  anchor: { left: number; top: number; right: number; bottom: number };
  horizontalBounds: { left: number; right: number } | null;
  verticalBounds: { top: number; bottom: number } | null;
  viewportWidth: number;
  viewportHeight: number;
  width: number;
  height: number;
  maxHeight: number;
}): MentionPopupPlacement => {
  const margin = 8;
  const gap = 4;
  const leftBound = Math.max(margin, input.horizontalBounds ? input.horizontalBounds.left + margin : margin);
  const rightBound = Math.min(input.viewportWidth - margin, input.horizontalBounds ? input.horizontalBounds.right - margin : input.viewportWidth - margin);
  const maxLeft = Math.max(leftBound, rightBound - input.width);
  const left = Math.round(Math.max(leftBound, Math.min(input.anchor.left, maxLeft)));
  const topBound = Math.max(margin, input.verticalBounds ? input.verticalBounds.top + margin : margin);
  const bottomBound = Math.min(input.viewportHeight - margin, input.verticalBounds ? input.verticalBounds.bottom - margin : input.viewportHeight - margin);
  const available = Math.max(0, bottomBound - topBound);
  const cap = Math.max(0, Math.min(input.maxHeight, available));
  const desired = Math.min(Math.max(0, input.height), cap);
  const roomAbove = Math.max(0, input.anchor.top - gap - topBound);
  const roomBelow = Math.max(0, bottomBound - input.anchor.bottom - gap);
  let maxHeight = cap;
  let top: number;
  if (desired <= roomAbove) {
    top = input.anchor.top - desired - gap;
  } else if (desired <= roomBelow) {
    top = input.anchor.bottom + gap;
  } else if (roomAbove >= roomBelow) {
    maxHeight = Math.min(cap, roomAbove);
    top = input.anchor.top - maxHeight - gap;
  } else {
    maxHeight = Math.min(cap, roomBelow);
    top = input.anchor.bottom + gap;
  }
  const visibleHeight = Math.min(desired, maxHeight);
  top = Math.max(topBound, Math.min(top, Math.max(topBound, bottomBound - visibleHeight)));
  return { left, top: Math.round(top), maxHeight: Math.floor(maxHeight) };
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
    const horizontalBounds = props.anchor.closest('.oc-panel, .board-detail')?.getBoundingClientRect() ?? null;
    const verticalBounds = props.anchor.closest('.oc-detail-scroll')?.getBoundingClientRect() ?? horizontalBounds;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const maxCap = Math.min(260, Math.max(0, Math.floor(viewportHeight * 0.4)));
    popup.style.maxHeight = `${maxCap}px`;
    const width = popup.offsetWidth || 280;
    const height = Math.min(popup.offsetHeight || 0, maxCap);
    const placement = computeMentionPopupPlacement({
      anchor: rect,
      horizontalBounds,
      verticalBounds,
      viewportWidth,
      viewportHeight,
      width,
      height,
      maxHeight: maxCap,
    });
    popup.style.left = `${placement.left}px`;
    popup.style.top = `${placement.top}px`;
    popup.style.maxHeight = `${placement.maxHeight}px`;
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
    if (event.target === props.anchor) {
      position();
      return;
    }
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
