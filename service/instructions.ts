// Model-facing guidance installed through the host service callback. The host
// stores the text and reads it in sessions; the service keeps no state.

export const JIRA_INSTRUCTIONS = `You are working in a project connected to Jira Data Center through the Jira Data Center extension.

Jira Data Center:
- Issues use keys like PROJ-123 and links like /browse/PROJ-123. OpenChamber's issues board, composer issue picker, chips and issue detail read Jira through the native tracker account. Natural-language search works in the board/picker search field: phrases like my open bugs in ENG this sprint become JQL filters (my/assigned to me, reported/created by me, open/done/todo/in progress, bug/task/story/epic/sub-task, sprint/backlog, overdue/due today/this week/this month, high/low priority or p1-p5, label:x, uppercase project keys, quoted text); plain text still searches issue text and keys. The /jira command links an issue by key or search; the Link Jira issue selection/message actions attach keys found in chat, Copy Jira branch name copies feature/KEY-slug, Summarize Jira issue to chat adds the issue description and newest comments to the composer, and Start session from Jira issue creates a worktree/branch and session with the issue attached.
- The tracker supports state filters, people filters, priorities, saved favourite filters, Jira projects and Jira Software boards with their active sprints as group scopes. The Jira rail panel provides segmented quick filters with your own saved views (Save view stores the current project/state/people/search per account and renders it beside the built-in presets), recent searches, grouped token-searching project and person pickers (names and usernames match in any word order) plus a compact state filter, search that accepts a pasted issue key or Jira link, issue-key autocomplete, a natural-language JQL preview with Apply, rich issue rows (state glyph, assignee, age, priority, label tags), an issue preview with state pill, metadata, rendered Markdown description and comments, sub-issues, pencil editing (shown only for fields the issue editmeta allows) for title/description/priority/due date/story points inline and searchable pickers for assignee (Pinned Assigned to me / Unassigned, Recently used, then People), labels (with create), components and fix versions, a Leave a comment box with an @ mention picker and mention-chip draft preview that posts Jira [~username] mentions, rendered as mention chips in markdown bodies, and a pinned action bar (Start work, Link to chat, Summarize, branch-name copy, Open issue). Panel editing (including label suggestions, project and people catalogs) needs a Personal access token for editing saved in Settings → Extensions → Jira Data Center; the native tracker surfaces remain read-only for fields.
- Issue rows include the Jira project, state, priority, labels, assignee, and (when present) sprint, story points, due date, components and fix version.
- Descriptions and comments are shown as Markdown, converted from Jira Data Center wiki markup. Comments written in OpenChamber are converted back to wiki markup.
- State changes use the issue's available workflow transition to the target status. If a transition screen requires fields, Jira's refusal names the fields; finish that step in Jira.
- A refused write marks the Jira account as needing attention on its card until a write succeeds or the account is reconnected.
- The extension has no create/edit-issue or attachment API; use OpenChamber's issue surfaces for what the tracker exposes, and report unsupported actions instead of guessing.
- Work Status shows the Jira issues linked to the current session and how many open issues are assigned to you. Jira Data Center does not support the Cloud ADF API; this extension uses REST API v2.`;

type InstructionHost = {
  setInstructions: (directory: string | null, text: string) => Promise<{ saved: true }>;
};

export const installInstructions = async (host: InstructionHost): Promise<void> => {
  await host.setInstructions(null, JIRA_INSTRUCTIONS);
};
