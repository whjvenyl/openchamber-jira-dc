# Jira Data Center for OpenChamber

A Jira Data Center / Server tracker for [OpenChamber](https://openchamber.dev).

This extension adds Jira to OpenChamber's tracker surfaces: a Jira tab on the
Issues and PRs board, issue search and previews, state transitions, comments,
session links, project mapping and session comments. It talks to Jira's REST API
v2 using a personal access token through OpenChamber's outbound proxy; the
service never sees the token.

It targets **Jira Data Center and Server**, not Jira Cloud (REST API v3 / ADF).
For Jira Cloud, use the separate [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira) Cloud extension.

## Demo and screenshots

Open [`docs/index.html`](docs/index.html) in a browser for an interactive demo
using sample data only (no Jira connection is made). It mirrors the rail panel:
grouped project/person pickers, saved quick filters, issue preview, comment box
and field editing. For README images, `?shot=list|project|people|preview|edit`
renders the panel stage on its own; `bun run demo:shots` regenerates the
screenshots below with headless Chrome.

| Saved quick filters and rich issue rows | Grouped Project picker |
| :--: | :--: |
| ![Saved quick filter active with rich issue rows](docs/screenshots/rail-list.png) | ![Grouped searchable Project picker](docs/screenshots/project-filter.png) |
| **Grouped People picker** | **Issue preview and comments** |
| ![Grouped People picker matching alex riv against Rivera Alex](docs/screenshots/people-search.png) | ![Issue preview with Markdown description, sub-issues, comments and pinned actions](docs/screenshots/issue-preview.png) |
| **Inline editing in the issue view** | **Full issue edit form** |
| ![Inline description editor with Save and Cancel in the issue view](docs/screenshots/inline-edit.png) | ![Edit issue form with Markdown description and custom fields](docs/screenshots/edit-issue.png) |
| The demo names, project keys and issues are fictional and meant only to show the panel states. | Use the pencil icons for quick inline edits, or **Edit issue** for every field at once. |

## Install

1. Download or clone this folder.
2. In OpenChamber open **Settings → Extensions** and add the folder path (or a
   built ZIP).
3. Approve the extension's tracker service and outbound access.

The extension requires OpenChamber **2.12.1** or newer.

## Connect

1. In Jira create a **Personal Access Token** for your user.
2. Open **Settings → Integrations → Extension accounts → Jira Data Center**.
3. Enter the Jira server URL (for example `https://jira.example.com`) and the
   token, then connect.
4. Pick the Jira project/container where the board or picker asks for one.

Multiple account/server pairs can be connected and switched.

## Current support

- `auth.probe` / `auth.verify`: Jira Data Center and Server detection, account
  identity, and a check that at least one project is browseable; Jira Cloud URLs
  are refused.
- **Issues board / picker**: JQL search with text, project, state, people
  (`any`, `me`, `created`) and priority filters, with cursor pagination.
- **Issue detail**: summary, description, state, priority, labels, assignee,
  project, parent, subtasks with progress, and up to 100 comments.
- **State changes**: workflow transitions by target status id; a failed screen
  requirement surfaces Jira's error with custom-field display names (keeping the
  field id searchable), resolved from the site's field catalog and exact field
  lookup.
- **Comments**: `comments.create` posts a comment and also serves session
  comments.
- **Projects, boards and sprints**: `containers.list` maps Jira projects plus
  Jira Software boards and their active sprints as nested scopes; board scopes
  apply the board's own saved filter, sprint scopes list the sprint's issues,
  and `states.list` reads the scope's project statuses; `items.liveSummaries`
  refreshes linked issue states.
- **Tracker identity**: key-number identifiers (`PROJ-123`) and `/browse/{id}`
  links. Search matches Jira text (summary, description, comments) and issue
  keys.
- **Natural-language search**: phrases like `my open bugs in ENG this sprint`
  in the board/picker search field map to JQL filters (my/assigned, reported/
  created by me, open/done/todo/in progress, issue type, sprint/backlog,
  overdue/due windows, priority phrases or p1–p5, `label:x`, uppercase project
  keys, quoted text); plain text stays text search. The structured filters
  remain additive with state, people, priority, saved filter and group scopes.
- **Epic Link**: company-managed Epic Link issues resolve to their parent epic
  and an epic lists its Epic Link children alongside subtasks, with progress.
- **Attachments and wiki links**: wiki attachment/image references, issue keys
  and user mentions become clickable absolute Jira links; status/color/citation/
  superscript/subscript macros and line breaks are converted; a huge issue's
  description, children and comments are trimmed to stay inside the tracker's
  2 MB response limit.
- **Saved filter scopes**: the account's favourite Jira filters appear as a
  scope; the filter is applied in JQL and evaluated by Jira.
- **Item rows**: type, epic name, sprint, story points, due date, components,
  fix version, reporter and created show on the issue list and detail when the
  site or issue has the value (the host already shows updatedAt).
- **Wiki markup**: Jira DC descriptions and comments are converted from wiki
  markup to Markdown, and comments written in OpenChamber are sent back as wiki
  markup.
- **Account health**: a refused write (403) marks the account card as needing
  attention with Jira's reason on the next read, and a successful write or a
  reconnect clears it.
- **Jira rail panel**: a native-styled, mobile-enabled panel beside the chat
  with segmented quick filters (My open, In progress, My bugs) plus your own
  **Save view** quick filters (a named project/state/people/search snapshot
  stored per account in `host.storage`, applied with one click and removed with
  ×; disabled when the current view already matches the unfiltered default, a
  built-in preset, or an existing saved view), a **Clear** action when any
  filter is active (resets project to all,
  state to all, people to any, clears search and quick-filter highlights),
  recent searches per account, token-searching project and person pickers
  (grouped as **Defined filters** first, then **Projects** / **People**; names
  and usernames match in any word order) plus a compact state select, search
  with issue-key autocomplete, read-only
  natural-language JQL preview with Apply, and a paged issue list whose rows
  carry the state glyph, title, key, assignee avatar/name, age, priority and
  label tags. Paste an issue key or Jira link into search to open it directly.
  The issue peek is modeled on OpenChamber's native tracker preview and the
  Bitbucket Data Center PR view: state pill and key in the header, edit-title
  pencil, refresh/copy-link actions and a **Jira Data Center** provider link,
  metadata rows (parent, assignee with avatar, project, priority, custom fields,
  due date, updated, labels as chips, branch hint), rendered Markdown
  description, clickable sub-issues with progress, a comment thread with
  avatars, rendered Markdown, an empty "No comments yet." state and a **Leave a
  comment** Markdown box, and a pinned action bar (Start work, Edit issue, Link
  to chat, Summarize) that stays visible while long issues scroll. Pencil icons
  edit title, description, assignee, priority, labels and due date in place;
  **Edit issue** opens the full form. Reads use `host.tracker`, so the read
  credential never reaches the page.
- **Issue field editing from the panel**: inline pencils edit title, description
  (Markdown ↔ Jira wiki markup), assignee, priority, labels and due date right
  in the issue view; the full Edit issue form supports those plus components,
  fix versions and story points. Because the native tracker
  contract has no update-item method yet, editing uses a dedicated secret
  **Personal access token for editing** stored under Settings → Extensions →
  Jira Data Center and read only by the extension service; the panel calls the
  service's `/edit/meta` and `/edit/update` routes through `host.serviceRequest`.
  Comment posting uses the same secret editing token through `/edit/comment`
  (Markdown → Jira wiki markup). The project filter lists projects from Jira
  when the editing token is set (`/edit/projects`) and falls back to projects
  seen in loaded issues otherwise, then passes the selected project key as the
  native `containerId` list scope. The searchable person picker lists assignable
  users from Jira (`/edit/people`, scoped to the chosen project; falls back to
  assignees seen in loaded issues), matches multi-word names in any order and
  by username (for example `alex riv` finds `Rivera Alex`), searches Jira
  on demand for people not in the first page, and filters by the chosen
  username through an explicit `assignee = "username"` clause in the query,
  since the native people option only supports any/me/created. The native board issue detail remains
  read-only for fields until upstream `items.update` lands (openchamber#7647).
- **Native extension surfaces**: the `/jira` command links an issue by key or
  search through `host.tracker`; the **Link Jira issue** selection action and
  **Link Jira issues in message** message action attach keys found in chat; the
  **Copy Jira branch name** selection action copies `feature/KEY-slug`; the
  **Summarize Jira issue to chat** selection action appends the issue and its
  newest comments to the composer; the **Start session from Jira issue**
  selection action creates a new worktree/branch and session with the issue
  attached; the **Work Status** section shows Jira issues linked to the current
  session and the count of open issues assigned to you; and agent instructions
  describe the Jira surfaces and Data Center limits.
- **Pinned projects and editing token**: Settings → Extensions → Jira Data
  Center accepts comma-separated pinned project keys (always first in the
  board/picker group menu, even past the 500-container cap) and the secret
  Personal access token used by panel issue editing.
- **Account setup**: the connect card links directly to Jira's Personal Access
  Tokens page.

## Development

```bash
bun install --frozen-lockfile
bun run build      # bundles service/main.ts -> service/main.js
bun test
bun run check      # tsc + tests + openchamber-guest-check
```

The committed `service/main.js` is what OpenChamber runs; rebuild it after
changing the service sources.
