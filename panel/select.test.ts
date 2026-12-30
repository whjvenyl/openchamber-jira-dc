import { describe, expect, test } from 'bun:test';

import { filterGroupedSelectOptions, type GroupedSelectOption } from './select.ts';

const options: GroupedSelectOption[] = [
  { id: 'group:defined-people', label: 'Defined filters', disabled: true },
  { id: 'me', label: 'Assigned to me' },
  { id: 'any', label: 'Any person' },
  { id: 'group:people', label: 'People', disabled: true },
  { id: 'user:x2', label: 'X Two', hint: 'x2' },
  { id: 'user:a60041007', label: 'Eisenring Lukas ADM BIT', hint: 'a60041007' },
  { id: 'user:u80771317', label: 'Eigenmann Lukas BK', hint: 'u80771317' },
  { id: 'user:a80869819', label: 'Bühlmann Lukas ADM BIT', hint: 'a80869819' },
  { id: 'group:projects', label: 'Projects', disabled: true },
  { id: 'PISA', label: 'PISA', hint: 'PISA New Generation' },
];

describe('grouped panel select filtering', () => {
  test('matches names regardless of word order and by username', () => {
    expect(filterGroupedSelectOptions(options, 'lukas eis').map((option) => option.id)).toEqual([
      'group:people',
      'user:a60041007',
    ]);
    expect(filterGroupedSelectOptions(options, 'Eisenring Lukas').map((option) => option.id)).toEqual([
      'group:people',
      'user:a60041007',
    ]);
    expect(filterGroupedSelectOptions(options, 'a60041007').map((option) => option.id)).toEqual([
      'group:people',
      'user:a60041007',
    ]);
    expect(filterGroupedSelectOptions(options, 'x2').map((option) => option.id)).toEqual([
      'group:people',
      'user:x2',
    ]);
  });

  test('matches hints for projects, folds accents and hides empty groups', () => {
    expect(filterGroupedSelectOptions(options, 'pisa new').map((option) => option.id)).toEqual([
      'group:projects',
      'PISA',
    ]);
    expect(filterGroupedSelectOptions(options, 'buhlmann').map((option) => option.id)).toEqual([
      'group:people',
      'user:a80869819',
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
