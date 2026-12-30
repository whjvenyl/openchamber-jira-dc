export const BOARD_STYLE = `
  html, body { height: 100%; }
  #root { height: 100%; }
  .board-shell { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--oc-bg); color: var(--oc-fg); }
  .board-header { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 14px 6px; background: var(--oc-bg); }
  .board-heading { margin: 0; display: inline-flex; align-items: center; gap: 8px; flex: 1 1 auto; font-size: 14px; font-weight: 600; }
  .board-header-actions { flex: none; display: inline-flex; align-items: center; gap: 6px; }
  .board-filters { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0 14px 10px; border-bottom: 1px solid var(--oc-border); background: var(--oc-bg); }
  .board-filters .oc-sdk-select { flex: 1 1 160px; min-width: 0; max-width: 230px; position: relative; }
  .board-filters .oc-sdk-field-label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .board-filters .oc-sdk-trigger { width: 100%; height: 28px; padding: 0 8px; justify-content: space-between; border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); color: var(--oc-fg); font: inherit; font-size: 12px; }
  .board-filters .oc-sdk-trigger-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .board-filters .oc-sdk-popup { position: fixed; z-index: 9000; min-width: 280px; max-width: min(420px, calc(100vw - 16px)); max-height: min(360px, calc(100vh - 16px)); overflow: hidden; }
  .board-filters .oc-sdk-load-more { display: block; width: calc(100% - 8px); height: 28px; margin: 4px; padding: 0 8px; border: 0; border-radius: 5px; background: transparent; color: var(--oc-muted); font: inherit; font-size: 11px; text-align: center; cursor: pointer; }
  .board-filters .oc-sdk-load-more:hover, .board-filters .oc-sdk-load-more:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .board-filters .oc-sdk-load-more:disabled { opacity: 0.6; cursor: default; }
  .board-search { flex: 1.3 1 220px; width: auto; min-width: 180px; height: 28px; padding: 0 9px; border: 0; border-radius: calc(var(--oc-radius) - 2px); background: var(--oc-muted-surface); color: var(--oc-fg); font: inherit; font-size: 12px; outline: none; }
  .board-search:focus-visible { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-fg) 45%, transparent); }
  .board-status { flex: none; padding: 8px 14px; color: var(--oc-muted); font-size: 12px; }
  .board-jql-preview { flex: none; margin: 8px 14px 0; }
  .board-jql-preview.oc-hidden { display: none !important; }
  .board-status.error { color: var(--oc-error-text); }
  .board-body { flex: 1 1 auto; min-height: 0; display: flex; position: relative; }
  .board-scroll { flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; padding: 14px; }
  .board-columns { display: flex; align-items: flex-start; gap: 12px; min-height: 100%; }
  .board-column { flex: 0 0 280px; display: flex; flex-direction: column; gap: 8px; min-width: 240px; padding: 10px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) + 1px); background: color-mix(in srgb, var(--oc-muted-surface) 55%, transparent); transition: border-color 0.15s ease, background 0.15s ease; }
  .board-column.board-drop-target { border-color: color-mix(in srgb, var(--oc-primary) 70%, var(--oc-border)); background: color-mix(in srgb, var(--oc-primary) 8%, var(--oc-muted-surface)); }
  .board-column-head { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 2px 2px 4px; }
  .board-column-title { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
  .board-column-count { flex: none; color: var(--oc-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
  .board-column-list { display: flex; flex-direction: column; gap: 8px; min-height: 44px; }
  .board-empty-column { margin: 0; padding: 10px 6px; color: var(--oc-muted); font-size: 11px; text-align: center; }
  .board-card { position: relative; display: flex; flex-direction: column; gap: 6px; width: 100%; padding: 9px 10px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 1px); background: var(--oc-bg); color: var(--oc-fg); text-align: start; cursor: pointer; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); transition: border-color 0.15s ease, background 0.15s ease; }
  .board-card:hover, .board-card:focus-visible { border-color: color-mix(in srgb, var(--oc-fg) 28%, var(--oc-border)); background: var(--oc-elevated); outline: none; }
  .board-card.board-card-attention { border-inline-start: 3px solid var(--oc-warning); padding-inline-start: 8px; }
  .board-card[data-dragging="true"] { opacity: 0.45; }
  .board-card-top { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 10.5px; color: var(--oc-muted); }
  .board-card-key { font-family: var(--oc-mono); font-size: 10.5px; color: var(--oc-muted); }
  .board-card-type { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .board-card-priority { margin-inline-start: auto; flex: none; padding: 1px 5px; border-radius: 4px; background: var(--oc-muted-surface); font-size: 10px; font-weight: 500; color: var(--oc-muted); }
  .board-card-priority[data-priority="urgent"], .board-card-priority[data-priority="highest"] { color: var(--oc-error-text); }
  .board-card-priority[data-priority="high"] { color: var(--oc-warning-text); }
  .board-card-title { font-size: 12.5px; font-weight: 550; line-height: 1.35; overflow-wrap: anywhere; }
  .board-card-labels { display: flex; flex-wrap: wrap; gap: 3px 5px; }
  .board-card-label { display: inline-flex; align-items: center; gap: 3px; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 5px; border-radius: 4px; background: var(--oc-muted-surface); color: var(--oc-muted); font-size: 10px; }
  .board-card-label::before { content: ''; width: 4px; height: 4px; border-radius: 50%; background: var(--oc-muted); flex: none; }
  .board-card-foot { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 10.5px; color: var(--oc-muted); }
  .board-card-assignee { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
  .board-card-avatar { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: var(--oc-muted-surface); color: var(--oc-muted); font-size: 8px; font-weight: 600; flex: none; }
  .board-card-assignee-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .board-card-meta { display: inline-flex; align-items: center; gap: 5px; flex: none; }
  .board-card-attention { flex: none; padding: 1px 5px; border-radius: 999px; font-size: 10px; font-weight: 600; }
  .board-card-attention[data-tone="info"] { color: var(--oc-info-text); background: color-mix(in srgb, var(--oc-info) 14%, transparent); }
  .board-card-attention[data-tone="success"] { color: var(--oc-success-text); background: color-mix(in srgb, var(--oc-success) 14%, transparent); }
  .board-card-attention[data-tone="warning"] { color: var(--oc-warning-text); background: color-mix(in srgb, var(--oc-warning) 14%, transparent); }
  .board-card-attention[data-tone="error"] { color: var(--oc-error-text); background: color-mix(in srgb, var(--oc-error) 14%, transparent); }
  .board-card-attention[data-tone="neutral"] { color: var(--oc-muted); background: var(--oc-muted-surface); }
  .board-card-action { margin-inline-start: auto; flex: none; border: 0; border-radius: 4px; padding: 2px 5px; background: transparent; color: var(--oc-muted); font: inherit; font-size: 10px; cursor: pointer; }
  .board-card-action:hover, .board-card-action:focus-visible { color: var(--oc-fg); background: var(--oc-hover); outline: none; }
  .board-card-action:disabled { opacity: 0.5; cursor: default; }
  .board-detail { flex: 0 0 min(430px, 90vw); min-width: 0; display: flex; flex-direction: column; border-inline-start: 1px solid var(--oc-border); background: var(--oc-bg); min-height: 0; }
  .board-detail .oc-detail-pane { min-height: 0; }
  .board-detail .oc-detail-scroll { padding: 10px 12px 14px; }
  .board-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 40px 16px; color: var(--oc-muted); font-size: 12px; text-align: center; }
  .board-more { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 16px 0 6px; color: var(--oc-muted); font-size: 11px; }
  .board-more.oc-hidden { display: none !important; }
  .board-more-text { font-variant-numeric: tabular-nums; }
  .board-loading-spinner { display: inline-flex; align-items: center; width: 14px; height: 14px; color: var(--oc-muted); }
  .board-loading-spinner.board-spinner-idle { visibility: hidden; }
  .board-spinner-icon { width: 14px; height: 14px; flex: none; animation: board-spin 0.85s linear infinite; }
  .board-columns.board-refreshing { opacity: 0.55; pointer-events: none; transition: opacity 0.15s ease; }
  .board-columns-skeleton .board-column { pointer-events: none; }
  .board-skeleton-line { display: block; height: 10px; border-radius: 4px; background: color-mix(in srgb, var(--oc-fg) 9%, transparent); animation: board-skeleton-pulse 1.4s ease-in-out infinite; }
  .board-skeleton-title { width: 88px; height: 12px; }
  .board-skeleton-count { width: 18px; height: 10px; }
  .board-skeleton-card { display: flex; flex-direction: column; gap: 7px; min-height: 76px; padding: 10px; border: 1px solid var(--oc-border); border-radius: calc(var(--oc-radius) - 1px); background: var(--oc-bg); }
  .board-skeleton-key { width: 54px; height: 8px; }
  .board-skeleton-card-title { width: 86%; height: 11px; }
  .board-skeleton-card-title.board-skeleton-short { width: 58%; }
  .board-skeleton-foot { width: 72px; height: 8px; margin-top: 4px; }
  @keyframes board-skeleton-pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .board-skeleton-line { animation: none; } }
  @keyframes board-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .board-spinner-icon, .board-loading-icon { animation-duration: 1.8s; }
  }
`;
export const installBoardStyle = (): void => {
  const style = document.createElement('style');
  style.textContent = BOARD_STYLE;
  document.head.append(style);
};
