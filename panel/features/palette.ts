import { el } from '../ui/dom.ts';
import { filterPaletteItems, nextFocusedIndex } from '../model/command.ts';
import { pushOverlay } from '../ui/keyboard.ts';

export type PaletteItem = { id: string; label: string; hint?: string; group: string; run: () => void };

export const openCommandPalette = (allItems: PaletteItem[], onClose: () => void): (() => void) => {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let visible = allItems;
  let activeIndex = allItems.length > 0 ? 0 : -1;
  const overlay = el('div', 'oc-palette-overlay');
  const dialog = el('div', 'oc-palette');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'Command palette');
  const input = document.createElement('input');
  input.className = 'oc-palette-input';
  input.type = 'text';
  input.placeholder = 'Type a command or quick filter';
  input.setAttribute('aria-label', 'Search commands');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const list = el('div', 'oc-palette-list');
  list.setAttribute('role', 'listbox');
  const hint = el('div', 'oc-palette-hint');
  hint.textContent = '↑↓ navigate · Enter run · Tab cycle · Esc close · / open';
  dialog.append(input, list, hint);
  overlay.append(dialog);

  let closed = false;
  let unregisterOverlay = (): void => {};
  const close = (): void => {
    if (closed) return;
    closed = true;
    unregisterOverlay();
    document.removeEventListener('pointerdown', onPointerDown, true);
    overlay.remove();
    if (opener && opener.isConnected) opener.focus();
    onClose();
  };

  const paint = (): void => {
    list.replaceChildren();
    if (visible.length === 0) {
      list.append(el('div', 'oc-palette-empty', 'No matching commands'));
      activeIndex = -1;
      return;
    }
    activeIndex = Math.max(0, Math.min(activeIndex, visible.length - 1));
    let groupName: string | null = null;
    visible.forEach((item, index) => {
      if (item.group !== groupName) {
        groupName = item.group;
        list.append(el('div', 'oc-palette-group', item.group));
      }
      const row = el('button', 'oc-palette-row') as HTMLButtonElement;
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.dataset.active = index === activeIndex ? 'true' : 'false';
      row.dataset.paletteIndex = String(index);
      row.append(el('span', 'oc-palette-row-label', item.label));
      if (item.hint) row.append(el('span', 'oc-palette-row-hint', item.hint));
      row.addEventListener('pointerenter', () => {
        if (activeIndex === index) return;
        activeIndex = index;
        for (const child of Array.from(list.querySelectorAll<HTMLElement>('.oc-palette-row'))) {
          child.dataset.active = child.dataset.paletteIndex === String(index) ? 'true' : 'false';
        }
      });
      row.addEventListener('click', () => runItem(item));
      list.append(row);
    });
    const activeRow = list.querySelector<HTMLElement>(`.oc-palette-row[data-palette-index="${activeIndex}"]`);
    activeRow?.scrollIntoView?.({ block: 'nearest' });
  };

  const runItem = (item: PaletteItem): void => {
    close();
    item.run();
  };

  const onInput = (): void => {
    visible = filterPaletteItems(allItems, input.value);
    activeIndex = visible.length > 0 ? 0 : -1;
    paint();
  };

  const onOverlayKey = (event: KeyboardEvent): boolean => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      activeIndex = nextFocusedIndex(activeIndex, visible.length, event.key);
      paint();
      return true;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      activeIndex = nextFocusedIndex(activeIndex, visible.length, event.shiftKey ? 'ArrowUp' : 'ArrowDown');
      paint();
      return true;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = visible[activeIndex];
      if (item) runItem(item);
      return true;
    }
    return false;
  };

  const onPointerDown = (event: Event): void => {
    if (event.target instanceof Node && dialog.contains(event.target)) return;
    close();
  };

  input.addEventListener('input', onInput);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.body.append(overlay);
  unregisterOverlay = pushOverlay({
    id: 'command-palette',
    getFocusable: () => [input],
    onKeyDown: onOverlayKey,
    onEscape: close,
  });
  paint();
  input.focus();
  return close;
};

