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
  { id: 'group:boards', label: 'Boards', disabled: true },
  { id: 'board-11', label: 'Orbit Scrum', hint: 'Orbit Platform' },
  { id: 'group:sprints', label: 'Active sprints', disabled: true },
  { id: 'sprint-501', label: 'Sprint 12', hint: 'Orbit Scrum' },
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
      'group:boards',
      'board-11',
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

  test('matches options by their group name for boards and active sprints', () => {
    expect(filterGroupedSelectOptions(options, 'board').map((option) => option.id)).toEqual([
      'group:boards',
      'board-11',
    ]);
    expect(filterGroupedSelectOptions(options, 'active sprint').map((option) => option.id)).toEqual([
      'group:sprints',
      'sprint-501',
    ]);
    expect(filterGroupedSelectOptions(options, 'projects orbit').map((option) => option.id)).toEqual([
      'group:projects',
      'ORBIT',
    ]);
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
