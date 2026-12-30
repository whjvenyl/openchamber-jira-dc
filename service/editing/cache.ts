import { MAX_CACHE_ENTRIES } from './constants.ts';

// Editing catalogs are keyed by the Jira server derived from the panel's issue
// URL. Keep every cache bounded so a bad input stream cannot grow memory
// without limit.
export const rememberCapped = <K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries = MAX_CACHE_ENTRIES,
): void => {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > Math.max(1, maxEntries)) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
};
