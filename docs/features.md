# Features and behaviour

Jira Data Center for OpenChamber connects a self-hosted Jira Data Center or Server instance to OpenChamber's native tracker surfaces, rail panel and full-screen Jira Board. Jira Cloud is not supported; use [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira) for Cloud.

See the [README](../README.md) for install and connection steps, and [`ARCHITECTURE.md`](../ARCHITECTURE.md) for module boundaries.

## Surfaces and scopes

**Native tracker.** Open Jira in OpenChamber's Issues and PRs board, composer picker, chips, issue detail and Work Status: JQL search, saved favourite filters, projects, boards and active sprints, workflow state transitions, comments and live issue states. In the composer, type `@` and choose a Jira issue from **Jira issues** (or use the native tracker picker/chips), then write the prompt beside its chip. `@` search uses the shared scope convention: `jira:` scopes the query to Jira and enables comma-separated filters without spaces; `pr:` queries produce no Jira rows; unprefixed queries are plain-text search only and do not interpret structured filters. Jira mention queries default to open issues; use `jira:is:all`, `jira:is:done`/`jira:is:closed` or `jira:is:inprogress` for other categories (unprefixed plain-text search is open-issue search only). Exact `jira:PROJ-123` returns that issue regardless of state. Supported filters are `assignee:`, `reporter:`, `project:`, `status:`, `type:`/`issuetype:`, `priority:`, `label:`/`labels:`, `title:`/`summary:`, `desc:`/`description:`, `key:`/`ticket:` and `text:`, plus comma-separated free-text terms; `me` and `unassigned` work for assignee/reporter. Examples: `jira:is:open,login`, `jira:PROJ-123` and `jira:is:all,project:ORBIT,assignee:me,login`. Rows show key, summary, state, priority and assignee, and resolving a row produces a chip with the issue title, URL, project, type, status, priority, assignee, reporter, labels, parent and Markdown description (up to 16,000 characters). The old `/jira` slash command was retired and removed; `@` mentions and the native tracker picker/chips replace it.

**Rail panel.** The mobile-enabled panel beside chat is the fast triage and writing surface. It shows assigned or searched issues most recently updated first, with quick filters, saved views, grouped searchable Scope and People pickers, issue-key/link search, natural-language JQL preview and raw `jql:` passthrough.

**Jira Board page.** Open **Jira Board** from OpenChamber's Extension pages menu. Columns come from a Jira Software board, active sprint, project, favourite filter or all issues. Cards show Jira fields plus linked agent status; drag a card through real allowed Jira workflow transitions, open the issue detail/editor drawer, create issues with the shared create dialog and start an agent session.

Jira scopes apply the board's own filter; sprint scopes list the sprint's issues. The rail panel and Jira Board share the same Scope picker backed by `/edit/board-scopes`: **Defined filters** (All issues plus Jira favourite filters), **Boards**, **Active sprints** and **Projects**. Jira boards are searched server-side by name and paged with **Load more boards**; projects and active sprints use the same catalogue and discovery on both surfaces (no fixed 500-project/300-board panel cap). People supports Any, Assigned to me, Reported by me, Unassigned and remotely searched Jira users, with the same per-account recent-person history (up to 5) in the panel and board.

## Reading an issue

Detail includes type, epic name, sprint, story points, due date, components, fix version, reporter, created, parent, subtasks, epic children with progress and up to 100 comments in the native tracker payload. Jira wiki markup becomes Markdown in OpenChamber and new comments post back as wiki markup; attachments, issue keys and user mentions become links. A huge issue's description, children and comments are trimmed to fit the tracker's 2 MB response limit; when an epic has more sub-issues, the preview shows `100+` and offers **Showing first 100 sub-issues — open all in Jira**.

Metadata stays compact: core fields plus up to three non-empty custom fields are visible, and **Show N more fields** reveals the remaining editable fields (including empty custom fields) and secondary core fields. Long custom values, descriptions and long comments clamp with the same chevron **Expand/Collapse** control as OpenChamber's native issue view. Issue links and attachments show five at a time with **Show all** / **Show fewer**.

The issue header has an edit-title pencil, refresh, copy-link and a **Jira Data Center** link.

### Attachments

Images on the issue render as thumbnails through the editing-token service route (`/edit/attachment`, Jira origin only, capped at 4 MB) with a click-to-zoom lightbox and **Open in Jira**. Non-image files show name, MIME and size with an **Open in Jira** action. **Add attachment** uploads files up to 4 MB via multipart `/edit/upload` with the Jira token and `X-Atlassian-Token: no-check`. The comment form's **Attach files** stages files, uploads them when the comment is posted, shows Ready/Uploading/Uploaded/Failed status and retries only unfinished files after an error. Refused or missing images fall back to a file tag and link instead of a broken image.

### Comments and mentions

Native tracker comments and session comments use the provider path. The panel's **Leave a comment** box posts Markdown through `/edit/comment`, stages attachments with **Attach files** and refreshes the thread. When an issue has older comments beyond the first page, **Load older comments** pages them in through `/edit/comments` (50 at a time, Markdown-converted, merged chronologically) until all are shown. Your own comments have **Edit** and **Delete** actions: editing opens an inline Markdown editor and saves through `/edit/comment-update`; deleting asks for confirmation and calls `/edit/comment-delete`; both require Jira permission on that comment.

Typing `@` opens a mention picker over the People catalogue with Jira search on demand. Search matches every token in any order across display name, username and id, and keeps the query open across spaces, so `@Tobias Christoph`, `@Aebi Tobias` and `@x69204806` all narrow to the same person. Selecting a person inserts `@Display Name` in the editor, shows a mention chip preview under the draft, and posts it as the Jira wiki mention `[~username]`. Jira's `[~username]` mentions render as compact avatar/@name chips in descriptions and comments.

### State transitions

The state pill is a button that lists the issue's available Jira workflow transitions, moves the issue through `/edit/transition`, and refreshes the preview and list. If Jira refuses a transition because its screen requires fields, the error names those fields; finish that transition in Jira.

## Editing

Pencils appear only when the issue editmeta marks a field editable. Description, priority, due date and story points edit inline with Save/Cancel. All editable custom fields from editmeta are fetched and render as metadata rows with pencils (three visible at a time, with **Show N more fields** for the rest); they edit according to their Jira schema: text, textarea, number, date, single-select and multi-select.

- **Assignee** opens the grouped People picker: **Pinned** (`Assigned to me`, `Unassigned`), **Recently used** (per-account history, up to 5), then **People**, with remote search on demand.
- **Labels** open a searchable multi-select list with checkmarks and create-label.
- **Components** and **fix versions** open multi-select pickers.

Fields restricted by the Jira edit screen stay read-only instead of offering an edit Jira would refuse. Jira custom-field errors map to their display names.

## Search and JQL

Natural-language phrases such as `my open bugs in ENG this sprint` map to JQL conditions (my/assigned, reported/created by me, open/done/todo/in progress, issue type, sprint/backlog, overdue and due windows, priorities or p1–p5, `label:x`, project keys, quoted text); plain text stays text search. The panel previews the JQL it would run, with **Apply**. Prefixing the search with `jql:` bypasses natural-language parsing and sends the rest as raw JQL.

In the panel's Scope and People dropdowns, matching is token-based in any word order across names, hints and usernames (for example `alex riv` finds `Rivera Alex` and `arivera` matches the username), folding accents; people not in the first page are fetched from Jira on demand.

On the board, bare issue numbers typed in search (for example `210`) expand to `(text ~ "210" OR key = "PISANG-210")` using the selected board/project so the exact issue key surfaces even when its summary does not contain the number.

## Creating issues and links

**New** or the command palette opens a create dialog that loads Jira create metadata (`/edit/create-meta`), switches fields when project or issue type changes, submits through `/edit/create`, and selects the new issue. It supports Jira 9+ paginated `createmeta` endpoints as well as the legacy endpoint on older servers, handles large project lists where `/project` omits the issue's project, validates required fields before submitting, uses searchable people and label pickers, and renders multi-select fields as checkboxes.

The chat selection action **Create Jira issue from selection** creates an issue in the first project/type using the selection as summary. Issue links from Jira `issuelinks` render as a section in the preview with relation labels and open linked issues in the panel.

## Saved views and immediate rendering

Quick filters (`My open`, `In progress`, `My bugs`) sit beside your own **Save view** snapshots of scope (project, board or active sprint), state, people and search. Saved views persist per account in `host.storage`, apply with one click and remove with ×. **Save view** is disabled when the current filters already match the default, a built-in preset or an existing saved view. **Clear** resets all filters.

The panel remembers the **last active view** per account (including an applied saved view, ad hoc scope/state/people and search/JQL text) and restores it when you switch back to the panel instead of falling back to the default. While the next `host.tracker.list` read runs, the panel immediately paints the last matching rows from a compact per-account `host.storage` cache (trimmed to fit the storage limit, 48,000 bytes), or pulsing skeleton rows when there is no cache. The refresh spinner reserves its space and the list stays in place without layout jumps. A successful fresh read, including **Show more**, updates the cache; matching cached rows stay visible with an error if the refresh fails.

The Jira Board persists its scope, scope label, people filter and search/JQL query. The service `/edit/board` route caches each board/query page for two minutes so reopening the page or returning to a previously viewed filter renders immediately while metadata refreshes in the background; **Refresh** and mutations pass `fresh: true` to bypass the cache and clear cached pages for that scope/query. Until data arrives, the grid shows skeleton columns using the last persisted column names for that scope (or a generic three-column placeholder) with pulsing card placeholders, and the toolbar spinner reserves its space, so the board layout does not jump. It loads board column configuration (`/rest/agile/1.0/board/{id}/configuration`) and fetches issues in pages of up to 100 with `startAt`, applying the combined people/search JQL server-side and falling back to To Do / In Progress / Done status-category columns for projects, filters, all issues or sites without Jira Software boards. **Load more issues** below the columns appends the next page to the matching columns, shows `Showing X of Y issues` when Jira reports a total, and merges any new status columns discovered on later pages. Refresh and mutations reset the board to the first page. When a scope has more boards, **Load more boards** pages them through `/edit/board-scopes` without a fixed board cap.

Dropping a card asks Jira for the issue's transitions and only runs one whose target status matches the column; when no allowed transition exists the toast names the available target states instead.

## Agent handoff

Card **Start agent** and detail **Start agent…** open the shared **Start agent** dialog. The dialog confirms the OpenChamber project (preselecting the current project when the panel is opened in one, otherwise the last project used for that Jira project), lets you adjust the worktree branch, and sends issue context — including long textarea fields like Acceptance criteria — as the first message. The board fetches the same full tracker detail and edit metadata as the panel before building that prompt, so the first message matches wherever Start agent was opened. Issue↔session links are stored in `host.storage` per Jira host + issue key; the board loads all stored links (no 500-key cutoff) and watches the OpenChamber projects referenced by those links for live session status. The card shows Running/Finished/Question/Permission/Failed plus an attention border and **Open chat** without silently moving Done.

The detail footer keeps **Start agent…** as its primary action and groups chat actions under **Add to chat**: **Link issue to chat** attaches the issue chip, while **Add summary to chat** appends the issue header, description and three newest comments (capped at 14,000 characters, with truncation). The same summary action remains in the command palette and selection actions. Selection and message actions link issues found in chat, copy the branch name, summarize the issue and its newest comments into the composer, and start an agent through the same **Start agent** dialog. **New issue** on the board reuses the create metadata dialog, defaulting the project to the selected board's project or the dominant project among the board's visible issues (still overridable).

## Keyboard navigation and overlays

In the issue list, `ArrowUp`/`ArrowDown` move the active row, `Home`/`End` jump to the ends, `Enter` opens the issue and `Escape` returns from the preview to the list. Press `/` outside an input to open a command palette: type to filter actions and quick filters by word prefix, move with `ArrowUp`/`ArrowDown` or `Tab`, jump with `Home`/`End`, run with `Enter`, close with `Escape`. Existing `Ctrl/Cmd+Shift+O` (open in Jira), `C` (copy branch) and `S` (start agent) shortcuts remain.

The panel and Jira Board share one keyboard router with an ordered overlay stack: the command palette, create dialog, Start agent dialog, attachment lightbox and board detail drawer handle Escape in top-down order, trap/cycle Tab focus inside dialogs and return focus to the opener, while nested pickers keep their local Escape handling. On the board, `/` or `Ctrl/Cmd+F` focuses the board search field with its current query selected, `Escape` in the field leaves search, and Escape closes the issue detail drawer.

Panel and board shortcuts are handled inside the extension frame. OpenChamber's **Settings → Shortcuts** registry does not accept extension command shortcuts yet, so these bindings are not listed there and cannot be rebound in the host settings.

## Account health, tokens and access

**Account health.** A refused write (403) marks the account card as needing attention with Jira's own reason on the next read; a successful write or a reconnect clears it.

**Tokens and access.** The native tracker token is stored in OpenChamber's tracker account store and added by the host outbound proxy; the extension service only gets per-call handles for tracker reads. The editing token is stored as a secret extension setting (`editing-token`, or optional `editing-tokens` JSON keyed by Jira server URL) and read only by the service. The `@` Jira issue mention service also uses this editing token and remembers Jira server origins it has seen (in its extension data folder) so the composer menu can search and resolve issues without a tracker call handle.

The panel never reads either token: tracker reads go through `host.tracker`, and edit, comment, project, people and board requests go from the panel to the service (`/edit/*`). Composer `@` Jira issue search and resolve are host-driven service calls (`/mentions/*`), not panel calls. The service accepts only HTTPS issue URLs without embedded credentials, contacts only that Jira origin, never follows redirects, caps request bodies and answers, applies wall-clock timeouts with an overall operation budget below the host's request limit, and uses the same CA-bundle handling used for avatars.

**Pinned projects.** **Settings → Extensions → Jira Data Center → Pinned projects** accepts comma-separated project keys that always appear first in the board/picker group menu, even on sites with many projects.

## Limits and Data Center notes

- **Jira Cloud is refused.** It uses REST API v3 and ADF; this extension targets API v2 on Data Center and Server.
- **Native issue updates are upstream-blocked.** The tracker contract has no items create/update method yet ([openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)). Panel field editing, inline edits, comments and creation work through the service editing token; the native board detail, picker and composer remain read-only for fields.
- **People filter uses an explicit assignee clause.** The frame read contract only accepts `people: any|me|created`, so choosing a specific person in the panel sends `people: any` and appends `assignee = "username"` to the query; `buildJql` extracts it before natural-language parsing. Other extensions calling the native board still only get the three native people modes.
- **Favourite filters need the editing token.** The panel read API does not expose Jira favourite filters or containers; the panel's Scope and People catalogs come from `/edit/containers`, `/edit/filters` and `/edit/people` and fall back to projects/assignees seen in loaded issues when the editing token is unavailable.
- **Per-server editing tokens are optional.** Without the per-server map, panel edit/comment/transition/scope/people and attachment requests use the single configured editing PAT. Per-account tracker reads still use each native account.
- **Jira Board scope and limits.** The board pages filtered issues in batches of up to 100; **Load more issues** appends subsequent pages, and search/people filtering apply server-side JQL across the whole scope. Active-sprint discovery uses the same shared `/edit/board-scopes` budget on both panel and board (first 5 scrum boards on the current result page, up to 50 active sprints each); search for a board name to bring later boards and their sprints into the page. Backlog ranking, sprint assignment and transition-screen fields are not supported yet. Workflow transitions with required screen fields still need Jira; drag/drop only executes transitions Jira accepts directly. Linked sessions and agent attention markers live in extension storage and never auto-move a Jira issue to Done.
- **State transitions with screen fields stay in Jira.** The panel can run transitions that Jira accepts directly. When a transition screen requires fields, Jira refuses it and the panel names the required fields; finish that step in Jira.
- **Native issue state picker lists all project statuses.** The tracker contract's `states.list` receives only a project/board/sprint container, not the issue key, so OpenChamber's native issue view cannot filter its status picker to the issue's current workflow transitions. Choosing an unreachable status fails with `TRANSITION_NOT_FOUND` and names the allowed transitions. The rail panel calls Jira's per-issue `/transitions` endpoint through `/edit/transitions` and lists only the moves actually allowed from the current status.
- **Natural-language coverage is a fixed set of phrases.** Unrecognized phrases stay plain text search (`text ~ ...`).
- **Issue writes stay on the panel service.** The extension's native tracker service has no create or upload route; creating issues and uploading attachments go through the panel's editing-token routes (`/edit/create-meta`, `/edit/create`, `/edit/upload`). The chat create action works when a visible issue identifies the Jira server and the default project/type has no required fields without defaults.
- **No agent waits.** Tracker services only receive per-call read handles and cannot hold live wait subscriptions; this extension does not offer waits. Chat `@` Jira issue mentions use the editing-token service on servers learned from tracker/panel activity or the optional per-server token map; a missing editing token returns no mention rows. Queries scoped to `pr:` return no Jira rows, and unprefixed queries stay plain-text only.
- **Avatar images are bounded.** Account/people avatars use safe initials SVGs by default; fetched Jira avatars are validated by origin, MIME and size and fall back to initials.
- **Service calls fail closed and on time.** Outbound Jira requests use a wall-clock timeout covering DNS, TLS and slow bodies; editing and tracker operations share a deadline below the host limit; the loopback service caps request bodies and route handler time and returns clear timeout/oversize errors instead of hanging. Editing requests accept only HTTPS issue URLs, and service caches are bounded.
