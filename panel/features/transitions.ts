// State transition menu for the issue preview: asks Jira for the issue's
// available transitions and renders them with target-state icons.

import type { GuestTrackerItem } from '@openchamber/sdk';

import type { PanelClient } from '../client/api.ts';
import { openChoicePopover, type ChoiceOption } from '../ui/choice-popover.ts';
import { stateGlyphSvg } from '../ui/dom.ts';

export type TransitionsControllerOptions = {
  api: PanelClient;
  isConnected: () => boolean;
  toast: (options: { kind: 'info' | 'success' | 'error'; message: string }) => Promise<void> | void;
  onTransitioned: (item: GuestTrackerItem, targetLabel: string) => Promise<void>;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const createTransitionsController = (options: TransitionsControllerOptions) => {
  const open = async (item: GuestTrackerItem, anchor: HTMLElement): Promise<void> => {
    if (!options.isConnected()) return;
    try {
      const answer = await options.api.transitions(item);
      const currentId = item.state?.id ?? null;
      const seen = new Set<string>();
      const entries: ChoiceOption[] = [];
      for (const transition of answer.transitions) {
        if (currentId !== null && transition.toId === currentId) continue;
        const key = transition.toId ?? transition.id;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          id: transition.id,
          label: transition.toName,
          ...(transition.name !== transition.toName ? { hint: transition.name } : {}),
          category: transition.toCategory,
        });
      }
      if (entries.length === 0) {
        await options.toast({ kind: 'info', message: 'No workflow transitions are available for this issue.' });
        return;
      }
      openChoicePopover({
        anchor,
        placeholder: 'Search states',
        emptyText: 'No transitions found',
        options: entries,
        variant: 'state',
        searchable: entries.length > 8,
        renderIcon: (option) => stateGlyphSvg(option.category),
        onPick: (option) => {
          void (async () => {
            try {
              await options.api.transition(item, option.id);
              await options.onTransitioned(item, option.label);
            } catch (error) {
              await options.toast({ kind: 'error', message: errorText(error) });
            }
          })();
        },
      });
    } catch (error) {
      await options.toast({ kind: 'error', message: errorText(error) });
    }
  };

  return { open };
};

export type TransitionsController = ReturnType<typeof createTransitionsController>;
