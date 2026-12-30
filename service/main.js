// node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = new WeakMap;
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== undefined)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1000));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;
// node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);
// node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 60000;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
// node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_IDLE_MS = 10 * 60000;
// node_modules/@openchamber/sdk/dist/file-editor.js
var patternExpressions = new Map;
// node_modules/@openchamber/sdk/dist/opencode-plugin.js
var RESERVED_OPTION_KEYS = new Set(["prototype", "constructor"]);
// node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 60000;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "TOO_MANY_NOTIFICATIONS",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "knowledge",
  "workflow-runs",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
  "opencode-plugin-options",
  "session-lifecycle",
  "item",
  "resolve",
  "action",
  "service-event",
  "status-control-event",
  "popover-closed",
  "file-open",
  "file-snapshot",
  "file-saved",
  "generate-late",
  "microphone-audio",
  "microphone-ended"
]);
// node_modules/@openchamber/sdk/dist/tracker-provider-items.js
var TRACKER_PROVIDER_LIST_MAX = 100;
// node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 60000;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 60000;
var OPENCHAMBER_HOST_CALLBACK_URL = "OPENCHAMBER_HOST_CALLBACK_URL";
var postOutbound = async (url, handle, request, timeoutMs, fail) => {
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${handle}`, "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs + 5000)
    });
  } catch (error) {
    throw fail(`OpenChamber did not answer: ${error instanceof Error ? error.message : String(error)}`, "HOST_UNAVAILABLE", 0);
  }
  let answer;
  try {
    answer = Object(await response.json());
  } catch {
    throw fail("OpenChamber answered with something other than JSON", "HOST_UNAVAILABLE", response.status);
  }
  if (!response.ok) {
    const message = answer.error?.message;
    const code = answer.error?.code;
    throw fail(String(message) === message && message.length > 0 ? message : `OpenChamber refused the request (${response.status})`, String(code) === code && code.length > 0 ? code : "OUTBOUND_REFUSED", response.status);
  }
  if (!Number.isSafeInteger(answer.status) || String(answer.body) !== answer.body) {
    throw fail("OpenChamber relayed a malformed answer", "HOST_UNAVAILABLE", response.status);
  }
  const headers = {};
  for (const [name, text] of Object.entries(Object(answer.headers ?? {}))) {
    if (String(text) === text)
      headers[name] = text;
  }
  return { status: Number(answer.status), headers, body: answer.body };
};
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 60000;
var readNotificationsAccount = (account) => {
  if (account === null)
    return null;
  if (Object(account) !== account || account === undefined)
    return;
  const { id, login } = account;
  if (String(id) !== id || id.length === 0)
    return;
  if (login !== null && (String(login) !== login || login.length === 0))
    return;
  return { id, login };
};
var TRACKER_PROVIDER_PATH = "/tracker";
var TRACKER_PROVIDER_WIRE_VERSION = 1;
var TRACKER_PROVIDER_METHODS = [
  "auth.probe",
  "auth.verify",
  "auth.status",
  "items.list",
  "items.get",
  "items.updateState",
  "items.liveSummaries",
  "states.list",
  "containers.list",
  "filters.list",
  "comments.create"
];
var TRACKER_PROVIDER_ERROR_MESSAGE_MAX = 2000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_LIVE_SUMMARIES_MAX = 50;
var TRACKER_PROVIDER_CONTAINERS_MAX = 500;
var TRACKER_OUTBOUND_PATH = "/tracker/outbound";
var TRACKER_OUTBOUND_TIMEOUT_MS = 20000;
var isTrackerProviderMethod = (value) => TRACKER_PROVIDER_METHODS.some((method) => method === value);
var readTrackerProviderRequest = (body) => {
  let wire;
  try {
    const parsed = JSON.parse(body);
    if (Object(parsed) !== parsed || parsed === null)
      return null;
    wire = parsed;
  } catch {
    return null;
  }
  const { v, requestId, method, provider, session, input } = wire;
  if (v !== TRACKER_PROVIDER_WIRE_VERSION)
    return null;
  if (String(requestId) !== requestId || requestId.length === 0)
    return null;
  if (String(provider) !== provider || provider.length === 0)
    return null;
  if (String(method) !== method || !isTrackerProviderMethod(method))
    return null;
  if (Object(input) !== input || Array.isArray(input))
    return null;
  if (Object(session) !== session || session === null || session === undefined)
    return null;
  const { instance, handle } = session;
  if (String(handle) !== handle || handle.length === 0)
    return null;
  const account = readNotificationsAccount(session.account);
  if (account === undefined)
    return null;
  const json = input;
  if (method === "auth.status" && instance === null)
    return { v: TRACKER_PROVIDER_WIRE_VERSION, requestId, method, provider, session: { instance, handle, account }, input: json };
  if (String(instance) !== instance || instance.length === 0)
    return null;
  return { v: TRACKER_PROVIDER_WIRE_VERSION, requestId, method, provider, session: { instance, handle, account }, input: json };
};

class TrackerOutboundError extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "TrackerOutboundError";
    this.code = code;
    this.status = status;
  }
}
var createTrackerOutbound = ({ env }) => {
  const base = env[OPENCHAMBER_HOST_CALLBACK_URL];
  if (!base)
    throw new Error(`${OPENCHAMBER_HOST_CALLBACK_URL} is not set: only a service that provides "tracker" can reach a tracker's server.`);
  const url = `${base.replace(/\/+$/, "")}${TRACKER_OUTBOUND_PATH}`;
  return {
    request: (handle, request) => postOutbound(url, handle, request, TRACKER_OUTBOUND_TIMEOUT_MS, (message, code, status) => new TrackerOutboundError(message, code, status))
  };
};
var QUOTA_PROVIDER_IDLE_MS = 10 * 60000;
// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// service/jira.ts
var truncate = (value, max) => value.length <= max ? value : value.slice(0, max);
var textOf = (value) => typeof value === "string" && value !== "" ? value : null;
var isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var normalize = (value) => value.trim().toLowerCase().replace(/\s+/g, " ");
var STATUS_CATEGORIES = {
  new: "todo",
  "to do": "todo",
  todo: "todo",
  open: "todo",
  indeterminate: "in-progress",
  "in-flight": "in-progress",
  "in progress": "in-progress",
  "in-progress": "in-progress",
  started: "in-progress",
  done: "done",
  complete: "done",
  completed: "done",
  closed: "done"
};
var mapStatusCategory = (category) => {
  if (!isRecord(category))
    return null;
  for (const candidate of [category.key, category.name]) {
    if (typeof candidate !== "string")
      continue;
    const mapped = STATUS_CATEGORIES[normalize(candidate)];
    if (mapped)
      return mapped;
  }
  return null;
};
var PRIORITIES = {
  highest: "urgent",
  blocker: "urgent",
  critical: "urgent",
  urgent: "urgent",
  p1: "urgent",
  "1": "urgent",
  high: "high",
  major: "high",
  p2: "high",
  "2": "high",
  medium: "medium",
  normal: "medium",
  p3: "medium",
  "3": "medium",
  low: "low",
  lowest: "low",
  minor: "low",
  trivial: "low",
  p4: "low",
  p5: "low",
  "4": "low",
  "5": "low"
};
var mapPriorityName = (name) => {
  if (typeof name !== "string")
    return "none";
  return PRIORITIES[normalize(name)] ?? "none";
};
var priorityFilterNames = (priority, available) => {
  if (priority === "all" || priority === "none")
    return [];
  const seen = new Set;
  const names = [];
  for (const name of available) {
    if (mapPriorityName(name) !== priority)
      continue;
    const key = normalize(name);
    if (seen.has(key))
      continue;
    seen.add(key);
    names.push(name);
  }
  return names;
};
var escapeJqlString = (value) => value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
var ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
var PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
var isIssueKey = (value) => ISSUE_KEY.test(value);
var isProjectKey = (value) => PROJECT_KEY.test(value);
var normalizeIssueKey = (value) => {
  if (typeof value !== "string")
    return null;
  const key = value.trim().toUpperCase();
  return isIssueKey(key) ? key : null;
};
var normalizeProjectKey = (value) => {
  if (typeof value !== "string")
    return null;
  const key = value.trim().toUpperCase();
  return isProjectKey(key) ? key : null;
};
var failureCode = (status) => {
  if (status === 401)
    return "JIRA_UNAUTHORIZED";
  if (status === 403)
    return "JIRA_FORBIDDEN";
  if (status === 404)
    return "JIRA_NOT_FOUND";
  if (status === 409)
    return "JIRA_CONFLICT";
  if (status === 429)
    return "JIRA_RATE_LIMITED";
  if (status >= 500)
    return "JIRA_UPSTREAM";
  return "JIRA_REJECTED";
};
var sentence = (detail) => {
  const text = detail.trim();
  if (text === "")
    return "";
  return /[.!?]$/.test(text) ? text : `${text}.`;
};
var refusalMessage = (status, detail, waitMs) => {
  const said = sentence(detail);
  const lead = (opening) => said === "" ? `${opening}.` : `${opening}: ${said}`;
  if (status === 401) {
    return `${lead("Jira refused the credential (401)")} Check the personal access token or reconnect the account in Settings → Integrations.`;
  }
  if (status === 403) {
    return `${lead("Jira answered 403")} The account or token does not have permission for this project.`;
  }
  if (status === 404) {
    return `${lead("Jira answered 404")} The issue or project may be gone, or this account cannot see it.`;
  }
  if (status === 429) {
    const wait = waitMs === null ? "" : ` Try again in ${Math.ceil(waitMs / 1000)} s.`;
    return `${lead("Jira rate-limited the request (429)")}${wait}`;
  }
  return lead(`Jira answered ${status}`);
};
var stateCondition = (state) => {
  switch (state) {
    case "open":
      return "statusCategory != Done";
    case "all":
      return null;
    case "todo":
      return 'statusCategory = "To Do"';
    case "in-progress":
      return 'statusCategory = "In Progress"';
    case "done":
      return "statusCategory = Done";
    default:
      throw new Error(`unknown state filter "${state}"`);
  }
};
var peopleCondition = (people) => {
  switch (people) {
    case "any":
      return null;
    case "created":
      return "reporter = currentUser()";
    case "me":
    default:
      return "assignee = currentUser()";
  }
};
var buildJql = (input, priorityNames) => {
  if (!["any", "me", "created"].includes(input.people))
    throw new Error(`unknown people filter "${String(input.people)}"`);
  if (input.priority !== "all" && !["none", "urgent", "high", "medium", "low"].includes(input.priority)) {
    throw new Error(`unknown priority filter "${String(input.priority)}"`);
  }
  const conditions = [];
  if (input.containerId !== null) {
    if (!PROJECT_KEY.test(input.containerId))
      throw new Error(`"${input.containerId}" is not a Jira project key.`);
    conditions.push(`project = "${escapeJqlString(input.containerId)}"`);
  }
  const state = stateCondition(input.state);
  if (state)
    conditions.push(state);
  const people = peopleCondition(input.people);
  if (people)
    conditions.push(people);
  if (input.priority === "none") {
    conditions.push("priority is EMPTY");
  } else if (input.priority !== "all") {
    const names = priorityFilterNames(input.priority, priorityNames);
    if (names.length === 0)
      return { jql: "", matchesNothing: true };
    conditions.push(`priority in (${names.map((name) => `"${escapeJqlString(name)}"`).join(", ")})`);
  }
  const query = input.query?.trim() ?? "";
  if (query !== "") {
    const escaped = escapeJqlString(query);
    conditions.push(isIssueKey(query) ? `(key = "${escaped}" OR summary ~ "${escaped}")` : `(summary ~ "${escaped}" OR description ~ "${escaped}")`);
  }
  return {
    jql: `${conditions.length > 0 ? conditions.join(" AND ") : ""}${conditions.length > 0 ? " " : ""}ORDER BY updated DESC`,
    matchesNothing: false
  };
};

// service/jira-api.ts
class CallError extends Error {
  status;
  code;
  constructor(message, status, options = {}) {
    super(message);
    this.name = "CallError";
    this.status = status;
    this.code = options.code;
  }
}
var jiraFailure = (response) => {
  try {
    const parsed = JSON.parse(response.body);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed;
      const messages = [];
      if (Array.isArray(record.errorMessages)) {
        messages.push(...record.errorMessages.filter((value) => typeof value === "string" && value.trim() !== ""));
      }
      if (record.errors && typeof record.errors === "object" && !Array.isArray(record.errors)) {
        for (const [field, value] of Object.entries(record.errors)) {
          if (typeof value === "string" && value.trim() !== "")
            messages.push(`${field}: ${value}`);
        }
      }
      if (messages.length === 0 && typeof record.message === "string" && record.message.trim() !== "")
        messages.push(record.message);
      if (messages.length > 0)
        return { detail: messages.join(" ") };
    }
  } catch {}
  return { detail: truncate(response.body.trim(), 300) };
};
var headerValue = (headers, name) => {
  if (!headers)
    return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name)
      continue;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  return null;
};
var retryAfterMs = (headers) => {
  const value = headerValue(headers, "retry-after");
  if (value === null)
    return null;
  if (/^\d+$/.test(value))
    return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
};
var sleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});
var RETRY_MAX_ATTEMPTS = 3;
var RETRY_BUDGET_MS = 1e4;
var createJiraClient = (outbound) => {
  const raw = (call, request) => outbound.request(call.handle, request);
  const request = async (call, method, path, options = {}) => {
    const deadline = Date.now() + RETRY_BUDGET_MS;
    for (let attempt = 1;; attempt += 1) {
      const response = await raw(call, {
        method,
        path,
        ...options.query ? { query: options.query } : {},
        headers: options.body !== undefined ? { accept: "application/json", "content-type": "application/json" } : { accept: "application/json" },
        ...options.body !== undefined ? { body: JSON.stringify(options.body) } : {}
      });
      if (response.status < 200 || response.status >= 300) {
        const { detail } = jiraFailure(response);
        const wait = retryAfterMs(response.headers);
        const failure = new CallError(refusalMessage(response.status, detail, wait), response.status, { code: failureCode(response.status) });
        if (method !== "GET" || response.status !== 429 && response.status !== 503 || attempt >= RETRY_MAX_ATTEMPTS) {
          throw failure;
        }
        if (wait === null || Date.now() + wait > deadline)
          throw failure;
        await sleep(wait);
        continue;
      }
      if (response.status === 204 || response.body.trim() === "")
        return;
      try {
        return JSON.parse(response.body);
      } catch {
        throw new CallError("Jira answered with something other than JSON.", 502, { code: "JIRA_MALFORMED" });
      }
    }
  };
  return {
    raw,
    request,
    orNull: async (promise) => {
      try {
        return await promise;
      } catch (error) {
        if (error instanceof CallError && error.status === 404)
          return null;
        throw error;
      }
    }
  };
};
var jiraTextOf = textOf;

// service/provider.ts
var ISSUE_FIELDS = "summary,status,priority,labels,assignee,reporter,project,updated,created,description,parent,subtasks,issuetype";
var LIST_FIELDS = "summary,status,priority,labels,assignee,project,updated";
var PAGE_SIZE = 50;
var COMMENT_MAX = 100;
var PRIORITY_CACHE_TTL_MS = 5 * 60 * 1000;
var itemUrl = (instance, key) => `${instance.replace(/\/+$/, "")}/browse/${encodeURIComponent(key)}`;
var seg = encodeURIComponent;
var personOf = (person) => {
  if (!isRecord(person))
    return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress) ?? jiraTextOf(person.name);
  const avatars = isRecord(person.avatarUrls) ? person.avatarUrls : {};
  const avatar = textOf(avatars["48x48"]) ?? textOf(avatars["24x24"]);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: avatar === null ? null : truncate(avatar, 2048)
  };
};
var stateOf = (status) => {
  if (!isRecord(status))
    return null;
  const id = textOf(status.id) ?? (typeof status.id === "number" ? String(status.id) : null);
  const name = textOf(status.name);
  if (!name)
    return null;
  return {
    id,
    name: truncate(name, 256),
    category: mapStatusCategory(status.statusCategory)
  };
};
var containerOf = (project) => {
  if (!isRecord(project))
    return null;
  const key = textOf(project.key);
  const id = key ?? textOf(project.id) ?? (typeof project.id === "number" ? String(project.id) : null);
  const name = textOf(project.name);
  if (!id || !name)
    return null;
  return { id, key, name: truncate(name, 256), kind: "project" };
};
var labelsOf = (labels) => {
  if (!Array.isArray(labels))
    return [];
  const seen = new Set;
  const result = [];
  for (const value of labels) {
    if (typeof value !== "string" || value.trim() === "")
      continue;
    const name = truncate(value.trim(), 256);
    if (seen.has(name))
      continue;
    seen.add(name);
    result.push({ id: truncate(value.trim(), 1024), name, color: null });
    if (result.length >= 100)
      break;
  }
  return result;
};
var summaryOf = (instance, issue, includeParent = false) => {
  if (!isRecord(issue))
    return null;
  const key = textOf(issue.key) ?? (typeof issue.id === "number" || typeof issue.id === "string" ? String(issue.id) : null);
  if (!key)
    return null;
  const fields = isRecord(issue.fields) ? issue.fields : {};
  const labels = labelsOf(fields.labels);
  const parent = includeParent && isRecord(fields.parent) ? summaryOf(instance, fields.parent, false) : null;
  const summary = {
    id: truncate(key, 1024),
    identifier: truncate(key, 128),
    title: truncate(textOf(fields.summary) ?? "(no summary)", 4096),
    url: itemUrl(instance, key),
    state: stateOf(isRecord(fields.status) ? fields.status : undefined),
    priority: isRecord(fields.priority) ? mapPriorityName(fields.priority.name) : "none",
    assignee: personOf(isRecord(fields.assignee) ? fields.assignee : null),
    container: containerOf(isRecord(fields.project) ? fields.project : null)
  };
  if (labels.length > 0)
    summary.labels = labels;
  const updatedAt = textOf(fields.updated);
  if (updatedAt)
    summary.updatedAt = updatedAt;
  if (parent)
    summary.parent = parent;
  return summary;
};
var commentOf = (comment) => {
  if (!isRecord(comment))
    return null;
  const id = comment.id === undefined || comment.id === null ? null : String(comment.id);
  if (!id)
    return null;
  const body = textOf(comment.body) ?? "";
  return {
    id: truncate(id, 1024),
    body: truncate(body, 65536),
    createdAt: textOf(comment.created),
    author: personOf(isRecord(comment.author) ? comment.author : null)
  };
};
var priorityNamesOf = (payload) => {
  const values = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.values) ? payload.values : [];
  return values.flatMap((value) => isRecord(value) && typeof value.name === "string" && value.name.trim() !== "" ? [value.name] : []);
};
var projectsOf = (payload) => {
  const values = Array.isArray(payload) ? payload : isRecord(payload) && Array.isArray(payload.values) ? payload.values : null;
  if (!values)
    throw new CallError("Jira answered an invalid project list.", 502, { code: "JIRA_MALFORMED" });
  return values.filter(isRecord);
};
var issueListOf = (payload) => {
  if (!isRecord(payload) || !Array.isArray(payload.issues)) {
    throw new CallError("Jira answered an invalid search result.", 502, { code: "JIRA_MALFORMED" });
  }
  return payload.issues.filter(isRecord);
};
var createHandlers = (client) => {
  const priorityCache = new Map;
  const priorityNames = async (call) => {
    const cached = priorityCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now())
      return cached.names;
    const names = priorityNamesOf(await client.request(call, "GET", "/rest/api/2/priority"));
    priorityCache.set(call.instance, { names, expiresAt: Date.now() + PRIORITY_CACHE_TTL_MS });
    return names;
  };
  const hasBrowseableProject = async (call) => {
    try {
      const page = await client.request(call, "GET", "/rest/api/2/project/search", { query: { maxResults: "1" } });
      const values = isRecord(page) && Array.isArray(page.values) ? page.values : null;
      if (values)
        return values.length > 0;
    } catch (error) {
      if (!(error instanceof CallError) || error.status !== 404)
        throw error;
    }
    const projects = projectsOf(await client.request(call, "GET", "/rest/api/2/project"));
    return projects.length > 0;
  };
  const loadItem = async (call, key, withComments) => {
    const issue = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg(key)}`, {
      query: { fields: ISSUE_FIELDS }
    }));
    if (!issue || !isRecord(issue))
      return null;
    const summary = summaryOf(call.instance, issue, true);
    if (!summary)
      return null;
    const fields = isRecord(issue.fields) ? issue.fields : {};
    const item = {
      ...summary,
      description: textOf(fields.description) ?? null
    };
    const children = [];
    const seen = new Set;
    for (const child of Array.isArray(fields.subtasks) ? fields.subtasks.filter(isRecord) : []) {
      const mapped = summaryOf(call.instance, child, false);
      if (!mapped || seen.has(mapped.id))
        continue;
      seen.add(mapped.id);
      children.push(mapped);
    }
    const shown = children.slice(0, 100);
    if (shown.length > 0)
      item.children = shown;
    if (children.length > shown.length)
      item.childrenMore = true;
    if (shown.length > 0) {
      item.progress = {
        total: shown.length,
        done: shown.filter((child) => child.state?.category === "done").length,
        more: children.length > shown.length
      };
    }
    if (withComments) {
      const answer = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg(key)}/comment`, {
        query: { maxResults: String(COMMENT_MAX), orderBy: "-created" }
      }));
      const rawComments = isRecord(answer) && Array.isArray(answer.comments) ? answer.comments : [];
      const comments = rawComments.filter(isRecord).map((comment) => commentOf(comment)).filter((comment) => comment !== null).reverse();
      if (comments.length > 0)
        item.comments = comments;
    }
    return item;
  };
  return {
    "auth.probe": async (call) => {
      let response;
      try {
        response = await client.raw(call, { method: "GET", path: "/rest/api/2/serverInfo", headers: { accept: "application/json" } });
      } catch (error) {
        return {
          supported: false,
          message: `${call.instance} could not be reached: ${error instanceof Error ? error.message : "unknown error"}`
        };
      }
      if (response.status === 401 || response.status === 403 || response.status >= 300 && response.status < 400) {
        return { supported: true, message: "Jira is reachable; connect the account." };
      }
      if (response.status !== 200) {
        return { supported: false, message: `${call.instance} answered ${response.status} to /rest/api/2/serverInfo.` };
      }
      let info;
      try {
        info = JSON.parse(response.body);
      } catch {
        return { supported: false, message: `${call.instance} answered something other than JSON from /rest/api/2/serverInfo.` };
      }
      if (!isRecord(info))
        return { supported: false, message: `${call.instance} is not a Jira server.` };
      const deploymentType = textOf(info.deploymentType);
      if (deploymentType && deploymentType.toLowerCase() === "cloud") {
        return { supported: false, message: "This is a Jira Cloud site; connect a Jira Data Center or Server URL instead." };
      }
      const version = textOf(info.version);
      return { supported: true, ...version ? { version } : {} };
    },
    "auth.verify": async (call) => {
      const info = await client.request(call, "GET", "/rest/api/2/serverInfo");
      if (isRecord(info) && typeof info.deploymentType === "string" && info.deploymentType.toLowerCase() === "cloud") {
        throw new CallError("Only Jira Data Center and Server are supported; this is a Jira Cloud site.", 400, { code: "UNSUPPORTED_SITE" });
      }
      const me = await client.request(call, "GET", "/rest/api/2/myself");
      if (!isRecord(me))
        throw new CallError("Jira answered an invalid user record.", 502, { code: "JIRA_MALFORMED" });
      const id = textOf(me.key) ?? textOf(me.accountId) ?? textOf(me.name);
      if (!id)
        throw new CallError("Jira answered no account id for this credential.", 502, { code: "JIRA_MALFORMED" });
      if (!await hasBrowseableProject(call)) {
        throw new CallError("This Jira account cannot browse any project. Add it to a project, then connect again.", 403, { code: "NO_PROJECT_ACCESS" });
      }
      const login = textOf(me.name) ?? textOf(me.emailAddress) ?? textOf(me.displayName) ?? id;
      const account = { id, login };
      const name = textOf(me.displayName);
      if (name)
        account.name = truncate(name, 256);
      const avatars = isRecord(me.avatarUrls) ? me.avatarUrls : {};
      const avatarUrl = textOf(avatars["48x48"]) ?? textOf(avatars["24x24"]);
      if (avatarUrl)
        account.avatarUrl = truncate(avatarUrl, 2048);
      return { account };
    },
    "auth.status": async () => ({ account: null }),
    "items.list": async (call, input) => {
      const state = typeof input.state === "string" ? input.state : "open";
      const people = input.people === "me" || input.people === "created" ? input.people : "any";
      const priority = typeof input.priority === "string" ? input.priority : "all";
      let containerId = null;
      if (input.containerId !== null && input.containerId !== undefined) {
        containerId = normalizeProjectKey(input.containerId);
        if (!containerId)
          throw new CallError(`"${String(input.containerId)}" is not a Jira project key.`, 400, { code: "INVALID" });
      }
      if (input.savedFilter !== undefined && input.savedFilter !== null) {
        throw new CallError("Jira saved filters are not supported by this extension.", 400, { code: "INVALID" });
      }
      let startAt = 0;
      const rawCursor = typeof input.cursor === "string" ? input.cursor.trim() : "";
      if (rawCursor !== "") {
        if (!/^\d+$/.test(rawCursor))
          throw new CallError("Invalid pagination cursor.", 400, { code: "INVALID" });
        startAt = Number(rawCursor);
        if (!Number.isSafeInteger(startAt) || startAt < 0)
          throw new CallError("Invalid pagination cursor.", 400, { code: "INVALID" });
      }
      const needsPriorities = priority !== "all" && priority !== "none";
      const names = needsPriorities ? await priorityNames(call) : [];
      const filters = {
        state,
        people,
        priority,
        containerId,
        ...typeof input.query === "string" && input.query.trim() !== "" ? { query: input.query } : {}
      };
      let jql;
      try {
        const built = buildJql(filters, names);
        if (built.matchesNothing)
          return { items: [], cursor: null, hasMore: false };
        jql = built.jql;
      } catch (error) {
        throw new CallError(error instanceof Error ? error.message : "Invalid Jira filter.", 400, { code: "INVALID" });
      }
      const answer = await client.request(call, "GET", "/rest/api/2/search", {
        query: {
          jql,
          startAt: String(startAt),
          maxResults: String(Math.min(PAGE_SIZE, TRACKER_PROVIDER_LIST_MAX)),
          fields: LIST_FIELDS
        }
      });
      const issues = issueListOf(answer);
      const items = issues.flatMap((issue) => {
        const summary = summaryOf(call.instance, issue, false);
        return summary ? [summary] : [];
      });
      const record = answer;
      const total = typeof record.total === "number" && Number.isFinite(record.total) && record.total >= 0 ? record.total : startAt + issues.length;
      const next = startAt + issues.length;
      const hasMore = issues.length > 0 && next < total;
      return { items, cursor: hasMore ? String(next) : null, hasMore };
    },
    "items.get": async (call, input) => {
      const key = normalizeIssueKey(input.id);
      if (!key)
        return { item: null };
      return { item: await loadItem(call, key, true) };
    },
    "items.updateState": async (call, input) => {
      const key = normalizeIssueKey(input.id);
      const stateId = typeof input.stateId === "string" ? input.stateId.trim() : "";
      if (!key || !stateId)
        throw new CallError("A valid issue key and state are required.", 400, { code: "INVALID" });
      const current = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg(key)}`, {
        query: { fields: "status" }
      }));
      if (!current || !isRecord(current))
        return { item: null };
      const fields = isRecord(current.fields) ? current.fields : {};
      const currentId = isRecord(fields.status) ? textOf(fields.status.id) : null;
      if (currentId === stateId)
        return { item: await loadItem(call, key, true) };
      const transitions = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg(key)}/transitions`));
      const options = transitions && Array.isArray(transitions.transitions) ? transitions.transitions.filter(isRecord) : [];
      const transition = options.find((entry) => isRecord(entry.to) && textOf(entry.to.id) === stateId);
      if (!transition || transition.id === undefined || transition.id === null) {
        throw new CallError("No workflow transition from the current status to that state.", 409, { code: "TRANSITION_NOT_FOUND" });
      }
      await client.request(call, "POST", `/rest/api/2/issue/${seg(key)}/transitions`, {
        body: { transition: { id: String(transition.id) } }
      });
      return { item: await loadItem(call, key, true) };
    },
    "items.liveSummaries": async (call, input) => {
      const keys = Array.isArray(input.identifiers) ? [...new Set(input.identifiers.filter((value) => typeof value === "string").map(normalizeIssueKey).filter((value) => value !== null))].slice(0, TRACKER_PROVIDER_LIVE_SUMMARIES_MAX) : [];
      if (keys.length === 0)
        return { items: [] };
      const jql = `key in (${keys.map((key) => `"${key}"`).join(", ")})`;
      const answer = await client.request(call, "GET", "/rest/api/2/search", {
        query: { jql, maxResults: String(keys.length), fields: "summary,status" }
      });
      const byKey = new Map;
      for (const issue of issueListOf(answer)) {
        const key = normalizeIssueKey(issue.key);
        if (key)
          byKey.set(key, issue);
      }
      const items = keys.flatMap((key) => {
        const issue = byKey.get(key);
        if (!issue)
          return [];
        const fields = isRecord(issue.fields) ? issue.fields : {};
        const title = textOf(fields.summary) ?? "(no summary)";
        const status = isRecord(fields.status) ? fields.status : undefined;
        const name = textOf(status?.name);
        if (!name)
          return [];
        const category = mapStatusCategory(status?.statusCategory) ?? "todo";
        return [{ identifier: key, title: truncate(title, 4096), state: { name: truncate(name, 256), category } }];
      });
      return { items };
    },
    "states.list": async (call, input) => {
      const rawContainer = typeof input.containerId === "string" ? input.containerId.trim() : "";
      let statuses = [];
      if (rawContainer !== "") {
        const projectKey = normalizeProjectKey(rawContainer);
        if (!projectKey)
          throw new CallError(`"${rawContainer}" is not a Jira project key.`, 400, { code: "INVALID" });
        const groups = await client.request(call, "GET", `/rest/api/2/project/${seg(projectKey)}/statuses`);
        if (!Array.isArray(groups))
          throw new CallError("Jira answered invalid project statuses.", 502, { code: "JIRA_MALFORMED" });
        for (const group of groups.filter(isRecord)) {
          if (Array.isArray(group.statuses))
            statuses.push(...group.statuses.filter(isRecord));
        }
      } else {
        const list = await client.request(call, "GET", "/rest/api/2/status");
        if (!Array.isArray(list))
          throw new CallError("Jira answered an invalid status list.", 502, { code: "JIRA_MALFORMED" });
        statuses = list.filter(isRecord);
      }
      const seen = new Set;
      const states = [];
      for (const status of statuses) {
        const id = textOf(status.id) ?? (typeof status.id === "number" ? String(status.id) : null);
        const name = textOf(status.name);
        if (!id || !name || seen.has(id))
          continue;
        seen.add(id);
        states.push({
          id: truncate(id, 1024),
          name: truncate(name, 256),
          category: mapStatusCategory(status.statusCategory),
          position: states.length
        });
      }
      return { states };
    },
    "containers.list": async (call) => {
      const projects = projectsOf(await client.request(call, "GET", "/rest/api/2/project"));
      const containers = [];
      const seen = new Set;
      for (const project of projects) {
        const container = containerOf(project);
        if (!container || seen.has(container.id))
          continue;
        seen.add(container.id);
        containers.push(container);
      }
      containers.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
      return { containers: containers.slice(0, TRACKER_PROVIDER_CONTAINERS_MAX) };
    },
    "filters.list": async () => ({ filters: [] }),
    "comments.create": async (call, input) => {
      const key = normalizeIssueKey(input.identifier);
      const body = typeof input.body === "string" ? input.body.trim() : "";
      if (!key || body === "")
        throw new CallError("A valid issue key and comment body are required.", 400, { code: "INVALID" });
      const comment = await client.orNull(client.request(call, "POST", `/rest/api/2/issue/${seg(key)}/comment`, {
        body: { body }
      }));
      if (!comment)
        return { comment: null };
      if (!isRecord(comment))
        throw new CallError("Jira answered an invalid comment record.", 502, { code: "JIRA_MALFORMED" });
      const id = comment.id === undefined || comment.id === null ? "" : String(comment.id);
      if (!id)
        throw new CallError("Jira created the comment but answered no id.", 502, { code: "JIRA_MALFORMED" });
      return { comment: { id: truncate(id, 1024) } };
    }
  };
};
var failureOf = (error) => {
  const failure = {
    message: truncate(error instanceof Error ? error.message : String(error), TRACKER_PROVIDER_ERROR_MESSAGE_MAX) || "Unexpected failure"
  };
  if (error instanceof TrackerOutboundError) {
    if (error.status >= 400 && error.status <= 599)
      failure.status = error.status;
    if (/^[A-Z_]{1,64}$/.test(error.code))
      failure.code = error.code;
  } else if (error instanceof CallError) {
    if (error.status >= 400 && error.status <= 599)
      failure.status = error.status;
    if (error.code && /^[A-Z_]{1,64}$/.test(error.code))
      failure.code = error.code;
  }
  return failure;
};
var createJiraTrackerProvider = (options) => {
  const client = createJiraClient(options.outbound);
  const handlers = createHandlers(client);
  const answer = async (request) => {
    const call = {
      instance: request.session.instance ?? "",
      handle: request.session.handle,
      account: request.session.account ?? null
    };
    try {
      const handler = handlers[request.method];
      const data = await handler(call, request.input);
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: failureOf(error) };
    }
  };
  return {
    answer,
    handle: async (body) => {
      const request = readTrackerProviderRequest(body);
      return request ? answer(request) : null;
    }
  };
};

// service/server.ts
import { createServer } from "node:http";
var MAX_BODY = 512 * 1024;
var MAX_ERROR = 400;
var answer = (response, status, body) => {
  const text = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  response.end(text);
};
var failure = (status, code, message) => ({
  ok: false,
  error: { message: message.slice(0, MAX_ERROR), status, code }
});
var readBody = (request) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  let stopped = false;
  request.on("data", (chunk) => {
    if (stopped)
      return;
    size += chunk.length;
    if (size > MAX_BODY) {
      stopped = true;
      chunks.length = 0;
      reject(Object.assign(new Error("The request is too large."), { status: 413 }));
      request.resume();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => {
    if (!stopped)
      resolve(Buffer.concat(chunks).toString("utf8"));
  });
  request.on("error", (error) => {
    if (!stopped)
      reject(error);
  });
});
var createServiceServer = ({ token, tracker }) => {
  const authorized = (request) => token !== "" && request.headers.authorization === `Bearer ${token}`;
  return createServer(async (request, response) => {
    if (!authorized(request)) {
      answer(response, 401, failure(401, "UNAUTHORIZED", "The service token is missing."));
      return;
    }
    if (request.method === "GET" && request.url === "/health") {
      answer(response, 200, { ok: true });
      return;
    }
    if (request.method === "POST" && request.url === TRACKER_PROVIDER_PATH) {
      try {
        const result = await tracker(await readBody(request));
        if (!result) {
          answer(response, 400, failure(400, "BAD_REQUEST", "The request is not a tracker call this service understands."));
          return;
        }
        answer(response, 200, result);
      } catch (error) {
        const status = error instanceof Error && "status" in error && error.status === 413 ? 413 : 500;
        if (status === 413)
          answer(response, 413, failure(413, "PAYLOAD_TOO_LARGE", "The tracker request is too large."));
        else
          answer(response, 500, failure(500, "TRACKER_FAILED", "The Jira Data Center tracker handler failed."));
      }
      return;
    }
    answer(response, 404, { error: { code: "NOT_FOUND", message: "Only GET /health and POST /tracker exist." } });
  });
};

// service/main.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT ?? "");
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
if (!Number.isInteger(port) || port <= 0 || port > 65535 || token === "") {
  process.stderr.write(`The service needs OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN.
`);
  process.exit(1);
}
var outbound;
try {
  outbound = createTrackerOutbound({ env: process.env });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}
`);
  process.exit(1);
}
var provider = createJiraTrackerProvider({ outbound });
var server = createServiceServer({ token, tracker: (body) => provider.handle(body) });
server.listen(port, "127.0.0.1");
var stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
