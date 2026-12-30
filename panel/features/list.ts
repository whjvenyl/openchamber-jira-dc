// Issue list rendering and keyboard navigation for the Jira panel.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';

import { ageOf } from '../model/issue.ts';
import { avatarNode, el, stateGlyphSvg } from '../ui/dom.ts';

export const LIST_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter']);

export type ListControllerOptions = {
  listBox: HTMLElement;
  getItems: () => readonly GuestTrackerItemSummary[];
  getSelected: () => GuestTrackerItem | null;
  getLoading: () => boolean;
  getHasMore: () => boolean;
  onSelect: (identifier: string) => void;
  onMoreState: (hasMore: boolean, loading: boolean) => void;
};

const priorityText = (priority: string): string => `${priority.charAt(0).toUpperCase()}${priority.slice(1)}`;

export const createListController = (options: ListControllerOptions) => {
  let activeRowId: string | null = null;

  const setActiveRow = (id: string | null): void => {
    activeRowId = id;
    let activeNode: HTMLElement | null = null;
    for (const child of Array.from(options.listBox.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const on = child.dataset.id === id;
      child.dataset.active = on ? 'true' : 'false';
      if (on) activeNode = child;
    }
    if (activeNode) {
      options.listBox.setAttribute('aria-activedescendant', activeNode.id);
      activeNode.scrollIntoView?.({ block: 'nearest' });
    } else {
      options.listBox.removeAttribute('aria-activedescendant');
    }
  };

  const moveActive = (key: string): boolean => {
    const items = options.getItems();
    if (items.length === 0) return false;
    const currentId = activeRowId ?? options.getSelected()?.identifier ?? items[0]?.identifier ?? null;
    let index = items.findIndex((item) => item.identifier === currentId);
    if (index < 0) index = key === 'End' ? items.length - 1 : 0;
    if (key === 'ArrowDown') index = Math.min(items.length - 1, index + 1);
    else if (key === 'ArrowUp') index = Math.max(0, index - 1);
    else if (key === 'Home') index = 0;
    else if (key === 'End') index = items.length - 1;
    else return index >= 0;
    setActiveRow(items[index]?.identifier ?? null);
    return index >= 0;
  };

  const openActive = (): void => {
    const items = options.getItems();
    if (items.length === 0) return;
    const currentId = activeRowId ?? items[0]?.identifier ?? null;
    const item = items.find((entry) => entry.identifier === currentId) ?? items[0];
    if (item) options.onSelect(item.identifier);
  };

  options.listBox.addEventListener('keydown', (event) => {
    if (options.getItems().length === 0) return;
    if (!LIST_KEYS.has(event.key)) return;
    if (event.key === 'Enter') {
      if (event.target !== options.listBox) return;
      event.preventDefault();
      openActive();
      return;
    }
    event.preventDefault();
    moveActive(event.key);
  });

  const paint = (): void => {
    const items = options.getItems();
    const selectedId = options.getSelected()?.identifier ?? null;
    options.listBox.replaceChildren();
    if (items.length === 0) {
      if (options.getLoading()) {
        const skeleton = el('div', 'oc-list-skeleton');
        skeleton.setAttribute('aria-hidden', 'true');
        for (let index = 0; index < 5; index += 1) {
          const row = el('div', 'oc-issue-row oc-issue-row-skeleton');
          const lines = el('span', 'oc-issue-main oc-skeleton-lines');
          lines.append(
            el('span', 'oc-skeleton-line oc-skeleton-title'),
            el('span', 'oc-skeleton-line oc-skeleton-sub'),
          );
          row.append(el('span', 'oc-skeleton-glyph'), lines);
          skeleton.append(row);
        }
        options.listBox.append(skeleton);
      } else {
        options.listBox.append(el('div', 'oc-list-empty', 'No issues match these filters.'));
      }
    } else {
      for (const item of items) {
        const row = el('button', 'oc-issue-row') as HTMLButtonElement;
        row.type = 'button';
        row.id = `jira-row-${item.identifier}`;
        row.dataset.id = item.identifier;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', item.identifier === selectedId ? 'true' : 'false');
        row.tabIndex = -1;
        row.title = `${item.identifier} · ${item.title}`;
        const glyph = stateGlyphSvg(item.state?.category, 'oc-issue-state');
        glyph.setAttribute('aria-label', item.state?.name ?? 'Issue');
        const main = el('span', 'oc-issue-main');
        main.append(el('span', 'oc-issue-title', item.title));
        const sub = el('span', 'oc-issue-sub');
        sub.append(el('span', 'oc-issue-key', item.identifier));
        if (item.assignee?.name) {
          const assignee = el('span', 'oc-issue-assignee');
          assignee.append(
            avatarNode(item.assignee.name, item.assignee.avatarUrl, 'oc-avatar-sm'),
            el('span', 'oc-issue-assignee-name', item.assignee.name),
          );
          sub.append(assignee);
        }
        const age = ageOf(item.updatedAt);
        if (age !== '') sub.append(el('span', 'oc-issue-meta', age));
        if (item.priority && item.priority !== 'none') sub.append(el('span', 'oc-issue-meta', priorityText(item.priority)));
        for (const label of (item.labels ?? []).slice(0, 2)) {
          const tag = el('span', 'oc-issue-label');
          tag.append(el('span', 'oc-label-dot'), el('span', undefined, label.name));
          sub.append(tag);
        }
        main.append(sub);
        row.append(glyph, main);
        row.addEventListener('click', () => options.onSelect(item.identifier));
        options.listBox.append(row);
      }
    }
    const desiredActive = activeRowId && items.some((item) => item.identifier === activeRowId)
      ? activeRowId
      : selectedId;
    setActiveRow(desiredActive);
    options.onMoreState(options.getHasMore(), options.getLoading());
  };

  return {
    paint,
    moveActive,
    openActive,
    setActiveRow,
    get activeRowId() { return activeRowId; },
  };
};

export type ListController = ReturnType<typeof createListController>;
