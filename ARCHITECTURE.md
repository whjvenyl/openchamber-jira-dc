# Architecture

This extension is a small Jira Data Center module set inside the OpenChamber
extension host. The structure is intentionally shallow in layers and deep in
modules: a caller learns a small interface, while the implementation hides
Jira API details, caching and DOM state.

## Module map

```text
src/shared/
  edit-contract.ts       edit DTOs and route paths shared by panel + service
  jql.ts                 pure Jira search-language rules shared by service + panel preview

service/
  main.ts                process entry
  server.ts              loopback HTTP adapter
  http.ts                shared Node transport (CA, caps, timeouts)
  jira/                  Jira domain + API primitives
    api.ts               outbound tracker client and retries
    rules.ts             status/priority/JQL rules
    fields.ts            custom field ids and field rows
    wiki.ts              Jira wiki <-> Markdown conversion
    agile.ts             boards and active sprints
    avatar.ts            bounded avatar fetch and initials fallback
  mentions.ts            @ menu search/resolve with jira: scoped filters
  mention-servers.ts     remembered Jira server origins for the mention service
  editing/               editing-token capabilities
    index.ts             handler map + response envelope
    context.ts           token/API/catalog cache context
    transport.ts         default JSON/binary/upload requesters
    fields-schema.ts     Jira editmeta/createmeta field parsing and serialization
    meta.ts comments.ts workflow.ts catalog.ts containers.ts attachments.ts
    create.ts filters.ts links.ts board.ts
  provider/              native tracker capabilities
    index.ts             provider router + health notes
    context.ts           caches, item loading, project/agile queries
    mappers.ts           pure Jira -> tracker shape mappers
    auth.ts items.ts workspace.ts

board/
  main.ts                full-screen Jira Board page composition root
  model.ts               pure columns, transition matching, agent state, prompt builders
  styles.ts              board CSS using host tokens
panel/
  main.ts                composition root and host lifecycle
  model/                 pure panel data helpers (issue, filters, people, cache, list-cache, command, jql, disclosure)
  ui/                    reusable DOM/theme/input primitives (dom, styles, select, markdown, popover, keyboard router/overlays, mentions, file)
  client/
    api.ts               typed serviceRequest adapter
  features/              feature controllers with narrow ports
    filters.ts search.ts list.ts detail.ts editing.ts comments.ts
    attachments.ts transitions.ts links.ts create.ts palette.ts commands.ts
```

`background/`, `status/` and `board/` are guest surfaces; board reuses the panel client,
model, UI primitives and feature controllers rather than duplicating Jira logic. The
`panel/features/*` modules accept explicit dependencies (ports) from
`panel/main.ts`; they do not reach into each other's state or into the host.
`service/editing.ts` and `service/provider.ts` are facade modules kept for the
stable entrypoint and tests; implementation lives in their capability folders.

## Invariants

These are enforced by `scripts/architecture.test.ts`:

1. **Shared contract ownership.** `src/shared/edit-contract.ts` is the only
   owner of edit DTOs and `/edit/*` paths; shared modules import nothing from
   panel or service.
2. **Guest/service seam.** Panel code never imports `service/*` or Node
   built-ins. Service code never imports `panel/*`, `background/*` or
   `status/*`. Cross-seam communication is host `tracker` reads or the typed
   `panel/client/api.ts` adapter.
3. **Layering in the panel.** `panel/ui/*` and `panel/model/*` never import
   features, the typed client, or `panel/main.ts`. Features import model/ui
   primitives and receive adapters from the composition root.
4. **One request adapter.** Only `panel/client/api.ts` calls
   `serviceRequest`; only `service/editing/constants.ts` names the
   `editing-token`/`editing-tokens` secret settings.
5. **Jira domain isolation.** `service/jira/*` never depends on editing,
   provider, server, or process entry modules.
6. **Capability isolation.** `service/editing/*` and `service/provider/*`
   never depend on each other or on `service/server.ts` / `service/main.ts`;
   they share only `service/jira/*`, `src/shared/*` and leaf service utilities.
7. **One outbound Jira HTTP adapter.** Only `service/http.ts` performs outbound
   Jira HTTP requests; `service/server.ts` is the only other module importing
   `node:http`, and only to accept loopback requests. No service module uses
   global `fetch` for Jira.

## Design rules

- **Deep module first.** A feature module owns its state and DOM behind a
  small controller surface (mount/open/reset/render). New behavior belongs
  inside the owning controller, not in `panel/main.ts`.
- **Ports, not ambient globals.** Feature controllers receive callbacks for
  navigation, storage, toasts and host URL opening. This keeps them testable
  through the same seam callers use.
- **One home per fact.** DTOs/routes live in `src/shared`; pure helpers live
  in `panel/model` or `service/jira`; the service facade does not re-implement
  capability logic.
- **Adapters are thin.** `service/server.ts`, `panel/client/api.ts` and
  `service/http.ts` adapt transport boundaries; they should not accumulate
  feature rules.
- **Every operation has a wall-clock budget.** Outbound Jira HTTP calls use a
  timeout that also covers DNS, TLS and slow bodies (not only socket
  inactivity). Editing and provider operations share one deadline across
  sequential calls below the host's request limit. The loopback server caps
  request bodies, headers, keep-alive and route handlers, settles timeouts with
  a clear error, and never lets an unbounded cache or answer grow memory.
- **Validate before sending credentials.** Editing requests accept only HTTPS
  Jira issue URLs without embedded credentials; attachment, avatar and label
  URLs keep origin/size/MIME checks and never follow redirects across origins.
- **Tests cross the public seam.** Pure logic tests live beside model/domain
  modules; controller tests mount the module with fake ports (see
  `panel/features/*.dom.test.ts`), and `scripts/panel.integration.test.ts`
  drives the built `panel/main.js` through the real OpenChamber frame protocol
  with a fake host. The architecture guards fail the build when imports drift.
