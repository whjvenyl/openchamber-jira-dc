<p align="center">
  <img src="docs/jira-mark.svg" width="88" alt="Jira">
</p>

<h1 align="center">Jira Data Center for OpenChamber</h1>

<p align="center">
  Jira Data Center and Server issues in OpenChamber's tracker surfaces.<br>
  Search, filter, peek, edit or hand an issue to your agent without leaving the session.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-e8b74a"></a>
  <img alt="OpenChamber 2.12.1 or newer" src="https://img.shields.io/badge/OpenChamber-%E2%89%A5%202.12.1-6e7bd4">
  <img alt="version 0.4.0" src="https://img.shields.io/badge/version-0.4.0-e8b74a">
  <img alt="Jira Data Center and Server" src="https://img.shields.io/badge/Jira-Data%20Center%20%26%20Server-2684ff">
  <a href="https://github.com/pgquiles/openchamber-jira"><img alt="Jira Cloud counterpart" src="https://img.shields.io/badge/Jira%20Cloud-pgquiles%2Fopenchamber--jira-2684ff"></a>
</p>

<p align="center">
  Using <strong>Jira Cloud</strong>? See the Cloud counterpart,
  <a href="https://github.com/pgquiles/openchamber-jira">pgquiles/openchamber-jira</a>.
</p>

<p align="center">
  <img src="docs/screenshots/rail-list.png" width="430" alt="The Jira rail panel with quick filters, grouped pickers, current project scope and rich issue rows">
</p>

Jira Data Center and Server only. Jira Cloud uses REST API v3 and ADF; use the separate [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira) Cloud extension.

## A Jira issue, in the place you work

OpenChamber already knows your sessions, linked issues and agent. This extension connects that workspace to a self-hosted Jira Data Center or Server instance, so the issue is not in another browser tab.

- **The native tracker has the whole issue.** Open Jira in OpenChamber's Issues and PRs board, composer picker, chips, issue detail and Work Status: JQL search, saved favourite filters, projects, boards and active sprints, workflow state transitions, comments and live issue states.
- **The rail panel is a fast peek.** A native-styled, mobile-enabled panel beside the chat with quick filters, your own saved views, grouped token-searching project and person pickers, search or paste an issue key/link, a natural-language JQL preview with Apply, rich issue rows and a full preview of the issue.
- **The Jira Board page is the full desktop workspace.** Open **Jira Board** from OpenChamber's Extension pages menu: columns come from a Jira Software board, active sprint, project, favourite filter or all issues; cards show Jira fields plus linked agent status, drag a card through real allowed Jira workflow transitions, open the full issue preview/editor drawer, create issues with the same create dialog, and start an agent session with Jira summary/description context in a new worktree. Its toolbar uses the same grouped token-searchable Scope and People selects as the rail panel (Defined filters, Boards, Active sprints, Projects, people with remote search) plus a JQL-preview search input that accepts natural language or raw `jql:` and filters the board server-side. Issue↔session links stay in `host.storage`; session changes drive the card's Running/Finished/Question/Permission/Failed badge and attention border without silently moving Done.
- **Read, edit and create from the panel.** Inline pencils edit title, description, priority, due date, story points and generic editable custom fields (text, textarea, number, date, single-select, multi-select); assignee opens the searchable People picker with pinned **Assigned to me** / **Unassigned**, **Recently used** and **People** groups, labels open a searchable multi-select picker with free-text creation, and components and fix versions open multi-select pickers. Create issues from **New** or the command palette with Jira's create metadata, upload attachments up to 4 MB, view issue links, and leave Markdown comments that post as Jira wiki markup.
- **Hand the issue to the agent.** The `/jira` command links an issue by key or search; selection and message actions link issues found in chat, copy the branch name, summarize the issue and its newest comments into the composer, and start an agent session through the shared **Start agent** dialog (same flow as the Jira Board). The dialog confirms the OpenChamber project (preselecting the current project when the panel is opened in one, otherwise the last project used for that Jira project), lets you adjust the worktree branch, and sends issue context — including long textarea fields like Acceptance criteria — as the first message. Issue↔session links are stored in `host.storage` so the board shows the same session status/Open chat action regardless of where it was started.
- **Search deeper.** Favourite Jira filters appear in the Scope picker, and typing `jql: ...` passes raw JQL straight to Jira without natural-language rewriting.
- **Quiet by design.** Work Status shows the Jira issues linked to the current session and how many open issues are assigned to you; the panel reads through `host.tracker` and never polls. Refreshing/searching shows the native muted loader-4 spinner instead of a text status line, keeps the previous result list dimmed until the new results arrive, and uses a centered spinner when the list is initially empty.

## Demo and screenshots

Open [`docs/index.html`](docs/index.html) in a browser for an interactive demo with fictional sample data only (no Jira connection is made). It mirrors the rail panel: grouped pickers, saved quick filters, issue preview, inline edit, searchable label/assignee pickers and comments.

For README images, `?shot=list|project|people|preview|inline|labels|assignee|mention|create|board` renders the panel stage on its own, and `bun run demo:shots` regenerates the images below with headless Chrome.

| Saved quick filters and rich issue rows | Grouped Scope picker |
| :--: | :--: |
| ![Saved quick filter active with rich issue rows](docs/screenshots/rail-list.png) | ![Grouped searchable Scope picker](docs/screenshots/project-filter.png) |
| **Grouped People picker** | **Issue preview and comments** |
| ![Grouped People picker matching alex riv against Rivera Alex](docs/screenshots/people-search.png) | ![Issue preview with Markdown description, sub-issues, comments and pinned actions](docs/screenshots/issue-preview.png) |
| **Inline editing in the issue view** | **Searchable label picker** |
| ![Inline description editor with Save and Cancel in the issue view](docs/screenshots/inline-edit.png) | ![Searchable label picker with checkboxes and create row](docs/screenshots/label-picker.png) |
| **Searchable assignee picker** | **Mention picker in comments** |
| ![Assignee picker with pinned Assigned to me, Unassigned, Recently used and People groups](docs/screenshots/assignee-picker.png) | ![Mention suggestions while typing in the comment box](docs/screenshots/mention-picker.png) |
| **Create issue dialog** | **Links, attachments and custom fields** |
| ![Create Jira issue dialog with project, issue type, people picker and custom fields](docs/screenshots/create-dialog.png) | ![Issue preview with custom fields, issue links and attachments](docs/screenshots/issue-preview.png) |
| **Jira Board page** | **Agent sessions on cards** |
| ![Jira Board page with grouped Scope and People filters, workflow columns and linked agent badges](docs/screenshots/board.png) | ![Jira Board cards with linked session status and Open chat actions](docs/screenshots/board.png) |

Open [`docs/index.html`](docs/index.html) to click through the grouped pickers, saved views, inline editors, issue preview and comment mentions with fictional data only.

Every repository, user, project key and issue in the demo is fictional.

## Install

1. OpenChamber **2.12.1 or newer**, connected to a Jira Data Center or Server instance over HTTPS. The OpenChamber host, not the browser, must be able to reach the server. A context path such as `https://example.com/jira` works.
2. Open **Settings → Extensions** and add one of these URLs (or the zip attached to a release):

   - Latest release, updates with new versions: `https://github.com/whjvenyl/openchamber-jira-dc#latest`
   - Pinned release: `https://github.com/whjvenyl/openchamber-jira-dc#v0.4.0`
   - Development, follows `main`: `https://github.com/whjvenyl/openchamber-jira-dc`

   `#latest` is a moving release channel. A version tag stays pinned. Without a fragment, a git install follows `main`. You can also clone the folder and add its path locally.

3. Approve the extension's tracker service and outbound access.

## Connect

Create a **Personal Access Token** in Jira under Profile picture → **Personal Access Tokens**. It needs access to the issues, projects and filters you want to see; if you use the panel's inline editing and comments, it also needs permission to edit those issues and add comments.

**Native tracker account.** Open **Settings → Integrations → Extension accounts → Jira Data Center**, enter the server URL and token, and connect. Multiple server/account pairs can be connected and switched from the account card. The extension verifies `serverInfo` and `myself` before marking the account connected, and refuses Jira Cloud URLs.

**Panel editing token.** OpenChamber's tracker contract does not expose issue field updates to extension frames yet ([openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)), so inline editing, custom fields, issue creation, comments, state transitions, attachment preview/upload, favourite filters, issue links and catalogs in the rail panel use a dedicated secret setting: **Settings → Extensions → Jira Data Center → Personal access token for editing**. Paste the same PAT or a dedicated one; OpenChamber stores it as a secret and only the extension service reads it. With several Jira servers, **Personal access tokens by Jira server** accepts an optional JSON object mapping server URLs to tokens (for example `{"https://jira.example.com":"token"}`) and overrides the single token for those servers. The native board issue detail remains read-only for fields until upstream `items.update` lands; state changes also work on OpenChamber's native tracker surfaces.

**Pinned projects.** **Settings → Extensions → Jira Data Center → Pinned projects** accepts comma-separated project keys that always appear first in the board/picker group menu, even on sites with many projects.

**Where tokens live.** The native tracker token is stored in OpenChamber's tracker account store and added by the host outbound proxy; the extension service only gets per-call handles for tracker reads. The editing token is stored as a secret extension setting, read only by the service. The panel page never reads either token: reads go through `host.tracker`. Panel edit, comment, project and people requests go from the panel to the service (`/edit/*`), which accepts only HTTPS issue URLs without credentials, contacts only that Jira origin, never follows redirects, caps bodies and answers, and applies wall-clock timeouts with an overall operation budget below the host's request limit and the same CA-bundle handling used for avatars.

## How it behaves

- **Account health before silent failures.** A refused write (403) marks the account card as needing attention with Jira's own reason on the next read; a successful write or a reconnect clears it.
- **Natural language or raw JQL.** Search phrases such as `my open bugs in ENG this sprint` map to JQL conditions (my/assigned, reported/created by me, open/done/todo/in progress, issue type, sprint/backlog, overdue and due windows, priorities or p1–p5, `label:x`, project keys, quoted text); plain text stays text search. The panel previews the JQL it would run, with Apply. Prefixing the search with `jql:` bypasses natural-language parsing and sends the rest as raw JQL.
- **Scopes on the native board.** Jira projects, favourite saved filters, and Jira Software boards with their active sprints are group scopes. Board scopes apply the board's own filter; sprint scopes list the sprint's issues.
- **Read the whole issue.** Detail includes type, epic name, sprint, story points, due date, components, fix version, reporter, created, parent, subtasks, epic children with progress and up to 100 comments. Jira wiki markup becomes Markdown in OpenChamber and comments go back as wiki markup; attachments, issue keys and user mentions become links. A huge issue's description, children and comments are trimmed to fit the tracker's 2 MB response limit.
- **Grouped pickers in the panel.** Scope and People dropdowns show **Defined filters** first, then **Projects**, **Boards**, **Active sprints** / **People**. Defined filters includes Jira favourite filters from `/edit/filters`; choosing one uses Jira's saved filter scope. Matching is token-based in any word order across names, hints and usernames (for example `alex riv` finds `Rivera Alex` and `arivera` matches the username), folding accents; people not in the first page are fetched from Jira on demand. Board scopes use the board's filter; sprint scopes list the active sprint.
- **Saved views stay yours.** Quick filters (`My open`, `In progress`, `My bugs`) sit beside your own **Save view** snapshots of scope (project, board or active sprint), state, people and search. Saved views persist per account in `host.storage`, apply with one click and remove with ×; Save view is disabled when the current filters already match the default, a built-in preset or an existing saved view. **Clear** resets all filters. The panel also remembers the **last active view** per account (including an applied saved view, ad hoc scope/state/people and search/JQL text) and restores it when you switch back to the panel instead of falling back to the default. While the next `host.tracker.list` read runs, the panel immediately paints the last cached rows for that matching view from a compact per-account `host.storage` cache (trimmed to fit the storage limit), or pulsing skeleton rows when there is no cache; the refresh spinner reserves its space and the list stays in place without layout jumps. The Jira Board page similarly persists its scope, scope label, people filter and search/JQL query; the project chosen in Start agent is remembered per Jira project.
- **Change state from the issue preview.** The state pill is a button that lists the issue's available Jira workflow transitions, moves the issue through `/edit/transition`, and refreshes the preview and list. If Jira refuses a transition because its screen requires fields, the error names those fields; finish that transition in Jira.
- **Attachments inline and uploadable.** Images on the issue render as thumbnails through the editing-token service route (`/edit/attachment`, Jira origin only, capped at 4 MB) with a click-to-zoom lightbox and **Open in Jira**; non-image files show name, MIME and size with an **Open in Jira** action. **Add attachment** uploads files up to 4 MB via multipart `/edit/upload` with the Jira token and `X-Atlassian-Token: no-check`; the comment form's **Attach files** stages files, uploads them when the comment is posted, shows Ready/Uploading/Uploaded/Failed status and retries only unfinished files after an error. Refused or missing images fall back to a file tag and link instead of a broken image.
- **Pencils edit in place.** The issue header has an edit-title pencil, refresh, copy-link and a **Jira Data Center** link. Metadata stays compact: core fields plus up to three non-empty custom fields are visible, and **Show N more fields** reveals the remaining editable fields (including empty custom fields) and secondary core fields. Long custom values, descriptions and long comments clamp with the same chevron **Expand/Collapse** control as OpenChamber's native issue view; issue links and attachments show five at a time with chevron **Show all** / **Show fewer** toggles. Description, priority, due date and story points edit inline with Save/Cancel; generic editable custom fields from editmeta render as metadata rows with pencils and edit according to their Jira schema (text, textarea, number, date, single-select, multi-select); assignee opens the grouped People picker — **Pinned** (`Assigned to me`, `Unassigned`), **Recently used** (per-account history, up to 5), then **People** — with remote search on demand; labels open a searchable multi-select list with checkmarks and create-label, and components/fix versions open multi-select pickers. Pencils appear only when the issue editmeta marks that field editable, so fields restricted by the Jira edit screen (for example due date) stay read-only instead of offering an edit that Jira would refuse. Jira custom-field errors map to their display names.
- **Create issues and follow links.** **New** or the command palette opens a create dialog that loads Jira create metadata (`/edit/create-meta`), switches fields when project or issue type changes, submits through `/edit/create`, and selects the new issue. It supports Jira 9+ paginated `createmeta` endpoints as well as the legacy endpoint on older servers, handles large project lists where `/project` omits the issue's project, validates required fields before submitting, uses searchable people and label pickers, and renders multi-select fields as checkboxes. The chat selection action **Create Jira issue from selection** creates an issue in the first project/type using the selection as summary. Issue links from Jira `issuelinks` render as a section in the preview with relation labels and open linked issues in the panel.
- **Comments, both ways.** Native tracker comments and session comments use the provider path; the panel's **Leave a comment** box posts Markdown through `/edit/comment`, stages attachments with **Attach files**, and refreshes the thread. Your own comments have **Edit** and **Delete** actions: editing opens an inline Markdown editor and saves through `/edit/comment-update`; deleting asks for confirmation and calls `/edit/comment-delete`; both require Jira permission on that comment. Typing `@` opens a mention picker over the People catalog (with Jira search on demand); selecting a person inserts `@Display Name` in the editor, shows a mention chip preview under the draft, and posts it as the Jira wiki mention `[~username]`. Jira's `[~username]` mentions (profile links labelled `@username` in rendered Markdown) render as compact avatar/@name chips in issue descriptions and comments.
- **Jira Board page.** `contributes.page` full-screen board (`board/index.html`) uses grouped searchable Scope and People selects plus a JQL-preview search box with natural-language and raw `jql:` queries. Scope includes Defined filters (All issues + Jira favourite filters), Boards, Active sprints and Projects; Jira boards are searched server-side by name and paged with **Load more boards** through `/edit/board-scopes` (no fixed board cap), projects come from the cached Jira project catalog and update as you search, and People supports Any, Assigned to me, Reported by me, Unassigned and remotely searched Jira users. The service `/edit/board` route caches each board/query result for two minutes so reopening the page or returning to a previously viewed filter renders immediately while metadata refreshes in the background; **Refresh** and mutations pass `fresh: true` to bypass the cache. Until data arrives, the grid shows skeleton columns using the last persisted column names for that scope (or a generic three-column placeholder) with pulsing card placeholders, and the toolbar spinner reserves its space, so the board layout does not jump when loading finishes. It loads board column configuration (`/rest/agile/1.0/board/{id}/configuration`) and up to 100 issues per refresh, applying the combined people/search JQL server-side and falling back to To Do / In Progress / Done status-category columns for projects, filters, all issues or sites without Jira Software boards. Bare issue numbers typed in board search (for example `210`) expand to `(text ~ "210" OR key = "PISANG-210")` using the selected board/project so the exact issue key surfaces even when its summary does not contain the number. Dropping a card asks Jira for the issue's transitions and only runs one whose target status matches the column; when no allowed transition exists the toast names the available target states instead. Card **Start agent** and detail **Start agent…** open the shared **Start agent** dialog: choose the OpenChamber project and worktree branch, then start a session with the issue's Jira context (description plus textarea custom fields) as the first prompt; the link is stored per Jira host + issue key and the card turns into **Open chat** with live session status; **New issue** reuses the create metadata dialog, defaulting the project to the selected board's project or the dominant project among the board's visible issues (still overridable), and clicking a card opens the rail panel's issue detail/editor/comments/attachments/links controllers in a drawer.
- **Keyboard navigation and palette.** In the issue list, `ArrowUp`/`ArrowDown` move the active row, `Home`/`End` jump to the ends, `Enter` opens the issue and `Escape` returns from the preview to the list. Press `/` outside an input to open a command palette: type to filter actions and quick filters by word prefix, move with `ArrowUp`/`ArrowDown` or `Tab`, jump with `Home`/`End`, run with `Enter`, close with `Escape`. Existing `Ctrl/Cmd+Shift+O` (open in Jira), `C` (copy branch) and `S` (start work) shortcuts remain. The panel and Jira Board share one keyboard router with an ordered overlay stack: the command palette, create dialog, Start agent dialog, attachment lightbox and board detail drawer handle Escape in top-down order, trap/cycle Tab focus inside dialogs and return focus to the opener, while nested pickers keep their local Escape handling.

## Limits and Data Center notes

- **Jira Cloud is refused.** It uses REST API v3 and ADF; this extension targets API v2 on Data Center and Server. For Cloud use [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira).
- **Native issue updates are upstream-blocked.** The tracker contract has no items create/update method yet ([openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)). Panel field editing, inline edits and panel comments work through the service editing token; the native board detail, picker and composer remain read-only for fields.
- **People filter uses an explicit assignee clause.** The frame read contract only accepts `people: any|me|created`, so choosing a specific person in the panel sends `people: any` and appends `assignee = "username"` to the query; `buildJql` extracts it before natural-language parsing. Other extensions calling the native board still only get the three native people modes.
- **Favourite filters need the editing token.** The panel read API does not expose Jira favourite filters or containers; the panel's Scope and People catalogs come from `/edit/containers`, `/edit/filters` and `/edit/people` and fall back to projects/assignees seen in loaded issues when the editing token is unavailable.
- **Per-server editing tokens are optional.** Without the per-server map, panel edit/comment/transition/scope/people and attachment requests use the single configured editing PAT. Per-account tracker reads still use each native account.
- **Jira Board scope and limits.** The board page loads up to 100 filtered issues per refresh; search and people filtering apply server-side JQL, but backlog ranking, sprint assignment and transition-screen fields are not supported yet. Workflow transitions with required screen fields still need Jira; drag/drop only executes transitions Jira accepts directly. Linked sessions and agent attention markers live in extension storage and never auto-move a Jira issue to Done.
- **State transitions with screen fields stay in Jira.** The panel can run transitions that Jira accepts directly. When a transition screen requires fields, Jira refuses it and the panel names the required fields; finish that step in Jira.
- **Native issue state picker lists all project statuses.** The tracker contract's `states.list` receives only a project/board/sprint container, not the issue key, so OpenChamber's native issue view cannot filter its status picker to the issue's current workflow transitions. Choosing an unreachable status fails with `TRANSITION_NOT_FOUND` and now names the allowed transitions. The rail panel calls Jira's per-issue `/transitions` endpoint through `/edit/transitions` and lists only the moves actually allowed from the current status.
- **Natural-language coverage is a fixed set of phrases.** Unrecognized phrases stay plain text search (`text ~ ...`).
- **Issue writes stay on the panel service.** The extension's native tracker service has no create or upload route; creating issues and uploading attachments go through the panel's editing-token routes (`/edit/create-meta`, `/edit/create`, `/edit/upload`). The chat create action works when a visible issue identifies the Jira server and the default project/type has no required fields without defaults.
- **No agent waits or @ mentions.** Tracker services only receive per-call read handles and cannot hold live wait/mention subscriptions; this extension does not offer waits.
- **Avatar images are bounded.** Account/people avatars use safe initials SVGs by default; fetched Jira avatars are validated by origin, MIME and size and fall back to initials.
- **Service calls fail closed and on time.** Outbound Jira requests use a wall-clock timeout covering DNS, TLS and slow bodies; editing and tracker operations share a deadline below the host limit; the loopback service caps request bodies and route handler time and returns clear timeout/oversize errors instead of hanging. Editing requests accept only HTTPS issue URLs, and service caches are bounded.

## How it is built

It is an extension, not a fork. The host provides sessions, the issues board, composer picker, Work Status and the extension runtime; this repository supplies the Jira Data Center tracker provider and its rail panel.

| Surface | What it does |
| --- | --- |
| Native tracker provider | `service/provider/*` (mappers, context, auth, items, workspace handlers composed by `provider/index.ts`), `service/jira/*` (api, rules, fields, wiki, agile, avatar), `service/http.ts`: auth probe/verify, JQL search, issue detail, state transitions, comments, live summaries, projects/boards/sprints, saved filter scopes, field rows, wiki conversion, account health, pinned projects and agent instructions |
| Panel service routes | `service/editing/*` (context, transport, parsing, field-schema and capability handlers composed by `editing/index.ts`), shared DTOs/routes in `src/shared/edit-contract.ts` and JQL rules in `src/shared/jql.ts`: `/edit/meta`, `/edit/update`, `/edit/comment`, `/edit/comment-update`, `/edit/comment-delete`, `/edit/projects`, `/edit/people`, `/edit/me`, `/edit/labels`, `/edit/containers`, `/edit/attachments`, `/edit/attachment`, `/edit/upload`, `/edit/transitions`, `/edit/transition`, `/edit/create-meta`, `/edit/create`, `/edit/filters`, `/edit/links`, `/edit/board`, `/edit/board-scopes` using the secret editing token (or per-server map), with Jira field-error mapping and CA handling |
| Rail panel | `panel/main.ts` composition root, `panel/features/*` controllers, `panel/ui/*` reusable primitives (including the shared overlay/keyboard router), `panel/client/api.ts` typed service client, `panel/model/*` pure helpers: SDK UI kit and host theme tokens, `host.tracker` reads, immediate cached/skeleton list, grouped token select, anchored single/multi choice pickers, safe Markdown renderer, inline editing and custom fields, state transitions, cached attachment strip/lightbox/upload, issue links, create-issue dialog, keyboard palette, saved views, raw JQL, mobile layout |
| Jira Board page | `board/main.ts` full-screen `contributes.page` composition root, `board/model.ts` pure column/transition/agent/prompt helpers, `board/styles.ts`: board/sprint/project scope picker, drag-to-transition columns, searchable cards, linked session badges and Start agent/Open chat actions, issue detail drawer reusing `panel/features/*`, and shared create dialog |
| Background | `background/`: `/jira` slash command and selection/message background actions (`Create Jira issue from selection`, `Link Jira issue`, `Link Jira issues in message`, `Copy Jira branch name`, `Summarize Jira issue to chat`, `Start agent from Jira issue`) |
| Status section | `status/`: Work Status Jira issues linked to the current session and assigned-open count |
| Demo | `docs/index.html` interactive mock panel and `scripts/capture-screenshots.sh` headless Chrome screenshot capture |

The extension uses `@openchamber/sdk` 2.12.1 and builds with Bun 1.5. Shared panel/service request types, routes and pure JQL rules live under `src/shared/`; the service is split into `service/jira/`, `service/provider/` and `service/editing/`, and the panel is split into `panel/features/`, `panel/ui/`, `panel/client/` and `panel/model/`. See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the module map and enforced invariants.

## Development

```sh
bun install --frozen-lockfile
bun run build      # bundles panel, status, background and service main.js files
bun test           # unit, service, wiki/markdown, happy-dom component and demo/README checks
bun run check      # tsc + tests + openchamber-guest-check
bun run demo:shots # regenerate docs/screenshots/*.png from docs/index.html
```

The test suite includes a happy-dom harness (`scripts/panel.integration.test.ts`) that runs the built panel bundle against a fake OpenChamber host protocol, covering filters, favourite filters, issue opening, inline editing, state transitions, comments, issue links and issue creation.

The built `panel/main.js`, `status/main.js`, `background/main.js` and `service/main.js` are committed on purpose: OpenChamber installs from git without building. The **Check** workflow fails when they differ from a fresh build.

The demo page needs no server or OpenChamber: open `docs/index.html` directly, and use `?shot=list|project|people|preview|inline|labels|assignee|mention|create|board` for isolated panel stages. Every name, project and issue in the demo is fictional.

A live read-only check against a real Jira Data Center instance, without OpenChamber, uses a token from the environment and never prints secrets:

```sh
JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 bun run smoke:provider
JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 bun run smoke:editing
```

### Releasing

1. Raise `version` in `package.json`, run `bun run build`, commit and push `main`.
2. Tag and push using the new version: `git tag -a vX.Y.Z -m vX.Y.Z && git push origin main vX.Y.Z`.

The **Release** workflow checks that the tag equals the version, builds, runs the checks, packages the extension zip, publishes a GitHub release with notes and an installable zip, then moves the `latest` branch to that release. Users on `#latest` see the update when the version grows; a `#vX.Y.Z` install stays pinned.

## Third-party and licence

| Project | What for | Licence |
| --- | --- | --- |
| [OpenChamber](https://github.com/openchamber/openchamber) | the host: tracker board, picker, chips, Work Status, extension runtime | see its repository |
| [@openchamber/sdk](https://www.npmjs.com/package/@openchamber/sdk) | extension host, tracker and UI contracts | see its package |
| [happy-dom](https://github.com/capricorn86/happy-dom) | DOM test environment (development) | MIT |

Jira and Atlassian are trademarks of Atlassian. This is an independent extension, not affiliated with or endorsed by Atlassian.

MIT. See [`LICENSE`](LICENSE).
