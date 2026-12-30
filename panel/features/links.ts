// Issue links section for the issue preview. Links come from the editing
// service (Jira `issuelinks`) and open linked issues inside the panel.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { el, relatedButton } from '../ui/dom.ts';

export type LinksControllerOptions = {
  api: PanelClient;
  onSelect: (identifier: string) => void;
};

export const createLinksController = (options: LinksControllerOptions) => {
  const load = async (
    item: GuestTrackerItem,
    section: HTMLElement,
    title: HTMLElement,
    body: HTMLElement,
  ): Promise<void> => {
    if (!item.url) return;
    try {
      const answer = await options.api.links(item);
      if (!section.isConnected || answer.links.length === 0) return;
      section.classList.remove('oc-hidden');
      title.append(el('span', 'oc-section-count', String(answer.links.length)));
      for (const link of answer.links) {
        const row = el('div', 'oc-link-row');
        row.append(el('span', 'oc-link-relation', link.relation));
        const issue: GuestTrackerItemSummary = {
          provider: item.provider,
          id: link.issue.identifier,
          identifier: link.issue.identifier,
          title: link.issue.title,
          url: link.issue.url,
          state: link.issue.state
            ? {
              id: null,
              name: link.issue.state.name,
              category: link.issue.state.category as GuestTrackerItemSummary['state'] extends infer _State
                ? 'todo' | 'backlog' | 'triage' | 'in-progress' | 'done' | 'canceled' | null
                : null,
            }
            : null,
          priority: null,
          updatedAt: null,
        } as GuestTrackerItemSummary;
        row.append(relatedButton(issue, options.onSelect));
        body.append(row);
      }
    } catch {
      // Links need the editing token; leave the issue preview usable without them.
    }
  };

  return { load };
};

export type LinksController = ReturnType<typeof createLinksController>;
