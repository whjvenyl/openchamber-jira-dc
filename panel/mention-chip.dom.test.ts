import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { decorateMentionLinks } from './mention-chip.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    HTMLElement: window.HTMLElement,
  });
});

afterAll(() => {
  window.close();
});

describe('rendered Jira mention chips', () => {
  test('replaces mention profile links with chips and leaves other links alone', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <p>Ask <a href="https://jira.example.com/jira/secure/ViewProfile.jspa?name=arivera" target="_blank" rel="noopener noreferrer">@arivera</a>
      and <a href="https://jira.example.com/browse/PROJ-1">PROJ-1</a>.</p>
      <p><a href="https://jira.example.com/jira/secure/ViewProfile.jspa?name=mchen">Profile</a></p>
    `;
    const resolved: string[] = [];
    const count = decorateMentionLinks(root, (username) => {
      resolved.push(username);
      return { username, name: username === 'arivera' ? 'Rivera Alex' : username, avatarUrl: null };
    });
    expect(count).toBe(1);
    expect(resolved).toEqual(['arivera']);
    const chip = root.querySelector<HTMLAnchorElement>('a.oc-mention-chip');
    expect(chip).not.toBeNull();
    expect(chip?.getAttribute('href')).toBe('https://jira.example.com/jira/secure/ViewProfile.jspa?name=arivera');
    expect(chip?.textContent).toBe('RA@Rivera Alex');
    expect(chip?.title).toBe('Mentioned: Rivera Alex (arivera)');
    expect(root.querySelectorAll('a').length).toBe(3);
    expect(root.textContent).toContain('PROJ-1');
    expect(root.textContent).toContain('Profile');
  });
});
