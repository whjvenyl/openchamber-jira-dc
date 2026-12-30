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

  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
    popup.remove();
    props.onClose();
  };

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
  const rect = props.anchor.getBoundingClientRect();
  const bounds = props.anchor.closest('.oc-panel')?.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
  const minLeft = bounds ? Math.max(8, bounds.left + 8) : 8;
  const maxLeft = bounds ? bounds.right - popup.offsetWidth - 8 : viewportWidth - popup.offsetWidth - 8;
  popup.style.left = `${Math.round(Math.max(minLeft, Math.min(rect.left, maxLeft)))}px`;
  popup.style.top = `${Math.round(rect.bottom + 4)}px`;
  const roomBelow = (bounds ? bounds.bottom : viewportHeight) - rect.bottom - 8;
  if (popup.offsetHeight > roomBelow && rect.top - 8 > roomBelow) {
    popup.style.top = `${Math.max(8, Math.round(rect.top - popup.offsetHeight - 4))}px`;
  }
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', onScroll, true);

  return {
    update: (nextOptions, nextActive) => {
      options = nextOptions;
      activeIndex = nextActive;
      paint();
    },
    close,
    contains: (node) => node !== null && popup.contains(node),
  };
};
