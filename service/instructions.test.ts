import { describe, expect, test } from 'bun:test';
import { SERVICE_INSTRUCTIONS_MAX } from '@openchamber/sdk';

import { JIRA_INSTRUCTIONS, installInstructions } from './instructions.ts';

describe('Jira agent instructions', () => {
  test('fit the host limit and install globally', async () => {
    expect(JIRA_INSTRUCTIONS.length).toBeGreaterThan(50);
    expect(JIRA_INSTRUCTIONS.length).toBeLessThanOrEqual(SERVICE_INSTRUCTIONS_MAX);
    const calls: Array<{ directory: string | null; text: string }> = [];
    await installInstructions({
      setInstructions: async (directory, text) => {
        calls.push({ directory, text });
        return { saved: true };
      },
    });
    expect(calls).toEqual([{ directory: null, text: JIRA_INSTRUCTIONS }]);
  });
});
