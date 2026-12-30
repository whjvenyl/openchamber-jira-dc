import { describe, expect, test } from 'bun:test';

describe('extension manifest', () => {
  test('uses the Data Center package and panel id, mobile panel, PAT link and editing token setting', async () => {
    const pkg = await Bun.file('package.json').json() as {
      name: string;
      openchamber: { id: string; contributes: Record<string, any> };
    };
    expect(pkg.name).toBe('openchamber-jira-datacenter');
    expect(pkg.openchamber.id).toBe('jira-datacenter');
    const contributes = pkg.openchamber.contributes;
    expect(contributes.panel).toMatchObject({ id: 'jira-datacenter', mobile: true, entry: 'panel/index.html' });
    expect(contributes.tracker.auth.token.createPath).toContain('personal-access-tokens');
    const fields = contributes.settings[0].fields as Array<{ id: string; secret?: boolean }>;
    expect(fields.find((field) => field.id === 'editing-token')).toMatchObject({ secret: true });
    expect(fields.find((field) => field.id === 'pinned-projects')).toBeTruthy();
    expect(contributes.statusSection).toMatchObject({ entry: 'status/index.html', requiresProject: true });
    expect(contributes.page).toMatchObject({ entry: 'board/index.html', title: 'Jira Board' });
    expect(contributes.mentions).toEqual({ label: 'Jira issues' });
    expect(contributes.commands).toBeUndefined();
    expect(contributes.capabilities).toEqual(['sessions', 'prompt']);
  });
});
