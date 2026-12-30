// Short-lived issue preview cache used by key completion and refreshes.

import type { GuestTrackerItem } from '@openchamber/sdk';

export type PreviewCache = {
  fetch: (key: string) => Promise<GuestTrackerItem | null>;
  invalidate: (key?: string) => void;
  clear: () => void;
};

export const createPreviewCache = (
  get: (id: string) => Promise<{ connected: false } | { connected: true; item: GuestTrackerItem | null }>,
  ttlMs = 60_000,
): PreviewCache => {
  const cache = new Map<string, { item: GuestTrackerItem | null; at: number }>();
  return {
    async fetch(key: string): Promise<GuestTrackerItem | null> {
      const now = Date.now();
      const cached = cache.get(key);
      if (cached && now - cached.at < ttlMs) return cached.item;
      try {
        const answer = await get(key);
        if (!answer.connected) {
          cache.set(key, { item: null, at: now });
          return null;
        }
        const item = answer.item ?? null;
        cache.set(key, { item, at: now });
        return item;
      } catch {
        return cached?.item ?? null;
      }
    },
    invalidate(key?: string): void {
      if (key === undefined) cache.clear();
      else cache.delete(key);
    },
    clear(): void {
      cache.clear();
    },
  };
};
