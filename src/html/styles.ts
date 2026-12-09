// The panel's stylesheet. Colors, radius and font come only from Orca's `--orca-*` variables, which
// change in place with the theme, so nothing here needs to react to a theme switch.
export const CSS = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; }
body {
  background: var(--orca-background);
  color: var(--orca-foreground);
  font: 12px/1.4 var(--orca-font-sans);
}
button, input, select, textarea { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
h1, h2, h3, p, dl, dd { margin: 0; }
.page { display: flex; flex-direction: column; gap: 8px; padding: 8px; min-width: 0; }
.muted { color: var(--orca-muted-foreground); }
.small { font-size: 11px; }
.gap { margin-bottom: 6px; }
.trunc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.row.wrap { flex-wrap: wrap; }
.row.end { justify-content: flex-end; flex-shrink: 0; }
.row.between { justify-content: space-between; }

/* Controls */
.btn {
  border: 1px solid var(--orca-input); background: transparent; border-radius: calc(var(--orca-radius) - 2px);
  padding: 3px 10px; cursor: pointer; line-height: 1.4;
}
.btn:hover:not(:disabled) { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.btn.primary { background: var(--orca-primary); color: var(--orca-primary-foreground); border-color: transparent; }
.btn.primary:hover:not(:disabled) { background: var(--orca-primary); color: var(--orca-primary-foreground); opacity: 0.9; }
.btn:disabled, .icon-btn:disabled { opacity: 0.5; cursor: default; }
.icon-btn {
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: calc(var(--orca-radius) - 2px);
  background: transparent; color: var(--orca-muted-foreground); cursor: pointer;
}
.icon-btn:hover:not(:disabled) { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.icon-btn.danger:hover:not(:disabled) { color: var(--orca-destructive); }
.icon-btn.on { background: var(--orca-accent); color: var(--orca-accent-foreground); }

.badge {
  display: inline-flex; align-items: center; flex-shrink: 0; padding: 0 6px; border-radius: 999px;
  border: 1px solid transparent; font-size: 11px; line-height: 16px; white-space: nowrap;
  background: var(--orca-muted); color: var(--orca-muted-foreground);
}
/* Orca's theme has no warning or success colors: two fixed hues, tuned per scheme, tinted backgrounds. */
:root { --sup-warning: #d29922; --sup-success: #3fb950; }
html.light { --sup-warning: #9a6700; --sup-success: #1a7f37; }
.badge.warning { background: color-mix(in srgb, var(--sup-warning) 18%, transparent); color: var(--sup-warning); }
.badge.accent { background: color-mix(in srgb, var(--orca-primary) 22%, transparent); color: var(--orca-primary); }
.badge.success { background: color-mix(in srgb, var(--sup-success) 18%, transparent); color: var(--sup-success); }
.badge.danger { background: transparent; color: var(--orca-destructive); border-color: var(--orca-destructive); }

.switch { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; user-select: none; }
.switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.switch .track {
  position: relative; width: 22px; height: 12px; border-radius: 999px; background: var(--orca-input);
  border: 1px solid var(--orca-border); flex-shrink: 0;
}
.switch .track::after {
  content: ''; position: absolute; top: 1px; left: 1px; width: 8px; height: 8px; border-radius: 50%;
  background: var(--orca-background);
}
.switch input:checked + .track { background: var(--orca-primary); border-color: var(--orca-primary); }
.switch input:checked + .track::after { left: 11px; background: var(--orca-primary-foreground); }
.switch input:focus-visible + .track { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.switch input:disabled + .track { opacity: 0.5; }

/* Header and projects */
.header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.project { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.project-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.project-name { font-size: 13px; font-weight: 600; }
.board { display: flex; flex-direction: column; gap: 8px; min-width: 0; container: board / inline-size; }
.cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; width: 100%; }
.col { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.col-head { display: flex; align-items: center; gap: 4px; margin: 0; font-size: 11px; font-weight: 600; }
.completed-toggle { width: 100%; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; text-align: left; }
.completed-toggle > span:first-child { color: var(--orca-muted-foreground); }
@container board (max-width: 640px) { .cols { grid-template-columns: minmax(0, 1fr); } }

/* Cards */
.card {
  display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 3px;
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius);
  background: var(--orca-card); color: var(--orca-card-foreground);
}
/* Hover tints the whole card (border and background), not only the summary; the border keeps its width, so nothing shifts. */
.card:hover { background: var(--orca-accent); color: var(--orca-accent-foreground); border-color: var(--orca-muted-foreground); }
.card.lit { border-color: var(--orca-ring); box-shadow: 0 0 0 1px var(--orca-ring); }
.card.reviewed { opacity: 0.65; }
.card.reviewed:hover, .card.reviewed:focus-within { opacity: 1; }
.col-head .icon-btn { margin-left: auto; }
.col-head-row { display: flex; align-items: center; gap: 4px; }
.col-head-row .completed-toggle { flex: 1; min-width: 0; }
.summary {
  display: flex; flex-direction: column; gap: 2px; width: 100%; padding: 2px 3px; text-align: left;
  background: transparent; border: 0; border-radius: calc(var(--orca-radius) - 2px); cursor: pointer;
}
.summary:disabled { opacity: 0.6; cursor: default; }
.line { display: flex; flex-direction: column; min-width: 0; }
.line .row { justify-content: flex-start; }
.title { flex: 1 1 auto; font-weight: 500; }
.time { flex-shrink: 0; margin-left: auto; color: var(--orca-muted-foreground); font-variant-numeric: tabular-nums; }
.time.danger { color: var(--orca-destructive); font-weight: 600; }
.sub { font-size: 11px; }
.where { font-size: 11px; }
.mark { width: 11px; height: 11px; flex-shrink: 0; object-fit: contain; }
.footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px; padding: 0 3px; }
.refs { display: flex; flex-wrap: wrap; gap: 4px 8px; }
.ref { color: var(--orca-primary); text-decoration: underline; cursor: pointer; border-radius: 2px; }
.ref:hover { text-decoration-thickness: 2px; }
.chip {
  display: inline-flex; align-items: center; gap: 3px; padding: 0 5px; height: 18px; font-size: 11px;
  border: 1px solid var(--orca-border); border-radius: 999px; background: transparent;
  color: var(--orca-muted-foreground); cursor: pointer;
}
.chip:hover, .chip.on { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.chip.on { border-color: var(--orca-ring); }

.section { padding: 0 3px; }
.section-toggle {
  display: flex; align-items: center; gap: 4px; width: 100%; padding: 1px 0; border: 0; background: transparent;
  color: var(--orca-muted-foreground); font-size: 11px; text-align: left; cursor: pointer;
}
.section-toggle:hover { color: var(--orca-foreground); }
.section-body { display: flex; flex-direction: column; gap: 4px; padding: 2px 0 2px 14px; }
.item { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; font-size: 11px; }
.item.stack { flex-direction: column; align-items: stretch; gap: 0; }

/* States */
.callout {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 6px 8px;
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius); background: var(--orca-muted);
}
.callout.info { background: color-mix(in srgb, var(--orca-primary) 12%, var(--orca-muted)); }
.callout.danger { border-color: var(--orca-destructive); }
.callout-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.empty { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 24px 8px; text-align: center; }
.skeleton { height: 14px; border-radius: 4px; background: var(--orca-muted); }
.skeleton.short { width: 55%; }
.skeleton + .skeleton { margin-top: 6px; }

/* Tooltip and context menu: fixed layers below the modal (z 100). */
.tip, .menu {
  position: fixed; z-index: 60; background: var(--orca-popover); color: var(--orca-popover-foreground);
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius);
  box-shadow: 0 6px 20px color-mix(in srgb, black 30%, transparent);
}
.tip { display: flex; flex-direction: column; gap: 2px; max-width: min(340px, calc(100vw - 16px)); padding: 6px 8px; pointer-events: none; }
.tip-title { font-weight: 600; overflow-wrap: anywhere; }
.tip-meta, .tip-text { color: var(--orca-muted-foreground); font-size: 11px; overflow-wrap: anywhere; }
.tip-reply {
  overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 8; overflow: hidden;
  margin-bottom: 4px;
}
.menu { z-index: 70; display: flex; flex-direction: column; min-width: 170px; max-width: calc(100vw - 16px); padding: 3px; }
.menu-item {
  padding: 4px 8px; border: 0; border-radius: calc(var(--orca-radius) - 2px); background: transparent;
  text-align: left; cursor: pointer; white-space: nowrap;
}
.menu-item:hover, .menu-item:focus-visible { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.menu-item.danger { color: var(--orca-destructive); }

/* Comfortable density: more air, and titles and replies may use two lines. */
.comfortable.page { gap: 12px; padding: 12px; }
.comfortable .project { gap: 8px; }
.comfortable .cols, .comfortable .col { gap: 10px; }
.comfortable .card { padding: 6px; gap: 6px; }
.comfortable .summary { padding: 4px 6px; gap: 6px; }
.comfortable .footer, .comfortable .section { padding: 0 6px; }
.comfortable .row.sub { align-items: flex-start; }
.comfortable .title.trunc, .comfortable .sub .muted.trunc {
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; overflow-wrap: anywhere;
}

/* Header view switch */
.segmented { display: inline-flex; border: 1px solid var(--orca-border); border-radius: calc(var(--orca-radius) - 2px); overflow: hidden; }
.seg { padding: 1px 8px; border: 0; background: transparent; color: var(--orca-muted-foreground); cursor: pointer; line-height: 1.4; }
.seg + .seg { border-left: 1px solid var(--orca-border); }
.seg:hover { background: var(--orca-accent); color: var(--orca-accent-foreground); }
.seg.on { background: var(--orca-accent); color: var(--orca-accent-foreground); font-weight: 600; }
.seg:focus-visible { outline-offset: -2px; }

/* Graph view: the page fills the panel and the graph takes what the header leaves. */
.page.graph-page { height: 100vh; }
.graph-wrap { position: relative; flex: 1 1 auto; min-height: 200px; overflow: hidden; border: 1px solid var(--orca-border); border-radius: var(--orca-radius); background: var(--orca-card); }
.graph { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; user-select: none; }
.graph[hidden] { display: none; }
.graph:active { cursor: grabbing; }
.graph-fit { position: absolute; top: 6px; right: 6px; background: var(--orca-card); }
.g-edge { stroke: var(--orca-muted-foreground); stroke-opacity: 0.45; stroke-width: 1; vector-effect: non-scaling-stroke; transition: stroke-opacity 120ms; }
.g-edge.relation { stroke-dasharray: 4 3; stroke: var(--orca-primary); stroke-opacity: 0.7; }
.g-edge.hot { stroke-opacity: 1; stroke: var(--orca-ring); stroke-width: 1.5; }
.g-edge.dim { stroke-opacity: 0.08; }
.gn { cursor: pointer; outline: none; transition: opacity 120ms; --c: var(--orca-muted-foreground); }
.gn.dim { opacity: 0.15; }
.gn.attention { --c: var(--sup-warning); }
.gn.working { --c: var(--orca-primary); }
.gn.completed { --c: var(--sup-success); }
.gn .shape { fill: var(--orca-card); stroke: var(--c); stroke-width: 2; vector-effect: non-scaling-stroke; }
.gn.agent .shape { fill: color-mix(in srgb, var(--c) 22%, var(--orca-card)); }
.gn.project .shape { fill: color-mix(in srgb, var(--orca-foreground) 14%, var(--orca-card)); stroke: color-mix(in srgb, var(--orca-foreground) 55%, transparent); stroke-width: 1.5; }
.gn.worktree .shape { fill: var(--orca-card); stroke: var(--orca-muted-foreground); stroke-width: 1.5; }
.gn.ref .shape { fill: var(--orca-card); stroke: var(--orca-primary); stroke-width: 1; }
.gn.hover .shape { stroke: var(--orca-ring); stroke-width: 3; }
.gn:focus-visible .shape { stroke: var(--orca-ring); stroke-width: 3; }
.g-label, .g-ref, .g-initial { pointer-events: none; fill: var(--orca-foreground); font-size: 11px; }
.g-label { paint-order: stroke; stroke: var(--orca-card); stroke-width: 3px; stroke-linejoin: round; }
.gn.project .g-label { font-weight: 600; font-size: 12px; }
.gn.worktree .g-label { fill: var(--orca-muted-foreground); }
.g-ref { font-size: 9px; fill: var(--orca-primary); }
.g-initial { font-size: 9px; font-weight: 600; }
.gn image { pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .g-edge, .gn { transition: none; } }

/* Modal */
.backdrop {
  position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center;
  padding: 16px; background: color-mix(in srgb, black 45%, transparent); animation: fade 100ms ease-out;
}
.dialog {
  width: 100%; max-width: 520px; max-height: calc(100vh - 32px); overflow: auto; padding: 12px;
  background: var(--orca-popover); color: var(--orca-popover-foreground);
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius);
  box-shadow: 0 10px 30px color-mix(in srgb, black 35%, transparent);
}
.dialog:focus { outline: none; }
.dialog form { display: flex; flex-direction: column; gap: 10px; }
.dialog-head { display: flex; align-items: center; justify-content: space-between; }
.dialog-head h2 { font-size: 14px; font-weight: 600; }
.facts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.facts dt { color: var(--orca-muted-foreground); font-size: 11px; }
.facts dd { overflow-wrap: anywhere; }
.field { display: flex; flex-direction: column; gap: 3px; }
.field label { font-size: 11px; color: var(--orca-muted-foreground); }
.field input, .field select, .field textarea {
  width: 100%; padding: 4px 6px; background: transparent; border: 1px solid var(--orca-input);
  border-radius: calc(var(--orca-radius) - 2px);
}
.field select { background: var(--orca-popover); }
.field textarea { resize: vertical; min-height: 56px; }
.field input:disabled, .field select:disabled, .field textarea:disabled { opacity: 0.6; }
.advanced summary { cursor: pointer; color: var(--orca-muted-foreground); font-size: 11px; width: max-content; }
.advanced[open] { display: flex; flex-direction: column; gap: 6px; }
.check { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.more { align-self: flex-start; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 6px; }
.add-project {
  display: flex; flex-direction: column; gap: 8px; padding: 8px;
  border: 1px dashed var(--orca-border); border-radius: calc(var(--orca-radius) - 2px);
}

@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .backdrop { animation: none; } }
`
