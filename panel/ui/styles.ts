// Styles for the Jira rail panel. Kept apart from the behavior so layout work
// does not require editing the panel controller.

export const PANEL_STYLE = `
  :root { color-scheme: light dark; }
  html, body { height: 100%; }
  html { background: var(--oc-bg); color: var(--oc-fg); font-family: var(--oc-font); font-size: 13px; line-height: 1.4; }
  body { margin: 0; background: var(--oc-bg); color: var(--oc-fg); }
  * { box-sizing: border-box; }
  #root { height: 100%; }
  .oc-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--oc-bg); color: var(--oc-fg); }
  .oc-status-card { padding: 12px; }
  .oc-list-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-filters { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 8px; }
  .oc-filter-row { display: flex; flex-wrap: nowrap; align-items: center; gap: 6px; }
  .oc-filter-row .oc-sdk-select { flex: 1 1 0; min-width: 0; position: relative; }
  .oc-filter-row .oc-sdk-select:first-child { flex: 1.3 1 0; }
  .oc-filter-row .oc-sdk-field-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .oc-filter-row .oc-sdk-select .oc-sdk-trigger { width: 100%; height: 28px; padding: 0 8px; justify-content: space-between; font-size: 12px; }
  .oc-quick-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: -3px; }
  .oc-filter-heading { font-size: 11px; font-weight: 600; color: var(--oc-muted); }
  .oc-quick-actions { display: flex; align-items: center; gap: 2px; margin-inline-end: -4px; }
  .oc-quick-actions .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 6px; font-size: 11px; color: var(--oc-muted); }
  .oc-quick-actions .oc-sdk-btn[data-size="xs"]:hover { color: var(--oc-fg); }
  .oc-quick-actions .oc-icon-btn { width: 22px; height: 22px; margin: 0; }
  .oc-presets { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; width: 100%; min-width: 0; padding: 2px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); }
  .oc-presets .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 7px; border-radius: calc(var(--oc-radius) - 4px); flex: 0 0 auto; }
  .oc-presets .oc-sdk-btn[data-variant="secondary"] { background: var(--oc-bg); color: var(--oc-fg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.14), inset 0 0 0 1px var(--oc-border); }
  .oc-presets .oc-sdk-btn[data-variant="ghost"]:hover { background: color-mix(in srgb, var(--oc-fg) 7%, transparent); color: var(--oc-fg); }
  .oc-preset-sep { width: 1px; height: 16px; margin: 0 3px; background: var(--oc-border); flex: none; align-self: center; }
  .oc-saved-presets { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; }
  .oc-saved-pill { display: inline-flex; align-items: center; border-radius: calc(var(--oc-radius) - 4px); }
  .oc-saved-pill[data-active="true"] { background: var(--oc-bg); box-shadow: 0 1px 2px rgb(0 0 0 / 0.14), inset 0 0 0 1px var(--oc-border); }
  .oc-saved-pill .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 7px 3px; flex: 0 0 auto; }
  .oc-saved-pill[data-active="true"] .oc-sdk-btn[data-variant="secondary"] { background: transparent; box-shadow: none; }
  .oc-saved-remove { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 22px; border: 0; padding: 0; background: transparent; color: var(--oc-muted); font-size: 13px; line-height: 1; cursor: pointer; border-radius: calc(var(--oc-radius) - 4px); }
  .oc-saved-remove:hover, .oc-saved-remove:focus-visible { color: var(--oc-fg); background: color-mix(in srgb, var(--oc-fg) 9%, transparent); outline: none; }
  .oc-save-filter { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); background: var(--oc-muted-surface); }
  .oc-save-filter .oc-sdk-field-note { font-size: 11px; color: var(--oc-muted); }
  .oc-save-filter .oc-sdk-input { height: 30px; font-size: 12px; }
  .oc-save-error { color: var(--oc-error-text); font-size: 11px; }
  .oc-save-actions { display: flex; gap: 6px; }
  .oc-sdk-popup .oc-sdk-option:disabled { min-height: 22px; padding: 7px 8px 3px; opacity: 1; pointer-events: none; cursor: default; font-size: 10px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--oc-muted); }
  .oc-sdk-popup .oc-sdk-option:disabled:hover, .oc-sdk-popup .oc-sdk-option:disabled[data-active="true"] { background: transparent; }
  .oc-sdk-popup .oc-sdk-option:disabled .oc-sdk-option-check { display: none; }
  .oc-recents { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: -2px; }
  .oc-recents .oc-sdk-btn[data-size="xs"] { height: 22px; padding-inline: 8px; border-radius: 999px; background: var(--oc-muted-surface); color: var(--oc-muted); }
  .oc-recents .oc-sdk-btn[data-size="xs"]:hover { color: var(--oc-fg); }
  .oc-chip-label { font-size: 11px; color: var(--oc-muted); margin-inline-end: 2px; }
  .oc-suggest { display: flex; flex-direction: column; gap: 2px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 4px; background: var(--oc-elevated); font-size: 12px; }
  .oc-suggest-row { display: flex; align-items: center; gap: 6px; width: 100%; border: 0; border-radius: 4px; padding: 4px 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .oc-suggest-row:hover, .oc-suggest-row:focus-visible { background: var(--oc-hover); outline: none; }
  .oc-suggest-key { flex: none; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-primary-text); }
  .oc-suggest-title { min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-suggest-state { flex: none; font-size: 11px; color: var(--oc-muted); }
  .oc-jql-preview { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 6px 8px; background: var(--oc-muted-surface); font-size: 12px; }
  .oc-jql-preview.oc-hidden { display: none !important; }
  .oc-jql-label { font-size: 11px; font-weight: 600; color: var(--oc-muted); }
  .oc-jql-text { font-family: var(--oc-mono); font-size: 11px; overflow-wrap: anywhere; white-space: pre-wrap; }
  .oc-jql-warning { color: var(--oc-warning-text); font-size: 11px; }
  .oc-jql-actions { display: flex; gap: 8px; }
  .oc-panel-loading { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; color: var(--oc-muted); flex: none; }
  .oc-panel-loading.oc-panel-spinner-idle { visibility: hidden; }
  .oc-panel-spinner-icon { width: 14px; height: 14px; animation: oc-spin 0.85s linear infinite; }
  .oc-issue-list.oc-list-refreshing { opacity: 0.55; pointer-events: none; transition: opacity 0.15s ease; }
  .oc-list-skeleton { display: flex; flex-direction: column; gap: 2px; }
  .oc-issue-row-skeleton { pointer-events: none; }
  .oc-skeleton-glyph { width: 15px; height: 15px; flex: none; margin-top: 1px; border-radius: 50%; background: color-mix(in srgb, var(--oc-fg) 9%, transparent); animation: oc-skeleton-pulse 1.4s ease-in-out infinite; }
  .oc-skeleton-lines { gap: 6px; }
  .oc-skeleton-line { display: block; height: 10px; border-radius: 4px; background: color-mix(in srgb, var(--oc-fg) 9%, transparent); animation: oc-skeleton-pulse 1.4s ease-in-out infinite; }
  .oc-skeleton-title { width: 78%; height: 11px; }
  .oc-skeleton-sub { width: 48%; height: 8px; }
  @keyframes oc-skeleton-pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
  @keyframes oc-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .oc-panel-spinner-icon { animation-duration: 1.8s; }
    .oc-skeleton-glyph, .oc-skeleton-line { animation: none; }
  }
  .oc-error { margin: 0; padding: 0 12px 6px; color: var(--oc-error-text); font-size: 12px; overflow-wrap: anywhere; }
  .oc-list-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 6px 8px; }
  .oc-issue-list { display: flex; flex-direction: column; gap: 2px; outline: none; }
  .oc-issue-row { display: flex; align-items: flex-start; gap: 8px; width: 100%; border: 0; border-radius: var(--oc-radius); padding: 7px 8px; background: transparent; color: var(--oc-fg); font: inherit; text-align: left; cursor: pointer; }
  .oc-issue-row:hover { background: var(--oc-hover); }
  .oc-issue-row[aria-selected="true"], .oc-issue-row[data-active="true"] { background: var(--oc-selection); }
  .oc-issue-row:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: -1.5px; }
  .oc-issue-state { width: 15px; height: 15px; flex: none; margin-top: 1px; }
  .oc-issue-main { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1 1 auto; }
  .oc-issue-title { font-size: 12.5px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .oc-issue-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 7px; min-width: 0; font-size: 11px; color: var(--oc-muted); }
  .oc-issue-key { font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .oc-issue-assignee { display: inline-flex; align-items: center; gap: 3px; min-width: 0; max-width: 130px; }
  .oc-issue-assignee-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-issue-meta { white-space: nowrap; }
  .oc-issue-label { display: inline-flex; align-items: center; gap: 3px; max-width: 90px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .oc-list-empty { padding: 18px 10px; text-align: center; color: var(--oc-muted); font-size: 12px; }
  .oc-more { padding: 4px 12px 10px; }
  .oc-detail-pane { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
  .oc-detail-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px 12px 14px; display: flex; flex-direction: column; gap: 12px; }
  .oc-detail-top { display: flex; align-items: center; gap: 6px; min-height: 24px; }
  .oc-detail-top > .oc-sdk-btn { margin-inline-start: -4px; }
  .oc-detail-key { display: flex; align-items: center; gap: 6px; min-width: 0; margin-inline-start: 2px; overflow: hidden; }
  .oc-detail-key-code { font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .oc-detail-head-actions { margin-inline-start: auto; display: flex; align-items: center; gap: 2px; flex: none; }
  .oc-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); cursor: pointer; padding: 0; }
  .oc-icon-btn:hover, .oc-icon-btn:focus-visible { background: var(--oc-hover); color: var(--oc-fg); outline: none; }
  .oc-icon-btn svg { width: 14px; height: 14px; }
  .oc-state-pill { display: inline-flex; height: 22px; align-items: center; gap: 4px; padding: 0 7px; border-radius: calc(var(--oc-radius) - 2px); background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 14%, transparent); font-size: 11px; font-weight: 500; color: var(--oc-fg); max-width: 150px; min-width: 0; }
  .oc-state-pill svg { width: 13px; height: 13px; flex: none; color: var(--oc-state-color, var(--oc-muted)); }
  .oc-state-pill-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-state-pill-button { display: inline-flex; height: 24px; align-items: center; gap: 3px; padding: 0 6px; border: 0; border-radius: calc(var(--oc-radius) - 1px); background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 14%, transparent); color: inherit; cursor: pointer; }
  .oc-state-pill-button .oc-state-pill { height: auto; padding: 0; background: transparent; }
  .oc-state-pill-button:hover { background: color-mix(in srgb, var(--oc-state-color, var(--oc-muted)) 22%, transparent); }
  .oc-state-pill-button:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: 1px; }
  .oc-state-pill-chevron { width: 12px; height: 12px; flex: none; color: var(--oc-muted); }
  .oc-detail-title { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-detail-meta { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding-bottom: 12px; border-bottom: 1px solid var(--oc-border); }
  .oc-detail-rows { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr); gap: 6px 14px; margin: 0; align-items: start; }
  .oc-detail-rows dt { min-width: 0; padding-top: 1px; font-size: 11px; line-height: 1.4; color: var(--oc-muted); overflow-wrap: anywhere; }
  .oc-detail-rows dd { margin: 0; min-width: 0; font-size: 11.5px; line-height: 1.4; color: var(--oc-muted); text-align: start; overflow-wrap: anywhere; }
  .oc-person { display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
  .oc-avatar { width: 16px; height: 16px; border-radius: 50%; object-fit: cover; flex: none; background: var(--oc-muted-surface); }
  .oc-avatar-fallback { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; flex: none; background: var(--oc-muted-surface); font-size: 9px; line-height: 1; color: var(--oc-muted); }
  .oc-avatar.oc-avatar-sm, .oc-avatar-fallback.oc-avatar-sm { width: 14px; height: 14px; font-size: 8px; }
  .oc-labels { display: inline-flex; flex-wrap: wrap; gap: 2px 8px; align-items: center; }
  .oc-label { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; max-width: 9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-label-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--oc-muted); flex: none; }
  .oc-related-btn { display: flex; align-items: center; gap: 6px; width: calc(100% + 12px); min-width: 0; margin: 0 -6px; border: 0; border-radius: 5px; padding: 4px 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .oc-related-btn:hover, .oc-related-btn:focus-visible { background: var(--oc-hover); }
  .oc-related-btn:hover .oc-related-title, .oc-related-btn:hover .oc-related-key, .oc-related-btn:hover .oc-related-assignee, .oc-related-btn:focus-visible .oc-related-title, .oc-related-btn:focus-visible .oc-related-key, .oc-related-btn:focus-visible .oc-related-assignee { color: var(--oc-fg); }
  .oc-related-btn:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: -1px; }
  .oc-related-btn svg { width: 13px; height: 13px; flex: none; pointer-events: none; }
  .oc-related-key { flex: none; font-family: var(--oc-mono); font-size: 11px; color: var(--oc-muted); }
  .oc-related-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--oc-muted); }
  .oc-related-assignee { margin-inline-start: auto; padding-inline-start: 6px; flex: none; font-size: 11px; color: var(--oc-muted); }
  .oc-children { display: flex; flex-direction: column; gap: 4px; list-style: none; margin: 0; padding: 0; }
  .oc-detail-section { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--oc-border); padding-top: 10px; }
  .oc-detail-section-title { margin: 0; display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: var(--oc-fg); }
  .oc-detail-section-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .oc-detail-section-head .oc-detail-section-title { flex: 1 1 auto; min-width: 0; }
  .oc-detail-section-head .oc-field-pencil { margin-inline-start: 0; }
  .oc-section-count { font-size: 11px; font-weight: 400; color: var(--oc-muted); font-variant-numeric: tabular-nums; }
  .oc-link-btn { align-self: flex-start; border: 0; padding: 0; background: none; color: var(--oc-primary-text); font: inherit; font-size: 11px; cursor: pointer; }
  .oc-link-btn:hover { text-decoration: underline; }
  .oc-branch { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; max-width: 100%; }
  .oc-branch code { font-family: var(--oc-mono); font-size: 11px; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-description { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-md > :first-child { margin-top: 0; }
  .oc-md > :last-child { margin-bottom: 0; }
  .oc-md p { margin: 0 0 6px; }
  .oc-md h3, .oc-md h4, .oc-md h5, .oc-md h6 { margin: 10px 0 4px; font-weight: 600; line-height: 1.3; color: var(--oc-fg); }
  .oc-md h3 { font-size: 14px; }
  .oc-md h4 { font-size: 13px; }
  .oc-md h5, .oc-md h6 { font-size: 12px; }
  .oc-md ul, .oc-md ol { margin: 0 0 6px; padding-inline-start: 18px; }
  .oc-md li { margin: 2px 0; }
  .oc-md a { color: var(--oc-primary-text); text-decoration: underline; text-underline-offset: 2px; }
  .oc-md code { font-family: var(--oc-mono); font-size: 11px; padding: 1px 4px; border-radius: 3px; background: var(--oc-muted-surface); }
  .oc-md pre { margin: 0 0 6px; padding: 8px; border-radius: var(--oc-radius); background: var(--oc-muted-surface); overflow-x: auto; }
  .oc-md pre code { padding: 0; background: none; white-space: pre; }
  .oc-md blockquote { margin: 0 0 6px; padding-inline-start: 8px; border-inline-start: 2px solid var(--oc-border); color: var(--oc-muted); }
  .oc-md hr { border: 0; border-top: 1px solid var(--oc-border); margin: 8px 0; }
  .oc-md table { border-collapse: collapse; margin: 0 0 6px; font-size: 11px; display: block; max-width: 100%; overflow-x: auto; }
  .oc-md th, .oc-md td { border: 1px solid var(--oc-border); padding: 3px 6px; text-align: start; vertical-align: top; }
  .oc-md th { font-weight: 600; background: var(--oc-muted-surface); }
  .oc-md img { max-width: 100%; height: auto; border-radius: var(--oc-radius); }
  .oc-section-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .oc-comment-bulk-action { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 0; background: none; color: var(--oc-muted); font: inherit; font-size: 11px; font-weight: 400; cursor: pointer; white-space: nowrap; }
  .oc-comment-bulk-action:hover, .oc-comment-bulk-action:focus-visible { color: var(--oc-fg); outline: none; }
  .oc-comment-action-icon { width: 14px; height: 14px; flex: none; }
  .oc-sdk-btn .oc-btn-icon { width: 14px; height: 14px; flex: none; }
  .oc-comments { display: flex; flex-direction: column; position: relative; }
.oc-comment-older { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; margin-top: 2px; }
.oc-comment-older-note { color: var(--oc-muted); font-size: 11px; }
  .oc-comment { position: relative; min-width: 0; padding-inline-start: 36px; padding-bottom: 16px; }
  .oc-comment:last-child { padding-bottom: 0; }
  .oc-comment:not(:last-child)::before { content: ''; position: absolute; inset-inline-start: 11px; top: 32px; bottom: 4px; width: 1px; background: var(--oc-border); }
  .oc-comment-avatar { position: absolute; inset-inline-start: 0; top: 0; display: inline-flex; width: 24px; height: 24px; }
  .oc-avatar.oc-avatar-md, .oc-avatar-fallback.oc-avatar-md { width: 24px; height: 24px; font-size: 11px; border: 1px solid var(--oc-border); background: var(--oc-elevated); color: var(--oc-muted); }
  .oc-comment-content { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .oc-comment-head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-width: 0; min-height: 24px; font-size: 11px; line-height: 1.4; color: var(--oc-muted); }
  .oc-comment-author { font-weight: 500; color: var(--oc-muted); }
  .oc-comment-time { flex: none; }
  .oc-comment-item-actions { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 4px; flex: none; }
  .oc-comment-hover-action { opacity: 0; transition: opacity 0.15s ease, color 0.15s ease; }
  .oc-comment:hover .oc-comment-hover-action, .oc-comment:focus-within .oc-comment-hover-action, .oc-comment-menu-wrap.oc-open .oc-comment-hover-action { opacity: 1; }
  @media (pointer: coarse) { .oc-comment-hover-action { opacity: 1; } }
  .oc-comment-attach-to-chat { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 0; background: none; color: var(--oc-muted); font: inherit; font-size: 11px; line-height: 1.4; cursor: pointer; }
  .oc-comment-attach-to-chat:hover, .oc-comment-attach-to-chat:focus-visible { color: var(--oc-fg); outline: none; }
  .oc-comment-attach-to-chat:disabled { opacity: 0.5; cursor: default; }
  .oc-comment-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--oc-muted); cursor: pointer; }
  .oc-comment-icon-btn:hover, .oc-comment-icon-btn:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .oc-comment-icon-btn:disabled { opacity: 0.5; cursor: default; }
  .oc-comment-menu-wrap { position: relative; display: inline-flex; }
  .oc-comment-menu { position: absolute; top: calc(100% + 4px); inset-inline-end: 0; z-index: 40; display: flex; flex-direction: column; width: 160px; padding: 4px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 1px); background: var(--oc-elevated); color: var(--oc-fg); box-shadow: 0 12px 30px rgb(0 0 0 / 0.28); }
  .oc-comment-menu-item { display: flex; align-items: center; gap: 6px; width: 100%; border: 0; border-radius: 4px; padding: 5px 6px; background: none; color: var(--oc-fg); font: inherit; font-size: 12px; text-align: start; cursor: pointer; }
  .oc-comment-menu-item:hover, .oc-comment-menu-item:focus-visible { background: var(--oc-hover); outline: none; }
  .oc-comment-menu-item.oc-danger { color: var(--oc-error-text); }
  .oc-comment-menu-item:disabled { opacity: 0.5; cursor: default; }
  .oc-comment-edit { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; }
  .oc-comment-edit textarea { width: 100%; min-height: 82px; resize: none; border: 0; border-radius: calc(var(--oc-radius) - 3px); background: var(--oc-elevated); color: var(--oc-fg); font: inherit; font-size: 12px; line-height: 1.45; padding: 10px 10px 10px 12px; outline: none; box-shadow: inset 0 0 0 1px transparent; }
  .oc-comment-edit textarea:focus { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-fg) 35%, transparent); }
  .oc-comment-edit .oc-comment-actions { justify-content: flex-end; }
  .oc-comment-confirm { display: flex; align-items: center; gap: 8px; margin-top: 4px; padding: 5px 7px; border: 1px solid var(--oc-error); border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); font-size: 11px; color: var(--oc-fg); }
  .oc-comment-confirm .oc-comment-actions { margin-inline-start: auto; }
  .oc-comment-body { margin-top: 4px; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; color: var(--oc-fg); }
  .oc-comment-form { display: flex; flex-direction: column; gap: 8px; margin-top: 0; border-top: 1px solid var(--oc-border); padding-top: 16px; }
  .oc-comment-form .oc-sdk-field { gap: 0; }
  .oc-comment-form .oc-sdk-input { min-height: 82px; height: auto; padding: 10px 10px 10px 12px; border: 0; border-radius: calc(var(--oc-radius) - 3px); background: var(--oc-elevated); box-shadow: none; font-size: 12px; line-height: 1.45; resize: none; }
  .oc-comment-form .oc-sdk-input:hover:not(:focus) { background-image: none; }
  .oc-comment-form .oc-sdk-input:focus, .oc-comment-form .oc-sdk-input:focus-visible { outline: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-fg) 35%, transparent); }
  .oc-comment-form .oc-comment-actions { justify-content: flex-end; gap: 8px; }
  .oc-comment-attach-btn { width: 28px; padding: 0 !important; gap: 0; }
  .oc-comment-attach-btn .oc-sdk-btn-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .oc-comment-actions { display: flex; align-items: center; gap: 8px; }
  .oc-comment-attachments { display: flex; flex-direction: column; gap: 4px; }
  .oc-comment-file { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 6px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); font-size: 11px; }
  .oc-comment-file-info { display: flex; flex-direction: column; gap: 1px; flex: 1 1 auto; min-width: 0; }
  .oc-comment-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--oc-fg); }
  .oc-comment-file-size { color: var(--oc-muted); font-size: 10px; }
  .oc-comment-file-status { flex: none; color: var(--oc-muted); font-size: 10px; }
  .oc-comment-file-remove { flex: none; border: 0; padding: 0 3px; background: transparent; color: var(--oc-muted); font-size: 14px; line-height: 1; cursor: pointer; border-radius: 3px; }
  .oc-comment-file-remove:hover, .oc-comment-file-remove:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .oc-detail-footer { flex: none; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; border-top: 1px solid var(--oc-border); padding: 8px 12px; background: var(--oc-bg); }
  .oc-detail-footer > .oc-sdk-btn { flex: 1 1 0; min-width: 0; }
  .oc-detail-chat-menu { flex: 0 1 auto; display: flex; min-width: 0; }
  .oc-detail-chat-menu > .oc-sdk-menu { flex: 1 1 auto; display: flex; min-width: 0; }
  .oc-detail-chat-menu .oc-sdk-btn { flex: 1 1 auto; min-width: 0; }
  .oc-detail-menu-chevron { width: 12px; height: 12px; margin-inline-start: -1px; flex: none; color: var(--oc-muted); pointer-events: none; }
  .oc-provider-link { display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 4px; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); font-size: 11px; cursor: pointer; white-space: nowrap; }
  .oc-provider-link:hover { color: var(--oc-fg); background: var(--oc-hover); }
  .oc-provider-link svg { width: 13px; height: 13px; flex: none; }
  .oc-field-pencil { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; margin-inline-start: 3px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--oc-muted); cursor: pointer; line-height: 1; vertical-align: middle; }
  .oc-field-pencil:hover, .oc-field-pencil:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .oc-field-pencil svg { display: block; width: 11px; height: 11px; }
  .oc-meta-value { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 4px; min-width: 0; }
  .oc-meta-value > span:not(.oc-field-pencil):not(.oc-labels):not(.oc-person) { min-width: 0; overflow-wrap: anywhere; }
  .oc-meta-value > .oc-field-pencil, .oc-meta-value > .oc-person, .oc-meta-value > .oc-labels { margin-inline-start: 0; }
  .oc-detail-description-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .oc-description-wrap { min-width: 0; display: flex; flex-direction: column; }
  .oc-inline-field { display: flex; flex-direction: column; gap: 6px; width: 100%; min-width: 0; }
  .oc-inline-field .oc-sdk-field { gap: 4px; }
  .oc-inline-field .oc-sdk-input, .oc-inline-field select.oc-sdk-input { width: 100%; height: 28px; padding: 0 8px; font-size: 11.5px; }
  .oc-inline-field textarea.oc-sdk-input { height: auto; min-height: 120px; padding: 8px; font-size: 12px; }
  .oc-inline-field .oc-sdk-field-note { font-size: 10.5px; color: var(--oc-muted); }
  .oc-inline-hint { font-size: 10.5px; color: var(--oc-muted); }
  .oc-inline-error { margin: 0; color: var(--oc-error-text); font-size: 11px; overflow-wrap: anywhere; }
  .oc-inline-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .oc-inline-title .oc-sdk-input { font-size: 13px; font-weight: 600; }
  .oc-inline-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }
  .oc-inline-row .oc-sdk-input { flex: 1 1 auto; width: auto; min-width: 0; height: 26px; padding-inline: 8px; }
  .oc-inline-row select.oc-sdk-input { flex: 0 1 170px; }
  .oc-inline-row .oc-inline-actions { flex: none; flex-wrap: nowrap; gap: 4px; }
  .oc-inline-row .oc-sdk-btn[data-size="xs"] { height: 24px; padding-inline: 7px; }
  .oc-inline-field .oc-sdk-input:focus, .oc-inline-field .oc-sdk-input:focus-visible { outline: none; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-fg) 35%, transparent); }
  .oc-detail-rows dd .oc-inline-field { width: 100%; }
  .oc-detail-more { margin-top: 0; }
  .oc-detail-toggle { margin-top: 0; }
  .oc-meta-value-long { flex-direction: column; align-items: flex-start; gap: 2px; }
  .oc-meta-value-line { display: flex; align-items: flex-start; gap: 4px; width: 100%; min-width: 0; }
  .oc-meta-value-line .oc-meta-value-text { flex: 1 1 auto; min-width: 0; }
  .oc-meta-value-line .oc-field-pencil { margin-inline-start: 0; margin-top: 0; }
  .oc-meta-value-text { min-width: 0; overflow-wrap: anywhere; }
  .oc-meta-value-text.oc-clamped { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .oc-meta-long-actions { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .oc-meta-long-actions .oc-disclosure { margin-top: 0; margin-inline-start: -6px; }
  .oc-description.oc-clamped { max-height: min(13rem, 60vh); overflow: clip; mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent); -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent); }
  .oc-attachments-list { display: flex; flex-direction: column; gap: 6px; }
  .oc-comment-body-wrap { display: flex; flex-direction: column; gap: 1px; }
  .oc-comment-body.oc-clamped { max-height: 260px; overflow: clip; mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent); -webkit-mask-image: linear-gradient(to bottom, black calc(100% - 2.5rem), transparent); }
  .oc-disclosure { display: inline-flex; align-items: center; justify-content: center; gap: 4px; align-self: flex-start; height: 28px; min-height: 36px; padding: 0 8px; margin-inline-start: -6px; margin-top: 4px; border: 0; border-radius: calc(var(--oc-radius) - 1px); background: transparent; color: var(--oc-muted); font: inherit; font-size: 13px; font-weight: 500; line-height: 1.45; white-space: nowrap; cursor: pointer; transition: color 0.15s ease; }
  .oc-disclosure:hover, .oc-disclosure:focus-visible, .oc-disclosure[aria-expanded="true"] { color: var(--oc-fg); }
  .oc-disclosure:focus-visible { outline: 1.5px solid color-mix(in srgb, var(--oc-fg) 60%, transparent); outline-offset: -1.5px; background-image: none; }
  .oc-disclosure-icon { width: 14px; height: 14px; flex: none; pointer-events: none; }
  .oc-comment-toggle { margin-inline-start: -6px; }
  .oc-choice-popup { display: flex; flex-direction: column; min-width: 250px; max-width: min(360px, calc(100vw - 16px)); max-height: min(360px, calc(100vh - 16px)); padding: 4px; overflow: hidden; }
  .oc-choice-popup[data-variant="state"] { min-width: 210px; max-width: min(300px, calc(100vw - 16px)); padding: 6px; gap: 2px; }
  .oc-choice-popup .oc-sdk-popup-search { flex: 0 0 auto; }
  .oc-choice-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; outline: none; }
  .oc-choice-icon { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; flex: none; }
  .oc-choice-icon svg { width: 16px; height: 16px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option { min-height: 32px; gap: 10px; padding: 5px 8px; font-size: 12px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option-label { font-weight: 500; }
  .oc-choice-popup .oc-sdk-option-hint { margin-inline-start: auto; color: var(--oc-muted); font-size: 10.5px; }
  .oc-choice-popup[data-variant="state"] .oc-sdk-option-hint { max-width: 52%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-choice-footer { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; margin-top: 4px; padding: 6px 2px 2px; border-top: 1px solid var(--oc-border); }
  .oc-choice-error { flex: 1 1 auto; min-width: 0; color: var(--oc-error-text); font-size: 10.5px; overflow-wrap: anywhere; }
  .oc-choice-spacer { flex: 1 1 auto; }
  .oc-choice-footer .oc-sdk-btn { flex: none; }
  .oc-choice-create .oc-sdk-option-label { color: var(--oc-primary-text); }
  .oc-mention-popup { display: flex; flex-direction: column; width: 280px; max-width: calc(100vw - 16px); max-height: min(260px, 40vh); padding: 4px; overflow: hidden; }
  .oc-mention-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
  .oc-mention-preview { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 11px; }
  .oc-mention-chip { display: inline-flex; align-items: center; gap: 3px; padding: 0 6px 0 2px; border-radius: 999px; background: color-mix(in srgb, var(--oc-primary) 10%, transparent); color: var(--oc-fg); font-size: 11.5px; font-weight: 500; line-height: 1.6; text-decoration: none; white-space: nowrap; vertical-align: baseline; }
  .oc-mention-chip:hover { background: color-mix(in srgb, var(--oc-primary) 18%, transparent); text-decoration: none; }
  .oc-mention-chip .oc-avatar-fallback, .oc-mention-chip .oc-avatar { width: 14px; height: 14px; font-size: 7px; }
  .oc-md a.oc-mention-chip { color: var(--oc-fg); text-decoration: none; }
  .oc-md a.oc-mention-chip:hover { color: var(--oc-fg); text-decoration: none; }
  .oc-attachment-upload { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .oc-attachment-upload .oc-sdk-btn { flex: none; }
  .oc-links { display: flex; flex-direction: column; gap: 5px; }
  .oc-link-row { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .oc-link-relation { font-size: 10.5px; color: var(--oc-muted); }
  .oc-create-overlay { position: fixed; inset: 0; z-index: 9500; display: flex; align-items: flex-start; justify-content: center; padding: 6vh 10px 10px; background: rgba(0, 0, 0, 0.28); }
  .oc-create-dialog { display: flex; flex-direction: column; width: min(520px, 100%); max-height: 86vh; overflow: hidden; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) + 2px); background: var(--oc-bg); color: var(--oc-fg); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28); }
  .oc-create-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--oc-border); }
  .oc-create-title { margin: 0; font-size: 13px; font-weight: 600; }
  .oc-create-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 12px; }
  .oc-create-selects { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .oc-create-fields { display: flex; flex-direction: column; gap: 8px; }
  .oc-create-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 11px; color: var(--oc-muted); }
  .oc-create-field-label { font-size: 11px; font-weight: 600; color: var(--oc-muted); }
  .oc-create-required { color: var(--oc-error-text); }
  .oc-create-field .oc-sdk-input { width: 100%; min-height: 28px; height: 28px; padding: 0 8px; font-size: 11.5px; }
  .oc-create-field textarea.oc-sdk-input { height: auto; min-height: 84px; padding: 7px 8px; resize: vertical; }
  .oc-create-field select[multiple].oc-sdk-input { height: auto; padding: 4px; }
  .oc-create-picker { text-align: left; cursor: pointer; }
  .oc-create-picker[data-empty="true"] { color: var(--oc-muted); }
  .oc-create-user { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .oc-create-user .oc-sdk-input { flex: 1 1 auto; min-width: 0; }
  .oc-create-pick { flex: none; align-self: center; white-space: nowrap; }
  .oc-create-checkboxes { display: flex; flex-direction: column; gap: 4px; max-height: 140px; overflow-y: auto; padding: 5px 7px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 1px); background: var(--oc-muted-surface); }
  .oc-create-check { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--oc-fg); }
  .oc-create-check input { margin: 0; }
  .oc-create-actions { flex: none; display: flex; justify-content: flex-end; gap: 6px; padding: 10px 12px; border-top: 1px solid var(--oc-border); }
  .oc-agent-dialog { width: min(440px, 100%); }
  .oc-agent-issue { margin: 0; color: var(--oc-muted); font-size: 12px; overflow-wrap: anywhere; }
  .oc-agent-note { margin: 0; color: var(--oc-muted); font-size: 11px; }
  .oc-agent-dialog .oc-create-field .oc-sdk-select { width: 100%; }
  .oc-agent-dialog .oc-create-field .oc-sdk-field-label { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); }
  .oc-agent-dialog .oc-create-field .oc-sdk-trigger { width: 100%; height: 30px; padding: 0 8px; justify-content: space-between; border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); color: var(--oc-fg); font: inherit; font-size: 12px; }
  .oc-agent-dialog .oc-create-field .oc-sdk-input { height: 30px; padding: 0 8px; font-size: 12px; }
  .oc-attachments { display: flex; flex-direction: column; gap: 6px; }
  .oc-attachment-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .oc-attachment-thumb-wrap { flex: none; width: 44px; height: 44px; border-radius: calc(var(--oc-radius) - 1px); overflow: hidden; background: var(--oc-muted-surface); border: 1px solid var(--oc-border); display: flex; align-items: center; justify-content: center; color: var(--oc-muted); font-size: 9px; text-align: center; }
  .oc-attachment-thumb-wrap.oc-clickable { cursor: zoom-in; }
  .oc-attachment-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
  .oc-attachment-file-tag { font-family: var(--oc-mono); font-size: 9px; font-weight: 600; text-transform: uppercase; }
  .oc-attachment-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .oc-attachment-name { font-size: 11.5px; font-weight: 500; color: var(--oc-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-attachment-meta { font-size: 10.5px; color: var(--oc-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-attachment-open { flex: none; font-size: 10.5px; }
  .oc-lightbox { position: fixed; inset: 0; z-index: 10000; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 18px; background: rgba(0, 0, 0, 0.78); outline: none; }
  .oc-lightbox img { max-width: min(100%, 920px); max-height: calc(100vh - 110px); object-fit: contain; border-radius: var(--oc-radius); background: var(--oc-bg); box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4); }
  .oc-lightbox-bar { display: flex; align-items: center; gap: 10px; max-width: 100%; color: #fff; font-size: 11.5px; }
  .oc-lightbox-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 45vw; }
  .oc-lightbox-action { border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 4px; padding: 3px 8px; background: rgba(255, 255, 255, 0.12); color: #fff; font: inherit; font-size: 11px; cursor: pointer; }
  .oc-lightbox-action:hover, .oc-lightbox-action:focus-visible { background: rgba(255, 255, 255, 0.24); outline: none; }
  .oc-palette-overlay { position: fixed; inset: 0; z-index: 9000; display: flex; align-items: flex-start; justify-content: center; padding: 12vh 10px 10px; background: rgba(0, 0, 0, 0.24); }
  .oc-palette { width: min(420px, 100%); max-height: 70vh; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) + 2px); background: var(--oc-bg); color: var(--oc-fg); box-shadow: 0 12px 40px rgba(0, 0, 0, 0.24); }
  .oc-palette-input { flex: none; width: 100%; border: 0; border-bottom: 1px solid var(--oc-border); padding: 10px 12px; background: transparent; color: var(--oc-fg); font: inherit; font-size: 13px; outline: none; }
  .oc-palette-input::placeholder { color: var(--oc-muted); }
  .oc-palette-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 4px; }
  .oc-palette-group { padding: 6px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--oc-muted); }
  .oc-palette-row { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; border-radius: calc(var(--oc-radius) - 1px); padding: 6px 8px; background: transparent; color: var(--oc-fg); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
  .oc-palette-row:hover, .oc-palette-row[data-active="true"] { background: var(--oc-hover); }
  .oc-palette-row:focus-visible { outline: 1.5px solid var(--oc-focus, var(--oc-primary)); outline-offset: -1.5px; }
  .oc-palette-row-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .oc-palette-row-hint { flex: 0 1 auto; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; color: var(--oc-muted); }
  .oc-palette-empty { padding: 16px 10px; text-align: center; font-size: 11.5px; color: var(--oc-muted); }
  .oc-palette-hint { flex: none; display: flex; align-items: center; gap: 8px; padding: 5px 10px; border-top: 1px solid var(--oc-border); font-size: 10px; color: var(--oc-muted); }
  .oc-edit-error { border: 1px solid var(--oc-error); border-radius: var(--oc-radius); padding: 8px 10px; color: var(--oc-error-text); background: var(--oc-muted-surface); font-size: 12px; overflow-wrap: anywhere; }
  .oc-muted { color: var(--oc-muted); font-size: 12px; }
  .oc-hidden { display: none !important; }
  @media (max-width: 520px) {
    .oc-state-pill { max-width: 96px; }
    .oc-provider-link .oc-provider-label { display: none; }
    .oc-filters { padding-inline: 10px; }
    .oc-filter-row { gap: 6px; }
    .oc-filter-row .oc-sdk-select { flex: 1 1 0; }
    .oc-list-scroll { padding-inline: 4px; }
    .oc-detail-scroll { padding-inline: 10px; }
    .oc-detail-footer { padding-inline: 10px; }
    .oc-detail-footer > .oc-sdk-btn { flex: 1 1 40%; }
    .oc-detail-chat-menu { flex: 1 1 40%; }
    .oc-comment-body { padding-inline-start: 0; }
    .oc-issue-row { padding: 8px 6px; }
    .oc-create-selects { grid-template-columns: 1fr; }
    .oc-status-card { padding-inline: 10px; }
    .oc-suggest { font-size: 13px; }
    .oc-suggest-row { min-height: 34px; }
    .oc-actions .oc-sdk-btn { flex: 1 1 auto; }
  }
`;

export const installPanelStyle = (): void => {
  const style = document.createElement('style');
  style.textContent = PANEL_STYLE;
  document.head.append(style);
};
