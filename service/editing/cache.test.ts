import { describe, expect, test } from 'bun:test';

import { rememberCapped } from './cache.ts';

describe('editing cache bounds', () => {
  test('drops the oldest entries when the cap is reached', () => {
    const cache = new Map<string, number>();
    rememberCapped(cache, 'a', 1, 2);
    rememberCapped(cache, 'b', 2, 2);
    rememberCapped(cache, 'c', 3, 2);
    expect([...cache.entries()]).toEqual([['b', 2], ['c', 3]]);
    rememberCapped(cache, 'b', 20, 2);
    expect([...cache.entries()]).toEqual([['c', 3], ['b', 20]]);
  });
});
