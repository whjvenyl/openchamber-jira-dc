import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { createTransitionsController } from './transitions.ts';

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
    HTMLInputElement: window.HTMLInputElement,
    HTMLStyleElement: window.HTMLStyleElement,
    SVGElement: window.SVGElement,
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
  });
});

afterAll(() => {
  window.close();
});

const item: GuestTrackerItem = {
  provider: 'ext-jira-datacenter',
  id: 'PROJ-1',
  identifier: 'PROJ-1',
  title: 'State issue',
  url: 'https://jira.example.com/browse/PROJ-1',
  state: { id: '1', name: 'Open', category: 'todo' },
};

describe('state transitions controller', () => {
  test('lists only target transitions and runs the picked move', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    const moved: Array<{ id: string; transitionId: string }> = [];
    const transitioned: Array<{ label: string }> = [];
    const api = {
      transitions: async () => ({
        identifier: 'PROJ-1',
        transitions: [
          { id: '21', name: 'Start progress', toId: '3', toName: 'In Progress', toCategory: 'in-progress' },
          { id: '11', name: 'Reopen', toId: '1', toName: 'Open', toCategory: 'todo' },
        ],
      }),
      transition: async (target: { identifier: string }, transitionId: string) => {
        moved.push({ id: target.identifier, transitionId });
        return { identifier: target.identifier, transitioned: true as const };
      },
    } as unknown as PanelClient;
    const controller = createTransitionsController({
      api,
      isConnected: () => true,
      toast: async () => {},
      onTransitioned: async (_target, label) => { transitioned.push({ label }); },
    });

    await controller.open(item, anchor);
    const options = document.querySelectorAll<HTMLButtonElement>('.oc-choice-popup .oc-sdk-option');
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('In Progress');
    options[0]!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(moved).toEqual([{ id: 'PROJ-1', transitionId: '21' }]);
    expect(transitioned).toEqual([{ label: 'In Progress' }]);
    anchor.remove();
  });
});
