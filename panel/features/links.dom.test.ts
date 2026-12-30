import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { createLinksController } from './links.ts';

const window = new Window();

beforeAll(() => {
  const globalWindow = window as unknown as Window & typeof globalThis;
  Object.assign(globalThis, {
    window: globalWindow,
    document: window.document,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    SVGElement: window.SVGElement,
  });
});

afterAll(() => {
  window.close();
});

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'PROJ-1',
  identifier: 'PROJ-1',
  title: 'Linked issue',
  url: 'https://jira.example.com/browse/PROJ-1',
  state: null,
};

describe('issue links controller', () => {
  test('renders inward and outward links and opens a linked issue in the panel', async () => {
    const selected: string[] = [];
    const api = {
      links: async () => ({
        identifier: 'PROJ-1',
        links: [
          {
            id: '1', type: 'Blocks', relation: 'blocks', direction: 'outward',
            issue: {
              identifier: 'PROJ-2', title: 'Blocked follow-up', url: 'https://jira.example.com/browse/PROJ-2',
              state: { name: 'In Progress', category: 'in-progress' }, priority: 'High',
            },
          },
          {
            id: '2', type: 'Relates', relation: 'relates to', direction: 'inward',
            issue: {
              identifier: 'PROJ-3', title: 'Related work', url: 'https://jira.example.com/browse/PROJ-3',
              state: { name: 'Open', category: 'todo' }, priority: null,
            },
          },
        ],
      }),
    } as unknown as PanelClient;
    const controller = createLinksController({ api, onSelect: (identifier) => selected.push(identifier) });
    const section = document.createElement('section');
    section.className = 'oc-hidden';
    const title = document.createElement('h3');
    const body = document.createElement('div');
    section.append(title, body);
    document.body.append(section);
    await controller.load(item, section, title, body);
    expect(section.classList.contains('oc-hidden')).toBe(false);
    expect(title.querySelector('.oc-section-count')?.textContent).toBe('2');
    expect(body.textContent).toContain('blocks');
    expect(body.textContent).toContain('PROJ-2');
    expect(body.textContent).toContain('Blocked follow-up');
    expect(body.textContent).toContain('relates to');
    const buttons = Array.from(body.querySelectorAll<HTMLButtonElement>('.oc-related-btn'));
    buttons[0]!.click();
    buttons[1]!.click();
    expect(selected).toEqual(['PROJ-2', 'PROJ-3']);
    section.remove();
  });
});
