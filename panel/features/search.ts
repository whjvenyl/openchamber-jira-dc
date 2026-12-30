// Search field, JQL preview, recent searches and issue-key suggestions for the
// Jira panel. Filter state stays with the caller; this module owns the search
// text and its dropdown UI.

import type { GuestTrackerItem, HostClient } from '@openchamber/sdk';
import { mountButton, mountSearchField } from '@openchamber/sdk/ui';

import { detectKeys } from '../../background/helpers.ts';
import { previewJql } from '../model/jql.ts';
import { dedupeRecent, issueKeyFromInput, recentKey, shouldStoreRecent } from '../model/index.ts';
import { el } from '../ui/dom.ts';
import type { PreviewCache } from '../model/cache.ts';

export type SearchControllerOptions = {
  parent: HTMLElement;
  storage: HostClient['storage'];
  previewCache: PreviewCache;
  getAccountName: () => string | null;
  isConnected: () => boolean;
  getPeopleFilterUsername: () => string | null;
  clearQuickSelection: () => void;
  onReload: () => void;
  onSelect: (identifier: string) => void;
  onApplyJql: (jql: string) => void;
  onViewChange?: () => void;
};

export const createSearchController = (options: SearchControllerOptions) => {
  let search = '';
  let query: string | null = null;
  let recent: string[] = [];
  let recentTimer: ReturnType<typeof setTimeout> | null = null;
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  let suggestSeq = 0;
  let latestPreview: { jql: string; warning?: string; raw?: boolean } = { jql: '' };

  const searchWrap = el('div');
  const suggestBox = el('div', 'oc-suggest oc-hidden');
  const jqlPreviewBox = el('div', 'oc-jql-preview oc-hidden');
  const jqlPreviewLabel = el('div', 'oc-jql-label', 'JQL preview');
  const jqlPreviewText = el('div', 'oc-jql-text');
  const jqlPreviewWarning = el('div', 'oc-jql-warning');
  const jqlPreviewActions = el('div', 'oc-jql-actions');
  jqlPreviewBox.append(jqlPreviewLabel, jqlPreviewText, jqlPreviewWarning, jqlPreviewActions);
  const recentBox = el('div', 'oc-recents oc-hidden');

  const updatePreview = (value: string): void => {
    const preview = previewJql(value, options.getPeopleFilterUsername());
    latestPreview = preview;
    if (value.trim() === '' || (preview.jql === '' && !preview.warning)) {
      jqlPreviewBox.classList.add('oc-hidden');
      applyButton.update({ disabled: true });
      return;
    }
    jqlPreviewBox.classList.remove('oc-hidden');
    if (preview.warning) {
      jqlPreviewText.textContent = '';
      jqlPreviewWarning.textContent = preview.warning;
      jqlPreviewWarning.style.display = '';
      applyButton.update({ disabled: true });
    } else {
      jqlPreviewText.textContent = preview.jql;
      jqlPreviewWarning.textContent = '';
      jqlPreviewWarning.style.display = 'none';
      applyButton.update({ disabled: !options.isConnected() || !!preview.warning || !preview.jql });
    }
  };

  const cancelReload = (): void => {
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
  };

  const setValue = (value: string): void => {
    search = value;
    const key = issueKeyFromInput(value);
    query = value.trim() === '' ? null : (key ?? value.trim());
    searchField.update({ value: search });
    suggestBox.classList.add('oc-hidden');
    cancelReload();
    updatePreview(search);
    options.onViewChange?.();
  };

  const clear = (): void => {
    search = '';
    query = null;
    searchField.update({ value: '' });
    suggestBox.classList.add('oc-hidden');
    cancelReload();
    updatePreview('');
    options.onViewChange?.();
  };

  const paintRecent = (): void => {
    recentBox.replaceChildren();
    if (recent.length === 0) {
      recentBox.classList.add('oc-hidden');
      return;
    }
    recentBox.classList.remove('oc-hidden');
    recentBox.append(el('span', 'oc-chip-label', 'Recent'));
    for (const value of recent) {
      mountButton(recentBox, {
        label: value,
        variant: 'ghost',
        size: 'xs',
        onClick: () => {
          setValue(value);
          options.onReload();
        },
      });
    }
    mountButton(recentBox, {
      label: 'Clear',
      variant: 'ghost',
      size: 'xs',
      onClick: () => void clearRecent(),
    });
  };

  const clearRecent = async (): Promise<void> => {
    recent = [];
    paintRecent();
    try {
      await options.storage.delete(recentKey(options.getAccountName()));
    } catch {
      // storage is optional for this view
    }
  };

  const hydrateRecent = async (): Promise<void> => {
    try {
      const stored = await options.storage.get(recentKey(options.getAccountName()));
      if (Array.isArray(stored)) {
        recent = (stored as unknown[])
          .filter((value): value is string => typeof value === 'string' && value.trim() !== '' && value.trim().length <= 100)
          .slice(0, 3);
      } else {
        recent = [];
      }
    } catch {
      recent = [];
    }
    paintRecent();
  };

  const scheduleRecentPersist = (value: string): void => {
    if (!shouldStoreRecent(value)) return;
    const trimmed = value.trim();
    if (recentTimer) clearTimeout(recentTimer);
    recentTimer = setTimeout(async () => {
      recent = dedupeRecent(recent, trimmed);
      paintRecent();
      try {
        await options.storage.set(recentKey(options.getAccountName()), recent);
      } catch {
        // storage is optional for this view
      }
    }, 200);
  };

  const scheduleSuggest = (value: string): void => {
    const seq = ++suggestSeq;
    const keys = detectKeys(value).slice(0, 5);
    if (keys.length === 0) {
      suggestBox.classList.add('oc-hidden');
      suggestBox.replaceChildren();
      return;
    }
    setTimeout(async () => {
      if (seq !== suggestSeq) return;
      const fetched = (await Promise.all(keys.map((key) => options.previewCache.fetch(key).catch(() => null))))
        .filter((item): item is GuestTrackerItem => item !== null)
        .slice(0, 5);
      if (seq !== suggestSeq) return;
      suggestBox.replaceChildren();
      if (fetched.length === 0) {
        suggestBox.classList.add('oc-hidden');
        return;
      }
      for (const item of fetched) {
        const row = el('button', 'oc-suggest-row') as HTMLButtonElement;
        row.type = 'button';
        row.append(
          el('span', 'oc-suggest-key', item.identifier),
          el('span', 'oc-suggest-title', item.title),
          el('span', 'oc-suggest-state', item.state?.name ?? ''),
        );
        row.addEventListener('click', () => {
          search = item.identifier;
          query = item.identifier;
          searchField.update({ value: search });
          suggestBox.classList.add('oc-hidden');
          updatePreview(search);
          options.onSelect(item.identifier);
        });
        suggestBox.append(row);
      }
      suggestBox.classList.remove('oc-hidden');
    }, 200);
  };

  const searchField = mountSearchField(searchWrap, {
    value: search,
    placeholder: 'Search, or paste an issue ID or link',
    label: 'Search Jira issues',
    onChange: (value) => {
      search = value;
      const key = issueKeyFromInput(value);
      query = value.trim() === '' ? null : (key ?? value.trim());
      options.clearQuickSelection();
      scheduleSuggest(value);
      updatePreview(value);
      options.onViewChange?.();
      scheduleRecentPersist(value);
      cancelReload();
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        options.onReload();
      }, 180);
    },
  });

  const applyButton = mountButton(jqlPreviewActions, {
    label: 'Apply',
    variant: 'secondary',
    size: 'xs',
    disabled: true,
    onClick: () => {
      if (!options.isConnected() || !latestPreview.jql || latestPreview.warning) return;
      if (latestPreview.raw) options.onReload();
      else options.onApplyJql(latestPreview.jql);
    },
  });

  const searchInput = searchWrap.querySelector('input');
  searchInput?.addEventListener('paste', (event) => {
    const clipboard = (event as ClipboardEvent).clipboardData;
    const key = issueKeyFromInput(clipboard?.getData('text') ?? '');
    if (key === null) return;
    event.preventDefault();
    search = key;
    query = key;
    searchField.update({ value: key });
    suggestBox.classList.add('oc-hidden');
    updatePreview(key);
    options.onViewChange?.();
    scheduleRecentPersist(key);
    cancelReload();
    options.previewCache.invalidate(key);
    options.onSelect(key);
  });

  options.parent.append(searchWrap, suggestBox, jqlPreviewBox, recentBox);

  const refreshPreview = (): void => updatePreview(search);

  const syncConnection = (): void => {
    applyButton.update({ disabled: !options.isConnected() || !!latestPreview.warning || !latestPreview.jql });
  };

  return {
    getSearch: () => search,
    getQuery: () => query,
    setValue,
    clear,
    refreshPreview,
    cancelReload,
    hydrateRecent,
    syncConnection,
  };
};

export type SearchController = ReturnType<typeof createSearchController>;
