// Model-facing guidance installed through the host service callback. The host
// stores the text and reads it in sessions; the service keeps no state.

export const JIRA_INSTRUCTIONS = `You are working in a project connected to Jira Data Center through the Jira Data Center extension.

Jira Data Center:
- Issues use keys like PROJ-123 and /browse/PROJ-123. OpenChamber's issues board, composer picker, chips and issue detail read Jira via the native tracker account. Natural-language search maps phrases like my open bugs in ENG this sprint to JQL (my/assigned, reported/created by me, open/done/todo/in progress, issue type, sprint/backlog, overdue and due windows, priorities/p1-p5, label:x, project keys, quoted text); plain text stays text search. The /jira command links an issue by key/search; selection/message actions link issues, copy Jira branch names, summarize an issue and comments to chat, and start a worktree/session from an issue.
- The tracker supports state filters, people filters, priorities, saved favourite filters, projects and Jira Software boards with active sprints as group scopes. The Jira rail panel has quick filters plus saved views (scope/state/people/search per account in host storage), recent searches, grouped token-searching scope (Defined filters including Jira favourite filters, Boards, Active sprints, Projects), person pickers, search by issue key/link with autocomplete, natural-language JQL preview with Apply, and raw JQL passthrough when search starts with jql: (for example jql: project = PROJ ORDER BY created DESC).
- Issue rows show project, state, priority, labels, assignee and common fields. The preview has a clickable state pill for workflow transitions, core metadata with Show more fields, Expand controls for long values/descriptions/comments, Markdown descriptions/comments, sub-issues, issue links, image attachments with lightbox and upload up to 4 MB, and Open in Jira.
- Pencil editing appears only for fields Jira editmeta allows: title, description, priority, due date, story points, generic custom fields (text, textarea, number, date, single-select, multi-select), assignee (Pinned Assigned to me/Unassigned, Recently used, People), labels (create allowed), components and fix versions. Create issues from New or the command palette using Jira create metadata for project/issue type. Comments support @ mention picker, chip preview, Jira [~username] wiki mentions, staged file attachments up to 4 MB and editing/deleting your own comments; posted mentions render as chips. Keyboard navigation supports Arrow/Home/End/Enter/Esc and / opens the command palette. The action bar has Start agent, Link to chat, Summarize, branch copy and Open issue.
- Descriptions/comments render Jira wiki markup as Markdown; new comments convert back to wiki markup.
- State changes use allowed workflow transitions. The panel lists per-issue transitions; the native picker lists project statuses and refuses unreachable moves naming allowed moves. Required transition-screen fields stay in Jira.
- A refused write marks the Jira account as needing attention until a write succeeds or reconnect.
- Panel writes (edit, custom fields, create, comments, transitions, upload, label/scope/filter/people catalogs, attachment previews, issue links, favourite filters) use a Personal access token for editing in Settings -> Extensions -> Jira Data Center. An optional editing-tokens JSON map keyed by Jira server URL overrides the single token per server. Native tracker surfaces remain read-only for fields.
- Create Jira issue from selection uses the first project/issue type with the selected text as summary; required fields without defaults need the panel dialog. Native tracker service has no create/upload route; panel and chat writes use editing-token routes.
- The Jira Board page shows board/sprint/project/filter columns, grouped searchable Scope/People and JQL filters, drags cards through allowed transitions and opens detail/edit. Start an agent from issue context; cards show session status and Open chat. Never auto-move Done; transition screens stay in Jira.
- Work Status shows session-linked Jira issues and assigned-open counts. Jira Cloud/ADF is unsupported; this extension uses REST API v2 (Data Center/Server only).`;

type InstructionHost = {
  setInstructions: (directory: string | null, text: string) => Promise<{ saved: true }>;
};

export const installInstructions = async (host: InstructionHost): Promise<void> => {
  await host.setInstructions(null, JIRA_INSTRUCTIONS);
};
