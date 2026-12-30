import { describe, expect, test } from 'bun:test';

import { filterGroupedSelectOptions, type GroupedSelectOption } from './select.ts';

const options: GroupedSelectOption[] = [
  { id: 'group:defined-people', label: 'Defined filters', disabled: true },
  { id: 'me', label: 'Assigned to me' },
  { id: 'any', label: 'Any person' },
  { id: 'group:people', label: 'People', disabled: true },
  { id: 'user:x2', label: 'X Two', hint: 'x2' },
  { id: 'user:arivera', label: 'Rivera Alex', hint: 'arivera' },
  { id: 'user:jkim', label: 'Kim Jordan', hint: 'jkim' },
  { id: 'user:egarcia', label: 'García Elena', hint: 'egarcia' },
  { id: 'group:projects', label: 'Projects', disabled: true },
  { id: 'ORBIT', label: 'ORBIT', hint: 'Orbit Platform' },
];

describe('grouped panel select filtering', () => {
  test('matches names regardless of word order and by username', () => {
    expect(filterGroupedSelectOptions(options, 'alex riv').map((option) => option.id)).toEqual([
      'group:people',
      'user:arivera',
    ]);
    expect(filterGroupedSelectOptions(options, 'Rivera Alex').map((option) => option.id)).toEqual([
      'group:people',
      'user:arivera',
    ]);
    expect(filterGroupedSelectOptions(options, 'arivera').map((option) => option.id)).toEqual([
      'group:people',
      'user:arivera',
    ]);
    expect(filterGroupedSelectOptions(options, 'x2').map((option) => option.id)).toEqual([
      'group:people',
      'user:x2',
    ]);
  });

  test('matches hints for projects, folds accents and hides empty groups', () => {
    expect(filterGroupedSelectOptions(options, 'orbit platform').map((option) => option.id)).toEqual([
      'group:projects',
      'ORBIT',
    ]);
    expect(filterGroupedSelectOptions(options, 'garcia').map((option) => option.id)).toEqual([
      'group:people',
      'user:egarcia',
    ]);
    expect(filterGroupedSelectOptions(options, 'nobody')).toEqual([]);
    expect(filterGroupedSelectOptions(options, '   ')).toEqual(options);
  });

  test('keeps defined filters searchable by label', () => {
    expect(filterGroupedSelectOptions(options, 'assigned me').map((option) => option.id)).toEqual([
      'group:defined-people',
      'me',
    ]);
    expect(filterGroupedSelectOptions(options, 'any').map((option) => option.id)).toEqual([
      'group:defined-people',
      'any',
    ]);
  });
});
