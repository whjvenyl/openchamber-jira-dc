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
  <img alt="version 0.5.1" src="https://img.shields.io/badge/version-0.5.1-e8b74a">
  <img alt="Jira Data Center and Server" src="https://img.shields.io/badge/Jira-Data%20Center%20%26%20Server-2684ff">
  <a href="https://github.com/pgquiles/openchamber-jira"><img alt="Jira Cloud counterpart" src="https://img.shields.io/badge/Jira%20Cloud-pgquiles%2Fopenchamber--jira-2684ff"></a>
</p>

<p align="center">
  <img src="docs/screenshots/rail-list.png" width="430" alt="The Jira rail panel with quick filters, grouped pickers, project scope and issue rows">
</p>

Jira Data Center and Server only. Jira Cloud uses REST API v3 and ADF; use the separate [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira) extension instead.

## What you get

OpenChamber already knows your sessions, linked issues and agent. This extension connects that workspace to a self-hosted Jira Data Center or Server instance, so the issue is not in another browser tab.

- **The native tracker has the whole issue.** Open Jira in OpenChamber's Issues and PRs board, composer picker, chips, issue detail and Work Status: search, filters, projects, boards, active sprints, workflow states, comments and live issue states.
- **Mention issues in chat.** Type `@` and choose a Jira issue from **Jira issues** (or use the native tracker picker/chips), then write the prompt beside the chip — for example pick `PROJ-12` and ask it to implement the acceptance criteria. Use the shared `@` scope: `jira:PROJ-123` or `jira:is:open,login` scopes and filters Jira; unprefixed queries are plain-text open-issue search, and `pr:` queries are left to Bitbucket. The old `/jira` slash command was retired and removed.
- **The rail panel is a fast peek.** A mobile-enabled panel beside chat with quick filters, saved views, grouped token-searching pickers, issue-key/link search, natural-language JQL preview, rich rows and the full issue preview/editor. It shares the Jira Board's server-searched, paged Scope picker, paints its last view and list cache immediately on reopen, and uses skeleton rows on a first visit.
- **The Jira Board is the full desktop workspace.** Open **Jira Board** from the Extension pages menu for board, sprint, project or filter columns, grouped Scope/People filters, raw `jql:` search, drag-to-transition cards, issue detail/edit and linked agent statuses.
- **Hand the issue to the agent.** Use **Start agent** from the panel, the board or a chat selection to pick the OpenChamber project and worktree branch. Issue context is sent as the first message, and the issue stays linked to the session in Work Status and on the board.
- **Search and write where you work.** Favourite Jira filters, natural-language search and raw `jql:` work beside the chat and on the board. Edit fields, create issues, upload attachments, change workflow state and write comments through the panel's editing token.
- **Quiet by design.** Work Status does not poll. When the panel refreshes it keeps the previous rows dimmed, reserves its spinner space, and shows skeleton rows or cached rows instead of a jumping layout.

The detailed behaviour, field support, caching rules and Data Center caveats live in [`docs/features.md`](docs/features.md).

## Install

1. OpenChamber **2.12.1 or newer**, connected to a Jira Data Center or Server instance over HTTPS. The OpenChamber host, not the browser, must be able to reach the server. A context path such as `https://example.com/jira` works.
2. Open **Settings → Extensions** and add one of these URLs (or the zip attached to a release):

   - Latest release, updates with new versions: `https://github.com/whjvenyl/openchamber-jira-dc#latest`
   - Pinned release: `https://github.com/whjvenyl/openchamber-jira-dc#v0.5.1`
   - Development, follows `main`: `https://github.com/whjvenyl/openchamber-jira-dc`

   `#latest` is a moving release channel. A version tag stays pinned. Without a fragment, a git install follows `main`. You can also clone the folder and add its path locally.
3. Approve the extension's tracker service and outbound access.

## Connect

Create a **Personal Access Token** in Jira under Profile picture → **Personal Access Tokens**. It needs access to the issues, projects and filters you want to see; if you use the panel's inline editing and comments, it also needs permission to edit those issues and add comments.

**Native tracker account.** Open **Settings → Integrations → Extension accounts → Jira Data Center**, enter the server URL and token, and connect. Multiple server/account pairs can be connected and switched from the account card. The extension verifies `serverInfo` and `myself` before marking the account connected, and refuses Jira Cloud URLs.

**Panel editing token.** OpenChamber's tracker contract does not expose issue field updates to extension frames yet ([openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)), so inline editing, issue creation, comments, transitions, attachment preview/upload, favourite filters, issue links, catalogs and `@` Jira issue mentions use a dedicated secret setting: **Settings → Extensions → Jira Data Center → Personal access token for editing**. Paste the same PAT or a dedicated one. With several Jira servers, **Personal access tokens by Jira server** accepts an optional JSON object mapping server URLs to tokens and overrides the single token for those servers.

**Pinned projects.** **Settings → Extensions → Jira Data Center → Pinned projects** accepts comma-separated project keys that always appear first in the board/picker group menu, even on sites with many projects.

**Where tokens live.** The native tracker token stays in OpenChamber's tracker account store and is added by the host outbound proxy; the extension service only gets per-call handles for tracker reads. The editing token is stored as a secret extension setting and read only by the service. The panel never reads either token: reads go through `host.tracker`, panel writes go through `/edit/*` on the service, and composer `@` Jira issue search/resolve goes through the host-driven `/mentions/*` service routes. See [`docs/features.md`](docs/features.md#tokens-and-access) for the service's origin, redirect, size and timeout guarantees.

## Demo and screenshots

Open [`docs/index.html`](docs/index.html) in a browser for an interactive demo of the rail panel and Jira Board with fictional sample data only — no Jira connection is made. For README images, `?shot=list|project|people|preview|inline|labels|assignee|mention|create|board` renders one stage on its own, and `bun run demo:shots` regenerates the screenshots below with headless Chrome.

| | | |
| :--: | :--: | :--: |
| **Saved quick filters and issue rows**<br><img src="docs/screenshots/rail-list.png" width="240" height="450" alt="Saved quick filter active with rich issue rows"> | **Grouped Scope picker**<br><img src="docs/screenshots/scope-picker.png" width="240" height="450" alt="Grouped searchable Scope picker"> | **Grouped People picker**<br><img src="docs/screenshots/people-search.png" width="240" height="450" alt="Grouped People picker matching alex riv against Rivera Alex"> |
| **Issue preview**<br><img src="docs/screenshots/issue-preview.png" width="240" height="450" alt="Issue preview with rendered Markdown, fields, attachments and actions"> | **Inline editing**<br><img src="docs/screenshots/inline-edit.png" width="240" height="450" alt="Inline description editor with Save and Cancel"> | **Searchable label picker**<br><img src="docs/screenshots/label-picker.png" width="240" height="450" alt="Searchable label picker with checkboxes and create row"> |
| **Searchable assignee picker**<br><img src="docs/screenshots/assignee-picker.png" width="240" height="450" alt="Assignee picker with pinned, recently used and People groups"> | **Mention picker in comments**<br><img src="docs/screenshots/mention-picker.png" width="240" height="450" alt="Mention suggestions while typing in the comment box"> | **Create issue dialog**<br><img src="docs/screenshots/create-dialog.png" width="240" height="450" alt="Create Jira issue dialog with project, issue type, people picker and custom fields"> |

<p align="center">
  <strong>Jira Board page</strong><br>
  <img src="docs/screenshots/board.png" width="720" height="480" alt="Jira Board page with grouped filters, workflow columns, selected issue detail drawer and linked agent badges">
</p>

Full-screen Jira Board with grouped Scope/People filters, workflow columns, card fields and linked agent statuses.

Every repository, user, project key and issue in the demo is fictional.

## Limits and Data Center notes

- **Jira Cloud is refused.** This extension targets REST API v2 on Data Center and Server. For Cloud use [pgquiles/openchamber-jira](https://github.com/pgquiles/openchamber-jira).
- **Native issue updates are upstream-blocked.** The tracker contract has no items create/update method yet ([openchamber#7647](https://github.com/openchamber/openchamber/issues/7647)). Panel field editing, comments and creation work through the editing token; native board detail, picker and composer remain read-only for fields.
- **Jira Board scope and limits.** The board loads issues in pages of up to 100 with server-side JQL and **Load more issues** appends older pages; Refresh and mutations reset to the first page. Backlog ranking, sprint assignment and transition-screen fields are not supported; workflow transitions with required screens stay in Jira, and linked sessions never auto-move an issue to Done.
- **Data Center constraints.** State changes with screen fields stay in Jira, the native state picker lists project statuses rather than per-issue transitions, agent waits are not offered, `@` Jira issue mentions read through the editing token, and a specific-person filter appends an explicit `assignee = "username"` clause.
- **Shortcuts are frame-local.** Panel and board keyboard shortcuts run inside the extension frame; OpenChamber does not yet expose extension shortcut registration, so they are not listed or rebindable in **Settings → Shortcuts**.
- **More detail.** See [`docs/features.md`](docs/features.md) for field-by-field behaviour, loading/caching rules and the full notes; [`ARCHITECTURE.md`](ARCHITECTURE.md) documents the module layout and enforced boundaries.

## How it is built

It is an extension, not a fork. The host provides sessions, the issues board, composer picker, Work Status and the extension runtime; this repository supplies the Jira Data Center tracker provider and its panel, board and service.

| Surface | What it does |
| --- | --- |
| Native tracker provider | `service/provider/*` and `service/jira/*`: Jira auth, search, issue detail, states, comments, live summaries, projects, boards, sprints, saved filters, wiki conversion and account health |
| Panel service | `service/editing/*`: editing-token routes for metadata, updates, comments, transitions, creation, attachments, links, filters, people and board data in `service/editing/board.ts` |
| Jira mentions | `service/mentions.ts` and `service/mention-servers.ts`: `@` menu search/resolve with `jira:` scoped filters, editing token and remembered Jira server origins |
| Rail panel and Jira Board | `panel/` and `board/`: shared SDK-styled UI, grouped pickers, issue preview/editor/comments/attachments, action palette, overlay keyboard router and cached/skeleton rendering |
| Background and Work Status | `background/` chat selection and message actions; `status/` linked issues and assigned-open count |

The extension uses `@openchamber/sdk` 2.12.1 and builds with Bun 1.5. Shared request types and JQL rules live in `src/shared/`. See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full module map and invariants.

## Development

```sh
bun install --frozen-lockfile
bun run build      # bundles panel, board, status, background and service main.js files
bun test           # unit, service, DOM and integration tests
bun run check      # tsc + tests + openchamber-guest-check
bun run demo:shots # regenerate docs/screenshots/*.png from docs/index.html
```

The test suite includes happy-dom harnesses for the built panel and board bundles against the OpenChamber frame protocol, plus architecture and demo/README checks. The built `panel/main.js`, `board/main.js`, `status/main.js`, `background/main.js` and `service/main.js` are committed on purpose: OpenChamber installs from git without building. The **Check** workflow fails when they differ from a fresh build.

Optional live read-only checks against a real Jira Data Center instance do not need OpenChamber and never print secrets:

```sh
JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 bun run smoke:provider
JIRA_SERVER=https://jira.example.com JIRA_PAT=… JIRA_ISSUE=PROJ-1 bun run smoke:editing
```

<details>
<summary>Releasing</summary>

1. Raise `version` in `package.json`, run `bun run build`, commit and push `main`.
2. Tag and push using the new version: `git tag -a vX.Y.Z -m vX.Y.Z && git push origin main vX.Y.Z`.

The **Release** workflow checks that the tag equals the version, builds, runs the checks, packages the extension zip, publishes a GitHub release with notes and an installable zip, then moves the `latest` branch to that release. Users on `#latest` see the update when the version grows; a `#vX.Y.Z` install stays pinned.

</details>

## Third-party and licence

| Project | What for | Licence |
| --- | --- | --- |
| [OpenChamber](https://github.com/openchamber/openchamber) | the host: tracker board, picker, chips, Work Status, extension runtime | see its repository |
| [@openchamber/sdk](https://www.npmjs.com/package/@openchamber/sdk) | extension host, tracker and UI contracts | see its package |
| [happy-dom](https://github.com/capricorn86/happy-dom) | DOM test environment (development) | MIT |

Jira and Atlassian are trademarks of Atlassian. This is an independent extension, not affiliated with or endorsed by Atlassian.

MIT. See [`LICENSE`](LICENSE).
