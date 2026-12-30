// Issue links section for the issue preview. Links come from the editing
// service (Jira `issuelinks`) and open linked issues inside the panel.

import type { GuestTrackerItem, GuestTrackerItemSummary } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { el, relatedButton } from '../ui/dom.ts';
import { VISIBLE_ISSUE_LINKS } from '../model/index.ts';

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
    disclosure?: { linksExpanded: boolean },
  ): Promise<void> => {
    if (!item.url) return;
    const expandedState = disclosure ?? { linksExpanded: false };
    try {
      const answer = await options.api.links(item);
      if (!section.isConnected || answer.links.length === 0) return;
      section.classList.remove('oc-hidden');
      title.append(el('span', 'oc-section-count', String(answer.links.length)));
      const paintLinks = (): void => {
        body.replaceChildren();
        const visible = answer.links.length > VISIBLE_ISSUE_LINKS && !expandedState.linksExpanded
          ? answer.links.slice(0, VISIBLE_ISSUE_LINKS)
          : answer.links;
        for (const link of visible) {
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
        if (answer.links.length > VISIBLE_ISSUE_LINKS) {
          const toggle = el(
            'button',
            'oc-link-btn oc-section-toggle',
            expandedState.linksExpanded ? 'Show fewer links' : `Show all ${answer.links.length} links`,
          ) as HTMLButtonElement;
          toggle.type = 'button';
          toggle.setAttribute('aria-expanded', expandedState.linksExpanded ? 'true' : 'false');
          toggle.addEventListener('click', () => {
            expandedState.linksExpanded = !expandedState.linksExpanded;
            paintLinks();
          });
          body.append(toggle);
        }
      };
      paintLinks();
    } catch {
      // Links need the editing token; leave the issue preview usable without them.
    }
  };

  return { load };
};

export type LinksController = ReturnType<typeof createLinksController>;
