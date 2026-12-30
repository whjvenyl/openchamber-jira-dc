import { describe, expect, test } from 'bun:test';

import { itemRowsOf, parseSiteFieldIds, rowFieldsFor } from './fields.ts';

describe('Jira custom fields', () => {
  test('discovers sprint, story points and epic link by schema before name', () => {
    const ids = parseSiteFieldIds([
      { id: 'customfield_10005', name: 'Sprint', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint', type: 'array' } },
      { id: 'customfield_10002', name: 'Story Points', schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', type: 'number' } },
      { id: 'customfield_10006', name: 'Epic Link', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link', type: 'any' } },
    ]);
    expect(ids).toEqual({ sprint: 'customfield_10005', storyPoints: 'customfield_10002', epicLink: 'customfield_10006', epicName: null });
    expect(rowFieldsFor(ids)).toEqual(['duedate', 'components', 'fixVersions', 'customfield_10005', 'customfield_10002']);

    const localized = parseSiteFieldIds([
      { id: 'customfield_20001', name: 'Sprintfeld', schema: { custom: 'com.pyxis.greenhopper.jira:gh-sprint', type: 'array' } },
      { id: 'customfield_20002', name: 'Story point estimate', schema: { custom: 'com.pyxis.greenhopper.jira:jsw-story-points', type: 'number' } },
      { id: 'customfield_20003', name: 'Epic-Link', schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link', type: 'any' } },
    ]);
    expect(localized).toEqual({ sprint: 'customfield_20001', storyPoints: 'customfield_20002', epicLink: 'customfield_20003', epicName: null });
  });

  test('maps present fields to stable rows and leaves missing values out', () => {
    const ids = { sprint: 'customfield_10005', storyPoints: 'customfield_10002', epicLink: 'customfield_10006', epicName: 'customfield_10007' };
    expect(itemRowsOf({
      summary: 'ignored',
      issuetype: { name: 'Bug' },
      customfield_10007: 'Checkout epic',
      customfield_10005: ['Sprint 4', 'Sprint 5'],
      customfield_10002: 5,
      duedate: '2026-02-01',
      components: [{ name: 'API' }, { name: 'UI' }],
      fixVersions: [{ name: '1.0' }],
      reporter: { displayName: 'Mona Lisa' },
      created: '2026-01-01T12:30:00.000+0000',
      updated: '2026-01-02T03:04:05.000+0000',
    }, ids)).toEqual([
      { id: 'issue-type', label: 'Type', value: 'Bug' },
      { id: 'epic-name', label: 'Epic name', value: 'Checkout epic' },
      { id: 'sprint', label: 'Sprint', value: 'Sprint 4, Sprint 5' },
      { id: 'story-points', label: 'Story points', value: '5' },
      { id: 'due-date', label: 'Due date', value: '2026-02-01' },
      { id: 'components', label: 'Components', value: 'API, UI' },
      { id: 'fix-version', label: 'Fix version', value: '1.0' },
      { id: 'reporter', label: 'Reporter', value: 'Mona Lisa' },
      { id: 'created', label: 'Created', value: '2026-01-01 12:30 UTC' },
      { id: 'updated', label: 'Updated', value: '2026-01-02 03:04 UTC' },
    ]);
    expect(itemRowsOf({ components: [] }, ids)).toEqual([]);
  });
});
