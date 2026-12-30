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
    SVGElement: window.SVGElement,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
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
    // The whole row, including the state icon, must open the linked issue.
    const icon = buttons[1]!.querySelector('svg');
    expect(icon).not.toBeNull();
    icon!.dispatchEvent(new window.Event('click', { bubbles: true }) as unknown as Event);
    expect(selected).toEqual(['PROJ-2', 'PROJ-3']);
    section.remove();
  });

  test('shows five links by default and expands to all links on demand', async () => {
    const links = Array.from({ length: 7 }, (_, index) => ({
      id: String(index + 1),
      type: 'Relates',
      relation: 'relates to',
      direction: 'inward' as const,
      issue: {
        identifier: `PROJ-${index + 10}`,
        title: `Linked ${index + 1}`,
        url: `https://jira.example.com/browse/PROJ-${index + 10}`,
        state: { name: 'Open', category: 'todo' },
        priority: null,
      },
    }));
    const api = { links: async () => ({ identifier: 'PROJ-1', links }) } as unknown as PanelClient;
    const controller = createLinksController({ api, onSelect: () => {} });
    const section = document.createElement('section');
    const title = document.createElement('h3');
    const body = document.createElement('div');
    section.append(title, body);
    document.body.append(section);
    const disclosure = { linksExpanded: false };
    await controller.load(item, section, title, body, disclosure);
    expect(body.querySelectorAll('.oc-link-row')).toHaveLength(5);
    expect(title.querySelector('.oc-section-count')?.textContent).toBe('7');
    const toggle = body.querySelector<HTMLButtonElement>('.oc-section-toggle')!;
    expect(toggle.textContent).toBe('Show all 7 links');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    expect(disclosure.linksExpanded).toBe(true);
    expect(body.querySelectorAll('.oc-link-row')).toHaveLength(7);
    expect(body.querySelector('.oc-section-toggle')?.textContent).toBe('Show fewer links');
    body.querySelector<HTMLButtonElement>('.oc-section-toggle')!.click();
    expect(body.querySelectorAll('.oc-link-row')).toHaveLength(5);
    section.remove();
  });
});