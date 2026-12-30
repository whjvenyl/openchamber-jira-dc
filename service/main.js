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
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 30000;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_SEARCH_PATH = "/mentions/search";
var MENTIONS_RESOLVE_PATH = "/mentions/resolve";
var MENTIONS_IDLE_MS = 10 * 60000;
var MENTIONS_ITEMS_MAX = 20;
var MENTION_TITLE_MAX = 120;
var MENTION_ID_MAX = 256;
var MENTION_TEXT_MAX = 16000;
class ServiceHostError extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
}
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== undefined)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === undefined ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    readLocale: () => call("locale.read", {}).then(({ locale }) => locale),
    opencodePlugin: {
      getOptions: () => call("opencodePlugin.getOptions", {}),
      setOptions: (options, update) => {
        const input = { options };
        if (update?.unset !== undefined)
          input.unset = update.unset;
        if (update?.replace !== undefined)
          input.replace = update.replace;
        return call("opencodePlugin.setOptions", input);
      }
    },
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark }),
    notify: (input) => call("notifications.send", input),
    providerAccounts: {
      list: () => call("providerAccounts.list", {}).then(({ providers }) => providers),
      activate: (input) => call("providerAccounts.activate", input)
    }
  };
};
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
var TRACKER_PROVIDER_WRITE_METHODS = ["items.updateState", "comments.create"];
var TRACKER_PROVIDER_AUTH_TIMEOUT_MS = 15000;
var TRACKER_PROVIDER_READ_TIMEOUT_MS = 20000;
var TRACKER_PROVIDER_WRITE_TIMEOUT_MS = 30000;
var TRACKER_PROVIDER_RESPONSE_MAX = 2000000;
var TRACKER_PROVIDER_ERROR_MESSAGE_MAX = 2000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_LIVE_SUMMARIES_MAX = 50;
var TRACKER_PROVIDER_CONTAINERS_MAX = 500;
var TRACKER_OUTBOUND_PATH = "/tracker/outbound";
var TRACKER_OUTBOUND_TIMEOUT_MS = 20000;
var isTrackerProviderWriteMethod = (method) => TRACKER_PROVIDER_WRITE_METHODS.some((write) => write === method);
var trackerProviderTimeoutMs = (method) => {
  if (method === "auth.probe" || method === "auth.verify" || method === "auth.status")
    return TRACKER_PROVIDER_AUTH_TIMEOUT_MS;
  if (isTrackerProviderWriteMethod(method))
    return TRACKER_PROVIDER_WRITE_TIMEOUT_MS;
  return TRACKER_PROVIDER_READ_TIMEOUT_MS;
};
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
// node_modules/@openchamber/sdk/dist/tracker-provider-health.js
var TRACKER_PROVIDER_HEALTH_REASON_MAX = 256;
// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// src/shared/jql.ts
var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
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
var JQL_KEYWORDS = new Set(["AND", "OR", "NOT", "IN", "IS", "EMPTY", "ORDER", "BY", "ASC", "DESC"]);
var extractExplicitAssignee = (query) => {
  const conditions = [];
  if (typeof query !== "string" || query === "")
    return { conditions, rest: "" };
  const rest = query.replace(/(?:^|\s)assignee\s*=\s*"(?:\\.|[^"\\])*"(?=\s|$)/gi, (match) => {
    const raw = /assignee\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(match)?.[1] ?? "";
    const value = raw.replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
    if (value !== "") {
      const condition = `assignee = "${escapeJqlString(value)}"`;
      if (!conditions.includes(condition))
        conditions.push(condition);
    }
    return " ";
  }).trim();
  return { conditions, rest };
};
var queryMentionsPriority = (query) => /\bpriority\b|\bp[1-5]\b/i.test(query);
var rawJqlFromQuery = (query) => {
  if (typeof query !== "string")
    return null;
  const trimmed = query.trim();
  if (!/^jql:/i.test(trimmed))
    return null;
  return trimmed.slice(4).trim();
};
var parseNaturalJql = (query, priorityNames = []) => {
  const trimmed = query.trim();
  if (trimmed === "" || isIssueKey(trimmed))
    return { conditions: [], matched: false };
  const lower = trimmed.toLowerCase();
  const conditions = [];
  let anchor = false;
  const reporterByMe = /\b(?:reported|created|raised)\s+by\s+me\b|\bi\s+(?:reported|created|raised)\b|\bmy\s+(?:reported|created|raised)\b/.test(lower);
  const assignedToMe = !reporterByMe && /\bmy\b|\bmine\b|\bassigned\s+to\s+me\b|\bme\b/.test(lower);
  if (reporterByMe) {
    conditions.push("reporter = currentUser()");
    anchor = true;
  } else if (assignedToMe) {
    conditions.push("assignee = currentUser()");
    anchor = true;
  }
  if (/\bopen\b|\bunresolved\b/.test(lower))
    conditions.push("statusCategory != Done");
  if (/\b(done|closed|resolved)\b/.test(lower))
    conditions.push("statusCategory = Done");
  if (/\bto\s+do\b|\btodo\b/.test(lower))
    conditions.push('statusCategory = "To Do"');
  if (/\bin\s+progress\b/.test(lower))
    conditions.push('statusCategory = "In Progress"');
  if (/\bbugs?\b/.test(lower))
    conditions.push("issuetype = Bug");
  else if (/\btasks?\b/.test(lower))
    conditions.push("issuetype = Task");
  else if (/\bstor(?:y|ies)\b(?!\s+points?)/.test(lower))
    conditions.push("issuetype = Story");
  else if (/\bepics?\b/.test(lower))
    conditions.push("issuetype = Epic");
  else if (/\bsub-?tasks?\b/.test(lower))
    conditions.push("issuetype = Sub-task");
  if (/\b(?:this|current|open)\s+sprint\b|\bsprint\b/.test(lower)) {
    conditions.push("sprint in openSprints()");
    if (/\b(this|current)\s+sprint\b/.test(lower))
      anchor = true;
  }
  if (/\bbacklog\b/.test(lower)) {
    conditions.push("sprint is EMPTY");
    anchor = true;
  }
  if (/\boverdue\b/.test(lower)) {
    conditions.push("(duedate < now() AND statusCategory != Done)");
    anchor = true;
  } else if (/\bdue\s+(?:today|this\s+day)\b/.test(lower)) {
    conditions.push("(duedate >= startOfDay() AND duedate <= endOfDay())");
    anchor = true;
  } else if (/\bdue\s+this\s+week\b/.test(lower)) {
    conditions.push("(duedate >= startOfWeek() AND duedate <= endOfWeek())");
    anchor = true;
  } else if (/\bdue\s+this\s+month\b/.test(lower)) {
    conditions.push("(duedate >= startOfMonth() AND duedate <= endOfMonth())");
    anchor = true;
  }
  let priorityLevel = null;
  const priorityPhrase = /\b(?:priority\s+(highest|urgent|critical|blocker|high|medium|normal|low|lowest))\b|\b((?:highest|urgent|critical|blocker|high|medium|normal|low|lowest)\s+priority)\b/i.exec(trimmed);
  if (priorityPhrase) {
    const word = (priorityPhrase[1] ?? priorityPhrase[2] ?? "").split(/\s+/)[0] ?? "";
    priorityLevel = mapPriorityName(word);
  } else {
    const p = /\bp([1-5])\b/i.exec(trimmed);
    if (p?.[1])
      priorityLevel = mapPriorityName(p[1]);
  }
  if (priorityLevel && priorityLevel !== "none") {
    const names = priorityFilterNames(priorityLevel, priorityNames);
    if (names.length > 0) {
      conditions.push(`priority in (${names.map((name) => `"${escapeJqlString(name)}"`).join(", ")})`);
      anchor = true;
    }
  }
  for (const match of trimmed.matchAll(/\b(?:label|labels|tag|tagged)[:=\s]+["']?([A-Za-z0-9_.-]+)["']?/gi)) {
    const label = match[1]?.trim();
    if (label)
      conditions.push(`labels = "${escapeJqlString(label)}"`);
  }
  const ignore = new Set;
  for (const match of trimmed.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []) {
    const prefix = match.split("-")[0];
    if (prefix)
      ignore.add(prefix.toUpperCase());
  }
  const projects = [];
  for (const match of trimmed.match(/\b[A-Z][A-Z0-9]{1,9}\b/g) ?? []) {
    if (JQL_KEYWORDS.has(match) || ignore.has(match) || projects.includes(match))
      continue;
    if (!PROJECT_KEY.test(match))
      continue;
    projects.push(match);
  }
  for (const project of projects) {
    conditions.push(`project = "${escapeJqlString(project)}"`);
    anchor = true;
  }
  const quoted = [];
  for (const match of trimmed.matchAll(/"([^"]+)"/g)) {
    const phrase = match[1]?.trim();
    if (phrase)
      quoted.push(phrase);
  }
  const unique = [...new Set(conditions)];
  const matched = unique.length > 0 && (anchor || unique.length >= 3);
  if (matched) {
    for (const phrase of quoted) {
      const condition = `text ~ "${escapeJqlString(phrase)}"`;
      if (!unique.includes(condition))
        unique.push(condition);
    }
  }
  return { conditions: unique, matched };
};

// service/jira/rules.ts
var truncate = (value, max) => value.length <= max ? value : value.slice(0, max);
var textOf = (value) => typeof value === "string" && value !== "" ? value : null;
var isRecord2 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var parseProjectKeyList = (value) => {
  if (typeof value !== "string" || value.trim() === "")
    return [];
  const seen = new Set;
  const keys = [];
  for (const token of value.split(/[\s,;]+/)) {
    const key = normalizeProjectKey(token);
    if (!key || seen.has(key))
      continue;
    seen.add(key);
    keys.push(key);
    if (keys.length >= 100)
      break;
  }
  return keys;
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
  const rawJql = rawJqlFromQuery(input.query ?? "");
  if (rawJql !== null) {
    if (rawJql === "")
      throw new Error("Write JQL after jql: (for example jql: project = ORBIT).");
    if (rawJql.length > 4000)
      throw new Error("Raw JQL is too long (maximum 4000 characters).");
    return { jql: rawJql, matchesNothing: false };
  }
  const conditions = [];
  if (input.savedFilter !== undefined && input.savedFilter !== null) {
    if (!/^\d+$/.test(input.savedFilter))
      throw new Error("A saved filter id is a number.");
    conditions.push(`filter = "${input.savedFilter}"`);
  }
  if (input.boardFilter !== undefined && input.boardFilter !== null) {
    if (!/^\d+$/.test(input.boardFilter))
      throw new Error("A board filter id is a number.");
    conditions.push(`filter = "${input.boardFilter}"`);
  }
  if (input.containerId !== null) {
    const sprint = /^sprint-(\d+)$/.exec(input.containerId);
    if (sprint) {
      conditions.push(`sprint = ${sprint[1]}`);
    } else if (!isProjectKey(input.containerId)) {
      throw new Error(`"${input.containerId}" is not a Jira project key, sprint, or board.`);
    } else {
      conditions.push(`project = "${escapeJqlString(input.containerId)}"`);
    }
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
  const rawQuery = input.query?.trim() ?? "";
  if (rawQuery !== "") {
    const explicit = extractExplicitAssignee(rawQuery);
    for (const condition of explicit.conditions) {
      if (!conditions.includes(condition))
        conditions.push(condition);
    }
    const query = explicit.rest.trim();
    if (query !== "") {
      if (isIssueKey(query)) {
        const escaped = escapeJqlString(query);
        conditions.push(`(key = "${escaped}" OR text ~ "${escaped}")`);
      } else {
        const natural = parseNaturalJql(query, priorityNames);
        if (natural.matched) {
          for (const condition of natural.conditions) {
            const overridden = explicit.conditions.length > 0 && condition === "assignee = currentUser()";
            if (!overridden && !conditions.includes(condition))
              conditions.push(condition);
          }
        } else {
          const escaped = escapeJqlString(query);
          conditions.push(`text ~ "${escaped}"`);
        }
      }
    }
  }
  return {
    jql: `${conditions.length > 0 ? conditions.join(" AND ") : ""}${conditions.length > 0 ? " " : ""}ORDER BY updated DESC`,
    matchesNothing: false
  };
};

// service/jira/api.ts
class CallError extends Error {
  status;
  code;
  fields;
  constructor(message, status, options = {}) {
    super(message);
    this.name = "CallError";
    this.status = status;
    this.code = options.code;
    this.fields = options.fields ?? [];
  }
}
var jiraFailure = (response) => {
  const failedFields = [];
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
          if (typeof value === "string" && value.trim() !== "") {
            messages.push(`${field}: ${value}`);
            failedFields.push(field);
          }
        }
      }
      if (messages.length === 0 && typeof record.message === "string" && record.message.trim() !== "")
        messages.push(record.message);
      if (messages.length > 0)
        return { detail: messages.join(" "), fields: failedFields };
    }
  } catch {}
  return { detail: truncate(response.body.trim(), 300), fields: failedFields };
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
var RETRY_MIN_BUDGET_MS = 500;
var timeoutFailure = () => new CallError("Jira did not answer in time.", 504, { code: "JIRA_TIMEOUT" });
var createJiraClient = (outbound) => {
  const ensureTime = (call) => {
    if (call.deadline !== undefined && call.deadline <= Date.now())
      throw timeoutFailure();
  };
  const raw = async (call, request) => {
    ensureTime(call);
    return outbound.request(call.handle, request);
  };
  const request = async (call, method, path, options = {}) => {
    const deadline = Date.now() + RETRY_BUDGET_MS;
    let lastFailure = null;
    for (let attempt = 1;; attempt += 1) {
      ensureTime(call);
      const budgetEnd = Math.min(deadline, call.deadline ?? Number.POSITIVE_INFINITY);
      if (lastFailure && Date.now() + RETRY_MIN_BUDGET_MS > budgetEnd)
        throw lastFailure;
      const response = await raw(call, {
        method,
        path,
        ...options.query ? { query: options.query } : {},
        headers: options.body !== undefined ? { accept: "application/json", "content-type": "application/json" } : { accept: "application/json" },
        ...options.body !== undefined ? { body: JSON.stringify(options.body) } : {}
      });
      if (response.status < 200 || response.status >= 300) {
        const { detail, fields } = jiraFailure(response);
        const wait = retryAfterMs(response.headers);
        const failure = new CallError(refusalMessage(response.status, detail, wait), response.status, { code: failureCode(response.status), fields });
        if (method !== "GET" || response.status !== 429 && response.status !== 503 || attempt >= RETRY_MAX_ATTEMPTS) {
          throw failure;
        }
        if (wait === null || Date.now() + wait + RETRY_MIN_BUDGET_MS > budgetEnd)
          throw failure;
        lastFailure = failure;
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

// service/timeout.ts
class OperationTimeoutError extends Error {
  constructor(message = "The operation did not answer in time.") {
    super(message);
    this.name = "OperationTimeoutError";
  }
}
var withTimeout = async (promise, timeoutMs, message) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new OperationTimeoutError(message)), Math.max(1, timeoutMs));
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined)
      clearTimeout(timer);
  }
};

// service/http.ts
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
var CA_PATHS = [
  "/etc/ssl/certs/ca-certificates.crt",
  "/etc/pki/tls/certs/ca-bundle.crt",
  "/etc/ssl/ca-bundle.pem",
  "/etc/ssl/cert.pem"
];
var MAX_URL_LENGTH = 8192;
var cachedCa = null;
var systemCa = () => {
  if (cachedCa)
    return cachedCa;
  const list = [...tls.rootCertificates];
  const files = [
    process.env.NODE_EXTRA_CA_CERTS,
    process.env.SSL_CERT_FILE,
    `${process.env.HOME ?? ""}/.config/opencode/certs/ca-bundle.crt`,
    `${process.env.HOME ?? ""}/.config/openchamber/certs/ca-bundle.crt`,
    ...CA_PATHS
  ].filter((value) => typeof value === "string" && value !== "");
  for (const path of files) {
    try {
      const pem = fs.readFileSync(path, "utf8");
      if (pem.trim() !== "")
        list.push(pem);
    } catch {}
  }
  cachedCa = list;
  return list;
};
var matchesServer = (target, server) => {
  try {
    const base = new URL(server);
    if (target.origin !== base.origin)
      return false;
    const prefix = base.pathname.replace(/\/+$/, "");
    return !prefix || target.pathname === prefix || target.pathname.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
};
var validateSameServerUrl = (raw, server) => {
  if (raw.length > 4096)
    return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password)
    return null;
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return null;
  url.hash = "";
  return matchesServer(url, server) ? url : null;
};

class HttpTransportError extends Error {
  code;
  constructor(message, code) {
    super(message);
    this.name = "HttpTransportError";
    this.code = code;
  }
}
var defaultRequester = (url, options, callback) => url.protocol === "https:" ? https.request(url, options, callback) : http.request(url, options, callback);
var requestHttp = async (rawUrl, options = {}) => {
  if (typeof rawUrl === "string" && rawUrl.length > MAX_URL_LENGTH) {
    throw new HttpTransportError("The Jira URL is invalid.", "BAD_URL");
  }
  let url;
  try {
    url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
  } catch {
    throw new HttpTransportError("The Jira URL is invalid.", "BAD_URL");
  }
  if (url.href.length > MAX_URL_LENGTH || url.username || url.password) {
    throw new HttpTransportError("The Jira URL is invalid.", "BAD_URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new HttpTransportError("Jira requests must use http or https.", "BAD_URL");
  }
  url.hash = "";
  const timeoutMs = Math.max(1, options.timeoutMs ?? 15000);
  const maxBytes = options.maxBytes ?? 8000000;
  const settings = {
    method: options.method ?? "GET",
    headers: options.headers ?? {},
    timeout: timeoutMs,
    ...url.protocol === "https:" ? { ca: systemCa() } : {}
  };
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const clear = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const fail = (error) => {
      if (settled)
        return;
      settled = true;
      clear();
      reject(error);
    };
    const succeed = (value) => {
      if (settled)
        return;
      settled = true;
      clear();
      resolve(value);
    };
    let request;
    try {
      const requester = options.request ?? defaultRequester;
      request = requester(url, settings, (response) => {
        if (settled) {
          response.resume();
          return;
        }
        const status = response.statusCode ?? 0;
        const headers = response.headers;
        const declared = Number(headers["content-length"] ?? "0");
        if (Number.isFinite(declared) && declared > maxBytes) {
          fail(new HttpTransportError("The Jira answer is too large.", "TOO_LARGE"));
          response.destroy();
          return;
        }
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          if (settled)
            return;
          size += chunk.length;
          if (size > maxBytes) {
            fail(new HttpTransportError("The Jira answer is too large.", "TOO_LARGE"));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          if (!settled)
            succeed({ status, headers, body: Buffer.concat(chunks) });
        });
        response.on("error", () => fail(new HttpTransportError("Jira closed the connection.", "CLOSED")));
        response.on("aborted", () => fail(new HttpTransportError("Jira closed the connection.", "CLOSED")));
        response.on("close", () => {
          if (!settled && response.complete === false) {
            fail(new HttpTransportError("Jira closed the connection.", "CLOSED"));
          }
        });
      });
    } catch {
      fail(new HttpTransportError("Jira could not be reached.", "UNREACHABLE"));
      return;
    }
    if (!settled) {
      request.on("timeout", () => {
        fail(new HttpTransportError("Jira did not answer in time.", "TIMEOUT"));
        request.destroy();
      });
      request.on("error", (error) => {
        const detail = error instanceof Error && error.message ? `: ${error.message}` : "";
        fail(new HttpTransportError(`Jira could not be reached${detail}.`, "UNREACHABLE"));
      });
      timer = setTimeout(() => {
        fail(new HttpTransportError("Jira did not answer in time.", "TIMEOUT"));
        request.destroy();
      }, timeoutMs);
      try {
        if (options.body !== undefined)
          request.write(options.body);
        request.end();
      } catch {
        fail(new HttpTransportError("Jira could not be reached.", "UNREACHABLE"));
        request.destroy();
      }
    }
  });
};

// service/jira/avatar.ts
var MAX_IMAGE_BYTES = 2000000;
var IMAGE_TIMEOUT_MS = 4000;
var MAX_REDIRECTS = 3;
var requestBinary = async (url, headers) => {
  try {
    const response = await requestHttp(url, { headers, timeoutMs: IMAGE_TIMEOUT_MS, maxBytes: MAX_IMAGE_BYTES });
    return { status: response.status, headers: response.headers, body: response.body };
  } catch (error) {
    if (error instanceof HttpTransportError) {
      throw new Error(error.code === "TOO_LARGE" ? "image too large" : error.code === "TIMEOUT" ? "image timeout" : "image request failed");
    }
    throw error;
  }
};
var fetchAvatarBytes = async (rawUrl, server, options = {}) => {
  let target = validateSameServerUrl(rawUrl, server);
  if (!target)
    return null;
  const seen = new Set;
  const ask = options.binary ?? requestBinary;
  for (let redirects = 0;redirects <= MAX_REDIRECTS; redirects += 1) {
    if (seen.has(target.href))
      return null;
    seen.add(target.href);
    let answer;
    try {
      answer = await ask(target, {
        accept: "image/*,*/*;q=0.8",
        "user-agent": "Mozilla/5.0 (compatible; OpenChamber Jira Data Center)"
      });
    } catch {
      return null;
    }
    if (answer.status >= 300 && answer.status < 400) {
      const location = answer.headers.location;
      if (typeof location !== "string" || location === "")
        return null;
      let next;
      try {
        next = new URL(location, target);
      } catch {
        return null;
      }
      target = validateSameServerUrl(next.href, server);
      if (!target)
        return null;
      continue;
    }
    if (answer.status < 200 || answer.status >= 300)
      return null;
    const mime = String(answer.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!mime.startsWith("image/") || answer.body.length === 0 || answer.body.length > MAX_IMAGE_BYTES)
      return null;
    return { bytes: answer.body, contentType: mime };
  }
  return null;
};
var MIME_BY_TYPE = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/gif": "image/gif",
  "image/webp": "image/webp"
};
var avatarDataUrl = (avatar) => {
  const mime = MIME_BY_TYPE[avatar.contentType];
  if (!mime)
    return null;
  const url = `data:${mime};base64,${avatar.bytes.toString("base64")}`;
  return url.length <= 2048 ? url : null;
};
var smallAvatarUrl = (url) => {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set("size", "xsmall");
    return parsed.href !== url ? parsed.href : null;
  } catch {
    return null;
  }
};
var xmlEscape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
var initialsOf = (name) => {
  const words = name.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0)
    return "?";
  if (words.length === 1)
    return (words[0] ?? "?").slice(0, 2).toUpperCase();
  return `${(words[0] ?? "").slice(0, 1)}${(words[1] ?? "").slice(0, 1)}`.toUpperCase() || "?";
};
var initialsAvatarDataUrl = (name) => {
  const clean = name.trim();
  const initials = initialsOf(clean);
  const colors = ["#2563eb", "#7c3aed", "#0891b2", "#059669", "#d97706", "#dc2626", "#4f46e5", "#0d9488"];
  let hash = 0;
  for (let index = 0;index < clean.length; index += 1)
    hash = hash * 31 + clean.charCodeAt(index) >>> 0;
  const color = colors[hash % colors.length] ?? colors[0];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><text x="32" y="41" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="26" font-weight="600" fill="#fff">${xmlEscape(initials)}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
};

// service/jira/fields.ts
var EMPTY_SITE_FIELDS = { sprint: null, storyPoints: null, epicLink: null, epicName: null };
var fieldDefs = (payload) => {
  if (!Array.isArray(payload))
    return [];
  const result = [];
  for (const raw of payload) {
    if (!isRecord2(raw) || typeof raw.id !== "string" || raw.id.trim() === "")
      continue;
    const schema = isRecord2(raw.schema) ? raw.schema : {};
    result.push({
      id: raw.id,
      name: typeof raw.name === "string" ? raw.name.trim() : "",
      custom: typeof schema.custom === "string" ? schema.custom : "",
      type: typeof schema.type === "string" ? schema.type : "",
      customField: /^customfield_\d+$/.test(raw.id)
    });
  }
  return result;
};
var bySchema = (fields, prefix) => fields.find((field) => field.custom.startsWith(prefix))?.id ?? null;
var byExactName = (fields, names, preferNumeric = false) => {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const matches = fields.filter((field) => field.customField && wanted.has(field.name.toLowerCase()));
  if (preferNumeric) {
    const numeric = matches.find((field) => field.type === "number");
    if (numeric)
      return numeric.id;
  }
  return (matches.find((field) => !preferNumeric || field.type === "string") ?? matches[0])?.id ?? null;
};
var parseSiteFieldIds = (payload) => {
  const fields = fieldDefs(payload);
  const sprint = bySchema(fields, "com.pyxis.greenhopper.jira:gh-sprint") ?? bySchema(fields, "com.pyxis.greenhopper.jira:jsw-sprint") ?? byExactName(fields, ["Sprint"]);
  const storyPoints = bySchema(fields, "com.pyxis.greenhopper.jira:jsw-story-points") ?? bySchema(fields, "com.pyxis.greenhopper.jira:gh-estimate") ?? bySchema(fields, "com.pyxis.greenhopper.jira:gh-story-points") ?? byExactName(fields, ["Story Points", "Story points", "Story-Points", "Story Point Estimate"], true);
  const epicLink = bySchema(fields, "com.pyxis.greenhopper.jira:gh-epic-link") ?? byExactName(fields, ["Epic Link"]);
  const epicName = bySchema(fields, "com.pyxis.greenhopper.jira:gh-epic-label") ?? byExactName(fields, ["Epic Name"]);
  return { sprint, storyPoints, epicLink, epicName };
};
var rowFieldsFor = (ids) => [
  "duedate",
  "components",
  "fixVersions",
  ...ids.epicName ? [ids.epicName] : [],
  ...ids.sprint ? [ids.sprint] : [],
  ...ids.storyPoints ? [ids.storyPoints] : []
];
var valueText = (value) => {
  if (typeof value === "string")
    return textOf(value.trim());
  if (typeof value === "number" && Number.isFinite(value))
    return String(value);
  return null;
};
var namesOf = (value) => {
  if (Array.isArray(value)) {
    const names = value.flatMap((entry) => {
      if (typeof entry === "string") {
        const text = textOf(entry.trim());
        return text === null ? [] : [text];
      }
      if (isRecord2(entry)) {
        const name = valueText(entry.name);
        return name === null ? [] : [name];
      }
      return [];
    });
    return names.length > 0 ? names.join(", ") : null;
  }
  if (isRecord2(value))
    return valueText(value.name);
  return valueText(value);
};
var personName = (value) => {
  if (!isRecord2(value))
    return valueText(value);
  return valueText(value.displayName) ?? valueText(value.emailAddress) ?? valueText(value.name);
};
var dateText = (value) => {
  const raw = valueText(value);
  if (raw === null)
    return null;
  const at = Date.parse(raw);
  if (Number.isNaN(at))
    return raw;
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
};
var itemRowsOf = (issueFields, ids) => {
  const rows = [];
  const push = (id, label, value) => {
    const text = value === null ? null : value.trim();
    if (text === null || text === "")
      return;
    rows.push({ id, label, value: truncate(text, 1024) });
  };
  const issueType = isRecord2(issueFields.issuetype) ? valueText(issueFields.issuetype.name) : null;
  push("issue-type", "Type", issueType);
  if (ids.epicName)
    push("epic-name", "Epic name", valueText(issueFields[ids.epicName]));
  if (ids.sprint)
    push("sprint", "Sprint", namesOf(issueFields[ids.sprint]));
  if (ids.storyPoints)
    push("story-points", "Story points", valueText(issueFields[ids.storyPoints]));
  push("due-date", "Due date", valueText(issueFields.duedate));
  push("components", "Components", namesOf(issueFields.components));
  push("fix-version", "Fix version", namesOf(issueFields.fixVersions));
  push("reporter", "Reporter", personName(issueFields.reporter));
  push("created", "Created", dateText(issueFields.created));
  return rows;
};
var CUSTOM_FIELD = /^customfield_\d+$/;
var isCustomFieldId = (value) => CUSTOM_FIELD.test(value);
var jiraFieldNames = (payload) => {
  const names = new Map;
  for (const field of fieldDefs(payload)) {
    if (field.name === "" || field.name === field.id)
      continue;
    names.set(field.id, field.name);
  }
  return names;
};
var jiraFieldSearchName = (payload, id) => {
  if (!isRecord2(payload) || !Array.isArray(payload.values))
    return null;
  for (const value of payload.values) {
    if (!isRecord2(value) || value.id !== id)
      continue;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (name !== "" && name !== id)
      return name;
  }
  return null;
};
var explainFieldErrors = (message, ids, names) => {
  let explained = message;
  for (const id of ids) {
    if (!isCustomFieldId(id))
      continue;
    const name = names.get(id);
    if (!name || name === id)
      continue;
    explained = explained.split(`${id}: `).join(`${name} (${id}): `);
  }
  return explained;
};

// service/jira/wiki.ts
var PLACEHOLDER = (index) => `\x00WIKI${index}\x00`;
var INLINE_PLACEHOLDER = (index) => `\x00WI${index}\x00`;
var resolveWikiTarget = (raw, options) => {
  const target = raw.trim();
  if (target === "")
    return target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("~"))
    return target;
  if (!options.baseUrl)
    return target;
  try {
    const base = new URL(options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`);
    return new URL(target, base).href;
  } catch {
    return target;
  }
};
var escapeMarkdownCell = (value) => value.replace(/\|/g, "\\|");
var parseMacroHeader = (raw) => {
  const trimmed = raw.trim().replace(/^\{/, "").replace(/\}$/, "");
  const colon = trimmed.indexOf(":");
  const name = (colon < 0 ? trimmed : trimmed.slice(0, colon)).trim().toLowerCase();
  const params = {};
  if (colon >= 0) {
    for (const part of trimmed.slice(colon + 1).split("|")) {
      const equal = part.indexOf("=");
      if (equal < 0) {
        const key = part.trim().toLowerCase();
        if (key !== "")
          params[key] = "";
      } else {
        params[part.slice(0, equal).trim().toLowerCase()] = part.slice(equal + 1).trim();
      }
    }
  }
  return { name, params };
};
var codeLanguageOf = (header) => {
  const { params } = parseMacroHeader(header);
  const bare = Object.keys(params).find((key) => key !== "title" && key !== "linenumbers" && key !== "collapse" && key !== "theme");
  if (bare && params[bare] === "")
    return bare.replace(/[^a-z0-9+#-]/gi, "");
  const title = params.title;
  if (title && /^[a-z0-9+#-]+$/i.test(title))
    return title;
  return "";
};
var inlineWikiToMarkdown = (input, options = {}) => {
  const inlineCode = [];
  const stashInline = (text) => INLINE_PLACEHOLDER(inlineCode.push(text) - 1);
  const hardBreak = input.endsWith("\\\\");
  let text = hardBreak ? input.slice(0, -2) : input;
  text = text.replace(/\{\{([^{}]+)\}\}/g, (_match, code) => {
    const safe = code.replace(/`/g, "\\`");
    return stashInline(`\`${safe}\``);
  });
  text = text.replace(/\{color:[^}]*\}([\s\S]*?)\{color\}/gi, "$1");
  text = text.replace(/\{status:([^}]*)\}/gi, (_match, status) => stashInline(`**${status.trim()}**`));
  text = text.replace(/\{anchor:[^}]*\}|\{toc(?::[^}]*)?\}/gi, "");
  text = text.replace(/\?\?([^?\n]+)\?\?/g, (_match, content) => {
    const core = content.trim();
    return core === "" ? content : stashInline(`*${core}*`);
  });
  text = text.replace(/\^([^^\n]+)\^/g, (_match, content) => `<sup>${content.trim()}</sup>`);
  text = text.replace(/(^|[^\w~])~([^~\n]+)~(?=[^\w~]|$)/g, (_match, before, content) => `${before}<sub>${content.trim()}</sub>`);
  const base = options.baseUrl?.replace(/\/+$/, "") ?? "";
  text = text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, (_match, label, target) => {
    const url = resolveWikiTarget(target, options);
    return stashInline(`[${label.trim()}](${url})`);
  });
  text = text.replace(/\[\^([^\]]+)\]/g, (_match, rawName) => {
    const name = rawName.trim();
    const url = options.attachments?.get(name) ?? resolveWikiTarget(name, options);
    return stashInline(`[${name}](${url})`);
  });
  text = text.replace(/\[~([^\]]+)\]/g, (_match, rawUser) => {
    const user = rawUser.trim();
    if (base === "")
      return `@${user}`;
    return stashInline(`[@${user}](${base}/secure/ViewProfile.jspa?name=${encodeURIComponent(user)})`);
  });
  text = text.replace(/\[([^\]]+)\]/g, (_match, body) => {
    const value = body.trim();
    if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(value)) {
      if (base === "")
        return value;
      return stashInline(`[${value}](${base}/browse/${encodeURIComponent(value.toUpperCase())})`);
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith("/")) {
      const url = resolveWikiTarget(value, options);
      return stashInline(`[${value}](${url})`);
    }
    return value;
  });
  text = text.replace(/!([^!\s]+)!/g, (_match, rawTarget) => {
    const target = rawTarget.split("|")[0]?.trim() ?? "";
    if (target === "")
      return _match;
    const attachmentUrl = options.attachments?.get(target);
    const url = attachmentUrl ?? resolveWikiTarget(target, options);
    const label = attachmentUrl ? target : "image";
    return stashInline(`[${label}](${url})`);
  });
  const trimInline = (content) => content.trim();
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, (_match, before, content) => {
    const core = trimInline(content);
    return core === "" ? `${before}${content}` : `${before}**${core}**`;
  });
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, (_match, before, content) => {
    const core = trimInline(content);
    return core === "" ? `${before}${content}` : `${before}*${core}*`;
  });
  text = text.replace(/(^|\s)-([^\s-][^-\n]*?)-(?=\s|[.,;:!?]|$)/g, (_match, before, content) => {
    const core = trimInline(content);
    return core === "" ? `${before}${content}` : `${before}~~${core}~~`;
  });
  text = text.replace(/(^|\s)\+([^\s+][^+\n]*?)\+(?=\s|[.,;:!?]|$)/g, (_match, before, content) => {
    const core = trimInline(content);
    return core === "" ? `${before}${content}` : `${before}<u>${core}</u>`;
  });
  text = text.replace(/\u0000WI(\d+)\u0000/g, (_match, index) => inlineCode[Number(index)] ?? "");
  return hardBreak ? `${text}  ` : text;
};
var splitTableCells = (line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|"))
    return null;
  const header = trimmed.startsWith("||");
  const separator = header ? "||" : "|";
  let body = trimmed;
  if (body.startsWith(separator))
    body = body.slice(separator.length);
  if (body.endsWith(separator))
    body = body.slice(0, -separator.length);
  return body.split(separator).map((cell) => cell.trim());
};
var convertTable = (lines, options) => {
  const rows = lines.map(splitTableCells).filter((cells) => cells !== null);
  if (rows.length === 0)
    return lines.join(`
`);
  const width = Math.max(...rows.map((row) => row.length));
  const normalized = rows.map((row) => [...row, ...Array(width - row.length).fill("")]);
  const firstIsHeader = lines[0]?.trim().startsWith("||") ?? false;
  const header = firstIsHeader ? normalized[0] ?? [] : Array(width).fill("");
  const data = firstIsHeader ? normalized.slice(1) : normalized;
  const format = (row) => `| ${row.map((cell) => escapeMarkdownCell(inlineWikiToMarkdown(cell, options))).join(" | ")} |`;
  return [format(header), `| ${Array(width).fill("---").join(" | ")} |`, ...data.map(format)].join(`
`);
};
var collectMacro = (lines, start, name) => {
  const opening = lines[start] ?? "";
  if (!new RegExp(`^\\{${name}(?::[^}]*)?\\}$`, "i").test(opening.trim()))
    return null;
  const content = [];
  for (let index = start + 1;index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (new RegExp(`^\\{${name}\\}$`, "i").test(line.trim())) {
      return { content, header: opening.trim(), next: index + 1 };
    }
    content.push(line);
  }
  return { content, header: opening.trim(), next: lines.length };
};
var wikiBlocksToMarkdown = (lines, blocks, depth, options) => {
  const out = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const blockMatch = /^\u0000WIKI(\d+)\u0000$/.exec(line.trim());
    if (blockMatch) {
      out.push(blocks[Number(blockMatch[1])] ?? "");
      index += 1;
      continue;
    }
    const quote = collectMacro(lines, index, "quote");
    if (quote) {
      const inner = depth < 4 ? wikiToMarkdownDepth(quote.content.join(`
`), blocks, depth + 1, options) : quote.content.join(`
`);
      out.push(...inner.split(`
`).map((value) => value === "" ? ">" : `> ${value}`));
      index = quote.next;
      continue;
    }
    let macroHandled = false;
    for (const macro of ["panel", "expand"]) {
      const found = collectMacro(lines, index, macro);
      if (!found)
        continue;
      const { params } = parseMacroHeader(found.header);
      const title = params.title ?? params.name ?? "";
      if (title !== "")
        out.push(`**${inlineWikiToMarkdown(title, options)}**`);
      if (depth < 4)
        out.push(...wikiToMarkdownDepth(found.content.join(`
`), blocks, depth + 1, options).split(`
`));
      else
        out.push(...found.content);
      index = found.next;
      macroHandled = true;
      break;
    }
    if (macroHandled)
      continue;
    const quoteLine = /^bq\.\s?(.*)$/.exec(line);
    if (quoteLine) {
      out.push(`> ${inlineWikiToMarkdown(quoteLine[1] ?? "", options)}`);
      index += 1;
      continue;
    }
    const heading = /^h([1-6])\.\s+(.*)$/.exec(line);
    if (heading) {
      const level = Number(heading[1]);
      out.push(`${"#".repeat(level)} ${inlineWikiToMarkdown(heading[2] ?? "", options)}`);
      index += 1;
      continue;
    }
    if (line.trim().startsWith("|")) {
      const tableLines = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) {
        tableLines.push(lines[index] ?? "");
        index += 1;
      }
      out.push(convertTable(tableLines, options));
      continue;
    }
    const list = /^([*#]+)\s+(.*)$/.exec(line);
    if (list) {
      const content = (list[2] ?? "").trim();
      index += 1;
      if (content === "")
        continue;
      const marker = list[1] ?? "*";
      const level = Math.max(0, marker.length - 1);
      const ordered = marker.endsWith("#");
      out.push(`${"  ".repeat(level)}${ordered ? "1." : "-"} ${inlineWikiToMarkdown(content, options)}`);
      continue;
    }
    if (/^-{4,}$/.test(line.trim())) {
      out.push("---");
      index += 1;
      continue;
    }
    out.push(inlineWikiToMarkdown(line, options));
    index += 1;
  }
  return out;
};
var wikiToMarkdownDepth = (input, blocks, depth, options) => {
  const normalized = input.replace(/\r\n?/g, `
`).replace(/\t/g, "    ");
  const lines = normalized.split(`
`);
  return wikiBlocksToMarkdown(lines, blocks, depth, options).join(`
`);
};
var wikiToMarkdown = (input, options = {}) => {
  if (input.trim() === "")
    return "";
  const normalized = input.replace(/\r\n?/g, `
`).replace(/\t/g, "    ");
  const blocks = [];
  let text = normalized;
  const stashBlock = (value) => {
    blocks.push(value);
    return PLACEHOLDER(blocks.length - 1);
  };
  text = text.replace(/\{code([^}]*)\}([\s\S]*?)\{code\}/gi, (_match, header, content) => {
    const rawHeader = header.startsWith(":") ? `code${header}` : `code${header}`;
    const language = codeLanguageOf(rawHeader);
    const body = content.replace(/^\n+|\n+$/g, "");
    return `
${stashBlock(`\`\`\`${language}
${body}
\`\`\``)}
`;
  });
  text = text.replace(/\{noformat\}([\s\S]*?)\{noformat\}/gi, (_match, content) => {
    const body = content.replace(/^\n+|\n+$/g, "");
    return `
${stashBlock(`\`\`\`
${body}
\`\`\``)}
`;
  });
  return wikiToMarkdownDepth(text, blocks, 0, options).replace(/\n{3,}/g, `

`).trim();
};
var inlineMarkdownToWiki = (input) => {
  const inlineCode = [];
  const stashInline = (text) => INLINE_PLACEHOLDER(inlineCode.push(text) - 1);
  let text = input.replace(/`([^`\n]+)`/g, (_match, code) => stashInline(`{{${code}}}`));
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_match, _alt, url) => `!${url}!`);
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label, url) => {
    const clean = label.trim();
    return clean === url || clean === "" ? `[${url}]` : `[${clean}|${url}]`;
  });
  text = text.replace(/<((?:https?:\/\/)[^>]+)>/g, (_match, url) => `[${url}]`);
  text = text.replace(/~~([^~\n]+)~~/g, (_match, content) => `-${content}-`);
  text = text.replace(/<u>([^<\n]+)<\/u>/g, (_match, content) => `+${content}+`);
  text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, (_match, content) => stashInline(`*_${content}_*`));
  text = text.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, (_match, before, content) => `${before}_${content}_`);
  text = text.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, (_match, before, content) => `${before}_${content}_`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, (_match, content) => `*${content}*`);
  text = text.replace(/__([^_\n]+)__/g, (_match, content) => `*${content}*`);
  text = text.replace(/\u0000WI(\d+)\u0000/g, (_match, index) => inlineCode[Number(index)] ?? "");
  return text;
};
var splitMarkdownTableRow = (line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|"))
    return null;
  return trimmed.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
};
var isTableSeparator = (line) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
var markdownLinesToWiki = (lines, blocks) => {
  const out = [];
  let index = 0;
  let inQuote = false;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const blockMatch = /^\u0000WIKI(\d+)\u0000$/.exec(line.trim());
    if (blockMatch) {
      if (inQuote) {
        out.push("{quote}");
        inQuote = false;
      }
      out.push(blocks[Number(blockMatch[1])] ?? "");
      index += 1;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      if (!inQuote) {
        out.push("{quote}");
        inQuote = true;
      }
      out.push(inlineMarkdownToWiki(quote[1] ?? ""));
      index += 1;
      continue;
    }
    if (inQuote) {
      out.push("{quote}");
      inQuote = false;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      out.push(`h${level}. ${inlineMarkdownToWiki(heading[2] ?? "")}`);
      index += 1;
      continue;
    }
    if (line.trim().startsWith("|") && (isTableSeparator(line) || lines[index + 1] && isTableSeparator(lines[index + 1] ?? ""))) {
      const tableLines = [];
      while (index < lines.length && (lines[index] ?? "").trim().startsWith("|")) {
        tableLines.push(lines[index] ?? "");
        index += 1;
      }
      let headerEmitted = false;
      for (const tableLine of tableLines) {
        if (isTableSeparator(tableLine))
          continue;
        const cells = splitMarkdownTableRow(tableLine);
        if (!cells)
          continue;
        const marker = headerEmitted ? "|" : "||";
        const rendered = cells.map((cell) => inlineMarkdownToWiki(cell)).join(marker);
        out.push(`${marker}${rendered}${marker}`);
        headerEmitted = true;
      }
      continue;
    }
    if (isTableSeparator(line)) {
      index += 1;
      continue;
    }
    const unordered = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (unordered) {
      const indent = Math.floor((unordered[1] ?? "").replace(/\t/g, "  ").length / 2);
      out.push(`${"*".repeat(Math.min(6, indent + 1))} ${inlineMarkdownToWiki(unordered[2] ?? "")}`);
      index += 1;
      continue;
    }
    const ordered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      const indent = Math.floor((ordered[1] ?? "").replace(/\t/g, "  ").length / 2);
      out.push(`${"#".repeat(Math.min(6, indent + 1))} ${inlineMarkdownToWiki(ordered[2] ?? "")}`);
      index += 1;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push("----");
      index += 1;
      continue;
    }
    out.push(inlineMarkdownToWiki(line));
    index += 1;
  }
  if (inQuote)
    out.push("{quote}");
  return out;
};
var markdownToWiki = (input) => {
  if (input.trim() === "")
    return "";
  const normalized = input.replace(/\r\n?/g, `
`).replace(/\t/g, "    ");
  const blocks = [];
  const stashBlock = (value) => {
    blocks.push(value);
    return PLACEHOLDER(blocks.length - 1);
  };
  let text = normalized.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_match, language, content) => {
    const lang = language.trim().replace(/[^a-z0-9+#-]/gi, "");
    const body = content.replace(/\n$/, "");
    const macro = lang === "" ? `{code}
${body}
{code}` : `{code:${lang}}
${body}
{code}`;
    return `
${stashBlock(macro)}
`;
  });
  text = text.replace(/(^|\n)((?:    .*\n?)+)/g, (match, _before, block) => {
    const lines = block.split(`
`).filter((line) => line.startsWith("    ")).map((line) => line.slice(4));
    if (lines.length === 0)
      return match;
    return `
${stashBlock(`{noformat}
${lines.join(`
`)}
{noformat}`)}
`;
  });
  return markdownLinesToWiki(text.split(`
`), blocks).join(`
`).replace(/\n{3,}/g, `

`).trim();
};

// service/provider/mappers.ts
var ISSUE_FIELDS = "summary,status,priority,labels,assignee,reporter,project,updated,created,description,parent,subtasks,issuetype,attachment";
var LIST_FIELDS = "summary,status,priority,labels,assignee,reporter,issuetype,project,created,updated";
var PAGE_SIZE = 50;
var COMMENT_MAX = 100;
var PRIORITY_CACHE_TTL_MS = 5 * 60 * 1000;
var RESPONSE_SAFE_BYTES = TRACKER_PROVIDER_RESPONSE_MAX - 150000;
var serializedBytes = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
var clipToBytes = (value, maxBytes) => {
  if (Buffer.byteLength(value, "utf8") <= maxBytes)
    return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(value.slice(0, middle), "utf8") <= maxBytes)
      low = middle;
    else
      high = middle - 1;
  }
  return value.slice(0, low);
};
var fitItemBase = (item) => {
  if (serializedBytes(item) <= RESPONSE_SAFE_BYTES)
    return;
  if (item.children) {
    while (item.children.length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      const nextLength = Math.max(0, Math.floor(item.children.length / 2));
      item.children = item.children.slice(0, nextLength === item.children.length ? nextLength - 1 : nextLength);
      item.childrenMore = true;
    }
    if (item.children.length === 0) {
      delete item.children;
      delete item.progress;
    } else {
      item.progress = {
        total: item.children.length,
        done: item.children.filter((child) => child.state?.category === "done").length,
        more: true
      };
    }
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES && item.description) {
    const original = item.description;
    let length = Math.floor(original.length / 2);
    while (length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES) {
      item.description = `${original.slice(0, length)}… (truncated)`;
      length = Math.floor(length / 2);
    }
    if (serializedBytes(item) > RESPONSE_SAFE_BYTES)
      item.description = null;
  }
  if (serializedBytes(item) > RESPONSE_SAFE_BYTES) {
    delete item.parent;
    delete item.fields;
    delete item.labels;
  }
};
var itemUrl = (instance, key) => `${instance.replace(/\/+$/, "")}/browse/${encodeURIComponent(key)}`;
var absoluteJiraUrl = (instance, raw) => {
  if (raw === null)
    return null;
  try {
    const base = instance.trim() === "" ? null : new URL(instance.endsWith("/") ? instance : `${instance}/`);
    const url = base ? new URL(raw, base) : new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return null;
    return url.href.length <= 2048 ? url.href : null;
  } catch {
    return null;
  }
};
var avatarUrlOf = (instance, person) => {
  const avatars = isRecord2(person.avatarUrls) ? person.avatarUrls : {};
  const raw = textOf(avatars["48x48"]) ?? textOf(avatars["32x32"]) ?? textOf(avatars["24x24"]) ?? textOf(avatars["16x16"]);
  return absoluteJiraUrl(instance, raw);
};
var personOf = (person) => {
  if (!isRecord2(person))
    return null;
  const name = textOf(person.displayName) ?? textOf(person.emailAddress) ?? jiraTextOf(person.name);
  return {
    name: name === null ? null : truncate(name, 256),
    avatarUrl: name === null ? null : initialsAvatarDataUrl(name)
  };
};
var stateOf = (status) => {
  if (!isRecord2(status))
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
  if (!isRecord2(project))
    return null;
  const key = textOf(project.key);
  const id = key ?? textOf(project.id) ?? (typeof project.id === "number" ? String(project.id) : null);
  const name = textOf(project.name)?.trim() ?? null;
  if (!id || !name)
    return null;
  return { id, key, name: truncate(name, 256), kind: "project" };
};
var epicLinkOf = (value) => {
  const direct = textOf(value);
  if (direct)
    return normalizeIssueKey(direct);
  if (isRecord2(value)) {
    const key = textOf(value.key);
    if (key)
      return normalizeIssueKey(key);
  }
  return null;
};
var isEpicIssue = (fields, ids) => {
  const type = isRecord2(fields.issuetype) ? textOf(fields.issuetype.name)?.trim().toLowerCase() : null;
  if (type === "epic" || type === "epik")
    return true;
  return ids.epicName !== null && textOf(fields[ids.epicName]) !== null;
};
var attachmentsOf = (instance, value) => {
  const map = new Map;
  if (!Array.isArray(value))
    return map;
  for (const raw of value) {
    if (!isRecord2(raw))
      continue;
    const filename = textOf(raw.filename)?.trim();
    const content = textOf(raw.content);
    if (!filename || !content)
      continue;
    const url = absoluteJiraUrl(instance, content);
    if (url)
      map.set(filename, url);
  }
  return map;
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
var summaryOf = (instance, issue, includeParent = false, siteFields = EMPTY_SITE_FIELDS) => {
  if (!isRecord2(issue))
    return null;
  const key = textOf(issue.key) ?? (typeof issue.id === "number" || typeof issue.id === "string" ? String(issue.id) : null);
  if (!key)
    return null;
  const fields = isRecord2(issue.fields) ? issue.fields : {};
  const labels = labelsOf(fields.labels);
  const parent = includeParent && isRecord2(fields.parent) ? summaryOf(instance, fields.parent, false, siteFields) : null;
  const summary = {
    id: truncate(key, 1024),
    identifier: truncate(key, 128),
    title: truncate(textOf(fields.summary) ?? "(no summary)", 4096),
    url: itemUrl(instance, key),
    state: stateOf(isRecord2(fields.status) ? fields.status : undefined),
    priority: isRecord2(fields.priority) ? mapPriorityName(fields.priority.name) : "none",
    assignee: personOf(isRecord2(fields.assignee) ? fields.assignee : null),
    container: containerOf(isRecord2(fields.project) ? fields.project : null)
  };
  if (labels.length > 0)
    summary.labels = labels;
  const rows = itemRowsOf(fields, siteFields);
  if (rows.length > 0)
    summary.fields = rows;
  const updatedAt = textOf(fields.updated);
  if (updatedAt)
    summary.updatedAt = updatedAt;
  if (parent)
    summary.parent = parent;
  return summary;
};
var commentOf = (comment, wikiOptions = {}) => {
  if (!isRecord2(comment))
    return null;
  const id = comment.id === undefined || comment.id === null ? null : String(comment.id);
  if (!id)
    return null;
  const rawBody = textOf(comment.body) ?? "";
  const body = wikiToMarkdown(rawBody, wikiOptions);
  return {
    id: truncate(id, 1024),
    body: truncate(body, 65536),
    createdAt: textOf(comment.created),
    author: personOf(isRecord2(comment.author) ? comment.author : null)
  };
};
var priorityNamesOf = (payload) => {
  const values = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : [];
  return values.flatMap((value) => isRecord2(value) && typeof value.name === "string" && value.name.trim() !== "" ? [value.name] : []);
};
var projectsOf = (payload) => {
  const values = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : null;
  if (!values)
    throw new CallError("Jira answered an invalid project list.", 502, { code: "JIRA_MALFORMED" });
  return values.filter(isRecord2);
};
var issueListOf = (payload) => {
  if (!isRecord2(payload) || !Array.isArray(payload.issues)) {
    throw new CallError("Jira answered an invalid search result.", 502, { code: "JIRA_MALFORMED" });
  }
  return payload.issues.filter(isRecord2);
};

// service/provider/auth.ts
var createAuthHandlers = (ctx) => {
  const { client, avatarFetch, hasBrowseableProject } = ctx;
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
      if (!isRecord2(info))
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
      if (isRecord2(info) && typeof info.deploymentType === "string" && info.deploymentType.toLowerCase() === "cloud") {
        throw new CallError("Only Jira Data Center and Server are supported; this is a Jira Cloud site.", 400, { code: "UNSUPPORTED_SITE" });
      }
      const me = await client.request(call, "GET", "/rest/api/2/myself");
      if (!isRecord2(me))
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
      const sourceUrl = avatarUrlOf(call.instance, me);
      let avatarUrl = null;
      if (sourceUrl) {
        const fetched = await avatarFetch(sourceUrl, call.instance);
        if (fetched) {
          avatarUrl = avatarDataUrl(fetched);
          if (avatarUrl === null) {
            const smaller = smallAvatarUrl(sourceUrl);
            if (smaller) {
              const small = await avatarFetch(smaller, call.instance);
              if (small)
                avatarUrl = avatarDataUrl(small);
            }
          }
        }
      }
      account.avatarUrl = avatarUrl ?? initialsAvatarDataUrl(name ?? login ?? id);
      return { account };
    },
    "auth.status": async () => ({ account: null })
  };
};

// service/jira/agile.ts
var AGILE_PAGE_MAX = 50;
var CACHE_TTL_MS = 5 * 60 * 1000;
var seg = encodeURIComponent;
var isRecord3 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var boardOf = (value) => {
  if (!isRecord3(value))
    return null;
  const rawId = typeof value.id === "number" ? String(value.id) : textOf(value.id);
  const id = rawId === null ? null : rawId.trim();
  const name = textOf(value.name)?.trim() ?? null;
  if (!id || !name)
    return null;
  const location = isRecord3(value.location) ? value.location : null;
  return {
    id,
    name,
    type: textOf(value.type)?.trim() ?? "",
    projectKey: location ? textOf(location.projectKey)?.trim() ?? null : null,
    projectName: location ? textOf(location.projectName)?.trim() ?? null : null
  };
};
var isSprintless = (board) => board.type === "simple" || board.type === "kanban";
var soft = (error, statuses) => error instanceof CallError && statuses.includes(error.status);
var isBoardContainer = (id) => /^board-\d+$/.test(id);
var isSprintContainer = (id) => /^sprint-\d+$/.test(id);
var boardContainerOf = (boardId) => `board-${boardId}`;
var sprintContainerOf = (sprintId) => `sprint-${sprintId}`;
var boardIdOf = (containerId) => containerId.slice("board-".length);
var sprintIdOf = (containerId) => containerId.slice("sprint-".length);
var createJiraAgile = (client) => {
  const boardFilterCache = new Map;
  const boardProjectCache = new Map;
  const siteBoards = async (call, budget) => {
    const boards = [];
    let startAt = 0;
    while (boards.length < budget) {
      let answer;
      try {
        answer = await client.request(call, "GET", "/rest/agile/1.0/board", {
          query: { startAt: String(startAt), maxResults: String(AGILE_PAGE_MAX) }
        });
      } catch (error) {
        if (soft(error, [400, 401, 403, 404]))
          return boards;
        throw error;
      }
      if (!isRecord3(answer))
        throw new CallError("Jira answered an invalid board list.", 502, { code: "JIRA_MALFORMED" });
      const values = Array.isArray(answer.values) ? answer.values : [];
      for (const value of values) {
        const board = boardOf(value);
        if (board)
          boards.push(board);
        if (boards.length >= budget)
          break;
      }
      if (values.length === 0 || answer.isLast === true || values.length < AGILE_PAGE_MAX)
        break;
      startAt += values.length;
    }
    return boards;
  };
  const boardSprints = async (call, board) => {
    if (isSprintless(board))
      return [];
    let answer;
    try {
      answer = await client.request(call, "GET", `/rest/agile/1.0/board/${seg(board.id)}/sprint`, {
        query: { state: "active", maxResults: String(AGILE_PAGE_MAX) }
      });
    } catch (error) {
      if (soft(error, [400, 403, 404]))
        return [];
      throw error;
    }
    if (!isRecord3(answer))
      return [];
    const values = Array.isArray(answer.values) ? answer.values : [];
    const sprints = [];
    for (const value of values.slice(0, AGILE_PAGE_MAX)) {
      if (!isRecord3(value))
        continue;
      const rawId = typeof value.id === "number" ? String(value.id) : textOf(value.id);
      const id = rawId === null ? null : rawId.trim();
      const name = textOf(value.name)?.trim() ?? null;
      if (!id || !name)
        continue;
      sprints.push({ id, name });
    }
    return sprints;
  };
  const boardFilterId = async (call, boardId) => {
    const cacheKey = `${call.instance}\x00${boardId}`;
    const cached = boardFilterCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return cached.id;
    let id = null;
    try {
      const config = await client.request(call, "GET", `/rest/agile/1.0/board/${seg(boardId)}/configuration`);
      if (isRecord3(config) && isRecord3(config.filter)) {
        const raw = typeof config.filter.id === "number" ? String(config.filter.id) : textOf(config.filter.id);
        id = raw === null ? null : raw.trim() || null;
      }
    } catch {
      id = null;
    }
    boardFilterCache.set(cacheKey, { id, expiresAt: Date.now() + CACHE_TTL_MS });
    return id;
  };
  const boardProjectKey = async (call, boardId) => {
    const cacheKey = `${call.instance}\x00${boardId}`;
    const cached = boardProjectCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return cached.key;
    let key = null;
    try {
      const answer = await client.request(call, "GET", `/rest/agile/1.0/board/${seg(boardId)}`);
      const board = boardOf(answer);
      key = board?.projectKey ?? null;
    } catch {
      key = null;
    }
    boardProjectCache.set(cacheKey, { key, expiresAt: Date.now() + CACHE_TTL_MS });
    return key;
  };
  const sprintBoardId = async (call, sprintId) => {
    try {
      const sprint = await client.request(call, "GET", `/rest/agile/1.0/sprint/${seg(sprintId)}`);
      if (!isRecord3(sprint))
        return null;
      const raw = typeof sprint.originBoardId === "number" ? String(sprint.originBoardId) : textOf(sprint.originBoardId);
      const id = raw === null ? null : raw.trim();
      return id && id !== "" ? id : null;
    } catch {
      return null;
    }
  };
  return { siteBoards, boardSprints, boardFilterId, boardProjectKey, sprintBoardId };
};

// service/provider/context.ts
var seg2 = encodeURIComponent;
var createProviderContext = (client, avatarFetch, readSettings) => {
  const priorityCache = new Map;
  const issueProjectCache = new Map;
  const fieldCache = new Map;
  const fieldSearchCache = new Map;
  const agile = createJiraAgile(client);
  const pinnedProjects = async () => {
    if (!readSettings)
      return [];
    try {
      const settings = await readSettings();
      return parseProjectKeyList(settings["pinned-projects"]);
    } catch {
      return [];
    }
  };
  const loadAgileContainers = async (call, budget) => {
    if (budget <= 0)
      return [];
    const boards = await agile.siteBoards(call, budget);
    const containers = [];
    for (const board of boards) {
      if (containers.length >= budget)
        break;
      const parent = board.projectKey !== null && board.projectName !== null ? { id: truncate(board.projectKey, 1024), key: board.projectKey, name: truncate(board.projectName, 256) } : null;
      containers.push({
        id: boardContainerOf(board.id),
        key: null,
        name: truncate(board.name, 256),
        kind: "board",
        ...parent ? { parent } : {}
      });
    }
    const withSprints = boards.filter((board) => board.type !== "simple" && board.type !== "kanban");
    for (let start = 0;start < withSprints.length && containers.length < budget; start += 5) {
      const batch = withSprints.slice(start, start + 5);
      const sprintsPerBoard = await Promise.all(batch.map((board) => agile.boardSprints(call, board)));
      for (let index = 0;index < batch.length && containers.length < budget; index += 1) {
        const board = batch[index];
        if (!board)
          continue;
        for (const sprint of sprintsPerBoard[index] ?? []) {
          if (containers.length >= budget)
            break;
          containers.push({
            id: sprintContainerOf(sprint.id),
            key: null,
            name: truncate(sprint.name, 256),
            kind: "sprint",
            parent: { id: boardContainerOf(board.id), key: null, name: truncate(board.name, 256) }
          });
        }
      }
    }
    return containers;
  };
  const containerProjectKey = async (call, containerId) => {
    if (isSprintContainer(containerId)) {
      const boardId = await agile.sprintBoardId(call, sprintIdOf(containerId));
      return boardId === null ? null : await agile.boardProjectKey(call, boardId);
    }
    if (isBoardContainer(containerId))
      return agile.boardProjectKey(call, boardIdOf(containerId));
    return normalizeProjectKey(containerId);
  };
  const priorityNames = async (call) => {
    const cached = priorityCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now())
      return cached.names;
    const names = priorityNamesOf(await client.request(call, "GET", "/rest/api/2/priority"));
    priorityCache.set(call.instance, { names, expiresAt: Date.now() + PRIORITY_CACHE_TTL_MS });
    return names;
  };
  const fieldCatalog = async (call) => {
    const cached = fieldCache.get(call.instance);
    if (cached && cached.expiresAt > Date.now())
      return { ids: cached.ids, names: cached.names };
    let ids = EMPTY_SITE_FIELDS;
    let names = new Map;
    let read = false;
    try {
      const payload = await client.request(call, "GET", "/rest/api/2/field");
      ids = parseSiteFieldIds(payload);
      names = jiraFieldNames(payload);
      read = true;
    } catch {
      ids = EMPTY_SITE_FIELDS;
      names = new Map;
    }
    const found = ids.sprint !== null || ids.storyPoints !== null || ids.epicLink !== null;
    fieldCache.set(call.instance, {
      ids,
      names,
      expiresAt: Date.now() + (read && found ? PRIORITY_CACHE_TTL_MS : 60000)
    });
    return { ids, names };
  };
  const siteFields = async (call) => (await fieldCatalog(call)).ids;
  const searchedFieldNames = async (call, ids) => {
    const names = new Map;
    const wanted = [...new Set(ids)].filter(isCustomFieldId).slice(0, 10);
    for (const id of wanted) {
      const key = `${call.instance}\x00${id}`;
      const cached = fieldSearchCache.get(key);
      let name;
      if (cached && cached.expiresAt > Date.now()) {
        name = cached.name;
      } else {
        try {
          const payload = await client.request(call, "GET", "/rest/api/2/field/search", { query: { query: id } });
          name = jiraFieldSearchName(payload, id);
        } catch {
          name = null;
        }
        fieldSearchCache.set(key, { name, expiresAt: Date.now() + 60000 });
      }
      if (name)
        names.set(id, name);
    }
    return names;
  };
  const explainFailureFields = async (call, error) => {
    if (error.fields.length === 0)
      return error;
    const searched = await searchedFieldNames(call, error.fields);
    const catalog = await fieldCatalog(call);
    const names = new Map([...catalog.names, ...searched]);
    if (names.size === 0)
      return error;
    return new CallError(explainFieldErrors(error.message, error.fields, names), error.status, {
      code: error.code,
      fields: error.fields
    });
  };
  const listProjects = async (call) => {
    const collected = [];
    let startAt = 0;
    for (let page = 0;page < 100; page += 1) {
      const answer = await client.request(call, "GET", "/rest/api/2/project/search", {
        query: { startAt: String(startAt), maxResults: "100" }
      });
      if (!isRecord2(answer) || !Array.isArray(answer.values)) {
        throw new CallError("Jira answered an invalid project list.", 502, { code: "JIRA_MALFORMED" });
      }
      const values = answer.values.filter(isRecord2);
      collected.push(...values);
      const total = typeof answer.total === "number" && Number.isFinite(answer.total) && answer.total >= 0 ? answer.total : null;
      startAt += values.length;
      if (values.length === 0)
        break;
      if (total !== null ? startAt >= total : answer.isLast === true)
        break;
      if (total === null && answer.isLast === undefined && values.length < 100)
        break;
    }
    return collected;
  };
  const issueProjects = async (call, key, jql) => {
    const cacheKey = `${call.instance}\x00${key}`;
    const cached = issueProjectCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return cached.projects;
    try {
      const answer = await client.request(call, "GET", "/rest/api/2/search", {
        query: { jql, maxResults: "100", fields: "project" }
      });
      if (!isRecord2(answer) || !Array.isArray(answer.issues))
        return [];
      const projects = [];
      for (const issue of answer.issues.filter(isRecord2)) {
        const fields = isRecord2(issue.fields) ? issue.fields : {};
        if (isRecord2(fields.project))
          projects.push(fields.project);
      }
      issueProjectCache.set(cacheKey, { projects, expiresAt: Date.now() + 5 * 60 * 1000 });
      return projects;
    } catch {
      return [];
    }
  };
  const viewedProjects = (call) => issueProjects(call, "viewed", "lastViewed >= -180d ORDER BY lastViewed DESC");
  const activityProjects = (call) => issueProjects(call, "activity", "(assignee = currentUser() OR reporter = currentUser() OR creator = currentUser()) ORDER BY updated DESC");
  const recentProjects = async (call) => {
    try {
      const answer = await client.request(call, "GET", "/rest/api/2/project/recent");
      const values = Array.isArray(answer) ? answer : isRecord2(answer) && Array.isArray(answer.values) ? answer.values : [];
      return values.filter(isRecord2);
    } catch {
      return [];
    }
  };
  const projectOwnedBy = (project, call) => {
    const account = call.account;
    const lead = isRecord2(project.lead) ? project.lead : null;
    if (!account || !lead)
      return false;
    const ids = [account.id, account.login].filter((value) => typeof value === "string" && value.trim() !== "").map((value) => value.trim().toLowerCase());
    for (const value of [lead.key, lead.name, lead.accountId]) {
      if (typeof value === "string" && ids.includes(value.trim().toLowerCase()))
        return true;
    }
    return false;
  };
  const hasBrowseableProject = async (call) => {
    try {
      const page = await client.request(call, "GET", "/rest/api/2/project/search", { query: { maxResults: "1" } });
      const values = isRecord2(page) && Array.isArray(page.values) ? page.values : null;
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
    const ids = await siteFields(call);
    const extra = [
      ...rowFieldsFor(ids),
      ...ids.epicLink ? [ids.epicLink] : [],
      ...ids.epicName ? [ids.epicName] : []
    ];
    const uniqueExtra = [...new Set(extra)];
    const requestedFields = uniqueExtra.length > 0 ? `${ISSUE_FIELDS},${uniqueExtra.join(",")}` : ISSUE_FIELDS;
    const issue = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg2(key)}`, {
      query: { fields: requestedFields }
    }));
    if (!issue || !isRecord2(issue))
      return null;
    const summary = summaryOf(call.instance, issue, true, ids);
    if (!summary)
      return null;
    const fields = isRecord2(issue.fields) ? issue.fields : {};
    const attachments = attachmentsOf(call.instance, fields.attachment);
    const wikiOptions = { baseUrl: call.instance, attachments };
    const description = textOf(fields.description);
    const item = {
      ...summary,
      description: description === null ? null : truncate(wikiToMarkdown(description, wikiOptions), 65536)
    };
    const commentsPromise = withComments ? client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg2(key)}/comment`, {
      query: { maxResults: String(COMMENT_MAX), orderBy: "-created" }
    })).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error })) : null;
    if (!item.parent && ids.epicLink) {
      const epicKey = epicLinkOf(fields[ids.epicLink]);
      if (epicKey && epicKey !== key) {
        const epic = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg2(epicKey)}`, {
          query: { fields: requestedFields }
        }));
        if (epic && isRecord2(epic)) {
          const parent = summaryOf(call.instance, epic, false, ids);
          if (parent)
            item.parent = parent;
        }
      }
    }
    const children = [];
    const seen = new Set;
    const addChild = (candidate) => {
      const mapped = summaryOf(call.instance, candidate, false, ids);
      if (!mapped || seen.has(mapped.id) || mapped.id === summary.id)
        return;
      seen.add(mapped.id);
      children.push(mapped);
    };
    for (const child of Array.isArray(fields.subtasks) ? fields.subtasks.filter(isRecord2) : []) {
      addChild(child);
    }
    let moreChildren = false;
    if (isEpicIssue(fields, ids)) {
      const conditions = [];
      if (ids.epicLink) {
        const numeric = /^customfield_(\d+)$/.exec(ids.epicLink)?.[1];
        if (numeric)
          conditions.push(`cf[${numeric}] = "${escapeJqlString(key)}"`);
      }
      conditions.push(`parent = "${escapeJqlString(key)}"`);
      try {
        const answer = await client.request(call, "GET", "/rest/api/2/search", {
          query: {
            jql: `(${conditions.join(" OR ")}) ORDER BY updated DESC`,
            startAt: "0",
            maxResults: "100",
            fields: uniqueExtra.length > 0 ? `${LIST_FIELDS},${uniqueExtra.join(",")}` : LIST_FIELDS
          }
        });
        const found = issueListOf(answer);
        for (const child of found)
          addChild(child);
        const total = isRecord2(answer) && typeof answer.total === "number" && Number.isFinite(answer.total) ? answer.total : found.length;
        if (found.length >= 100 || total > found.length)
          moreChildren = true;
      } catch {}
    }
    const shown = children.slice(0, 100);
    if (shown.length > 0)
      item.children = shown;
    const truncated = moreChildren || children.length > shown.length;
    if (truncated)
      item.childrenMore = true;
    if (shown.length > 0) {
      item.progress = {
        total: shown.length,
        done: shown.filter((child) => child.state?.category === "done").length,
        more: truncated
      };
    }
    fitItemBase(item);
    if (commentsPromise) {
      const fetched = await commentsPromise;
      if (!fetched.ok)
        throw fetched.error;
      const answer = fetched.value;
      const rawComments = isRecord2(answer) && Array.isArray(answer.comments) ? answer.comments : [];
      const newestFirst = rawComments.filter(isRecord2).map((comment) => commentOf(comment, wikiOptions)).filter((comment) => comment !== null);
      let remaining = RESPONSE_SAFE_BYTES - serializedBytes(item) - 4096;
      const kept = [];
      for (const comment of newestFirst) {
        const size = serializedBytes(comment) + 2;
        if (size <= remaining) {
          kept.push(comment);
          remaining -= size;
          continue;
        }
        if (kept.length === 0 && remaining > 1024) {
          const suffix = "… (truncated)";
          const empty = serializedBytes({ ...comment, body: "" }) + 2;
          const maxBody = remaining - empty - 16;
          if (maxBody > 0) {
            const clipped = {
              ...comment,
              body: `${clipToBytes(comment.body, Math.max(0, maxBody - Buffer.byteLength(suffix, "utf8")))}${suffix}`
            };
            if (serializedBytes(clipped) + 2 <= remaining)
              kept.push(clipped);
          }
        }
        break;
      }
      if (kept.length > 0) {
        item.comments = kept.reverse();
        while (item.comments.length > 0 && serializedBytes(item) > RESPONSE_SAFE_BYTES)
          item.comments.shift();
        if (item.comments.length === 0)
          delete item.comments;
      }
    }
    return item;
  };
  return {
    client,
    agile,
    avatarFetch,
    readSettings,
    pinnedProjects,
    loadAgileContainers,
    containerProjectKey,
    priorityNames,
    fieldCatalog,
    siteFields,
    searchedFieldNames,
    explainFailureFields,
    listProjects,
    issueProjects,
    viewedProjects,
    activityProjects,
    recentProjects,
    projectOwnedBy,
    hasBrowseableProject,
    loadItem
  };
};

// service/provider/items.ts
var createItemHandlers = (ctx) => {
  const { client, agile, loadItem, siteFields, priorityNames, explainFailureFields } = ctx;
  const seg = encodeURIComponent;
  return {
    "items.list": async (call, input) => {
      const state = typeof input.state === "string" ? input.state : "open";
      const people = input.people === "me" || input.people === "created" ? input.people : "any";
      const priority = typeof input.priority === "string" ? input.priority : "all";
      let containerId = null;
      let boardFilter = null;
      let savedFilter = null;
      if (input.containerId !== null && input.containerId !== undefined) {
        const rawContainer = String(input.containerId).trim();
        if (/^filter-\d+$/.test(rawContainer)) {
          savedFilter = rawContainer.slice("filter-".length);
        } else if (isBoardContainer(rawContainer)) {
          const filterId = await agile.boardFilterId(call, boardIdOf(rawContainer));
          if (filterId === null) {
            throw new CallError("This Jira board has no filter this account can read. Choose one of its sprints, or its project, instead.", 400, { code: "INVALID" });
          }
          boardFilter = filterId;
        } else if (isSprintContainer(rawContainer)) {
          containerId = rawContainer;
        } else {
          containerId = normalizeProjectKey(rawContainer);
          if (!containerId)
            throw new CallError(`"${rawContainer}" is not a Jira project key, sprint, or board.`, 400, { code: "INVALID" });
        }
      }
      if (input.savedFilter !== undefined && input.savedFilter !== null) {
        const raw = typeof input.savedFilter === "string" ? input.savedFilter.trim() : "";
        if (!/^\d+$/.test(raw))
          throw new CallError("A saved filter id is a number.", 400, { code: "INVALID" });
        savedFilter = raw;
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
      const queryText = typeof input.query === "string" ? input.query : "";
      const rawJql = rawJqlFromQuery(queryText) !== null;
      const needsPriorities = !rawJql && (priority !== "all" && priority !== "none" || queryMentionsPriority(queryText));
      const names = needsPriorities ? await priorityNames(call) : [];
      const filters = {
        state,
        people,
        priority,
        containerId,
        ...savedFilter !== null ? { savedFilter } : {},
        ...boardFilter !== null ? { boardFilter } : {},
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
      const ids = await siteFields(call);
      const extra = rowFieldsFor(ids);
      const answer = await client.request(call, "GET", "/rest/api/2/search", {
        query: {
          jql,
          startAt: String(startAt),
          maxResults: String(Math.min(PAGE_SIZE, TRACKER_PROVIDER_LIST_MAX)),
          fields: extra.length > 0 ? `${LIST_FIELDS},${extra.join(",")}` : LIST_FIELDS
        }
      });
      const issues = issueListOf(answer);
      const mapped = issues.flatMap((issue) => {
        const summary = summaryOf(call.instance, issue, false, ids);
        return summary ? [summary] : [];
      });
      let items = mapped;
      let next = startAt + issues.length;
      while (items.length > 1 && serializedBytes(items) > RESPONSE_SAFE_BYTES) {
        items = items.slice(0, Math.floor(items.length / 2));
      }
      if (items.length < issues.length)
        next = startAt + items.length;
      const record = answer;
      const total = typeof record.total === "number" && Number.isFinite(record.total) && record.total >= 0 ? record.total : startAt + issues.length;
      const hasMore = items.length > 0 && next < total;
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
      if (!current || !isRecord2(current))
        return { item: null };
      const fields = isRecord2(current.fields) ? current.fields : {};
      const currentId = isRecord2(fields.status) ? textOf(fields.status.id) : null;
      if (currentId === stateId)
        return { item: await loadItem(call, key, true) };
      const transitions = await client.orNull(client.request(call, "GET", `/rest/api/2/issue/${seg(key)}/transitions`));
      const options = transitions && Array.isArray(transitions.transitions) ? transitions.transitions.filter(isRecord2) : [];
      const transition = options.find((entry) => isRecord2(entry.to) && textOf(entry.to.id) === stateId);
      if (!transition || transition.id === undefined || transition.id === null) {
        const allowed = options.flatMap((entry) => {
          const to = isRecord2(entry.to) ? entry.to : null;
          const label = (to ? textOf(to.name) : null) ?? textOf(entry.name);
          return label ? [label] : [];
        });
        const suffix = allowed.length > 0 ? ` Allowed from the current status: ${allowed.join(", ")}.` : "";
        throw new CallError(`No workflow transition from the current status to that state.${suffix}`, 409, { code: "TRANSITION_NOT_FOUND" });
      }
      try {
        await client.request(call, "POST", `/rest/api/2/issue/${seg(key)}/transitions`, {
          body: { transition: { id: String(transition.id) } }
        });
      } catch (error) {
        if (error instanceof CallError)
          throw await explainFailureFields(call, error);
        throw error;
      }
      return { item: await loadItem(call, key, true) };
    },
    "items.liveSummaries": async (call, input) => {
      const rawIdentifiers = Array.isArray(input.identifiers) ? input.identifiers : [];
      const keys = [...new Set(rawIdentifiers.filter((value) => typeof value === "string").map((value) => normalizeIssueKey(value)).filter((value) => value !== null))].slice(0, TRACKER_PROVIDER_LIVE_SUMMARIES_MAX);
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
        const fields = isRecord2(issue.fields) ? issue.fields : {};
        const title = textOf(fields.summary) ?? "(no summary)";
        const status = isRecord2(fields.status) ? fields.status : undefined;
        const name = textOf(status?.name);
        if (!name)
          return [];
        const category = mapStatusCategory(status?.statusCategory) ?? "todo";
        return [{ identifier: key, title: truncate(title, 4096), state: { name: truncate(name, 256), category } }];
      });
      return { items };
    },
    "comments.create": async (call, input) => {
      const key = normalizeIssueKey(input.identifier);
      const markdown = typeof input.body === "string" ? input.body.trim() : "";
      if (!key || markdown === "")
        throw new CallError("A valid issue key and comment body are required.", 400, { code: "INVALID" });
      const body = markdownToWiki(markdown).trim() || markdown;
      const comment = await client.orNull(client.request(call, "POST", `/rest/api/2/issue/${seg(key)}/comment`, {
        body: { body }
      }));
      if (!comment)
        return { comment: null };
      if (!isRecord2(comment))
        throw new CallError("Jira answered an invalid comment record.", 502, { code: "JIRA_MALFORMED" });
      const id = comment.id === undefined || comment.id === null ? "" : String(comment.id);
      if (!id)
        throw new CallError("Jira created the comment but answered no id.", 502, { code: "JIRA_MALFORMED" });
      return { comment: { id: truncate(id, 1024) } };
    }
  };
};

// service/provider/workspace.ts
var createWorkspaceHandlers = (ctx) => {
  const seg = encodeURIComponent;
  const {
    client,
    pinnedProjects,
    loadAgileContainers,
    containerProjectKey,
    listProjects,
    recentProjects,
    viewedProjects,
    activityProjects,
    projectOwnedBy
  } = ctx;
  return {
    "states.list": async (call, input) => {
      const rawContainer = typeof input.containerId === "string" ? input.containerId.trim() : "";
      let statuses = [];
      if (rawContainer !== "") {
        const projectKey = await containerProjectKey(call, rawContainer);
        if (!projectKey)
          throw new CallError(`"${rawContainer}" is not a Jira project key, sprint, or board.`, 400, { code: "INVALID" });
        const groups = await client.request(call, "GET", `/rest/api/2/project/${seg(projectKey)}/statuses`);
        if (!Array.isArray(groups))
          throw new CallError("Jira answered invalid project statuses.", 502, { code: "JIRA_MALFORMED" });
        for (const group of groups.filter(isRecord2)) {
          if (Array.isArray(group.statuses))
            statuses.push(...group.statuses.filter(isRecord2));
        }
      } else {
        const list = await client.request(call, "GET", "/rest/api/2/status");
        if (!Array.isArray(list))
          throw new CallError("Jira answered an invalid status list.", 502, { code: "JIRA_MALFORMED" });
        statuses = list.filter(isRecord2);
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
      let projects;
      try {
        projects = await listProjects(call);
      } catch (error) {
        if (!(error instanceof CallError) || error.status !== 404)
          throw error;
        projects = projectsOf(await client.request(call, "GET", "/rest/api/2/project"));
      }
      const recent = await recentProjects(call);
      const viewed = await viewedProjects(call);
      const activity = await activityProjects(call);
      const pinnedRanks = new Map((await pinnedProjects()).map((key, index) => [key, index]));
      const entries = new Map;
      const remember = (project, recentRank, activityRank) => {
        const container = containerOf(project);
        if (!container)
          return;
        const existing = entries.get(container.id);
        if (existing) {
          if (recentRank !== null && (existing.recentRank === null || recentRank < existing.recentRank))
            existing.recentRank = recentRank;
          if (activityRank !== null && (existing.activityRank === null || activityRank < existing.activityRank))
            existing.activityRank = activityRank;
          return;
        }
        entries.set(container.id, {
          container,
          recentRank,
          activityRank,
          mine: projectOwnedBy(project, call),
          archived: project.archived === true
        });
      };
      recent.forEach((project, index) => remember(project, index, null));
      viewed.forEach((project, index) => remember(project, recent.length + index, null));
      activity.forEach((project, index) => remember(project, null, index));
      projects.forEach((project) => remember(project, null, null));
      const sorted = [...entries.values()].sort((left, right) => {
        const leftPinned = pinnedRanks.get(left.container.id) ?? null;
        const rightPinned = pinnedRanks.get(right.container.id) ?? null;
        if (leftPinned !== null || rightPinned !== null) {
          if (leftPinned === null)
            return 1;
          if (rightPinned === null)
            return -1;
          if (leftPinned !== rightPinned)
            return leftPinned - rightPinned;
        }
        if (left.recentRank !== null || right.recentRank !== null) {
          if (left.recentRank === null)
            return 1;
          if (right.recentRank === null)
            return -1;
          if (left.recentRank !== right.recentRank)
            return left.recentRank - right.recentRank;
        }
        if (left.activityRank !== null || right.activityRank !== null) {
          if (left.activityRank === null)
            return 1;
          if (right.activityRank === null)
            return -1;
          if (left.activityRank !== right.activityRank)
            return left.activityRank - right.activityRank;
        }
        if (left.archived !== right.archived)
          return left.archived ? 1 : -1;
        if (left.mine !== right.mine)
          return left.mine ? -1 : 1;
        return left.container.name.localeCompare(right.container.name) || left.container.id.localeCompare(right.container.id);
      }).map((entry) => entry.container);
      const projectCap = 400;
      const projectContainers = sorted.slice(0, projectCap);
      let agileContainers = [];
      try {
        agileContainers = await loadAgileContainers(call, TRACKER_PROVIDER_CONTAINERS_MAX - projectContainers.length);
      } catch {
        agileContainers = [];
      }
      const remaining = TRACKER_PROVIDER_CONTAINERS_MAX - projectContainers.length - agileContainers.length;
      if (remaining > 0 && sorted.length > projectCap) {
        projectContainers.push(...sorted.slice(projectCap, projectCap + remaining));
      }
      return { containers: [...projectContainers, ...agileContainers] };
    },
    "filters.list": async (call) => {
      let payload;
      try {
        payload = await client.request(call, "GET", "/rest/api/2/filter/favourite");
      } catch (error) {
        if (!(error instanceof CallError) || error.status !== 404)
          throw error;
        payload = await client.request(call, "GET", "/rest/api/2/filter/my");
      }
      const values = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : [];
      const filters = [];
      const seen = new Set;
      for (const value of values.filter(isRecord2)) {
        const rawId = typeof value.id === "number" ? String(value.id) : textOf(value.id);
        const name = textOf(value.name)?.trim() ?? null;
        if (!rawId || !name)
          continue;
        const id = rawId.trim();
        if (id === "" || seen.has(id))
          continue;
        seen.add(id);
        filters.push({ id: truncate(id, 1024), name: truncate(name, 256) });
        if (filters.length >= 100)
          break;
      }
      return { filters };
    }
  };
};

// service/provider/index.ts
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
var HEALTH_METHODS = new Set([
  "items.list",
  "items.get",
  "items.updateState",
  "items.liveSummaries",
  "states.list",
  "containers.list",
  "comments.create"
]);
var createJiraTrackerProvider = (options) => {
  const client = createJiraClient(options.outbound);
  const ctx = createProviderContext(client, options.avatarFetch ?? fetchAvatarBytes, options.readSettings);
  const handlers = {
    ...createAuthHandlers(ctx),
    ...createItemHandlers(ctx),
    ...createWorkspaceHandlers(ctx)
  };
  const healthNotes = new Map;
  const SAFETY_MARGIN_MS = 2000;
  const answer = async (request) => {
    if (request.session.instance)
      options.rememberServer?.(request.session.instance);
    const method = request.method;
    const timeoutMs = options.timeoutMs ?? Math.max(1000, trackerProviderTimeoutMs(method) - SAFETY_MARGIN_MS);
    const call = {
      instance: request.session.instance ?? "",
      handle: request.session.handle,
      account: request.session.account ?? null,
      deadline: Date.now() + timeoutMs
    };
    const accountId = call.account?.id ?? null;
    const healthKey = accountId === null ? null : `${call.instance}\x00${accountId}`;
    try {
      const handler = handlers[method];
      const data = await withTimeout(handler(call, request.input), timeoutMs, "Jira did not answer in time.");
      if (healthKey === null || !HEALTH_METHODS.has(method))
        return { ok: true, data };
      const note = healthNotes.get(healthKey);
      if (isTrackerProviderWriteMethod(method)) {
        if (note === undefined)
          return { ok: true, data };
        healthNotes.delete(healthKey);
        return { ok: true, data, health: { state: "ok" } };
      }
      if (note === undefined)
        return { ok: true, data };
      return { ok: true, data, health: { state: "needs-attention", reason: note } };
    } catch (error) {
      if (error instanceof OperationTimeoutError) {
        return {
          ok: false,
          error: { message: "Jira did not answer in time.", status: 504, code: "JIRA_TIMEOUT" }
        };
      }
      const failure = error instanceof Error ? error : new Error(String(error));
      const status = failure instanceof CallError ? failure.status : failure instanceof TrackerOutboundError ? failure.status : 0;
      if (healthKey !== null && status === 403 && isTrackerProviderWriteMethod(method)) {
        healthNotes.set(healthKey, truncate(failure.message, TRACKER_PROVIDER_HEALTH_REASON_MAX) || "Jira refused the change.");
      }
      return { ok: false, error: failureOf(failure) };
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

// src/shared/edit-contract.ts
var EDIT_ROUTES = {
  meta: "/edit/meta",
  update: "/edit/update",
  comment: "/edit/comment",
  comments: "/edit/comments",
  commentUpdate: "/edit/comment-update",
  commentDelete: "/edit/comment-delete",
  projects: "/edit/projects",
  people: "/edit/people",
  labels: "/edit/labels",
  me: "/edit/me",
  attachments: "/edit/attachments",
  attachment: "/edit/attachment",
  containers: "/edit/containers",
  transitions: "/edit/transitions",
  transition: "/edit/transition",
  createMeta: "/edit/create-meta",
  create: "/edit/create",
  filters: "/edit/filters",
  upload: "/edit/upload",
  links: "/edit/links",
  board: "/edit/board",
  boardScopes: "/edit/board-scopes"
};
var EDIT_PATHS = new Set(Object.values(EDIT_ROUTES));

// service/server.ts
var MAX_BODY = 512 * 1024;
var MAX_UPLOAD_BODY = 6000000;
var BODY_TIMEOUT_MS = 1e4;
var EDIT_ROUTE_TIMEOUT_MS = 19000;
var TRACKER_ROUTE_TIMEOUT_MS = 29000;
var MAX_ERROR = 400;
var HEADERS_TIMEOUT_MS = 1e4;
var REQUEST_TIMEOUT_MS = 30000;
var KEEP_ALIVE_TIMEOUT_MS = 5000;
var answer = (response, status, body) => {
  if (response.writableEnded || response.destroyed)
    return;
  const text = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
  response.end(text);
};
var failure = (status, code, message) => ({
  ok: false,
  error: { message: message.slice(0, MAX_ERROR), status, code }
});
var requestFailure = (error) => {
  if (!(error instanceof Error) || !("status" in error))
    return null;
  const status = typeof error.status === "number" ? error.status : 0;
  if (status === 413)
    return { status, code: "PAYLOAD_TOO_LARGE", message: "The request is too large." };
  if (status === 408)
    return { status, code: "REQUEST_TIMEOUT", message: "The request did not arrive in time." };
  if (status === 400)
    return { status, code: "BAD_REQUEST", message: "The request was cancelled or invalid." };
  return null;
};
var readBody = (request, timeoutMs, maxBytes = MAX_BODY) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  let settled = false;
  let timer;
  const finish = (work) => {
    if (settled)
      return;
    settled = true;
    if (timer !== undefined)
      clearTimeout(timer);
    work();
  };
  const fail = (error) => finish(() => reject(error));
  timer = setTimeout(() => {
    fail(Object.assign(new Error("The request did not arrive in time."), { status: 408 }));
  }, Math.max(1, timeoutMs));
  request.on("data", (chunk) => {
    if (settled)
      return;
    size += chunk.length;
    if (size > maxBytes) {
      chunks.length = 0;
      fail(Object.assign(new Error("The request is too large."), { status: 413 }));
      request.resume();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => finish(() => resolve(Buffer.concat(chunks).toString("utf8"))));
  request.on("error", (error) => fail(error));
  request.on("aborted", () => fail(Object.assign(new Error("The request was cancelled."), { status: 400 })));
  request.on("close", () => {
    if (!settled)
      fail(Object.assign(new Error("The request was cancelled."), { status: 400 }));
  });
});
var answerRequestFailure = (response, request, failureInfo) => {
  if (failureInfo.status === 408)
    response.setHeader("connection", "close");
  answer(response, failureInfo.status, failure(failureInfo.status, failureInfo.code, failureInfo.message));
  if (failureInfo.status === 408)
    response.once("finish", () => request.destroy());
};
var createServiceServer = ({
  token,
  tracker,
  editing,
  mentions,
  bodyTimeoutMs = BODY_TIMEOUT_MS,
  editingTimeoutMs = EDIT_ROUTE_TIMEOUT_MS,
  trackerTimeoutMs = TRACKER_ROUTE_TIMEOUT_MS,
  mentionsTimeoutMs = 1e4
}) => {
  const authorized = (request) => token !== "" && request.headers.authorization === `Bearer ${token}`;
  const server = createServer(async (request, response) => {
    if (!authorized(request)) {
      answer(response, 401, failure(401, "UNAUTHORIZED", "The service token is missing."));
      return;
    }
    if (request.method === "GET" && request.url === "/health") {
      answer(response, 200, { ok: true });
      return;
    }
    if (request.method === "POST" && mentions && (request.url === MENTIONS_SEARCH_PATH || request.url === MENTIONS_RESOLVE_PATH)) {
      try {
        const body = await readBody(request, bodyTimeoutMs);
        const reply = await withTimeout(mentions(request.url, body), mentionsTimeoutMs, "The Jira mentions handler did not answer in time.");
        answer(response, reply.status, reply.body);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          if (known.status === 408)
            response.setHeader("connection", "close");
          answer(response, known.status, { error: { code: known.code, message: known.message } });
          if (known.status === 408)
            response.once("finish", () => request.destroy());
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, { error: { code: "MENTIONS_TIMEOUT", message: "The Jira mentions handler did not answer in time." } });
          return;
        }
        answer(response, 500, { error: { code: "MENTIONS_FAILED", message: "The Jira Data Center mentions handler failed." } });
      }
      return;
    }
    if (request.method === "POST" && request.url === TRACKER_PROVIDER_PATH) {
      try {
        const body = await readBody(request, bodyTimeoutMs);
        const result = await withTimeout(tracker(body), trackerTimeoutMs, "The Jira tracker handler did not answer in time.");
        if (!result) {
          answer(response, 400, failure(400, "BAD_REQUEST", "The request is not a tracker call this service understands."));
          return;
        }
        answer(response, 200, result);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          answerRequestFailure(response, request, known);
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, failure(504, "TRACKER_TIMEOUT", "The Jira tracker handler did not answer in time."));
          return;
        }
        answer(response, 500, failure(500, "TRACKER_FAILED", "The Jira Data Center tracker handler failed."));
      }
      return;
    }
    if (request.method === "POST" && editing && typeof request.url === "string" && EDIT_PATHS.has(request.url)) {
      try {
        const body = await readBody(request, bodyTimeoutMs, request.url === EDIT_ROUTES.upload ? MAX_UPLOAD_BODY : MAX_BODY);
        const reply = await withTimeout(editing(request.url, body), editingTimeoutMs, "The Jira edit handler did not answer in time.");
        answer(response, reply.status, reply.body);
      } catch (error) {
        const known = requestFailure(error);
        if (known) {
          answerRequestFailure(response, request, known);
          return;
        }
        if (error instanceof OperationTimeoutError) {
          answer(response, 504, failure(504, "EDIT_TIMEOUT", "The Jira edit handler did not answer in time."));
          return;
        }
        answer(response, 500, failure(500, "EDIT_FAILED", "The Jira edit handler failed."));
      }
      return;
    }
    answer(response, 404, { error: { code: "NOT_FOUND", message: "Unknown service route." } });
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  return server;
};

// service/instructions.ts
var JIRA_INSTRUCTIONS = `You are working in a project connected to Jira Data Center through the Jira Data Center extension.

Jira Data Center:
- Issues use keys like PROJ-123 and /browse/PROJ-123. OpenChamber's tracker surfaces read Jira via the native tracker account. Natural-language search maps phrases like my open bugs in ENG this sprint to JQL (my/assigned, reported/created by me, open/done/todo/in progress, issue type, sprint/backlog, overdue and due windows, priorities/p1-p5, label:x, project keys, quoted text); plain text stays text search. Type @ for Jira issues; use jira: scope (jira:PROJ-123 or jira:is:open,login); chips carry context. Chat actions link issues, copy Jira branch names, summarize an issue and comments to chat, and start a worktree/session from an issue.
- The tracker supports state filters, people filters, priorities, saved favourite filters, projects and Jira Software boards with active sprints as group scopes. The Jira rail panel has quick filters plus saved views (scope/state/people/search per account in host storage), recent searches, grouped token-searching scope (Defined filters including Jira favourite filters, Boards, Active sprints, Projects), person pickers, search by issue key/link with autocomplete, natural-language JQL preview with Apply, and raw JQL passthrough when search starts with jql: (for example jql: project = PROJ ORDER BY created DESC).
- Issue rows show project, state, priority, labels, assignee and common fields. The preview has a clickable state pill for workflow transitions, core metadata with Show more fields, Expand controls for long values/descriptions/comments, Markdown descriptions/comments, sub-issues, issue links, image attachments with lightbox and upload up to 4 MB, and Open in Jira.
- Pencil editing appears only for fields Jira editmeta allows: title, description, priority, due date, story points, generic custom fields (text, textarea, number, date, single-select, multi-select), assignee (Pinned Assigned to me/Unassigned, Recently used, People), labels (create allowed), components and fix versions. Create issues from New or the command palette using Jira create metadata for project/issue type. Comments support @ mention picker, chip preview, Jira [~username] wiki mentions, staged file attachments up to 4 MB and editing/deleting your own comments; posted mentions render as chips. Keyboard navigation supports Arrow/Home/End/Enter/Esc and / opens the command palette. Action bar: Start agent, Add to chat (link/summary), branch copy and Open issue.
- Descriptions/comments render Jira wiki markup as Markdown; new comments convert back to wiki markup.
- State changes use allowed workflow transitions. The panel lists per-issue transitions; the native picker lists project statuses and refuses unreachable moves naming allowed moves. Required transition-screen fields stay in Jira.
- A refused write marks the Jira account as needing attention until a write succeeds or reconnect.
- Panel writes (edit, custom fields, create, comments, transitions, upload, label/scope/filter/people catalogs, attachment previews, issue links, favourite filters) use a Personal access token for editing in Settings -> Extensions -> Jira Data Center. An optional editing-tokens JSON map keyed by Jira server URL overrides the single token per server. Native tracker surfaces remain read-only for fields.
- Create Jira issue from selection uses the first project/issue type with the selected text as summary; required fields without defaults need the panel dialog. Native tracker service has no create/upload route; panel and chat writes use editing-token routes.
- The Jira Board page shows board/sprint/project/filter columns, grouped searchable Scope/People and JQL filters, drags cards through allowed transitions and opens detail/edit. Start an agent from issue context; cards show session status and Open chat. Never auto-move Done; transition screens stay in Jira.
- Work Status shows session-linked Jira issues and assigned-open counts. Jira Cloud/ADF is unsupported; this extension uses REST API v2 (Data Center/Server only).`;
var installInstructions = async (host) => {
  await host.setInstructions(null, JIRA_INSTRUCTIONS);
};

// service/editing/constants.ts
var TOKEN_SETTING = "editing-token";
var TOKENS_SETTING = "editing-tokens";
var MAX_ATTACHMENT_UPLOAD_BYTES = 4000000;
var FIELD_CACHE_TTL_MS = 5 * 60 * 1000;
var PROJECT_CACHE_TTL_MS = 5 * 60 * 1000;
var MAX_RESPONSE_BYTES = 8000000;
var REQUEST_TIMEOUT_MS2 = 15000;
var OPERATION_TIMEOUT_MS = 18000;
var MAX_CACHE_ENTRIES = 120;
var MAX_ATTACHMENT_BYTES = 4000000;
var ATTACHMENT_META_TTL_MS = 60000;

// service/editing/cache.ts
var rememberCapped = (cache, key, value, maxEntries = MAX_CACHE_ENTRIES) => {
  if (cache.has(key))
    cache.delete(key);
  cache.set(key, value);
  while (cache.size > Math.max(1, maxEntries)) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined)
      break;
    cache.delete(oldest);
  }
};

// service/editing/types.ts
class EditingError extends Error {
  status;
  code;
  fields;
  constructor(message, status = 400, code = "EDIT_FAILED", fields = []) {
    super(message);
    this.name = "EditingError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// service/editing/parsing.ts
var instanceFromIssueUrl = (issueUrl) => {
  if (typeof issueUrl !== "string" || issueUrl.length > 2048 || issueUrl.trim() === "")
    return null;
  let url;
  try {
    url = new URL(issueUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:")
    return null;
  if (url.username || url.password)
    return null;
  const lower = url.pathname.toLowerCase();
  const marker = "/browse/";
  const index = lower.lastIndexOf(marker);
  if (index < 0)
    return null;
  const key = url.pathname.slice(index + marker.length).replace(/\/+$/, "");
  if (normalizeIssueKey(key) === null)
    return null;
  const prefix = url.pathname.slice(0, index).replace(/\/+$/, "");
  return `${url.origin}${prefix}`;
};
var parseJson = (body) => {
  if (body.trim() === "")
    return null;
  try {
    return JSON.parse(body);
  } catch {
    throw new EditingError("Jira answered with something other than JSON.", 502, "JIRA_MALFORMED");
  }
};
var parseFailure = (body) => {
  const fields = [];
  try {
    const parsed = JSON.parse(body);
    if (isRecord2(parsed)) {
      const messages = [];
      if (Array.isArray(parsed.errorMessages)) {
        messages.push(...parsed.errorMessages.filter((value) => typeof value === "string" && value.trim() !== ""));
      }
      if (isRecord2(parsed.errors)) {
        for (const [field, value] of Object.entries(parsed.errors)) {
          if (typeof value === "string" && value.trim() !== "") {
            messages.push(`${field}: ${value}`);
            fields.push(field);
          }
        }
      }
      if (messages.length === 0 && typeof parsed.message === "string" && parsed.message.trim() !== "")
        messages.push(parsed.message);
      if (messages.length > 0)
        return { message: messages.join(" "), fields };
    }
  } catch {}
  return { message: truncate(body.trim(), 300), fields };
};
var optionOf = (value) => {
  if (!isRecord2(value))
    return null;
  const rawId = typeof value.id === "number" ? String(value.id) : textOf(value.id);
  const name = textOf(value.name)?.trim() ?? textOf(value.value)?.trim() ?? null;
  if (!rawId || !name)
    return null;
  return { id: rawId.trim(), name: truncate(name, 120) };
};
var optionsOf = (value) => {
  if (!Array.isArray(value))
    return [];
  const seen = new Set;
  const result = [];
  for (const entry of value) {
    const option = optionOf(entry);
    if (!option || seen.has(option.id))
      continue;
    seen.add(option.id);
    result.push(option);
    if (result.length >= 500)
      break;
  }
  return result;
};
var idsOf = (value) => {
  if (!Array.isArray(value))
    return [];
  return value.flatMap((entry) => {
    if (isRecord2(entry) && entry.id !== undefined && entry.id !== null)
      return [String(entry.id)];
    if (typeof entry === "string" || typeof entry === "number")
      return [String(entry)];
    return [];
  });
};
var parseLabels = (value) => {
  const values = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const seen = new Set;
  const labels = [];
  for (const entry of values) {
    if (typeof entry !== "string")
      continue;
    const label = entry.trim();
    if (label === "" || seen.has(label))
      continue;
    seen.add(label);
    labels.push(truncate(label, 255));
    if (labels.length >= 100)
      break;
  }
  return labels;
};

// service/editing/attachments.ts
var createAttachmentHandlers = (ctx) => {
  const { api, binaryRequest, uploadRequest, parseTarget, readToken } = ctx;
  const attachmentCache = new Map;
  const loadAttachments = async (input) => {
    const { key, server } = parseTarget(input);
    const cacheKey = `${server}\x00${key}`;
    const cached = attachmentCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return { identifier: key, attachments: cached.attachments };
    const token = await readToken(server);
    const payload = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}`, {
      query: { fields: "attachment" }
    });
    const fields = isRecord2(payload) && isRecord2(payload.fields) ? payload.fields : {};
    const rawList = Array.isArray(fields.attachment) ? fields.attachment : [];
    const base = new URL(server.endsWith("/") ? server : `${server}/`);
    const list = [];
    for (const raw of rawList) {
      if (!isRecord2(raw))
        continue;
      const rawId = typeof raw.id === "number" ? String(raw.id) : textOf(raw.id);
      const id = rawId?.trim() ?? "";
      const filename = textOf(raw.filename)?.trim() ?? "";
      const content = textOf(raw.content);
      if (!/^\d+$/.test(id) || filename === "" || !content)
        continue;
      let url;
      try {
        url = new URL(content, base);
      } catch {
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:" || url.origin !== base.origin)
        continue;
      const sizeRaw = typeof raw.size === "number" ? raw.size : Number(textOf(raw.size) ?? "NaN");
      const size = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.floor(sizeRaw) : 0;
      list.push({
        id: truncate(id, 64),
        filename: truncate(filename, 256),
        mime: truncate(textOf(raw.mimeType)?.trim() || "application/octet-stream", 128),
        size,
        url: truncate(url.href, 2048)
      });
      if (list.length >= 100)
        break;
    }
    rememberCapped(attachmentCache, cacheKey, { attachments: list, expiresAt: Date.now() + ATTACHMENT_META_TTL_MS });
    return { identifier: key, attachments: list };
  };
  const attachment = async (input) => {
    const { server } = parseTarget(input);
    const rawId = isRecord2(input) ? input.attachmentId ?? input.id : null;
    const id = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
    if (!/^\d+$/.test(id))
      throw new EditingError("A valid attachment id is required.", 400, "INVALID");
    const token = await readToken(server);
    const listed = await loadAttachments(input);
    const found = listed.attachments.find((entry) => entry.id === id);
    if (!found)
      throw new EditingError("That attachment is not on this issue.", 404, "NOT_FOUND");
    if (found.size > MAX_ATTACHMENT_BYTES) {
      throw new EditingError("The attachment is too large to preview. Open it in Jira instead.", 413, "ATTACHMENT_TOO_LARGE");
    }
    const downloaded = await binaryRequest(found.url, {
      accept: found.mime,
      authorization: `Bearer ${token}`
    });
    if (downloaded.status === 401 || downloaded.status === 403) {
      throw new EditingError("Jira refused the editing token while loading the attachment. Check the Personal access token for editing.", downloaded.status, "EDIT_AUTH_FAILED");
    }
    if (downloaded.status === 404)
      throw new EditingError("The attachment is no longer available in Jira.", 404, "NOT_FOUND");
    if (downloaded.status < 200 || downloaded.status >= 300) {
      throw new EditingError(`Jira answered ${downloaded.status} while loading the attachment.`, downloaded.status, "JIRA_REJECTED");
    }
    if (downloaded.body.length > MAX_ATTACHMENT_BYTES) {
      throw new EditingError("The attachment is too large to preview. Open it in Jira instead.", 413, "ATTACHMENT_TOO_LARGE");
    }
    return {
      id,
      mime: found.mime,
      size: found.size || downloaded.body.length,
      base64: downloaded.body.toString("base64")
    };
  };
  const upload = async (input) => {
    if (!isRecord2(input))
      throw new EditingError("Invalid attachment upload request.", 400, "BAD_REQUEST");
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const rawName = typeof input.filename === "string" ? input.filename.trim() : "";
    const filename = truncate(rawName.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f]/g, "").trim(), 255);
    if (filename === "")
      throw new EditingError("Choose a file to upload.", 400, "INVALID");
    const rawMime = typeof input.mime === "string" ? input.mime.trim() : "";
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? truncate(rawMime, 128) : "application/octet-stream";
    const rawBase64 = typeof input.base64 === "string" ? input.base64.trim() : "";
    const maxBase64 = Math.ceil(MAX_ATTACHMENT_UPLOAD_BYTES * 4 / 3) + 8;
    if (rawBase64 === "")
      throw new EditingError("The file is empty.", 400, "INVALID");
    if (rawBase64.length > maxBase64) {
      throw new EditingError("The file is too large to upload (maximum 4 MB).", 413, "ATTACHMENT_TOO_LARGE");
    }
    if (rawBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(rawBase64)) {
      throw new EditingError("The file data is not valid base64.", 400, "INVALID");
    }
    const bytes = Buffer.from(rawBase64, "base64");
    if (bytes.length === 0)
      throw new EditingError("The file is empty.", 400, "INVALID");
    if (bytes.length > MAX_ATTACHMENT_UPLOAD_BYTES) {
      throw new EditingError("The file is too large to upload (maximum 4 MB).", 413, "ATTACHMENT_TOO_LARGE");
    }
    const boundary = `----OpenChamber${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    const safeName = filename.replace(/["\\\r\n]/g, "_");
    const head = `--${boundary}\r
Content-Disposition: form-data; name="file"; filename="${safeName}"\r
Content-Type: ${mime}\r
\r
`;
    const tail = `\r
--${boundary}--\r
`;
    const body = Buffer.concat([Buffer.from(head, "utf8"), bytes, Buffer.from(tail, "utf8")]);
    const base = server.replace(/\/+$/, "");
    const response = await uploadRequest(`${base}/rest/api/2/issue/${encodeURIComponent(key)}/attachments`, {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
      "x-atlassian-token": "no-check"
    }, body);
    if (response.status === 401 || response.status === 403) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === "" ? "" : ` ${failure.message.trim()}`;
      throw new EditingError(`Jira refused the editing token while uploading the attachment (${response.status}). Check the Personal access token for editing.${detail}`, response.status, "EDIT_AUTH_FAILED");
    }
    if (response.status < 200 || response.status >= 300) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === "" ? "" : `: ${failure.message.trim()}`;
      throw new EditingError(`Jira answered ${response.status} while uploading the attachment${detail}`, response.status, "JIRA_REJECTED");
    }
    const payload = parseJson(response.body);
    const raw = Array.isArray(payload) ? payload.find(isRecord2) : null;
    const rawId = raw && (typeof raw.id === "number" ? String(raw.id) : textOf(raw.id));
    const id = rawId?.trim() ?? "";
    if (!raw || !/^\d+$/.test(id)) {
      throw new EditingError("Jira uploaded the file but answered no attachment id.", 502, "JIRA_MALFORMED");
    }
    const returnedName = textOf(raw.filename)?.trim() || filename;
    const returnedMime = textOf(raw.mimeType)?.trim() || mime;
    const sizeRaw = typeof raw.size === "number" ? raw.size : Number(textOf(raw.size) ?? "NaN");
    const size = Number.isFinite(sizeRaw) && sizeRaw >= 0 ? Math.floor(sizeRaw) : bytes.length;
    const content = textOf(raw.content);
    let url = `${base}/secure/attachment/${encodeURIComponent(id)}/${encodeURIComponent(returnedName)}`;
    if (content) {
      try {
        const resolved = new URL(content, `${base}/`);
        const baseUrl = new URL(`${base}/`);
        if ((resolved.protocol === "https:" || resolved.protocol === "http:") && resolved.origin === baseUrl.origin) {
          url = truncate(resolved.href, 2048);
        }
      } catch {}
    }
    attachmentCache.delete(`${server}\x00${key}`);
    return {
      identifier: key,
      attachment: {
        id: truncate(id, 64),
        filename: truncate(returnedName, 256),
        mime: truncate(returnedMime, 128),
        size,
        url
      }
    };
  };
  return {
    [EDIT_ROUTES.attachments]: loadAttachments,
    [EDIT_ROUTES.attachment]: attachment,
    [EDIT_ROUTES.upload]: upload
  };
};

// service/editing/catalog.ts
var createCatalogHandlers = (ctx) => {
  const { api, readToken, loadProjects } = ctx;
  const peopleCache = new Map;
  const labelCache = new Map;
  const meCache = new Map;
  const projects = async (input) => {
    const issueUrl = isRecord2(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const token = await readToken(server);
    return { projects: await loadProjects(server, token) };
  };
  const people = async (input) => {
    const issueUrl = isRecord2(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const projectKey = isRecord2(input) ? normalizeProjectKey(input.project) : null;
    const query = isRecord2(input) && typeof input.query === "string" ? input.query.trim().slice(0, 128) : "";
    const cacheKey = `${server}\x00${projectKey ?? "*"}\x00${query.toLowerCase()}`;
    const cached = peopleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return { people: cached.people };
    const token = await readToken(server);
    const limit = query === "" ? 100 : 25;
    const maxResults = String(limit);
    const attempts = [];
    if (query !== "") {
      if (projectKey) {
        attempts.push({ path: "/rest/api/2/user/assignable/search", query: { project: projectKey, username: query, maxResults } });
      }
      attempts.push({ path: "/rest/api/2/user/search", query: { username: query, maxResults } });
      if (!projectKey) {
        attempts.push({ path: "/rest/api/2/user/assignable/search", query: { username: query, maxResults } });
      }
      attempts.push({ path: "/rest/api/2/user/picker", query: { query, maxResults } });
    } else {
      if (projectKey) {
        attempts.push({ path: "/rest/api/2/user/assignable/search", query: { project: projectKey, maxResults } });
      }
      attempts.push({ path: "/rest/api/2/user/search", query: { username: ".", maxResults } });
      if (projectKey) {
        attempts.push({ path: "/rest/api/2/user/assignable/search", query: { username: ".", project: projectKey, maxResults } });
      }
      attempts.push({ path: "/rest/api/2/user/picker", query: { query: ".", maxResults } });
    }
    let values = null;
    let foundAny = false;
    let lastError = null;
    for (const attempt of attempts) {
      try {
        const payload = await api(server, token, "GET", attempt.path, { query: attempt.query });
        const found = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.users) ? payload.users : null;
        if (found) {
          foundAny = true;
          values = found;
          if (found.length > 0)
            break;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (!values && !foundAny) {
      throw lastError instanceof EditingError ? lastError : new EditingError("Jira did not return people for filtering.", 502, "JIRA_MALFORMED");
    }
    const seen = new Set;
    const list = [];
    for (const entry of values ?? []) {
      if (!isRecord2(entry) || entry.active === false)
        continue;
      const username = textOf(entry.name) ?? textOf(entry.key) ?? textOf(entry.accountId) ?? "";
      const name = textOf(entry.displayName)?.trim() ?? textOf(entry.emailAddress)?.trim() ?? username;
      if (username.trim() === "")
        continue;
      const dedupe = username.trim().toLowerCase();
      if (seen.has(dedupe))
        continue;
      seen.add(dedupe);
      list.push({ username: truncate(username.trim(), 128), name: truncate(name || username.trim(), 256) });
      if (list.length >= limit)
        break;
    }
    list.sort((left, right) => left.name.localeCompare(right.name) || left.username.localeCompare(right.username));
    rememberCapped(peopleCache, cacheKey, { people: list, expiresAt: Date.now() + (query === "" ? PROJECT_CACHE_TTL_MS : 60000) });
    return { people: list };
  };
  const labels = async (input) => {
    const issueUrl = isRecord2(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const query = isRecord2(input) && typeof input.query === "string" ? input.query.trim().slice(0, 128) : "";
    const key = isRecord2(input) ? normalizeIssueKey(input.identifier) : null;
    const cacheKey = `${server}\x00${query.toLowerCase()}`;
    const cached = labelCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now())
      return { labels: cached.labels };
    const token = await readToken(server);
    const attempts = [];
    if (key) {
      try {
        const meta = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`);
        const fields = isRecord2(meta) && isRecord2(meta.fields) ? meta.fields : {};
        const field = isRecord2(fields.labels) ? fields.labels : null;
        const auto = field ? textOf(field.autoCompleteUrl) : null;
        if (auto) {
          const filled = auto.replace("{query}", encodeURIComponent(query));
          const withQuery = filled.includes("?") ? filled : query === "" ? filled : `${filled}${filled.endsWith("?") ? "" : "?"}query=${encodeURIComponent(query)}`;
          const resolved = new URL(withQuery, server.endsWith("/") ? server : `${server}/`);
          const serverUrl = new URL(server);
          if (resolved.origin === serverUrl.origin) {
            const basePath = serverUrl.pathname.replace(/\/+$/, "");
            let path = resolved.pathname + resolved.search;
            if (basePath !== "" && path.startsWith(`${basePath}/`))
              path = path.slice(basePath.length);
            attempts.push({ path });
          }
        }
      } catch {}
    }
    attempts.push({ path: "/rest/api/2/label", query: query === "" ? {} : { query } });
    attempts.push({ path: "/rest/api/2/label" });
    let values = null;
    let foundAny = false;
    let lastError = null;
    for (const attempt of attempts) {
      try {
        const payload = await api(server, token, "GET", attempt.path, attempt.query ? { query: attempt.query } : {});
        const found = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : isRecord2(payload) && Array.isArray(payload.labels) ? payload.labels : null;
        if (found) {
          foundAny = true;
          values = found;
          if (found.length > 0)
            break;
        }
      } catch (error) {
        lastError = error;
      }
    }
    if (!values && !foundAny) {
      throw lastError instanceof EditingError ? lastError : new EditingError("Jira did not return label suggestions.", 502, "JIRA_MALFORMED");
    }
    const seen = new Set;
    const list = [];
    for (const entry of values ?? []) {
      const raw = typeof entry === "string" ? entry : isRecord2(entry) ? textOf(entry.label) ?? textOf(entry.name) ?? textOf(entry.value) ?? "" : "";
      const label = raw.trim();
      if (label === "")
        continue;
      const dedupe = label.toLowerCase();
      if (seen.has(dedupe))
        continue;
      seen.add(dedupe);
      list.push(truncate(label, 255));
      if (list.length >= 200)
        break;
    }
    list.sort((left, right) => left.localeCompare(right));
    rememberCapped(labelCache, cacheKey, { labels: list, expiresAt: Date.now() + (query === "" ? PROJECT_CACHE_TTL_MS : 60000) });
    return { labels: list };
  };
  const me = async (input) => {
    const issueUrl = isRecord2(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const cached = meCache.get(server);
    if (cached && cached.expiresAt > Date.now())
      return { user: cached.user };
    const token = await readToken(server);
    const payload = await api(server, token, "GET", "/rest/api/2/myself");
    if (!isRecord2(payload))
      throw new EditingError("Jira answered an invalid user record.", 502, "JIRA_MALFORMED");
    const username = (textOf(payload.name) ?? textOf(payload.key) ?? textOf(payload.accountId) ?? "").trim();
    if (username === "")
      throw new EditingError("Jira answered a user without a username.", 502, "JIRA_MALFORMED");
    const name = (textOf(payload.displayName)?.trim() ?? textOf(payload.emailAddress)?.trim() ?? username) || username;
    const user = { username: truncate(username, 128), name: truncate(name, 256) };
    rememberCapped(meCache, server, { user, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { user };
  };
  return {
    [EDIT_ROUTES.projects]: projects,
    [EDIT_ROUTES.people]: people,
    [EDIT_ROUTES.labels]: labels,
    [EDIT_ROUTES.me]: me
  };
};

// service/editing/board.ts
var BOARD_FIELDS = "summary,status,priority,assignee,reporter,labels,issuetype,updated,description,parent,comment,attachment";
var BOARD_PAGE_SIZE = 100;
var MAX_COLUMNS = 20;
var BOARD_CACHE_TTL_MS = 120000;
var isRecord4 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var idOf = (value) => {
  if (typeof value === "number" && Number.isFinite(value))
    return String(value);
  return typeof value === "string" ? value.trim() : "";
};
var slug = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "column";
var categoryFallbackColumns = () => [
  { id: "todo", name: "To Do", statusIds: [], statusNames: [], categories: ["todo", "backlog", "triage"] },
  { id: "in-progress", name: "In Progress", statusIds: [], statusNames: [], categories: ["in-progress"] },
  { id: "done", name: "Done", statusIds: [], statusNames: [], categories: ["done", "canceled"] }
];
var parseColumns = (raw) => {
  const config = isRecord4(raw) && isRecord4(raw.columnConfig) ? raw.columnConfig : null;
  const columns = config && Array.isArray(config.columns) ? config.columns : [];
  const result = [];
  for (const entry of columns) {
    if (!isRecord4(entry))
      continue;
    const name = textOf(entry.name)?.trim() || `Column ${result.length + 1}`;
    const statuses = Array.isArray(entry.statuses) ? entry.statuses : [];
    const statusIds = [];
    for (const status of statuses) {
      const id = isRecord4(status) ? idOf(status.id) : "";
      if (id !== "" && !statusIds.includes(id))
        statusIds.push(id);
    }
    result.push({
      id: slug(name) || `column-${result.length + 1}`,
      name: truncate(name, 128),
      statusIds,
      statusNames: [],
      categories: []
    });
    if (result.length >= MAX_COLUMNS)
      break;
  }
  return result;
};
var parseIssue = (raw, server) => {
  if (!isRecord4(raw))
    return null;
  const key = normalizeIssueKey(raw.key);
  if (!key)
    return null;
  const fields = isRecord4(raw.fields) ? raw.fields : {};
  const status = isRecord4(fields.status) ? fields.status : {};
  const stateName = textOf(status.name)?.trim() || "Unknown";
  const stateId = idOf(status.id) || stateName;
  const priority = isRecord4(fields.priority) ? textOf(fields.priority.name)?.trim() ?? null : null;
  const assigneeRaw = isRecord4(fields.assignee) ? fields.assignee : null;
  const assignee = assigneeRaw ? textOf(assigneeRaw.displayName)?.trim() ?? textOf(assigneeRaw.name)?.trim() ?? null : null;
  const assigneeUsername = assigneeRaw ? textOf(assigneeRaw.name)?.trim() ?? textOf(assigneeRaw.key)?.trim() ?? null : null;
  const reporterRaw = isRecord4(fields.reporter) ? fields.reporter : null;
  const reporter = reporterRaw ? textOf(reporterRaw.displayName)?.trim() ?? textOf(reporterRaw.name)?.trim() ?? null : null;
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((entry) => typeof entry === "string" && entry.trim() !== "").slice(0, 30) : [];
  const issueType = isRecord4(fields.issuetype) ? textOf(fields.issuetype.name)?.trim() ?? "Issue" : "Issue";
  const parentRaw = isRecord4(fields.parent) ? fields.parent : null;
  const parentKey = parentRaw ? normalizeIssueKey(parentRaw.key) : null;
  const parentFields = parentRaw && isRecord4(parentRaw.fields) ? parentRaw.fields : {};
  const parent = parentKey ? { identifier: parentKey, title: truncate(textOf(parentFields.summary)?.trim() ?? parentKey, 512) } : null;
  const comments = isRecord4(fields.comment) && typeof fields.comment.total === "number" && Number.isFinite(fields.comment.total) ? Math.max(0, Math.floor(fields.comment.total)) : Array.isArray(fields.comment) ? fields.comment.length : 0;
  const attachments = Array.isArray(fields.attachment) ? fields.attachment.length : 0;
  const description = truncate(wikiToMarkdown(textOf(fields.description) ?? ""), 12000);
  return {
    identifier: key,
    title: truncate(textOf(fields.summary)?.trim() || key, 1024),
    url: `${server.replace(/\/+$/, "")}/browse/${encodeURIComponent(key)}`,
    state: { id: stateId, name: truncate(stateName, 128), category: mapStatusCategory(status.statusCategory) },
    issueType: truncate(issueType, 128),
    priority: priority ? truncate(priority, 128) : null,
    assignee: assignee ? truncate(assignee, 128) : null,
    assigneeUsername: assigneeUsername ? truncate(assigneeUsername, 128) : null,
    reporter: reporter ? truncate(reporter, 128) : null,
    labels: labels.map((label) => truncate(label, 128)),
    updatedAt: textOf(fields.updated),
    description,
    commentCount: Math.min(comments, 9999),
    attachmentCount: Math.min(attachments, 9999),
    parent
  };
};
var nonNegativeInt = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
var issuePageOf = (raw, server, requestedStartAt) => {
  const record = isRecord4(raw) ? raw : null;
  const list = record && Array.isArray(record.issues) ? record.issues : [];
  const visible = list.slice(0, BOARD_PAGE_SIZE);
  const issues = [];
  for (const entry of visible) {
    const issue = parseIssue(entry, server);
    if (issue)
      issues.push(issue);
  }
  const startAt = nonNegativeInt(record?.startAt) ?? requestedStartAt;
  const reportedMax = nonNegativeInt(record?.maxResults);
  const maxResults = reportedMax !== null && reportedMax > 0 ? reportedMax : BOARD_PAGE_SIZE;
  const total = nonNegativeInt(record?.total);
  const nextStartAt = startAt + visible.length;
  let hasMore = false;
  if (visible.length > 0) {
    if (total !== null)
      hasMore = nextStartAt < total;
    else if (record?.isLast === true)
      hasMore = false;
    else if (record?.isLast === false)
      hasMore = true;
    else
      hasMore = visible.length >= Math.min(maxResults, BOARD_PAGE_SIZE);
  }
  return {
    issues,
    paging: {
      startAt,
      maxResults,
      total,
      hasMore,
      nextStartAt: hasMore ? nextStartAt : null
    }
  };
};
var enrichColumns = (columns, issues) => {
  const statusById = new Map;
  for (const issue of issues) {
    if (!statusById.has(issue.state.id))
      statusById.set(issue.state.id, { name: issue.state.name, category: issue.state.category });
  }
  const next = columns.map((column) => {
    const categories = new Set(column.categories);
    const names = [];
    for (const id of column.statusIds) {
      const status = statusById.get(id);
      if (!status)
        continue;
      if (!names.includes(status.name))
        names.push(status.name);
      if (status.category)
        categories.add(status.category);
    }
    return { ...column, statusNames: names, categories: [...categories] };
  });
  const covered = new Set(next.flatMap((column) => column.statusIds));
  const uncategorized = issues.filter((issue) => !covered.has(issue.state.id));
  if (uncategorized.length > 0) {
    const statusIds = [];
    const statusNames = [];
    const categories = [];
    for (const issue of uncategorized) {
      if (!statusIds.includes(issue.state.id))
        statusIds.push(issue.state.id);
      if (!statusNames.includes(issue.state.name))
        statusNames.push(issue.state.name);
      if (issue.state.category && !categories.includes(issue.state.category))
        categories.push(issue.state.category);
    }
    next.push({ id: "other", name: "Other", statusIds, statusNames, categories });
  }
  return next;
};
var dominantProjectKeyOf = (issues) => {
  const counts = new Map;
  for (const issue of issues) {
    const prefix = /^([A-Z][A-Z0-9_]+)-\d+$/.exec(issue.identifier)?.[1];
    if (!prefix)
      continue;
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
};
var finalJql = (base, extra, defaultOrder = "ORDER BY updated DESC") => {
  const raw = typeof extra === "string" ? extra.trim().slice(0, 4000) : "";
  const orderMatch = /\border\s+by\b([\s\S]*)$/i.exec(raw);
  const order = orderMatch ? `ORDER BY ${orderMatch[1].trim()}` : defaultOrder;
  const condition = (orderMatch ? raw.slice(0, orderMatch.index) : raw).trim();
  const parts = [base.trim(), condition !== "" ? `(${condition})` : ""].filter((part) => part !== "");
  return parts.length > 0 ? `${parts.join(" AND ")} ${order}` : order;
};
var createBoardHandlers = (ctx) => {
  const { api, readToken } = ctx;
  const configCache = new Map;
  const boardCache = new Map;
  const boardConfig = async (server, token, boardId) => {
    const key = `${server}\x00${boardId}`;
    const cached = configCache.get(key);
    if (cached && cached.expiresAt > Date.now())
      return cached.raw;
    const raw = await api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(boardId)}/configuration`);
    rememberCapped(configCache, key, { raw, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return raw;
  };
  const board = async (input) => {
    if (!isRecord4(input))
      throw new EditingError("Invalid board request.", 400, "BAD_REQUEST");
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const containerId = typeof input.containerId === "string" ? input.containerId.trim() : "";
    if (containerId === "")
      throw new EditingError("Choose a Jira board, sprint or project.", 400, "INVALID");
    const containerName = isRecord4(input) && typeof input.containerName === "string" ? input.containerName.trim() : "";
    const queryJql = isRecord4(input) && typeof input.queryJql === "string" ? input.queryJql : "";
    const fresh = isRecord4(input) && input.fresh === true;
    const rawStart = isRecord4(input) && typeof input.startAt === "number" && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const token = await readToken(server);
    const cachePrefix = `${server}\x00${containerId}\x00${queryJql.trim()}\x00`;
    const cacheKey = `${cachePrefix}${startAt}`;
    if (!fresh) {
      const cached = boardCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now())
        return cached.data;
    } else {
      for (const key of [...boardCache.keys()]) {
        if (key.startsWith(cachePrefix))
          boardCache.delete(key);
      }
    }
    const remember = (data) => {
      rememberCapped(boardCache, cacheKey, { data, expiresAt: Date.now() + BOARD_CACHE_TTL_MS });
      return data;
    };
    const boardMatch = /^board-(\d+)$/.exec(containerId);
    const sprintMatch = /^sprint-(\d+)$/.exec(containerId);
    const filterMatch = /^filter-(\d+)$/.exec(containerId);
    if (boardMatch) {
      const boardId = boardMatch[1];
      const extra = queryJql.trim() === "" ? undefined : finalJql("", queryJql);
      const [config, info, issuePayload] = await Promise.all([
        boardConfig(server, token, boardId),
        api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(boardId)}`).catch(() => null),
        api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(boardId)}/issue`, {
          query: {
            startAt: String(startAt),
            maxResults: String(BOARD_PAGE_SIZE),
            fields: BOARD_FIELDS,
            ...extra ? { jql: extra } : {}
          }
        })
      ]);
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const configured = parseColumns(config);
      const columns = enrichColumns(configured.length > 0 ? configured : categoryFallbackColumns(), issues);
      const name = (isRecord4(info) ? textOf(info.name)?.trim() : null) || containerName || `Board ${boardId}`;
      const location = isRecord4(info) && isRecord4(info.location) ? info.location : null;
      const scopeProjectKey = location ? normalizeProjectKey(location.projectKey) : null;
      return remember({ scope: { id: containerId, name: truncate(name, 256), kind: "board", projectKey: scopeProjectKey }, columns, issues, paging: page.paging });
    }
    if (sprintMatch) {
      const sprintId = sprintMatch[1];
      const sprint = await api(server, token, "GET", `/rest/agile/1.0/sprint/${encodeURIComponent(sprintId)}`);
      const originBoard = isRecord4(sprint) ? idOf(sprint.originBoardId) : "";
      const extra = queryJql.trim() === "" ? undefined : finalJql("", queryJql);
      const [config, info, issuePayload] = await Promise.all([
        originBoard !== "" ? boardConfig(server, token, originBoard).catch(() => null) : Promise.resolve(null),
        originBoard !== "" ? api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(originBoard)}`).catch(() => null) : Promise.resolve(null),
        api(server, token, "GET", `/rest/agile/1.0/sprint/${encodeURIComponent(sprintId)}/issue`, {
          query: {
            startAt: String(startAt),
            maxResults: String(BOARD_PAGE_SIZE),
            fields: BOARD_FIELDS,
            ...extra ? { jql: extra } : {}
          }
        })
      ]);
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const configured = parseColumns(config);
      const columns = enrichColumns(configured.length > 0 ? configured : categoryFallbackColumns(), issues);
      const name = (isRecord4(sprint) ? textOf(sprint.name)?.trim() : null) || containerName || `Sprint ${sprintId}`;
      const location = isRecord4(info) && isRecord4(info.location) ? info.location : null;
      const scopeProjectKey = location ? normalizeProjectKey(location.projectKey) : null;
      return remember({ scope: { id: containerId, name: truncate(name, 256), kind: "sprint", projectKey: scopeProjectKey }, columns, issues, paging: page.paging });
    }
    const projectKey = normalizeProjectKey(containerId);
    if (filterMatch || containerId === "all") {
      const filterId = filterMatch ? filterMatch[1] : null;
      const base = filterId ? `filter = ${filterId}` : "";
      const issuePayload = await api(server, token, "GET", "/rest/api/2/search", {
        query: {
          jql: finalJql(base, queryJql),
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE),
          fields: BOARD_FIELDS
        }
      });
      const page = issuePageOf(issuePayload, server, startAt);
      const issues = page.issues;
      const columns = enrichColumns(categoryFallbackColumns(), issues);
      const fallbackName = filterId ? `Filter ${filterId}` : "All issues";
      return remember({
        scope: {
          id: containerId,
          name: truncate(containerName || fallbackName, 256),
          kind: filterId ? "filter" : "all",
          projectKey: dominantProjectKeyOf(issues)
        },
        columns,
        issues,
        paging: page.paging
      });
    }
    if (!projectKey)
      throw new EditingError("Choose a valid Jira board, sprint or project.", 400, "INVALID");
    const [statusPayload, issuePayload] = await Promise.all([
      api(server, token, "GET", `/rest/api/2/project/${encodeURIComponent(projectKey)}/statuses`).catch(() => null),
      api(server, token, "GET", "/rest/api/2/search", {
        query: {
          jql: finalJql(`project = ${projectKey}`, queryJql),
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE),
          fields: BOARD_FIELDS
        }
      })
    ]);
    const page = issuePageOf(issuePayload, server, startAt);
    const issues = page.issues;
    const statuses = [];
    if (Array.isArray(statusPayload)) {
      for (const issueType of statusPayload) {
        if (!isRecord4(issueType) || !Array.isArray(issueType.statuses))
          continue;
        for (const raw of issueType.statuses) {
          if (!isRecord4(raw))
            continue;
          const id = idOf(raw.id);
          if (id === "" || statuses.some((status) => status.id === id))
            continue;
          const name = textOf(raw.name)?.trim() || id;
          statuses.push({ id, name: truncate(name, 128), category: mapStatusCategory(raw.statusCategory) });
        }
      }
    }
    const columns = categoryFallbackColumns().map((column) => {
      const matches = statuses.filter((status) => status.category !== null && column.categories.includes(status.category));
      return {
        ...column,
        statusIds: matches.map((status) => status.id),
        statusNames: matches.map((status) => status.name)
      };
    });
    const projectName = containerName || projectKey;
    return remember({
      scope: { id: projectKey, name: truncate(projectName, 256), kind: "project", projectKey },
      columns: enrichColumns(columns, issues),
      issues,
      paging: page.paging
    });
  };
  return { [EDIT_ROUTES.board]: board };
};

// service/editing/board-scopes.ts
var BOARD_PAGE_SIZE2 = 50;
var PROJECT_PAGE_SIZE = 100;
var SPRINT_BOARD_BUDGET = 5;
var MAX_QUERY = 128;
var idOf2 = (value) => {
  if (typeof value === "number" && Number.isFinite(value))
    return String(value);
  return typeof value === "string" ? value.trim() : "";
};
var fold = (value) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
var parseBoard = (raw) => {
  if (!isRecord2(raw))
    return null;
  const id = idOf2(raw.id);
  const name = textOf(raw.name)?.trim() ?? "";
  if (!/^\d+$/.test(id) || name === "")
    return null;
  const location = isRecord2(raw.location) ? raw.location : null;
  const projectKey = location ? normalizeProjectKey(location.projectKey) : null;
  const projectName = location ? textOf(location.projectName)?.trim() ?? null : null;
  const parent = projectKey !== null || projectName !== null ? { id: projectKey ?? name, key: projectKey, name: projectName ?? projectKey ?? name } : null;
  return {
    container: {
      id: `board-${id}`,
      key: null,
      name: truncate(name, 256),
      kind: "board",
      ...parent ? { parent } : {}
    },
    projectKey,
    type: textOf(raw.type)?.trim() ?? ""
  };
};
var parseSprint = (raw, board) => {
  if (!isRecord2(raw))
    return null;
  const id = idOf2(raw.id);
  const name = textOf(raw.name)?.trim() ?? "";
  if (!/^\d+$/.test(id) || name === "")
    return null;
  return {
    id: `sprint-${id}`,
    key: null,
    name: truncate(name, 256),
    kind: "sprint",
    parent: { id: board.id, key: null, name: board.name }
  };
};
var createBoardScopeHandlers = (ctx) => {
  const { api, readToken, loadProjects } = ctx;
  const boardScopes = async (input) => {
    if (!isRecord2(input))
      throw new EditingError("Invalid board scope request.", 400, "BAD_REQUEST");
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const query = typeof input.query === "string" ? input.query.trim().slice(0, MAX_QUERY) : "";
    const rawStart = typeof input.startAt === "number" && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const issuePath = typeof input.issueUrl === "string" ? (() => {
      try {
        return new URL(input.issueUrl).pathname;
      } catch {
        return "";
      }
    })() : "";
    const issueKeyMatch = /\/browse\/([A-Za-z][A-Za-z0-9_]*)-(\d+)\/?$/i.exec(issuePath);
    const issueProjectKey = issueKeyMatch?.[1] ? normalizeProjectKey(issueKeyMatch[1]) : null;
    const token = await readToken(server);
    const [projectsResult, boardResult] = await Promise.allSettled([
      loadProjects(server, token),
      api(server, token, "GET", "/rest/agile/1.0/board", {
        query: {
          startAt: String(startAt),
          maxResults: String(BOARD_PAGE_SIZE2),
          ...query !== "" ? { name: query } : {}
        }
      })
    ]);
    let projectList = projectsResult.status === "fulfilled" ? projectsResult.value : [];
    if (issueProjectKey && !projectList.some((project) => project.key === issueProjectKey)) {
      try {
        const raw = await api(server, token, "GET", `/rest/api/2/project/${encodeURIComponent(issueProjectKey)}`);
        const key = isRecord2(raw) ? normalizeProjectKey(raw.key) : null;
        const name = isRecord2(raw) ? textOf(raw.name)?.trim() ?? "" : "";
        projectList = [{ key: key ?? issueProjectKey, name: truncate(name || issueProjectKey, 256) }, ...projectList];
      } catch {
        projectList = [{ key: issueProjectKey, name: issueProjectKey }, ...projectList];
      }
    }
    const foldedQuery = fold(query);
    const tokens = foldedQuery.split(/\s+/).filter((tokenText) => tokenText !== "");
    const matchingProjects = projectList.filter((project) => tokens.length === 0 || tokens.every((tokenText) => fold(`${project.key} ${project.name}`).includes(tokenText))).sort((left, right) => {
      if (issueProjectKey && left.key === issueProjectKey)
        return -1;
      if (issueProjectKey && right.key === issueProjectKey)
        return 1;
      return left.key.localeCompare(right.key);
    });
    const projects = matchingProjects.slice(0, PROJECT_PAGE_SIZE).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: "project"
    }));
    const parsedBoards = [];
    let hasMoreBoards = false;
    let nextBoardStartAt = null;
    if (boardResult.status === "fulfilled") {
      const payload = boardResult.value;
      const values = isRecord2(payload) && Array.isArray(payload.values) ? payload.values : [];
      for (const raw of values) {
        const board = parseBoard(raw);
        if (board)
          parsedBoards.push(board);
      }
      if (isRecord2(payload)) {
        if (typeof payload.isLast === "boolean")
          hasMoreBoards = !payload.isLast;
        else if (typeof payload.total === "number" && Number.isFinite(payload.total))
          hasMoreBoards = startAt + values.length < payload.total;
        else
          hasMoreBoards = values.length >= BOARD_PAGE_SIZE2;
      }
      if (hasMoreBoards && values.length > 0)
        nextBoardStartAt = startAt + values.length;
      else
        hasMoreBoards = false;
    } else if (projectsResult.status === "rejected" && startAt === 0) {
      throw boardResult.reason instanceof EditingError ? boardResult.reason : new EditingError("Jira did not return boards for this scope.", 502, "JIRA_MALFORMED");
    }
    const scrumBoards = parsedBoards.filter((board) => board.type !== "simple" && board.type !== "kanban").sort((left, right) => {
      const leftFocus = issueProjectKey !== null && left.projectKey === issueProjectKey ? 0 : 1;
      const rightFocus = issueProjectKey !== null && right.projectKey === issueProjectKey ? 0 : 1;
      return leftFocus - rightFocus;
    }).slice(0, SPRINT_BOARD_BUDGET);
    const sprintLists = await Promise.all(scrumBoards.map(async (board) => {
      try {
        const payload = await api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(board.container.id.slice("board-".length))}/sprint`, {
          query: { state: "active", maxResults: "50" }
        });
        if (!isRecord2(payload) || !Array.isArray(payload.values))
          return [];
        return payload.values.map((raw) => parseSprint(raw, board.container)).filter((sprint) => sprint !== null);
      } catch {
        return [];
      }
    }));
    const sprints = sprintLists.flat();
    return {
      boards: parsedBoards.map((board) => board.container),
      sprints,
      projects,
      hasMoreBoards,
      nextBoardStartAt
    };
  };
  return { [EDIT_ROUTES.boardScopes]: boardScopes };
};

// service/editing/comments.ts
var createCommentHandlers = (ctx) => {
  const { api, parseTarget, readToken } = ctx;
  const comment = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const markdown = isRecord2(input) && typeof input.body === "string" ? input.body.trim() : "";
    if (markdown === "")
      throw new EditingError("A comment cannot be empty.", 400, "INVALID");
    const body = markdownToWiki(markdown).trim() || markdown;
    const created = await api(server, token, "POST", `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, {
      body: { body }
    });
    const commentId = isRecord2(created) && created.id !== undefined && created.id !== null ? String(created.id) : "";
    if (commentId === "")
      throw new EditingError("Jira created the comment but answered no id.", 502, "JIRA_MALFORMED");
    return { identifier: key, commentId };
  };
  const comments = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const rawStart = isRecord2(input) && typeof input.startAt === "number" && Number.isFinite(input.startAt) ? Math.floor(input.startAt) : 0;
    const startAt = Math.max(0, rawStart);
    const pageSize = 50;
    const payload = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/comment`, {
      query: { startAt: String(startAt), maxResults: String(pageSize), orderBy: "-created" }
    });
    const rawList = isRecord2(payload) && Array.isArray(payload.comments) ? payload.comments : [];
    const pageComments = [];
    for (const entry of rawList) {
      if (!isRecord2(entry))
        continue;
      const rawId = entry.id ?? "";
      const id = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
      if (id === "")
        continue;
      const authorRaw = isRecord2(entry.author) ? entry.author : null;
      const authorName = authorRaw ? textOf(authorRaw.displayName)?.trim() ?? textOf(authorRaw.name)?.trim() ?? null : null;
      pageComments.push({
        id: truncate(id, 1024),
        body: truncate(wikiToMarkdown(textOf(entry.body) ?? ""), 65536),
        createdAt: textOf(entry.created),
        author: authorName ? { name: authorName, avatarUrl: null } : null
      });
    }
    pageComments.reverse();
    const rawTotal = isRecord2(payload) && typeof payload.total === "number" && Number.isFinite(payload.total) && payload.total >= 0 ? Math.floor(payload.total) : null;
    const total = rawTotal ?? startAt + rawList.length;
    const hasMore = pageComments.length > 0 && startAt + rawList.length < total;
    return {
      identifier: key,
      comments: pageComments,
      total,
      hasMore,
      nextStartAt: hasMore ? startAt + rawList.length : null
    };
  };
  const commentIdOf = (input) => {
    const raw = isRecord2(input) ? input.commentId ?? input.id : null;
    const id = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
    if (!/^\d+$/.test(id) || id.length > 64)
      throw new EditingError("A valid Jira comment id is required.", 400, "INVALID");
    return id;
  };
  const commentUpdate = async (input) => {
    const { key, server } = parseTarget(input);
    const commentId = commentIdOf(input);
    const token = await readToken(server);
    const markdown = isRecord2(input) && typeof input.body === "string" ? input.body.trim() : "";
    if (markdown === "")
      throw new EditingError("A comment cannot be empty.", 400, "INVALID");
    const body = markdownToWiki(markdown).trim() || markdown;
    await api(server, token, "PUT", `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${encodeURIComponent(commentId)}`, {
      body: { body }
    });
    return { identifier: key, commentId, updated: true };
  };
  const commentDelete = async (input) => {
    const { key, server } = parseTarget(input);
    const commentId = commentIdOf(input);
    const token = await readToken(server);
    await api(server, token, "DELETE", `/rest/api/2/issue/${encodeURIComponent(key)}/comment/${encodeURIComponent(commentId)}`);
    return { identifier: key, commentId, deleted: true };
  };
  return {
    [EDIT_ROUTES.comment]: comment,
    [EDIT_ROUTES.comments]: comments,
    [EDIT_ROUTES.commentUpdate]: commentUpdate,
    [EDIT_ROUTES.commentDelete]: commentDelete
  };
};

// service/editing/containers.ts
var createContainerHandlers = (ctx) => {
  const { api, readToken, loadProjects } = ctx;
  const containerCache = new Map;
  const containers = async (input) => {
    const issueUrl = isRecord2(input) ? input.issueUrl : null;
    const server = instanceFromIssueUrl(issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    const cached = containerCache.get(server);
    if (cached && cached.expiresAt > Date.now())
      return { containers: cached.containers };
    const token = await readToken(server);
    const issueKeyMatch = typeof issueUrl === "string" ? /\/browse\/([A-Za-z][A-Za-z0-9_]*)-\d+\/?$/i.exec((() => {
      try {
        return new URL(issueUrl).pathname;
      } catch {
        return "";
      }
    })()) : null;
    const issueProjectKey = issueKeyMatch?.[1] ? normalizeProjectKey(issueKeyMatch[1]) : null;
    const loadedProjects = await loadProjects(server, token);
    const projectList = [...loadedProjects];
    if (issueProjectKey && !projectList.some((project) => project.key === issueProjectKey)) {
      try {
        const raw = await api(server, token, "GET", `/rest/api/2/project/${encodeURIComponent(issueProjectKey)}`);
        const key = isRecord2(raw) ? normalizeProjectKey(raw.key) : null;
        const name = isRecord2(raw) ? textOf(raw.name)?.trim() ?? "" : "";
        if (key && name !== "")
          projectList.unshift({ key, name: truncate(name, 256) });
        else
          projectList.unshift({ key: issueProjectKey, name: issueProjectKey });
      } catch {
        projectList.unshift({ key: issueProjectKey, name: issueProjectKey });
      }
    }
    const result = projectList.slice(0, 500).map((project) => ({
      id: project.key,
      key: project.key,
      name: project.name,
      kind: "project"
    }));
    const boards = [];
    const addBoards = (payload, focus = false) => {
      if (!isRecord2(payload) || !Array.isArray(payload.values))
        return;
      for (const raw of payload.values) {
        if (!isRecord2(raw))
          continue;
        const rawId = typeof raw.id === "number" ? String(raw.id) : textOf(raw.id);
        const id = rawId?.trim() ?? "";
        const name = textOf(raw.name)?.trim() ?? "";
        if (!/^\d+$/.test(id) || name === "")
          continue;
        const existing = boards.find((board) => board.id === id);
        if (existing) {
          if (focus)
            existing.focus = true;
          continue;
        }
        const location = isRecord2(raw.location) ? raw.location : null;
        boards.push({
          id,
          name: truncate(name, 256),
          type: textOf(raw.type)?.trim() ?? "",
          projectKey: location ? normalizeProjectKey(location.projectKey) : null,
          projectName: location ? textOf(location.projectName)?.trim() ?? null : null,
          ...focus ? { focus: true } : {}
        });
        if (boards.length >= 300)
          break;
      }
    };
    for (let startAt = 0;startAt < 300 && boards.length < 300; startAt += 50) {
      let payload;
      try {
        payload = await api(server, token, "GET", "/rest/agile/1.0/board", {
          query: { startAt: String(startAt), maxResults: "50" }
        });
      } catch {
        break;
      }
      addBoards(payload);
      if (!isRecord2(payload) || !Array.isArray(payload.values) || payload.values.length < 50 || payload.isLast === true)
        break;
    }
    if (issueProjectKey) {
      try {
        const focusPayload = await api(server, token, "GET", "/rest/agile/1.0/board", {
          query: { projectKeyOrId: issueProjectKey, startAt: "0", maxResults: "50" }
        });
        addBoards(focusPayload, true);
      } catch {}
    }
    for (const board of boards) {
      const parent = board.projectKey !== null || board.projectName !== null ? {
        id: board.projectKey ?? board.name,
        key: board.projectKey,
        name: board.projectName ?? board.projectKey ?? board.name
      } : null;
      result.push({
        id: `board-${board.id}`,
        key: null,
        name: board.name,
        kind: "board",
        ...parent ? { parent } : {}
      });
    }
    const scrumCandidates = boards.filter((board) => board.type !== "simple" && board.type !== "kanban");
    const focusScrum = scrumCandidates.filter((board) => board.focus || issueProjectKey !== null && board.projectKey === issueProjectKey);
    const previousScrum = scrumCandidates.slice(0, 25);
    const scrumBoards = [...new Map([...focusScrum, ...previousScrum].map((board) => [board.id, board])).values()].slice(0, 40);
    const sprintLists = await Promise.all(scrumBoards.map(async (board) => {
      try {
        const payload = await api(server, token, "GET", `/rest/agile/1.0/board/${encodeURIComponent(board.id)}/sprint`, {
          query: { state: "active", maxResults: "50" }
        });
        if (!isRecord2(payload) || !Array.isArray(payload.values))
          return [];
        const sprints = [];
        for (const raw of payload.values) {
          if (!isRecord2(raw))
            continue;
          const rawId = typeof raw.id === "number" ? String(raw.id) : textOf(raw.id);
          const id = rawId?.trim() ?? "";
          const name = textOf(raw.name)?.trim() ?? "";
          if (!/^\d+$/.test(id) || name === "")
            continue;
          sprints.push({ id, name: truncate(name, 256) });
          if (sprints.length >= 50)
            break;
        }
        return sprints;
      } catch {
        return [];
      }
    }));
    for (let index = 0;index < scrumBoards.length; index += 1) {
      const board = scrumBoards[index];
      if (!board)
        continue;
      for (const sprint of sprintLists[index] ?? []) {
        result.push({
          id: `sprint-${sprint.id}`,
          key: null,
          name: sprint.name,
          kind: "sprint",
          parent: { id: `board-${board.id}`, key: null, name: board.name }
        });
      }
    }
    const agile = result.filter((container) => container.kind !== "project");
    const projectsOnly = result.filter((container) => container.kind === "project").slice(0, 500);
    const containers = [...agile, ...projectsOnly];
    rememberCapped(containerCache, server, { containers, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return { containers };
  };
  return { [EDIT_ROUTES.containers]: containers };
};

// service/editing/fields-schema.ts
var customType = (raw) => {
  if (!isRecord2(raw) || !isRecord2(raw.schema))
    return "";
  return typeof raw.schema.custom === "string" ? raw.schema.custom.toLowerCase() : "";
};
var mapFieldKind = (raw) => {
  if (!isRecord2(raw))
    return "text";
  const schema = isRecord2(raw.schema) ? raw.schema : {};
  const type = typeof schema.type === "string" ? schema.type.toLowerCase() : "";
  const custom = customType(raw);
  const items = isRecord2(schema.items) && typeof schema.items.type === "string" ? schema.items.type.toLowerCase() : "";
  const itemsCustom = isRecord2(schema.items) ? customType({ schema: schema.items }) : "";
  if (custom.includes("textarea"))
    return "textarea";
  if (custom.includes("multiselect") || custom.includes("multicheckboxes"))
    return "multiselect";
  if (custom.includes("select") || custom.includes("radiobuttons"))
    return "select";
  if (custom.includes("userpicker"))
    return "user";
  if (type === "array") {
    if (items === "option" || items === "component" || items === "version" || items === "user" || itemsCustom !== "") {
      return items === "string" || items === "number" ? "text" : "multiselect";
    }
    return "multiselect";
  }
  if (type === "option" || type === "priority")
    return "select";
  if (type === "number")
    return "number";
  if (type === "date" || type === "datetime")
    return "date";
  if (type === "user")
    return "user";
  if (type === "string")
    return custom.includes("textfield") ? "text" : "text";
  return "text";
};
var fieldDefinitionOf = (raw, id, fallbackName) => {
  const name = (isRecord2(raw) ? textOf(raw.name) : null) ?? fallbackName ?? id;
  const required = isRecord2(raw) && raw.required === true;
  const options = optionsOf(isRecord2(raw) ? raw.allowedValues : undefined);
  return { name: truncate(name, 256), kind: mapFieldKind(raw), required, options };
};
var valueOfRecord = (raw) => {
  if (typeof raw === "string")
    return raw;
  if (typeof raw === "number" && Number.isFinite(raw))
    return String(raw);
  if (isRecord2(raw)) {
    return textOf(raw.id) ?? textOf(raw.name) ?? textOf(raw.key) ?? textOf(raw.displayName) ?? textOf(raw.value) ?? "";
  }
  return "";
};
var optionIdFor = (options, rawId, rawName) => {
  const direct = options.find((option) => option.id === rawId);
  if (direct)
    return direct.id;
  if (rawName) {
    const byName = options.find((option) => option.name.toLowerCase() === rawName.toLowerCase());
    if (byName)
      return byName.id;
  }
  return rawId;
};
var fieldValueOf = (definition, raw) => {
  if (raw === null || raw === undefined)
    return { value: "", selected: [] };
  if (definition.kind === "multiselect") {
    const entries = Array.isArray(raw) ? raw : [raw];
    const selected = [];
    for (const entry of entries) {
      const id = valueOfRecord(entry).trim();
      if (id === "")
        continue;
      const name = isRecord2(entry) ? textOf(entry.name) ?? undefined : undefined;
      const resolved = optionIdFor(definition.options, id, name);
      if (!selected.includes(resolved))
        selected.push(resolved);
      if (selected.length >= 100)
        break;
    }
    return { value: truncate(selected.join(", "), 4000), selected };
  }
  if (definition.kind === "select") {
    const name = isRecord2(raw) ? textOf(raw.name) ?? undefined : undefined;
    const id = valueOfRecord(raw).trim();
    return { value: id === "" ? "" : truncate(optionIdFor(definition.options, id, name), 128), selected: [] };
  }
  if (definition.kind === "user") {
    return { value: truncate(valueOfRecord(raw).trim(), 128), selected: [] };
  }
  if (definition.kind === "date") {
    const value = valueOfRecord(raw).trim();
    return { value: value.length >= 10 ? value.slice(0, 10) : value, selected: [] };
  }
  if (definition.kind === "textarea") {
    return { value: truncate(wikiToMarkdown(valueOfRecord(raw)), 32767), selected: [] };
  }
  return { value: truncate(valueOfRecord(raw), 32767), selected: [] };
};
var serializeFieldValue = (definition, raw) => {
  const missing = () => {
    throw new EditingError(`${definition.name} is required.`, 400, "INVALID");
  };
  const empty = raw === null || raw === undefined || typeof raw === "string" && raw.trim() === "";
  if (definition.kind === "multiselect") {
    const values = Array.isArray(raw) ? raw.filter((entry) => typeof entry === "string" && entry.trim() !== "") : typeof raw === "string" && raw.trim() !== "" ? [raw.trim()] : [];
    if (values.length === 0 && definition.required)
      missing();
    return values.map((id) => ({ id: truncate(id.trim(), 128) }));
  }
  if (empty) {
    if (definition.required)
      missing();
    return null;
  }
  if (definition.kind === "select") {
    const id = typeof raw === "number" ? String(raw) : String(raw).trim();
    if (id === "")
      missing();
    return { id: truncate(id, 128) };
  }
  if (definition.kind === "user") {
    const username = String(raw).trim();
    if (username === "")
      missing();
    return { name: truncate(username, 128) };
  }
  if (definition.kind === "number") {
    const value = typeof raw === "number" ? raw : Number(String(raw).trim());
    if (!Number.isFinite(value))
      throw new EditingError(`${definition.name} must be a number.`, 400, "INVALID");
    return value;
  }
  if (definition.kind === "date") {
    const value = String(raw).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new EditingError(`${definition.name} must be a date in YYYY-MM-DD format.`, 400, "INVALID");
    }
    return value;
  }
  const text = String(raw).trim();
  if (text === "")
    missing();
  if (definition.kind === "textarea")
    return truncate(markdownToWiki(text).trim() || text, 32767);
  return truncate(text, 32767);
};

// service/editing/create.ts
var CORE_FIELD_ORDER = ["summary", "description", "priority", "assignee", "reporter", "labels", "duedate", "components", "fixVersions"];
var EXCLUDED_FIELDS = new Set(["project", "issuetype", "attachment", "comment", "worklog"]);
var parseCreateTypes = (payload, projectKey) => {
  if (!isRecord2(payload) || !Array.isArray(payload.projects)) {
    throw new EditingError("Jira answered an invalid create metadata response.", 502, "JIRA_MALFORMED");
  }
  const project = payload.projects.filter(isRecord2).find((entry) => {
    const key = textOf(entry.key);
    return key !== null && key.toUpperCase() === projectKey;
  }) ?? payload.projects.filter(isRecord2)[0];
  const rawTypes = isRecord2(project) && Array.isArray(project.issuetypes) ? project.issuetypes : null;
  if (!rawTypes)
    throw new EditingError("Jira answered no issue types for this project.", 502, "JIRA_MALFORMED");
  const types = [];
  for (const raw of rawTypes) {
    if (!isRecord2(raw))
      continue;
    const id = raw.id === undefined || raw.id === null ? "" : String(raw.id).trim();
    const name = textOf(raw.name)?.trim() ?? "";
    if (id === "" || name === "")
      continue;
    types.push({ id, name, fields: isRecord2(raw.fields) ? raw.fields : {} });
    if (types.length >= 100)
      break;
  }
  if (types.length === 0)
    throw new EditingError("Jira answered no issue types for this project.", 502, "JIRA_MALFORMED");
  return types;
};
var typeValuesOf = (payload) => {
  if (Array.isArray(payload))
    return payload;
  if (!isRecord2(payload))
    return null;
  if (Array.isArray(payload.values))
    return payload.values;
  if (Array.isArray(payload.issueTypes))
    return payload.issueTypes;
  if (isRecord2(payload.issueTypes) && Array.isArray(payload.issueTypes.values))
    return payload.issueTypes.values;
  return null;
};
var fieldValuesOf = (payload) => {
  if (Array.isArray(payload))
    return payload;
  if (!isRecord2(payload))
    return null;
  if (Array.isArray(payload.values))
    return payload.values;
  if (Array.isArray(payload.fields))
    return payload.fields;
  if (Array.isArray(payload.results))
    return payload.results;
  return null;
};
var pageFlags = (payload, received) => {
  if (!isRecord2(payload))
    return { last: received < 50, total: null };
  const total = typeof payload.total === "number" && Number.isFinite(payload.total) && payload.total >= 0 ? payload.total : null;
  const last = payload.isLast === true || payload.last === true;
  return { last: last || total === null && received < 50, total };
};
var parseTypeSummaries = (payload) => {
  const values = typeValuesOf(payload);
  if (!values)
    return null;
  const seen = new Set;
  const list = [];
  for (const raw of values) {
    if (!isRecord2(raw))
      continue;
    const id = raw.id === undefined || raw.id === null ? "" : String(raw.id).trim();
    const name = textOf(raw.name)?.trim() ?? "";
    if (id === "" || name === "" || seen.has(id))
      continue;
    seen.add(id);
    list.push({ id, name: truncate(name, 256) });
    if (list.length >= 100)
      break;
  }
  return list;
};
var parseNewFields = (payload) => {
  if (isRecord2(payload) && isRecord2(payload.fields))
    return payload.fields;
  const values = fieldValuesOf(payload);
  if (!values)
    return null;
  const fields = {};
  for (const raw of values) {
    if (!isRecord2(raw))
      continue;
    const id = raw.fieldId !== undefined && raw.fieldId !== null ? String(raw.fieldId).trim() : textOf(raw.key) ?? textOf(raw.id) ?? "";
    if (id === "" || id in fields)
      continue;
    fields[id] = raw;
    if (Object.keys(fields).length >= 500)
      break;
  }
  return fields;
};
var pickType = (types, requested) => {
  const raw = requested.trim();
  if (raw === "")
    return types[0] ?? null;
  return types.find((type) => type.id === raw) ?? types.find((type) => type.name.toLowerCase() === raw.toLowerCase()) ?? null;
};
var pickTypeOption = (types, requested) => {
  const raw = requested.trim();
  if (raw === "")
    return types[0] ?? null;
  return types.find((type) => type.id === raw) ?? types.find((type) => type.name.toLowerCase() === raw.toLowerCase()) ?? null;
};
var createFieldName = (id, raw, names) => {
  const direct = isRecord2(raw) ? textOf(raw.name) : null;
  if (direct)
    return direct;
  const fallback = names.get(id) ?? id;
  return id === "summary" ? "Summary" : id === "description" ? "Description" : id === "duedate" ? "Due date" : fallback;
};
var createCreateHandlers = (ctx) => {
  const { api, parseServer, readToken, loadFieldCatalog, loadProjects } = ctx;
  const loadOldTypes = async (server, token, projectKey) => {
    const payload = await api(server, token, "GET", "/rest/api/2/issue/createmeta", {
      query: { projectKeys: projectKey, expand: "projects.issuetypes.fields" }
    });
    return parseCreateTypes(payload, projectKey);
  };
  const loadNewIssueTypes = async (server, token, projectKey) => {
    const base = `/rest/api/2/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`;
    const types = [];
    const seen = new Set;
    let startAt = 0;
    for (let page = 0;page < 4; page += 1) {
      const payload = await api(server, token, "GET", base, {
        query: { startAt: String(startAt), maxResults: "50" }
      });
      const pageTypes = parseTypeSummaries(payload);
      if (!pageTypes)
        throw new EditingError("Jira answered invalid create metadata for this project.", 502, "JIRA_MALFORMED");
      for (const type of pageTypes) {
        if (seen.has(type.id))
          continue;
        seen.add(type.id);
        types.push(type);
        if (types.length >= 100)
          break;
      }
      if (types.length >= 100)
        break;
      const flags = pageFlags(payload, pageTypes.length);
      const received = Array.isArray(typeValuesOf(payload)) ? typeValuesOf(payload)?.length ?? 0 : 0;
      startAt += received;
      if (received === 0 || flags.last || (flags.total !== null ? startAt >= flags.total : received < 50))
        break;
    }
    if (types.length === 0) {
      throw new EditingError(`Jira returned no issue types for ${projectKey}. Check that the editing token has Create Issues permission in this project.`, 403, "NO_CREATE_PERMISSION");
    }
    return types;
  };
  const loadNewFields = async (server, token, projectKey, issueTypeId) => {
    const path = `/rest/api/2/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}`;
    const fields = {};
    let startAt = 0;
    for (let page = 0;page < 8; page += 1) {
      const payload = await api(server, token, "GET", path, {
        query: { startAt: String(startAt), maxResults: "50" }
      });
      const parsed = parseNewFields(payload);
      if (!parsed)
        throw new EditingError("Jira answered invalid create fields for this issue type.", 502, "JIRA_MALFORMED");
      const objectPayload = isRecord2(payload) && isRecord2(payload.fields);
      let received = 0;
      let added = 0;
      for (const [id, raw] of Object.entries(parsed)) {
        received += 1;
        if (id in fields)
          continue;
        fields[id] = raw;
        added += 1;
        if (Object.keys(fields).length >= 500)
          break;
      }
      if (Object.keys(fields).length >= 500 || objectPayload)
        break;
      const flags = pageFlags(payload, received);
      startAt += received;
      if (received === 0 || flags.last || (flags.total !== null ? startAt >= flags.total : received < 50))
        break;
      if (added === 0)
        break;
    }
    return fields;
  };
  const loadSelection = async (server, token, projectKey, requestedType) => {
    let legacy = null;
    try {
      legacy = await loadOldTypes(server, token, projectKey);
    } catch (error) {
      if (!(error instanceof EditingError) || error.status !== 404 && error.status !== 405)
        throw error;
    }
    if (legacy) {
      const selectedType = pickType(legacy, requestedType);
      if (!selectedType)
        throw new EditingError("That Jira issue type is not available in this project.", 400, "INVALID");
      return {
        issueTypes: legacy.map((type) => ({ id: type.id, name: type.name })),
        selectedType
      };
    }
    const issueTypes = await loadNewIssueTypes(server, token, projectKey);
    const selected = pickTypeOption(issueTypes, requestedType);
    if (!selected)
      throw new EditingError("That Jira issue type is not available in this project.", 400, "INVALID");
    const fields = await loadNewFields(server, token, projectKey, selected.id);
    return {
      issueTypes,
      selectedType: { id: selected.id, name: selected.name, fields }
    };
  };
  const createMeta = async (input) => {
    const server = parseServer(input);
    const token = await readToken(server);
    const [projects, catalog] = await Promise.all([
      loadProjects(server, token),
      loadFieldCatalog(server, token)
    ]);
    const requestedProject = isRecord2(input) && typeof input.project === "string" ? normalizeProjectKey(input.project) : null;
    const requestedType = isRecord2(input) && typeof input.issueType === "string" ? input.issueType : "";
    let project = null;
    let projectList = [...projects];
    let selection = null;
    if (requestedProject) {
      project = projects.find((entry) => entry.key === requestedProject) ?? null;
      if (project) {
        selection = await loadSelection(server, token, project.key, requestedType);
      } else {
        try {
          selection = await loadSelection(server, token, requestedProject, requestedType);
          project = { key: requestedProject, name: requestedProject };
          projectList = [...projects, project].sort((left, right) => left.key.localeCompare(right.key));
        } catch (error) {
          if (projects.length === 0)
            throw error;
          project = projects[0] ?? null;
          if (!project)
            throw error;
          selection = await loadSelection(server, token, project.key, requestedType);
        }
      }
    } else {
      project = projects[0] ?? null;
      if (!project)
        throw new EditingError("Jira returned no projects this account can create issues in.", 400, "NO_PROJECTS");
      selection = await loadSelection(server, token, project.key, requestedType);
    }
    if (!project || !selection)
      throw new EditingError("Jira returned no projects this account can create issues in.", 400, "NO_PROJECTS");
    const { issueTypes, selectedType } = selection;
    const fields = [];
    const rawFields = selectedType.fields;
    for (const [id, raw] of Object.entries(rawFields)) {
      if (EXCLUDED_FIELDS.has(id) || id === "project" || id === "issuetype")
        continue;
      const isRequired = isRecord2(raw) && raw.required === true;
      const isCore = CORE_FIELD_ORDER.includes(id);
      const isCustom = isCustomFieldId(id);
      if (!isRequired && !isCore && !isCustom)
        continue;
      const definition = fieldDefinitionOf(raw, id, catalog.names.get(id));
      const value = fieldValueOf(definition, isRecord2(raw) ? raw.defaultValue : undefined);
      fields.push({
        id,
        name: createFieldName(id, raw, catalog.names),
        kind: definition.kind,
        required: definition.required,
        value: value.value,
        selected: value.selected,
        options: definition.options
      });
    }
    if (!fields.some((field) => field.id === "summary")) {
      fields.unshift({ id: "summary", name: "Summary", kind: "text", required: true, value: "", selected: [], options: [] });
    }
    const rank = (field) => {
      if (field.id === "summary")
        return -2;
      if (field.required)
        return -1;
      const index = CORE_FIELD_ORDER.indexOf(field.id);
      return index >= 0 ? index : 100;
    };
    fields.sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    if (fields.length > 80)
      fields.length = 80;
    return {
      projects: projectList.map((entry) => ({ key: entry.key, name: entry.name })),
      projectKey: project.key,
      issueTypes,
      issueTypeId: selectedType.id,
      fields
    };
  };
  const create = async (input) => {
    if (!isRecord2(input))
      throw new EditingError("Invalid create request.", 400, "BAD_REQUEST");
    const server = parseServer(input);
    const token = await readToken(server);
    const projectKey = normalizeProjectKey(input.project);
    if (!projectKey)
      throw new EditingError("Choose a Jira project.", 400, "INVALID");
    const issueTypeId = typeof input.issueType === "string" ? input.issueType.trim() : "";
    if (issueTypeId === "")
      throw new EditingError("Choose an issue type.", 400, "INVALID");
    const rawFields = isRecord2(input.fields) ? input.fields : {};
    const [selection, catalog] = await Promise.all([
      loadSelection(server, token, projectKey, issueTypeId),
      loadFieldCatalog(server, token)
    ]);
    const selectedType = selection.selectedType;
    const typeFields = selectedType.fields;
    const payload = {
      project: { key: projectKey },
      issuetype: { id: selectedType.id }
    };
    const names = new Map(catalog.names);
    for (const [id, raw] of Object.entries(typeFields)) {
      if (!isCustomFieldId(id))
        continue;
      const name = isRecord2(raw) ? textOf(raw.name) : null;
      if (name)
        names.set(id, name);
    }
    for (const [id, rawValue] of Object.entries(rawFields)) {
      if (id === "project" || id === "issuetype")
        continue;
      const rawDef = typeFields[id];
      if (!rawDef) {
        if (id === "summary") {
          const summary = typeof rawValue === "string" ? rawValue.trim() : "";
          if (summary === "")
            throw new EditingError("Summary is required.", 400, "INVALID");
          payload.summary = truncate(summary, 4096);
          continue;
        }
        throw new EditingError(`Field ${id} is not on the create screen for this issue type.`, 400, "INVALID");
      }
      const definition = fieldDefinitionOf(rawDef, id, catalog.names.get(id));
      const label = createFieldName(id, rawDef, catalog.names);
      if (id === "summary") {
        const summary = typeof rawValue === "string" ? rawValue.trim() : "";
        if (summary === "")
          throw new EditingError("Summary is required.", 400, "INVALID");
        payload.summary = truncate(summary, 4096);
      } else if (id === "description") {
        const markdown = typeof rawValue === "string" ? rawValue.trim() : "";
        payload.description = markdown === "" ? null : markdownToWiki(markdown);
      } else if (id === "labels") {
        payload.labels = parseLabels(rawValue);
      } else if (id === "components" || id === "fixVersions") {
        const ids = Array.isArray(rawValue) ? rawValue.filter((value) => typeof value === "string" && value.trim() !== "") : [];
        payload[id] = ids.map((value) => ({ id: truncate(value.trim(), 128) }));
      } else {
        try {
          payload[id] = serializeFieldValue(definition, rawValue);
        } catch (error) {
          if (error instanceof EditingError && error.code === "INVALID" && error.message.startsWith(label))
            throw error;
          if (error instanceof EditingError)
            throw new EditingError(`${label}: ${error.message}`, error.status, error.code);
          throw error;
        }
      }
    }
    for (const [id, rawDef] of Object.entries(typeFields)) {
      if (EXCLUDED_FIELDS.has(id) || id === "project" || id === "issuetype")
        continue;
      if (!isRecord2(rawDef) || rawDef.required !== true)
        continue;
      if (isRecord2(rawDef) && rawDef.hasDefaultValue === true)
        continue;
      const present = id in rawFields && (() => {
        const value = rawFields[id];
        if (Array.isArray(value))
          return value.length > 0;
        return value !== null && value !== undefined && String(value).trim() !== "";
      })();
      if (present)
        continue;
      if (id === "summary")
        throw new EditingError("Summary is required.", 400, "INVALID");
      throw new EditingError(`${createFieldName(id, rawDef, catalog.names)} is required.`, 400, "INVALID");
    }
    try {
      const created = await api(server, token, "POST", "/rest/api/2/issue", { body: { fields: payload } });
      const key = isRecord2(created) ? textOf(created.key) : null;
      if (!key)
        throw new EditingError("Jira created the issue but answered no key.", 502, "JIRA_MALFORMED");
      const normalizedKey = key.trim().toUpperCase();
      const base = server.replace(/\/+$/, "");
      return { identifier: normalizedKey, key: normalizedKey, url: `${base}/browse/${encodeURIComponent(normalizedKey)}` };
    } catch (error) {
      if (error instanceof EditingError && error.code === "JIRA_REJECTED") {
        const detail = error.message.replace(/^Jira answered \d+: /, "");
        const customIds = [...error.fields].filter(isCustomFieldId);
        const explained = customIds.length > 0 && names.size > 0 ? explainFieldErrors(detail, customIds, names) : detail;
        throw new EditingError(`Jira rejected the new issue: ${explained}`, error.status, error.code);
      }
      throw error;
    }
  };
  return {
    [EDIT_ROUTES.createMeta]: createMeta,
    [EDIT_ROUTES.create]: create
  };
};

// service/editing/filters.ts
var createFilterHandlers = (ctx) => {
  const { api, readToken, parseServer } = ctx;
  const filters = async (input) => {
    const server = parseServer(input);
    const token = await readToken(server);
    let payload;
    try {
      payload = await api(server, token, "GET", "/rest/api/2/filter/favourite");
    } catch (error) {
      if (!(error instanceof EditingError) || error.status !== 404)
        throw error;
      payload = await api(server, token, "GET", "/rest/api/2/filter/my");
    }
    const values = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : [];
    const list = [];
    const seen = new Set;
    for (const value of values.filter(isRecord2)) {
      const rawId = typeof value.id === "number" ? String(value.id) : textOf(value.id);
      const name = textOf(value.name)?.trim() ?? "";
      const id = rawId?.trim() ?? "";
      if (!/^\d+$/.test(id) || name === "" || seen.has(id))
        continue;
      seen.add(id);
      const jql = textOf(value.jql)?.trim() ?? null;
      list.push({ id: truncate(id, 64), name: truncate(name, 256), jql: jql ? truncate(jql, 4000) : null });
      if (list.length >= 100)
        break;
    }
    list.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    return { filters: list };
  };
  return { [EDIT_ROUTES.filters]: filters };
};

// service/editing/links.ts
var createLinkHandlers = (ctx) => {
  const { api, readToken, parseTarget } = ctx;
  const links = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const payload = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}`, {
      query: { fields: "issuelinks" }
    });
    const fields = isRecord2(payload) && isRecord2(payload.fields) ? payload.fields : {};
    const rawLinks = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
    const base = server.replace(/\/+$/, "");
    const list = [];
    for (const raw of rawLinks) {
      if (!isRecord2(raw))
        continue;
      const rawId = raw.id === undefined || raw.id === null ? "" : String(raw.id).trim();
      if (rawId === "")
        continue;
      const type = isRecord2(raw.type) ? raw.type : {};
      const typeName = textOf(type.name)?.trim() ?? "Link";
      const inward = isRecord2(raw.inwardIssue) ? raw.inwardIssue : null;
      const outward = isRecord2(raw.outwardIssue) ? raw.outwardIssue : null;
      const linked = outward ?? inward;
      const direction = outward ? "outward" : "inward";
      if (!linked)
        continue;
      const issueKey = normalizeIssueKey(linked.key);
      if (!issueKey)
        continue;
      const linkedFields = isRecord2(linked.fields) ? linked.fields : {};
      const stateRaw = isRecord2(linkedFields.status) ? linkedFields.status : null;
      const stateName = stateRaw ? textOf(stateRaw.name) : null;
      const state = stateName ? { name: truncate(stateName, 256), category: stateRaw ? mapStatusCategory(stateRaw.statusCategory) : null } : null;
      const title = textOf(linkedFields.summary)?.trim() ?? issueKey;
      const priorityName = isRecord2(linkedFields.priority) ? textOf(linkedFields.priority.name) : null;
      const relation = textOf(direction === "outward" ? type.outward : type.inward)?.trim() ?? (direction === "outward" ? typeName : `is ${typeName.toLowerCase()} by`);
      list.push({
        id: truncate(rawId, 64),
        type: truncate(typeName, 128),
        relation: truncate(relation, 256),
        direction,
        issue: {
          identifier: issueKey,
          title: truncate(title, 1024),
          url: `${base}/browse/${encodeURIComponent(issueKey)}`,
          state,
          priority: priorityName ? truncate(priorityName, 128) : null
        }
      });
      if (list.length >= 100)
        break;
    }
    return { identifier: key, links: list };
  };
  return { [EDIT_ROUTES.links]: links };
};

// service/editing/context.ts
import { AsyncLocalStorage } from "node:async_hooks";

// service/editing/transport.ts
var mapTransportError = (error, context) => {
  if (error instanceof HttpTransportError) {
    if (error.code === "BAD_URL")
      return new EditingError(context === "attachment" ? "The Jira attachment URL is invalid." : "The Jira URL is invalid.", 400, "BAD_JIRA_URL");
    if (error.code === "TOO_LARGE") {
      return context === "attachment" ? new EditingError("The attachment is too large to preview. Open it in Jira instead.", 413, "ATTACHMENT_TOO_LARGE") : new EditingError("Jira answered with too much data.", 502, "JIRA_TOO_LARGE");
    }
    if (error.code === "TIMEOUT")
      return new EditingError("Jira did not answer in time.", 504, "JIRA_TIMEOUT");
    return new EditingError(error.message, 502, "JIRA_UNREACHABLE");
  }
  return new EditingError(error instanceof Error ? error.message : "Jira request failed.", 502, "JIRA_UNREACHABLE");
};
var timeoutOf = (options) => {
  const value = options?.timeoutMs ?? REQUEST_TIMEOUT_MS2;
  return Math.max(1, Math.min(REQUEST_TIMEOUT_MS2, value));
};
var defaultUploadRequester = async (rawUrl, headers, body, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method: "POST",
      headers,
      body,
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_RESPONSE_BYTES
    });
    return { status: response.status, body: response.body.toString("utf8") };
  } catch (error) {
    throw mapTransportError(error, "json");
  }
};
var defaultRequester2 = async (method, rawUrl, headers, body, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method,
      headers,
      ...body !== undefined ? { body } : {},
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_RESPONSE_BYTES
    });
    return { status: response.status, body: response.body.toString("utf8") };
  } catch (error) {
    throw mapTransportError(error, "json");
  }
};
var defaultBinaryRequester = async (rawUrl, headers, options) => {
  try {
    const response = await requestHttp(rawUrl, {
      method: "GET",
      headers,
      timeoutMs: timeoutOf(options),
      maxBytes: MAX_ATTACHMENT_BYTES
    });
    const contentType = typeof response.headers["content-type"] === "string" ? response.headers["content-type"] : null;
    return { status: response.status, body: response.body, contentType };
  } catch (error) {
    throw mapTransportError(error, "attachment");
  }
};

// service/editing/context.ts
var normalizeServer = (value) => {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:")
      return "";
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
};
var perServerToken = (raw, server) => {
  if (typeof raw !== "string" || raw.trim() === "" || raw.length > 1e5 || server === "")
    return "";
  const wanted = normalizeServer(server);
  if (wanted === "")
    return "";
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord2(parsed))
      return "";
    let checked = 0;
    for (const [key, value] of Object.entries(parsed)) {
      checked += 1;
      if (checked > 100)
        break;
      if (typeof value !== "string" || value.trim() === "")
        continue;
      if (normalizeServer(key) === wanted)
        return value.trim();
    }
  } catch {}
  return "";
};
var createEditingContext = ({
  readSettings,
  request: requestImpl = defaultRequester2,
  binaryRequest: binaryImpl = defaultBinaryRequester,
  uploadRequest: uploadImpl = defaultUploadRequester,
  rememberServer
}) => {
  const deadlines = new AsyncLocalStorage;
  const fieldCache = new Map;
  const projectCache = new Map;
  const remainingTimeout = () => {
    const deadline = deadlines.getStore();
    if (deadline === undefined)
      return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new EditingError("Jira did not answer in time.", 504, "JIRA_TIMEOUT");
    }
    return remaining;
  };
  const request = async (method, url, headers, body) => {
    const remaining = remainingTimeout();
    return requestImpl(method, url, headers, body, remaining === undefined ? undefined : { timeoutMs: remaining });
  };
  const binaryRequest = async (url, headers) => {
    const remaining = remainingTimeout();
    return binaryImpl(url, headers, remaining === undefined ? undefined : { timeoutMs: remaining });
  };
  const uploadRequest = async (url, headers, body) => {
    const remaining = remainingTimeout();
    return uploadImpl(url, headers, body, remaining === undefined ? undefined : { timeoutMs: remaining });
  };
  const runWithDeadline = (timeoutMs, work) => deadlines.run(Date.now() + Math.max(1, timeoutMs), work);
  const readToken = async (server = "") => {
    if (server.trim() !== "")
      rememberServer?.(server);
    let settings = {};
    try {
      settings = await readSettings();
    } catch {
      settings = {};
    }
    const specific = perServerToken(settings[TOKENS_SETTING], server);
    const token = specific !== "" ? specific : typeof settings[TOKEN_SETTING] === "string" ? settings[TOKEN_SETTING].trim() : "";
    if (token === "") {
      throw new EditingError("Add a Jira personal access token under Settings → Extensions → Jira Data Center → Personal access token for editing to edit issues from the panel.", 400, "EDIT_TOKEN_MISSING");
    }
    return token;
  };
  const loadFieldCatalog = async (server, token) => {
    const cached = fieldCache.get(server);
    if (cached && cached.expiresAt > Date.now())
      return { ids: cached.ids, names: cached.names };
    try {
      const response = await request("GET", `${server}/rest/api/2/field`, {
        accept: "application/json",
        authorization: `Bearer ${token}`
      });
      if (response.status === 200) {
        const payload = parseJson(response.body);
        const entry = {
          ids: parseSiteFieldIds(payload),
          names: jiraFieldNames(payload),
          expiresAt: Date.now() + FIELD_CACHE_TTL_MS
        };
        rememberCapped(fieldCache, server, entry);
        return { ids: entry.ids, names: entry.names };
      }
    } catch {}
    const empty = { ids: { sprint: null, storyPoints: null, epicLink: null, epicName: null }, names: new Map };
    return empty;
  };
  const api = async (server, token, method, path, options = {}) => {
    const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : "";
    const url = `${server.replace(/\/+$/, "")}${path}${query}`;
    const headers = {
      accept: "application/json",
      authorization: `Bearer ${token}`
    };
    let payload;
    if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(options.body);
    }
    const response = await request(method, url, headers, payload);
    if (response.status === 401 || response.status === 403) {
      const failure = parseFailure(response.body);
      const detail = failure.message.trim() === "" ? "" : ` ${failure.message.trim()}`;
      throw new EditingError(`Jira refused the editing token (${response.status}). Check or replace the Personal access token for editing in Settings → Extensions → Jira Data Center.${detail}`, response.status, "EDIT_AUTH_FAILED");
    }
    if (response.status < 200 || response.status >= 300) {
      const failure = parseFailure(response.body);
      throw new EditingError(`Jira answered ${response.status}: ${failure.message}`, response.status, "JIRA_REJECTED", failure.fields);
    }
    return parseJson(response.body);
  };
  const parseServer = (input) => {
    if (!isRecord2(input))
      throw new EditingError("Invalid edit request.", 400, "BAD_REQUEST");
    const server = instanceFromIssueUrl(input.issueUrl);
    if (!server)
      throw new EditingError("The issue URL is not a Jira issue URL.", 400, "INVALID");
    return server;
  };
  const parseTarget = (input) => {
    if (!isRecord2(input))
      throw new EditingError("Invalid edit request.", 400, "BAD_REQUEST");
    const key = normalizeIssueKey(input.identifier);
    if (!key)
      throw new EditingError("A valid Jira issue key is required.", 400, "INVALID");
    const server = parseServer(input);
    return { key, server };
  };
  const loadProjects = async (server, token) => {
    const cached = projectCache.get(server);
    if (cached && cached.expiresAt > Date.now())
      return cached.projects;
    const payload = await api(server, token, "GET", "/rest/api/2/project");
    const values = Array.isArray(payload) ? payload : isRecord2(payload) && Array.isArray(payload.values) ? payload.values : null;
    if (!values)
      throw new EditingError("Jira answered an invalid project list.", 502, "JIRA_MALFORMED");
    const seen = new Set;
    const list = [];
    for (const entry of values) {
      if (!isRecord2(entry))
        continue;
      const key = normalizeProjectKey(entry.key);
      const name = textOf(entry.name)?.trim() ?? "";
      if (!key || name === "" || seen.has(key))
        continue;
      seen.add(key);
      list.push({ key, name: truncate(name, 256) });
      if (list.length >= 2000)
        break;
    }
    list.sort((left, right) => left.key.localeCompare(right.key));
    rememberCapped(projectCache, server, { projects: list, expiresAt: Date.now() + PROJECT_CACHE_TTL_MS });
    return list;
  };
  return {
    request,
    binaryRequest,
    uploadRequest,
    runWithDeadline,
    readToken,
    loadFieldCatalog,
    api,
    parseTarget,
    parseServer,
    loadProjects
  };
};

// service/editing/meta.ts
var createIssueFieldHandlers = (ctx) => {
  const { api, parseTarget, readToken, loadFieldCatalog } = ctx;
  const meta = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const [catalog, editmetaRaw] = await Promise.all([
      loadFieldCatalog(server, token),
      api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`)
    ]);
    const editFields = isRecord2(editmetaRaw) && isRecord2(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const customIds = Object.keys(editFields).filter(isCustomFieldId).filter((id) => id !== catalog.ids.storyPoints && id !== catalog.ids.sprint && id !== catalog.ids.epicLink && id !== catalog.ids.epicName);
    const fields = [
      "summary",
      "description",
      "assignee",
      "priority",
      "labels",
      "duedate",
      "components",
      "fixVersions",
      "project",
      ...catalog.ids.storyPoints ? [catalog.ids.storyPoints] : [],
      ...customIds
    ].join(",");
    const issueRaw = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}`, { query: { fields } });
    const issueFields = isRecord2(issueRaw) && isRecord2(issueRaw.fields) ? issueRaw.fields : {};
    const projectKey = (isRecord2(issueFields.project) ? normalizeProjectKey(issueFields.project.key) : null) ?? normalizeProjectKey(key.split("-")[0] ?? "");
    const isEditable = (field) => isRecord2(editFields[field]);
    const allowedOf = (field) => {
      const entry = editFields[field];
      return isRecord2(entry) ? entry.allowedValues : undefined;
    };
    const fallback = async (path) => {
      try {
        return await api(server, token, "GET", path);
      } catch {
        return [];
      }
    };
    let priorityOptions = optionsOf(allowedOf("priority"));
    if (priorityOptions.length === 0) {
      const priorities = await fallback("/rest/api/2/priority");
      priorityOptions = optionsOf(Array.isArray(priorities) ? priorities : []);
    }
    let componentOptions = optionsOf(allowedOf("components"));
    if (componentOptions.length === 0 && projectKey) {
      const components = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/components`);
      componentOptions = optionsOf(Array.isArray(components) ? components : []);
    }
    let versionOptions = optionsOf(allowedOf("fixVersions"));
    if (versionOptions.length === 0 && projectKey) {
      const versions = await fallback(`/rest/api/2/project/${encodeURIComponent(projectKey)}/versions`);
      versionOptions = optionsOf(Array.isArray(versions) ? versions : []);
    }
    const storyPointsField = catalog.ids.storyPoints;
    const storyPointsEditable = storyPointsField !== null && isRecord2(editFields[storyPointsField]);
    const editable = {
      summary: isEditable("summary"),
      description: isEditable("description"),
      assignee: isEditable("assignee"),
      priority: isEditable("priority"),
      labels: isEditable("labels"),
      dueDate: isEditable("duedate"),
      components: isEditable("components"),
      fixVersions: isEditable("fixVersions"),
      storyPoints: storyPointsEditable
    };
    const customFields = [];
    for (const id of customIds) {
      const raw = editFields[id];
      const definition = fieldDefinitionOf(raw, id, catalog.names.get(id));
      const value = fieldValueOf(definition, issueFields[id]);
      customFields.push({
        id,
        name: definition.name,
        kind: definition.kind,
        required: definition.required,
        value: value.value,
        selected: value.selected,
        options: definition.options,
        editable: isRecord2(raw)
      });
    }
    if (!Object.values(editable).some(Boolean) && !customFields.some((field) => field.editable)) {
      throw new EditingError(`Jira does not allow this account to edit issue ${key}.`, 403, "NO_EDIT_PERMISSION");
    }
    const assigneeRaw = isRecord2(issueFields.assignee) ? issueFields.assignee : null;
    const assigneeName = assigneeRaw ? textOf(assigneeRaw.name) ?? textOf(assigneeRaw.key) ?? textOf(assigneeRaw.accountId) ?? "" : "";
    const assigneeLabel = assigneeRaw ? textOf(assigneeRaw.displayName) ?? textOf(assigneeRaw.name) ?? null : null;
    const storyRaw = storyPointsField ? issueFields[storyPointsField] : null;
    const storyValue = typeof storyRaw === "number" && Number.isFinite(storyRaw) ? String(storyRaw) : textOf(storyRaw) ?? "";
    return {
      identifier: key,
      summary: textOf(issueFields.summary) ?? "",
      description: wikiToMarkdown(textOf(issueFields.description) ?? ""),
      assignee: assigneeName,
      assigneeLabel,
      priority: isRecord2(issueFields.priority) && issueFields.priority.id !== undefined ? String(issueFields.priority.id) : "",
      priorityOptions,
      labels: parseLabels(issueFields.labels).join(", "),
      dueDate: textOf(issueFields.duedate) ?? "",
      components: { selected: idsOf(issueFields.components), options: componentOptions },
      fixVersions: { selected: idsOf(issueFields.fixVersions), options: versionOptions },
      storyPoints: storyPointsEditable ? { label: catalog.names.get(storyPointsField) ?? "Story points", value: storyValue } : null,
      editable,
      customFields
    };
  };
  const update = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const fields = isRecord2(input) && isRecord2(input.fields) ? input.fields : null;
    const customFields = isRecord2(input) && isRecord2(input.customFields) ? input.customFields : {};
    if (!fields && Object.keys(customFields).length === 0) {
      throw new EditingError("The edit payload is missing fields.", 400, "BAD_REQUEST");
    }
    const [editmetaRaw, catalog] = await Promise.all([
      api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`),
      loadFieldCatalog(server, token)
    ]);
    const editFields = isRecord2(editmetaRaw) && isRecord2(editmetaRaw.fields) ? editmetaRaw.fields : {};
    const isEditable = (field) => isRecord2(editFields[field]);
    const payload = {};
    if (fields) {
      if ("summary" in fields) {
        if (!isEditable("summary"))
          throw new EditingError("Summary is not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const summary = typeof fields.summary === "string" ? fields.summary.trim() : "";
        if (summary === "")
          throw new EditingError("Summary cannot be empty.", 400, "INVALID");
        payload.summary = truncate(summary, 4096);
      }
      if ("description" in fields) {
        if (!isEditable("description"))
          throw new EditingError("Description is not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const description = typeof fields.description === "string" ? fields.description.trim() : "";
        payload.description = description === "" ? null : markdownToWiki(description);
      }
      if ("assignee" in fields) {
        if (!isEditable("assignee"))
          throw new EditingError("Assignee is not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const assignee = typeof fields.assignee === "string" ? fields.assignee.trim() : "";
        payload.assignee = assignee === "" ? null : { name: assignee };
      }
      if ("priority" in fields) {
        if (!isEditable("priority"))
          throw new EditingError("Priority is not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const priority = typeof fields.priority === "string" ? fields.priority.trim() : "";
        if (priority === "")
          throw new EditingError("Choose a priority.", 400, "INVALID");
        payload.priority = { id: priority };
      }
      if ("labels" in fields) {
        if (!isEditable("labels"))
          throw new EditingError("Labels are not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        payload.labels = parseLabels(fields.labels);
      }
      if ("dueDate" in fields) {
        if (!isEditable("duedate"))
          throw new EditingError("Due date is not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const dueDate = typeof fields.dueDate === "string" ? fields.dueDate.trim() : "";
        if (dueDate !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
          throw new EditingError("Due date must be YYYY-MM-DD.", 400, "INVALID");
        }
        payload.duedate = dueDate === "" ? null : dueDate;
      }
      if ("components" in fields) {
        if (!isEditable("components"))
          throw new EditingError("Components are not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const ids = Array.isArray(fields.components) ? fields.components.filter((value) => typeof value === "string" && value.trim() !== "") : [];
        payload.components = ids.map((id) => ({ id }));
      }
      if ("fixVersions" in fields) {
        if (!isEditable("fixVersions"))
          throw new EditingError("Fix versions are not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        const ids = Array.isArray(fields.fixVersions) ? fields.fixVersions.filter((value) => typeof value === "string" && value.trim() !== "") : [];
        payload.fixVersions = ids.map((id) => ({ id }));
      }
      if ("storyPoints" in fields) {
        const storyPointsField = catalog.ids.storyPoints;
        if (!storyPointsField || !isEditable(storyPointsField)) {
          throw new EditingError("Story points are not editable for this issue.", 400, "FIELD_NOT_EDITABLE");
        }
        const raw = fields.storyPoints;
        if (raw === null || raw === "" || typeof raw === "string" && raw.trim() === "") {
          payload[storyPointsField] = null;
        } else {
          const value = typeof raw === "number" ? raw : Number(String(raw).trim());
          if (!Number.isFinite(value))
            throw new EditingError("Story points must be a number.", 400, "INVALID");
          payload[storyPointsField] = value;
        }
      }
    }
    for (const [id, raw] of Object.entries(customFields)) {
      if (!isCustomFieldId(id))
        throw new EditingError("Only Jira custom fields can be sent as custom fields.", 400, "INVALID");
      const definition = fieldDefinitionOf(editFields[id], id, catalog.names.get(id));
      if (!isEditable(id)) {
        throw new EditingError(`${definition.name} is not editable for this issue.`, 400, "FIELD_NOT_EDITABLE");
      }
      payload[id] = serializeFieldValue(definition, raw);
    }
    if (Object.keys(payload).length === 0)
      throw new EditingError("No editable fields were sent.", 400, "INVALID");
    const knownNames = new Map(catalog.names);
    for (const [id, raw] of Object.entries(editFields)) {
      if (!isCustomFieldId(id))
        continue;
      const name = isRecord2(raw) ? textOf(raw.name) : null;
      if (name && !knownNames.has(id))
        knownNames.set(id, name);
    }
    try {
      await api(server, token, "PUT", `/rest/api/2/issue/${encodeURIComponent(key)}`, { body: { fields: payload } });
    } catch (error) {
      if (error instanceof EditingError && error.code === "JIRA_REJECTED") {
        const detail = error.message.replace(/^Jira answered \d+: /, "");
        const customIds = [...error.fields].filter(isCustomFieldId);
        if (customIds.length > 0 && knownNames.size > 0) {
          const explained = explainFieldErrors(detail, customIds, knownNames);
          throw new EditingError(`Jira rejected the edit: ${explained}`, error.status, error.code);
        }
        throw new EditingError(`Jira rejected the edit: ${detail}`, error.status, error.code);
      }
      throw error;
    }
    return { identifier: key, updated: true };
  };
  return {
    [EDIT_ROUTES.meta]: meta,
    [EDIT_ROUTES.update]: update
  };
};

// service/editing/workflow.ts
var createWorkflowHandlers = (ctx) => {
  const { api, parseTarget, readToken, loadFieldCatalog } = ctx;
  const transitions = async (input) => {
    const { key, server } = parseTarget(input);
    const token = await readToken(server);
    const payload = await api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, {
      query: { expand: "transitions.fields" }
    });
    const raw = isRecord2(payload) && Array.isArray(payload.transitions) ? payload.transitions : [];
    const seen = new Set;
    const list = [];
    for (const entry of raw) {
      if (!isRecord2(entry))
        continue;
      const id = entry.id === undefined || entry.id === null ? "" : String(entry.id).trim();
      if (!/^\d+$/.test(id) || seen.has(id))
        continue;
      seen.add(id);
      const to = isRecord2(entry.to) ? entry.to : null;
      const toId = to && (textOf(to.id) ?? (to.id === undefined || to.id === null ? null : String(to.id)));
      const toName = (to ? textOf(to.name) : null) ?? textOf(entry.name) ?? id;
      const name = textOf(entry.name) ?? toName;
      list.push({
        id,
        name: truncate(name, 256),
        toId: toId ? truncate(toId, 128) : null,
        toName: truncate(toName, 256),
        toCategory: to ? mapStatusCategory(to.statusCategory) : null
      });
      if (list.length >= 100)
        break;
    }
    return { identifier: key, transitions: list };
  };
  const transition = async (input) => {
    const { key, server } = parseTarget(input);
    const rawId = isRecord2(input) ? input.transitionId : null;
    const transitionId = typeof rawId === "string" || typeof rawId === "number" ? String(rawId).trim() : "";
    if (!/^\d+$/.test(transitionId))
      throw new EditingError("A valid transition id is required.", 400, "INVALID");
    const token = await readToken(server);
    const catalog = await loadFieldCatalog(server, token);
    try {
      await api(server, token, "POST", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, {
        body: { transition: { id: transitionId } }
      });
    } catch (error) {
      if (error instanceof EditingError && error.code === "JIRA_REJECTED") {
        const detail = error.message.replace(/^Jira answered \d+: /, "");
        const customIds = error.fields.filter(isCustomFieldId);
        const explained = customIds.length > 0 && catalog.names.size > 0 ? explainFieldErrors(detail, customIds, catalog.names) : detail;
        throw new EditingError(`Jira rejected the transition: ${explained}`, error.status, error.code);
      }
      throw error;
    }
    return { identifier: key, transitioned: true };
  };
  return {
    [EDIT_ROUTES.transitions]: transitions,
    [EDIT_ROUTES.transition]: transition
  };
};

// service/editing/index.ts
var errorReply = (error) => {
  if (error instanceof EditingError) {
    return { status: error.status, body: { ok: false, error: { message: error.message, code: error.code } } };
  }
  return {
    status: 500,
    body: { ok: false, error: { message: "The Jira edit request failed.", code: "EDIT_FAILED" } }
  };
};
var createJiraEditing = (options) => {
  const ctx = createEditingContext(options);
  const timeoutMs = options.timeoutMs ?? OPERATION_TIMEOUT_MS;
  const handlers = {
    ...createIssueFieldHandlers(ctx),
    ...createCommentHandlers(ctx),
    ...createCatalogHandlers(ctx),
    ...createAttachmentHandlers(ctx),
    ...createContainerHandlers(ctx),
    ...createWorkflowHandlers(ctx),
    ...createCreateHandlers(ctx),
    ...createFilterHandlers(ctx),
    ...createLinkHandlers(ctx),
    ...createBoardHandlers(ctx),
    ...createBoardScopeHandlers(ctx)
  };
  return {
    handle: async (path, rawBody) => {
      const handler = handlers[path];
      if (!handler) {
        return { status: 404, body: { ok: false, error: { message: "Unknown Jira edit route.", code: "NOT_FOUND" } } };
      }
      try {
        const input = JSON.parse(rawBody);
        const data = await ctx.runWithDeadline(timeoutMs, () => withTimeout(handler(input), timeoutMs, "Jira did not answer in time."));
        return { status: 200, body: { ok: true, data } };
      } catch (error) {
        if (error instanceof SyntaxError) {
          return { status: 400, body: { ok: false, error: { message: "The edit request is not valid JSON.", code: "BAD_REQUEST" } } };
        }
        if (error instanceof OperationTimeoutError) {
          return { status: 504, body: { ok: false, error: { message: error.message, code: "JIRA_TIMEOUT" } } };
        }
        return errorReply(error);
      }
    }
  };
};
// service/mention-servers.ts
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
var MAX_SERVERS = 8;
var FILE_NAME = "jira-mention-servers.json";
var normalizeMentionServer = (value) => {
  if (typeof value !== "string" || value.trim() === "" || value.length > 2048)
    return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password)
      return null;
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${path}`;
  } catch {
    return null;
  }
};
var createMentionServers = (dataDir = "") => {
  const directory = dataDir.trim();
  const filePath = directory ? join(directory, FILE_NAME) : "";
  let servers = [];
  if (filePath) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const server = normalizeMentionServer(entry);
          if (server && !servers.some((known) => known.toLowerCase() === server.toLowerCase())) {
            servers.push(server);
          }
          if (servers.length >= MAX_SERVERS)
            break;
        }
      }
    } catch {}
  }
  const save = () => {
    if (!filePath)
      return;
    mkdirSync(directory, { recursive: true, mode: 448 });
    const temporary = `${filePath}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(servers), { mode: 384 });
      chmodSync(temporary, 384);
      renameSync(temporary, filePath);
      chmodSync(filePath, 384);
    } catch {}
  };
  const remember = (raw) => {
    const server = normalizeMentionServer(raw);
    if (!server)
      return;
    const existing = servers.find((known) => known.toLowerCase() === server.toLowerCase());
    if (existing) {
      if (servers[0] === existing)
        return;
      servers = [existing, ...servers.filter((known) => known !== existing)];
      save();
      return;
    }
    servers = [server, ...servers.filter((known) => known.toLowerCase() !== server.toLowerCase())].slice(0, MAX_SERVERS);
    save();
  };
  return { list: () => [...servers], remember };
};

// service/mentions.ts
import { createHash } from "node:crypto";
var SEARCH_FIELDS = "summary,status,priority,assignee,issuetype,project,updated";
var MAX_QUERY_CHARS = 256;
var readJson = (body) => {
  try {
    const parsed = JSON.parse(body);
    return isRecord2(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
var clip = (text, max) => text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
var serverHash = (server) => createHash("sha256").update(server.toLowerCase()).digest("hex").slice(0, 16);
var issueUrlOf = (server, key) => `${server.replace(/\/+$/, "")}/browse/${encodeURIComponent(key)}`;
var serversFromSettings = (settings) => {
  const raw = settings[TOKENS_SETTING];
  if (typeof raw !== "string" || raw.trim() === "")
    return [];
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord2(parsed))
      return [];
    const servers = [];
    for (const key of Object.keys(parsed)) {
      const server = normalizeMentionServer(key);
      if (!server || servers.some((known) => known.toLowerCase() === server.toLowerCase()))
        continue;
      servers.push(server);
      if (servers.length >= 16)
        break;
    }
    return servers;
  } catch {
    return [];
  }
};
var readSettingsSafe = async (options) => {
  try {
    return await options.readSettings();
  } catch {
    return {};
  }
};
var knownServers = (options, settings) => {
  const servers = [];
  for (const raw of [...options.servers.list(), ...serversFromSettings(settings)]) {
    const server = normalizeMentionServer(raw);
    if (!server || servers.some((known) => known.toLowerCase() === server.toLowerCase()))
      continue;
    servers.push(server);
  }
  return servers;
};
var quoted = (value) => `"${escapeJqlString(value)}"`;
var personCondition = (field, value) => {
  const lowered = value.toLowerCase();
  if (lowered === "me")
    return `${field} = currentUser()`;
  if (lowered === "none" || lowered === "unassigned")
    return `${field} is EMPTY`;
  return `${field} = ${quoted(value)}`;
};
var parseMentionQuery = (query, scoped) => {
  const tokens = query.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean).slice(0, 32);
  if (!scoped)
    return { state: "open", conditions: [], text: tokens };
  const exactKey = tokens.length === 1 ? normalizeIssueKey(tokens[0]) : null;
  if (exactKey)
    return { state: "all", conditions: [`key = ${quoted(exactKey)}`], text: [] };
  const parsed = { state: "open", conditions: [], text: [] };
  for (const token of tokens) {
    const colon = token.indexOf(":");
    if (colon > 0) {
      const key = token.slice(0, colon).toLowerCase();
      const value = token.slice(colon + 1).trim();
      const lowered = value.toLowerCase();
      if (value !== "") {
        if ((key === "is" || key === "state") && ["open", "all", "done", "closed", "inprogress", "in-progress"].includes(lowered)) {
          parsed.state = lowered === "open" ? "open" : lowered === "all" ? "all" : lowered === "done" || lowered === "closed" ? "done" : "inprogress";
          continue;
        }
        if (key === "assignee") {
          parsed.conditions.push(personCondition("assignee", value));
          continue;
        }
        if (key === "reporter") {
          parsed.conditions.push(personCondition("reporter", value));
          continue;
        }
        if (key === "project" && isProjectKey(value)) {
          parsed.conditions.push(`project = ${quoted(normalizeProjectKey(value) ?? value)}`);
          continue;
        }
        if (key === "status") {
          parsed.conditions.push(`status = ${quoted(value)}`);
          continue;
        }
        if (key === "type" || key === "issuetype") {
          parsed.conditions.push(`issuetype = ${quoted(value)}`);
          continue;
        }
        if (key === "priority") {
          parsed.conditions.push(`priority = ${quoted(value)}`);
          continue;
        }
        if (key === "label" || key === "labels") {
          parsed.conditions.push(`labels = ${quoted(value)}`);
          continue;
        }
        if (key === "title" || key === "summary") {
          parsed.conditions.push(`summary ~ ${quoted(value)}`);
          continue;
        }
        if (key === "desc" || key === "description") {
          parsed.conditions.push(`description ~ ${quoted(value)}`);
          continue;
        }
        if (key === "text") {
          parsed.text.push(value);
          continue;
        }
        if ((key === "key" || key === "ticket") && normalizeIssueKey(value)) {
          parsed.conditions.push(`key = ${quoted(normalizeIssueKey(value))}`);
          continue;
        }
      }
    }
    const issueKey = normalizeIssueKey(token);
    if (issueKey)
      parsed.conditions.push(`key = ${quoted(issueKey)}`);
    else
      parsed.text.push(token);
  }
  return parsed;
};
var jqlFor = (query, scoped) => {
  const parsed = parseMentionQuery(query.slice(0, MAX_QUERY_CHARS), scoped);
  const conditions = [...parsed.conditions];
  if (parsed.state === "open")
    conditions.unshift("statusCategory != Done");
  else if (parsed.state === "done")
    conditions.unshift("statusCategory = Done");
  else if (parsed.state === "inprogress")
    conditions.unshift('statusCategory = "In Progress"');
  for (const term of parsed.text)
    conditions.push(`text ~ ${quoted(term)}`);
  return `${conditions.length > 0 ? `${conditions.join(" AND ")} ` : ""}ORDER BY updated DESC`;
};
var itemFromIssue = (server, raw) => {
  if (!isRecord2(raw))
    return null;
  const key = normalizeIssueKey(raw.key);
  if (!key)
    return null;
  const fields = isRecord2(raw.fields) ? raw.fields : {};
  const summary = textOf(fields.summary)?.trim() || "(no summary)";
  const status = isRecord2(fields.status) ? textOf(fields.status.name)?.trim() : null;
  const priority = isRecord2(fields.priority) ? textOf(fields.priority.name)?.trim() : null;
  const assignee = isRecord2(fields.assignee) ? (textOf(fields.assignee.displayName) ?? textOf(fields.assignee.name))?.trim() ?? null : null;
  const subtitle = [status, priority && priority.toLowerCase() !== "medium" ? priority : null, assignee].filter(Boolean).join(" · ");
  return {
    id: clip(`jira:${serverHash(server)}:${key}`, MENTION_ID_MAX),
    title: clip(`${key} ${summary}`, MENTION_TITLE_MAX),
    ...subtitle !== "" ? { subtitle: clip(subtitle, MENTION_TITLE_MAX) } : {},
    url: clip(issueUrlOf(server, key), 2000)
  };
};
var search = async (body, options) => {
  const request = readJson(body);
  if (!request || typeof request.query !== "string")
    return { status: 400, body: { error: "invalid-request" } };
  const rawQuery = request.query.trim();
  const scope = /^(pr|jira):([\s\S]*)$/i.exec(rawQuery);
  if (scope?.[1]?.toLowerCase() === "pr")
    return { status: 200, body: { items: [] } };
  const scoped = scope?.[1]?.toLowerCase() === "jira";
  const settings = await readSettingsSafe(options);
  const servers = knownServers(options, settings);
  if (servers.length === 0)
    return { status: 200, body: { items: [] } };
  const ctx = createEditingContext({
    readSettings: async () => settings,
    ...options.request ? { request: options.request } : {}
  });
  const jql = jqlFor(scoped ? scope?.[2] ?? "" : rawQuery, scoped);
  const timeoutMs = Math.max(100, options.searchTimeoutMs ?? 1800);
  const items = [];
  const seen = new Set;
  const settled = await ctx.runWithDeadline(timeoutMs, () => Promise.allSettled(servers.map(async (server) => {
    const token = await ctx.readToken(server);
    const payload = await ctx.api(server, token, "GET", "/rest/api/2/search", {
      query: {
        jql,
        startAt: "0",
        maxResults: String(MENTIONS_ITEMS_MAX),
        fields: SEARCH_FIELDS
      }
    });
    if (!isRecord2(payload) || !Array.isArray(payload.issues))
      return { server, issues: [] };
    return { server, issues: payload.issues };
  })));
  for (const result of settled) {
    if (result.status !== "fulfilled")
      continue;
    for (const issue of result.value.issues) {
      if (items.length >= MENTIONS_ITEMS_MAX)
        break;
      const item = itemFromIssue(result.value.server, issue);
      if (!item || seen.has(item.id))
        continue;
      seen.add(item.id);
      items.push(item);
    }
    if (items.length >= MENTIONS_ITEMS_MAX)
      break;
  }
  return { status: 200, body: { items } };
};
var fieldName = (fields, name) => {
  const value = fields[name];
  return isRecord2(value) ? textOf(value.name)?.trim() ?? textOf(value.value)?.trim() ?? null : null;
};
var personName2 = (fields, name) => {
  const value = fields[name];
  if (!isRecord2(value))
    return null;
  return textOf(value.displayName)?.trim() ?? textOf(value.name)?.trim() ?? null;
};
var resolvedText = (server, key, raw) => {
  const issue = isRecord2(raw) ? raw : {};
  const fields = isRecord2(issue.fields) ? issue.fields : {};
  const summary = textOf(fields.summary)?.trim() || "(no summary)";
  const url = issueUrlOf(server, key);
  const project = isRecord2(fields.project) ? [textOf(fields.project.name)?.trim(), textOf(fields.project.key)?.trim() ? `(${textOf(fields.project.key)?.trim()})` : ""].filter(Boolean).join(" ") : "";
  const type = fieldName(fields, "issuetype");
  const status = fieldName(fields, "status");
  const priority = fieldName(fields, "priority");
  const assignee = personName2(fields, "assignee");
  const reporter = personName2(fields, "reporter");
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((label) => typeof label === "string" && label.trim() !== "") : [];
  const parent = isRecord2(fields.parent) ? normalizeIssueKey(fields.parent.key) : null;
  const parentTitle = isRecord2(fields.parent) && isRecord2(fields.parent.fields) ? textOf(fields.parent.fields.summary)?.trim() : null;
  const lines = [
    `Jira issue ${key}: ${summary}`,
    `URL: ${url}`,
    ...project ? [`Project: ${project}`] : [],
    ...type || status || priority ? [`Type: ${type ?? "unknown"}. Status: ${status ?? "unknown"}. Priority: ${priority ?? "unknown"}.`] : [],
    `Assignee: ${assignee ?? "Unassigned"}. Reporter: ${reporter ?? "Unknown"}.`,
    ...labels.length > 0 ? [`Labels: ${labels.join(", ")}`] : [],
    ...parent ? [`Parent: ${parent}${parentTitle ? ` — ${parentTitle}` : ""}`] : []
  ];
  const rawDescription = typeof fields.description === "string" ? fields.description.slice(0, MENTION_TEXT_MAX * 4) : "";
  const description = rawDescription.trim() === "" ? "" : wikiToMarkdown(rawDescription, { baseUrl: server });
  const header = lines.join(`
`);
  return clip(description === "" ? `${header}

(no description)` : `${header}

${description}`, MENTION_TEXT_MAX);
};
var resolve = async (body, options) => {
  const request = readJson(body);
  const id = request && typeof request.id === "string" ? request.id.trim() : "";
  if (id === "")
    return { status: 400, body: { error: "invalid-request" } };
  const match = /^jira:([0-9a-f]{16}):(.+)$/i.exec(id);
  const key = match?.[2] ? normalizeIssueKey(match[2]) : null;
  if (!match?.[1] || !key)
    return { status: 404, body: { error: "not-found" } };
  const settings = await readSettingsSafe(options);
  const servers = knownServers(options, settings);
  const server = servers.find((candidate) => serverHash(candidate) === match[1].toLowerCase());
  if (!server)
    return { status: 404, body: { error: "not-found" } };
  const ctx = createEditingContext({
    readSettings: async () => settings,
    ...options.request ? { request: options.request } : {}
  });
  try {
    const timeoutMs = Math.max(100, options.resolveTimeoutMs ?? 9000);
    const raw = await ctx.runWithDeadline(timeoutMs, async () => {
      const token = await ctx.readToken(server);
      return ctx.api(server, token, "GET", `/rest/api/2/issue/${encodeURIComponent(key)}`);
    });
    if (!isRecord2(raw) || normalizeIssueKey(raw.key) !== key) {
      throw new EditingError("Jira answered an invalid issue record.", 502, "JIRA_MALFORMED");
    }
    return { status: 200, body: { text: resolvedText(server, key, raw) } };
  } catch (error) {
    if (error instanceof EditingError) {
      if (error.status === 404)
        return { status: 404, body: { error: "not-found" } };
      if (error.code === "EDIT_TOKEN_MISSING")
        return { status: 503, body: { error: "not-configured" } };
    }
    return { status: 502, body: { error: "request-failed" } };
  }
};
var createMentionsHandler = (options) => async (path, body) => {
  if (path === MENTIONS_SEARCH_PATH)
    return search(body, options);
  if (path === MENTIONS_RESOLVE_PATH)
    return resolve(body, options);
  return { status: 404, body: { error: "Not found." } };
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
var host = createServiceHost({ env: process.env });
var readSettings = () => host.readSettings();
var mentionServers = createMentionServers(process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? "");
var rememberServer = (server) => mentionServers.remember(server);
var provider = createJiraTrackerProvider({ outbound, readSettings, rememberServer });
var editing = createJiraEditing({ readSettings, rememberServer });
var mentions = createMentionsHandler({ readSettings, servers: mentionServers });
var server = createServiceServer({
  token,
  tracker: (body) => provider.handle(body),
  editing: editing.handle,
  mentions
});
installInstructions(host).catch(() => {});
server.listen(port, "127.0.0.1");
var stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
