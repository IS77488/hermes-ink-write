/**
 * Ink · Hermes Desktop，单文件插件。宿主只提供 SDK、React 与 JSX runtime。
 * 样式维护在 desktop/workbench.css，提交前运行 python scripts/build-css.py。
 */

import { PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, host } from '@hermes/plugin-sdk'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const memoize = fn => (typeof memo === 'function' ? memo(fn) : fn)

// 网关按 dashboard/manifest.json 的 name 挂路由。改名 ink 后旧进程可能还挂在
// /api/plugins/oh-story 上，所以两个都试，谁通用谁，重启后自动收敛到 ink。
const API_BASES = ['/api/plugins/ink', '/api/plugins/oh-story']
let API = API_BASES[0]
const ROUTE = '/ink'
const STYLE_ID = 'ink-workbench-css'
const PANE_ID = 'ink'

// desktop/workbench.css (upstream plugin.css + the token bridge) is inlined here
// by scripts/build-css.py. The renderer is a file:// page and the plugin's
// backend route is not guaranteed to be mounted yet, so the stylesheet ships
// inside the bundle instead of being fetched.
const CSS = "/* Ink for Hermes · 主题变量沿用宿主，编辑后用 scripts/build-css.py 同步。 */\n.ink-host{\n  --os-accent: var(--ui-accent, #6ff0c4);\n  --os-accent-soft: color-mix(in srgb, var(--os-accent) 18%, transparent);\n  --os-border: var(--ui-border, color-mix(in srgb, var(--foreground, #ecebf5) 18%, transparent));\n  --os-muted: var(--ui-muted-foreground, color-mix(in srgb, var(--foreground, #ecebf5) 62%, transparent));\n  --os-mono: ui-monospace, SFMono-Regular, Menlo, monospace;\n  --dsw-alias-bg-base: var(--background, #0b0d12);\n  --dsw-alias-bg-layer-1: color-mix(in srgb, var(--foreground, #ecebf5) 4%, transparent);\n  --dsw-alias-border-l1: color-mix(in srgb, var(--foreground, #ecebf5) 12%, transparent);\n  --dsw-alias-border-l2: var(--os-border);\n  --dsw-alias-button-ghost-active-fill: color-mix(in srgb, var(--foreground, #ecebf5) 12%, transparent);\n  --dsw-alias-interactive-bg-hover: color-mix(in srgb, var(--foreground, #ecebf5) 7%, transparent);\n  --dsw-alias-label-primary: var(--ui-foreground, var(--foreground, #ecebf5));\n  --dsw-alias-label-secondary: var(--os-muted);\n  --dsw-alias-markdown-code-block: color-mix(in srgb, #000 38%, transparent);\n  --dsw-alias-markdown-inline-code: color-mix(in srgb, var(--foreground, #ecebf5) 10%, transparent);\n  --dsw-alias-state-business-primary: var(--os-accent);\n  --dsw-alias-state-error-primary: #f87171;\n  --dsw-alias-state-success-primary: #4ade80;\n  --dsw-alias-state-warn-label: #fbbf24;\n  --dsw-alias-static-white: #ffffff;\n  --dsw-font-family: var(--ui-font-family, system-ui, \"Microsoft YaHei\", sans-serif);\n  --dsw-specific-sidebar-fill: color-mix(in srgb, #000 22%, transparent);\n  --dsw-specific-tip: color-mix(in srgb, var(--foreground, #ecebf5) 5%, transparent);\n\n  display: grid;\n  --ink-tree: min(var(--os-tree-w, 230px), 26%);\n  --ink-chat: min(var(--os-chat-w, 340px), 32%);\n  --ink-left-seam: 7px;\n  --ink-right-seam: 7px;\n  grid-template-columns: var(--ink-tree) var(--ink-left-seam) minmax(0, 1fr) var(--ink-right-seam) var(--ink-chat);\n  grid-template-rows: 42px minmax(0, 1fr);\n  box-sizing: border-box;\n  min-width: 0;\n  min-height: 0;\n  height: 100%;\n  overflow: hidden;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n  font-family: var(--dsw-font-family);\n  font-size: 13px;\n  container: ink / inline-size;\n}\n.ink-host[data-files=\"closed\"] { --ink-tree: 0px; --ink-left-seam: 0px; }\n.ink-host[data-chat=\"closed\"] { --ink-chat: 0px; --ink-right-seam: 0px; }\n.ink-host[data-compact] { grid-template-columns: 0 0 minmax(0, 1fr) 0 0; }\n.ink-host[data-compact] .ink-chat, .ink-host[data-compact] .ink-tree { grid-column: 3 !important; }\n.ink-host [hidden] { display: none !important; }\n.ink-host :is(button, input, summary, select):focus-visible { outline: 2px solid var(--os-accent); outline-offset: -2px; }\n.ink-host button:disabled { cursor: default; opacity: .5; }\n.ink-host *, .ink-host *::before, .ink-host *::after { box-sizing: border-box; }\n.ink-host > .ink-split-surface { display: contents; }\n.ink-host > .ink-split-surface > .ink-tree { border-right: 0; }\n.ink-host .ink-editor, .ink-host .ink-tree { min-height: 0; min-width: 0; }\n\n/* The seam: a 1px rule centred in a 7px grab zone. */\n.ink-resizer{ position: relative; cursor: col-resize; background: transparent; }\n.ink-resizer::after{\n  content: \"\"; position: absolute; inset: 0 auto 0 3px; width: 1px;\n  background: var(--os-border); transition: background .12s, width .12s, left .12s;\n}\n.ink-resizer:hover::after, .ink-resizer[data-dragging=\"true\"]::after{\n  left: 2px; width: 3px; background: var(--os-accent);\n}\n\n.ink-tree {\n  grid-column: 1;\n  overflow: auto;\n  padding: 14px 10px 24px;\n  border-right: 1px solid var(--os-border);\n  background: var(--dsw-specific-sidebar-fill);\n}\n\n.ink-editor {\n  display: flex;\n  overflow: hidden;\n  flex-direction: column;\n}\n\n.ink-brand,\n.ink-editor header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n\n.ink-brand-cluster > svg { flex: none; color: var(--os-muted); }\n.ink-brand-cluster { flex: 1; }\n.ink-brand { min-height: 28px; gap: 4px; padding: 0 2px 8px 4px; font-size: 13px; font-weight: 500; white-space: nowrap; }\n.ink-brand-cluster { display: flex; min-width: 0; align-items: center; gap: 5px; }\n.ink-brand-cluster strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: inherit; }\n.ink-kind { flex: none; padding: 1px 6px; border-radius: 5px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-button-ghost-active-fill); font-size: 11px; line-height: 16px; font-weight: 500; }\n\n.ink-brand button,\n.ink-save {\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 999px;\n  color: var(--dsw-alias-label-secondary);\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 9px;\n  cursor: pointer;\n  font: inherit;\n}\n\n.ink-brand button { display: grid; width: 28px; height: 28px; place-items: center; border: 0; padding: 0; background: transparent; font-size: 16px; }\n.ink-brand button:hover,\n.ink-save:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-brand button:focus-visible,\n.ink-save:focus-visible,\n.ink-editor-tabs button:focus-visible,\n.ink-project-nav button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: -2px; }\n.ink-save:disabled { opacity: .48; cursor: default; }\n.ink-save[data-dirty] { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-bg-base); background: var(--dsw-alias-state-business-primary); }\n.ink-save[data-dirty]:hover:not(:disabled) { color: var(--dsw-alias-bg-base); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 88%, #000); }\n\n.ink-brand-actions { display: flex; flex: none; align-items: center; gap: 2px; }\n\n.ink-editor-tabs button {\n  position: relative;\n  min-height: 24px;\n  flex: 1;\n  border: 0;\n  color: var(--os-muted);\n  background: transparent;\n  border-radius: 5px;\n  cursor: pointer;\n  font: inherit;\n  font-size: 11px;\n}\n\n.ink-editor-tabs button:hover { color: var(--dsw-alias-label-primary); }\n.ink-editor-tabs button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px rgb(0 0 0 / 8%); font-weight: 500; }\n\n.ink-file-group,\n.ink-file-folder { margin: 0; }\n.ink-file-group > summary,\n.ink-file-folder > summary {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  min-height: 26px;\n  padding: 0 7px;\n  border-radius: 6px;\n  color: var(--os-muted);\n  cursor: pointer;\n  list-style: none;\n  font-size: 11px;\n  font-weight: 600;\n}\n.ink-file-folder > summary { padding-left: min(calc(7px + var(--ink-indent, 0px)), 49px); }\n.ink-file-group > summary { margin-top: 3px; }\n.ink-file-group > summary::-webkit-details-marker,\n.ink-file-folder > summary::-webkit-details-marker { display: none; }\n.ink-file-group > summary::before,\n.ink-file-folder > summary::before { width: 8px; content: \"›\"; transform: rotate(0); transition: transform .12s ease; }\n.ink-file-group[open] > summary::before,\n.ink-file-folder[open] > summary::before { transform: rotate(90deg); }\n.ink-file-group > summary:hover,\n.ink-file-folder > summary:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-file-group > summary span,\n.ink-file-folder > summary span { margin-left: auto; color: var(--dsw-alias-label-secondary); font-weight: 400; }\n\n.ink-project-nav button {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 6px;\n  width: 100%;\n  overflow: hidden;\n  padding: 6px 8px 6px min(calc(14px + var(--ink-indent, 0px)), 56px);\n  border: 0;\n  border-radius: 6px;\n  color: inherit;\n  background: transparent;\n  text-align: left;\n  cursor: pointer;\n  font: inherit;\n  font-size: 12px;\n}\n.ink-project-nav button > span { overflow: hidden; min-width: 0; flex: 1; text-overflow: ellipsis; white-space: nowrap; }\n\n.ink-project-nav button:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.ink-project-nav button[aria-current=\"page\"] { font-weight: 500; color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent); }\n.ink-project-nav button[data-missing] { color: var(--dsw-alias-state-warn-label); }\n.ink-project-nav button[data-agent-target] { box-shadow: inset 2px 0 var(--dsw-alias-state-business-primary); }\n\n.ink-editor > header {\n  min-height: 48px;\n  flex: none;\n  flex-wrap: wrap;\n  padding: 8px 14px;\n  gap: 8px;\n  justify-content: flex-start;\n  border-bottom: 1px solid var(--os-border);\n}\n\n.ink-chapter-nav button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }\n.ink-chapter-steps { display: flex; flex: none; align-items: center; gap: 4px; }\n.ink-chapter-step,\n.ink-chapter-nav button { min-height: 24px; border: 1px solid var(--os-border); border-radius: 6px; padding: 2px 8px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); cursor: pointer; font: 11px/1.3 var(--dsw-font-family); white-space: nowrap; }\n.ink-chapter-step:hover:not(:disabled),\n.ink-chapter-nav button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-chapter-step:disabled,\n.ink-chapter-nav button:disabled { opacity: .45; cursor: default; }\n.ink-chapter-nav { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 16px; border-top: 1px solid var(--os-border); background: var(--dsw-alias-bg-base); color: var(--os-muted); font-size: 11.5px; }\n.ink-chapter-nav span { font-variant-numeric: tabular-nums; }\n.ink-word-count { flex: none; color: var(--os-muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.ink-saved-pill { flex: none; color: var(--dsw-alias-state-success-primary); font-size: 11px; white-space: nowrap; }\n\n.ink-editor-actions { display: flex; flex: none; align-items: center; gap: 8px; }\n.ink-editor-tabs {\n  display: flex;\n  padding: 2px;\n  border: 1px solid var(--os-border);\n  border-radius: 7px;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.ink-editor-tabs button { min-height: 24px; padding: 0 9px; border-radius: 5px; font-size: 11px; }\n.ink-save { min-height: 28px; }\n\n.ink-editor textarea {\n  box-sizing: border-box;\n  width: 100%;\n  min-height: 0;\n  flex: 1;\n  resize: none;\n  border: 0;\n  outline: 0;\n  padding: clamp(20px, 6%, 48px) clamp(22px, 10%, 84px) 48px;\n  color: var(--dsw-alias-label-primary);\n  background: transparent;\n  font: 16px/1.9 ui-serif, \"Songti SC\", \"STSong\", Georgia, serif;\n}\n.ink-editor textarea[data-format=\"prose\"] {\n  padding-inline: max(24px, calc((100% - 42rem) / 2));\n  font-family: \"Source Han Serif SC\", \"Noto Serif CJK SC\", \"Songti SC\", \"STSong\", \"SimSun\", serif;\n  line-height: 2;\n  letter-spacing: .02em;\n  caret-color: var(--os-accent);\n}\n.ink-editor textarea:read-only { color: var(--dsw-alias-label-secondary); }\n.ink-editor textarea[data-format=\"structured\"] {\n  tab-size: 2;\n  font: 13px/1.65 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;\n}\n\n.ink-markdown {\n  box-sizing: border-box;\n  width: 100%;\n  min-height: 0;\n  flex: 1;\n  overflow: auto;\n  padding: clamp(24px, 8%, 56px) clamp(24px, 10%, 92px) 64px;\n  color: var(--dsw-alias-label-primary);\n  font: 16px/1.85 ui-serif, \"Songti SC\", \"STSong\", Georgia, serif;\n  overflow-wrap: anywhere;\n}\n.ink-editor .ink-markdown > :not(.ink-markdown-table):not(pre) { max-width: 42rem; margin-inline: auto; }\n.ink-markdown > :first-child { margin-top: 0; }\n.ink-markdown > :last-child { margin-bottom: 0; }\n.ink-markdown h1,\n.ink-markdown h2,\n.ink-markdown h3,\n.ink-markdown h4,\n.ink-markdown h5,\n.ink-markdown h6 { margin: 1.45em 0 .6em; font-family: var(--dsw-font-family); line-height: 1.35; letter-spacing: -.01em; }\n.ink-markdown h1 { font-size: 1.75em; }\n.ink-markdown h2 { padding-bottom: .35em; border-bottom: 1px solid var(--os-border); font-size: 1.35em; }\n.ink-markdown h3 { font-size: 1.15em; }\n.ink-markdown p { margin: .75em 0; }\n.ink-markdown ul,\n.ink-markdown ol { box-sizing: border-box; margin: .75em 0; padding-left: 1.6em; }\n.ink-markdown li { margin: .28em 0; }\n.ink-markdown .ink-task-item { list-style: none; margin-left: -1.35em; }\n.ink-task-item input { margin: 0 .55em 0 0; accent-color: var(--dsw-alias-state-business-primary); }\n.ink-markdown blockquote { box-sizing: border-box; margin: 1em 0; padding: .1em 1em; border-left: 3px solid var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-secondary); }\n/* DSH gives inline code its own alias; the block fill is a different surface. */\n.ink-markdown code { padding: .15em .4em; border-radius: 4px; background: var(--dsw-alias-markdown-inline-code); font: .86em/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }\n.ink-markdown pre { overflow: auto; margin: 1em 0; padding: 14px 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-markdown-code-block); }\n.ink-markdown pre code { padding: 0; background: transparent; }\n.ink-markdown a { color: var(--dsw-alias-state-business-primary); text-decoration-thickness: 1px; text-underline-offset: 3px; }\n.ink-markdown del { color: var(--os-muted); }\n.ink-markdown-table { overflow-x: auto; margin: 1em 0; border: 1px solid var(--os-border); border-radius: 10px; }\n.ink-markdown table { width: 100%; border-collapse: collapse; font-family: ui-sans-serif, system-ui, \"PingFang SC\", sans-serif; font-size: 13px; line-height: 1.55; }\n.ink-markdown th,\n.ink-markdown td { min-width: 96px; padding: 9px 12px; border-right: 1px solid var(--os-border); border-bottom: 1px solid var(--os-border); vertical-align: top; }\n.ink-markdown th:last-child,\n.ink-markdown td:last-child { border-right: 0; }\n.ink-markdown tbody tr:last-child td { border-bottom: 0; }\n.ink-markdown th { background: var(--dsw-alias-bg-layer-1); font-weight: 600; }\n.ink-markdown hr { margin: 2em 0; border: 0; border-top: 1px solid var(--os-border); }\n.ink-markdown-image { display: block; max-width: 100%; height: auto; margin: 1em 0; border-radius: 6px; }\n.ink-markdown-empty { margin: auto; color: var(--os-muted); font-size: 13px; }\n\n.ink-stream,\n.ink-conflict,\n.ink-warning {\n  flex: none;\n  padding: 7px 12px;\n  border-bottom: 1px solid var(--os-border);\n  font-size: 11px;\n  line-height: 1.4;\n}\n\n.ink-stream { color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-stream[data-stage=\"streaming\"] { animation: ink-pulse 1.2s ease-in-out infinite alternate; }\n.ink-conflict { color: var(--dsw-alias-state-warn-label); background: var(--dsw-specific-tip); }\n.ink-conflict > div { display: flex; gap: 6px; margin-top: 6px; }\n.ink-conflict button,\n.ink-empty button {\n  border: 1px solid var(--os-border);\n  border-radius: 6px;\n  color: inherit;\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 8px;\n  cursor: pointer;\n  font: inherit;\n}\n.ink-warning { color: var(--dsw-alias-state-warn-label); background: var(--dsw-specific-tip); }\n\n.ink-empty { margin: auto; max-width: 480px; padding: 30px; color: var(--os-muted); line-height: 1.7; text-align: center; }\n.ink-error { margin: 8px; padding: 8px 10px; border-radius: 8px; color: var(--dsw-alias-state-error-primary); background: var(--dsw-specific-tip); font-size: 12px; }\n\n.ink-error { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }\n.ink-error > button { cursor: pointer; flex: none; border: 1px solid currentcolor; border-radius: 5px; padding: 2px 8px; color: inherit; background: transparent; font: inherit; }\n\n/* ── third column: the conversation ──────────────────────────────────────\n   Upstream's third column is DSH's native chat, so its stylesheet has no\n   rules for one. This block draws it with the same tokens (and the same\n   serif-free UI font) so the three columns read as one surface. */\n.ink-chat{\n  display:flex;flex-direction:column;min-width:0;min-height:0;\n  background:var(--dsw-specific-sidebar-fill);\n}\n.ink-chat-head{\n  display:flex;align-items:center;gap:8px;\n  padding:10px 12px;border-bottom:1px solid var(--os-border);\n  font:12px/1.4 var(--dsw-font-family);color:var(--os-muted);\n}\n.ink-chat-head strong{color:var(--dsw-alias-label-primary);font-weight:600;font-size:12.5px}\n.ink-chat-log{\n  flex:1;min-height:0;overflow:auto;padding:12px;\n  display:flex;flex-direction:column;gap:10px;\n  font:13px/1.7 var(--dsw-font-family);color:var(--dsw-alias-label-primary);\n}\n.ink-chat-msg{white-space:pre-wrap;overflow-wrap:anywhere;border-radius:10px;padding:8px 10px;max-width:100%}\n.ink-chat-msg[data-role=\"user\"]{background:var(--os-accent-soft);align-self:flex-end;max-width:92%}\n.ink-chat-msg[data-role=\"assistant\"]{background:var(--dsw-alias-bg-layer-1)}\n.ink-chat-msg[data-role=\"system\"]{background:transparent;color:var(--os-muted);font-size:12px;padding:2px 4px}\n.ink-chat-hint{\n  margin:auto;text-align:center;color:var(--os-muted);\n  font:13px/1.9 var(--dsw-font-family);padding:0 16px;\n}\n.ink-chat-form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--os-border)}\n.ink-chat-form textarea{\n  min-width:0;flex:1;min-height:60px;max-height:160px;resize:vertical;\n  border:1px solid var(--os-border);border-radius:10px;padding:8px 10px;\n  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);\n  font:13px/1.6 var(--dsw-font-family);outline:none;\n}\n.ink-chat-form textarea:focus{border-color:var(--os-accent)}\n.ink-chat-form button{\n  align-self:flex-end;border:1px solid var(--os-border);border-radius:999px;\n  padding:6px 14px;background:var(--os-accent-soft);color:var(--dsw-alias-label-primary);\n  font:12px/1.4 var(--dsw-font-family);cursor:pointer;\n}\n.ink-chat-form button:disabled{opacity:.5;cursor:default}\n/* 书目选择器：每本书一个会话，切书就切会话。 */\n.ink-book-picker{\n  flex: 1; width: 100%; min-width: 0; overflow: hidden;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 2px 6px; text-overflow: ellipsis;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 11px/1.6 var(--dsw-font-family); cursor: pointer;\n}\n.ink-chat-warn{ color: var(--dsw-alias-state-error-primary); font-size: 11px; }\n/* ── 参考小说库 ────────────────────────────────────────────────────────── */\n.ink-brand-actions button[data-on=\"true\"]{\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-button-ghost-active-fill);\n}\n.ink-ref-form{\n  display: grid; gap: 6px; padding: 8px 8px 10px;\n  border-bottom: 1px solid var(--os-border); margin-bottom: 6px;\n}\n.ink-ref-form input{\n  width: 100%; box-sizing: border-box; min-height: 26px;\n  border: 1px solid var(--os-border); border-radius: 5px;\n  padding: 3px 7px; color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base); font: 11px/1.5 var(--dsw-font-family);\n}\n.ink-ref-form button{\n  min-height: 26px; border: 1px solid var(--os-border); border-radius: 5px;\n  padding: 3px 8px; cursor: pointer; font: 11px/1.5 var(--dsw-font-family);\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n}\n.ink-ref-form button:disabled{ opacity: .5; cursor: default; }\n.ink-ref-view{ display: flex; flex-direction: column; min-height: 0; flex: 1; }\n.ink-ref-bar{\n  display: flex; align-items: center; gap: 8px; flex: none;\n  padding: 7px 12px; border-bottom: 1px solid var(--os-border);\n  font: 12px/1.5 var(--dsw-font-family); color: var(--os-muted);\n}\n.ink-ref-bar strong{ color: var(--dsw-alias-label-primary); font-weight: 600; }\n.ink-ref-bar button{\n  min-height: 26px; border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 3px 10px; cursor: pointer; font: 11px/1.5 var(--dsw-font-family);\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n}\n.ink-ref-bar button:hover{ background: var(--dsw-alias-bg-layer-1); }\n\n/* 小说下面的两个分区：项目 / 素材库 */\n.ink-subtabs{\n  display: flex; gap: 4px; padding: 6px 8px;\n  border-bottom: 1px solid var(--os-border);\n}\n.ink-subtabs button{\n  flex: 1; min-height: 26px;\n  border: 1px solid transparent; border-radius: 6px;\n  padding: 3px 8px; cursor: pointer;\n  color: var(--os-muted); background: transparent;\n  font: 12px/1.5 var(--dsw-font-family);\n}\n.ink-subtabs button:hover{ color: var(--dsw-alias-label-primary); }\n.ink-subtabs button[aria-selected=\"true\"]{\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-button-ghost-active-fill);\n  border-color: var(--os-border);\n  font-weight: 500;\n}\n/* 右栏头部：模型 / 技能选择器 */\n.ink-model-picker,\n.ink-skill-picker{\n  max-width: 132px; min-width: 0; overflow: hidden;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 2px 4px; text-overflow: ellipsis;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 11px/1.6 var(--dsw-font-family); cursor: pointer;\n}\n.ink-skill-picker{ max-width: 108px; }\n/* 右栏头部：标题一行，模型/技能换到第二行，避免把书名挤断。 */\n.ink-chat-head{ flex-wrap: wrap; row-gap: 6px; align-content: center; }\n.ink-chat-head > strong{ flex: none; white-space: nowrap; }\n.ink-chat-head > span{ flex: 1 1 60px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n/* 模型组合框：可搜索的模型筛选 */\n.ink-model-combo{ position: relative; flex: none; }\n.ink-model-pop{\n  position: absolute; right: 0; top: calc(100% + 4px); z-index: 40;\n  width: min(330px, 88vw); display: flex; flex-direction: column; gap: 0;\n  border: 1px solid var(--os-border); border-radius: 8px;\n  background: var(--dsw-alias-bg-base);\n  box-shadow: 0 10px 28px rgb(0 0 0 / 45%);\n  overflow: hidden;\n}\n.ink-model-search{\n  flex: none; margin: 8px 8px 6px; min-height: 28px;\n  border: 1px solid var(--os-border); border-radius: 6px; padding: 3px 8px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1, transparent);\n  font: 12px/1.5 var(--dsw-font-family); outline: none;\n}\n.ink-model-search:focus{ border-color: var(--os-accent); }\n.ink-model-list{ flex: 1 1 auto; min-height: 0; max-height: 320px; overflow-y: auto; padding: 0 4px 8px; }\n.ink-model-list button{\n  display: flex; width: 100%; align-items: baseline; justify-content: space-between;\n  gap: 8px; border: 0; border-radius: 6px; padding: 6px 8px; cursor: pointer;\n  color: var(--dsw-alias-label-primary); background: transparent;\n  font: 12px/1.5 var(--dsw-font-family); text-align: left;\n}\n.ink-model-list button:hover{ background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-model-list button[data-on=\"true\"]{ color: var(--os-accent); font-weight: 600; }\n.ink-model-list button > span{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ink-model-list button > small{ flex: none; color: var(--os-muted); font-size: 10px; }\n.ink-model-empty{ padding: 14px 10px; color: var(--os-muted); font-size: 12px; text-align: center; }\n.ink-model-count{\n  flex: none; padding: 5px 10px 7px; border-top: 1px solid var(--os-border);\n  color: var(--os-muted); font-size: 11px;\n}\n/* 技能组合框：与模型一致的可搜索下拉 */\n.ink-skill-combo{ position: relative; flex: none; }\n.ink-skill-pop{ width: min(300px, 86vw); }\n/* 新建书：品牌行下面一条输入 */\n.ink-newbook{\n  display: flex; gap: 6px; padding: 6px 8px;\n  border-bottom: 1px solid var(--os-border);\n}\n.ink-newbook input{\n  flex: 1; min-width: 0; min-height: 26px;\n  border: 1px solid var(--os-border); border-radius: 6px; padding: 3px 8px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 12px/1.5 var(--dsw-font-family); outline: none;\n}\n.ink-newbook input:focus{ border-color: var(--os-accent); }\n.ink-newbook button{\n  flex: none; min-height: 26px; padding: 3px 10px; cursor: pointer;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 12px/1.5 var(--dsw-font-family);\n}\n.ink-newbook button:disabled{ opacity: .5; cursor: default; }\n/* 素材库计数：说明它是全局的 */\n.ink-ref-count{\n  padding: 6px 10px; color: var(--os-muted); font-size: 11px;\n  border-bottom: 1px solid var(--os-border);\n}\n/* 选文件：顶部先给出当前目录（可换行，永远看得见），下面才是列表 */\n.ink-ref-pick{display:flex;gap:6px;align-items:center}\n.ink-ref-pick input{flex:1;min-width:0}\n.ink-ref-pick button{flex:none;width:auto}\n.ink-ref-dialog{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:rgb(0 0 0 / 46%);outline:none}\n.ink-ref-window{display:flex;flex-direction:column;width:min(560px,92vw);max-height:min(520px,82vh);overflow:hidden;border:1px solid var(--os-border);border-radius:10px;background:var(--dsw-alias-bg-base);box-shadow:0 24px 64px rgb(0 0 0 / 55%)}\n.ink-ref-title{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid var(--os-border)}\n.ink-ref-title strong{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}\n.ink-ref-close{width:24px;height:24px;flex:none;border:0;border-radius:5px;color:var(--os-muted);background:transparent;cursor:pointer;font:16px/1 var(--dsw-font-family)}\n.ink-ref-close:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-ref-path{flex:1;min-width:0;height:24px;box-sizing:border-box;border:1px solid var(--os-border);border-radius:5px;padding:1px 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.4 var(--os-mono);outline:none}\n.ink-ref-path:focus{border-color:var(--os-accent)}\n.ink-ref-places{display:flex;flex:none;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-places > span{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-places select{flex:1;min-width:0;min-height:24px;border:1px solid var(--os-border);border-radius:5px;padding:1px 6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.5 var(--dsw-font-family)}\n.ink-ref-dir{display:flex;flex:none;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-dir button{flex:none;width:auto;min-height:24px;padding:2px 10px;border:1px solid var(--os-border);border-radius:5px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);cursor:pointer;font:11.5px/1.4 var(--dsw-font-family)}\n.ink-ref-dir button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ref-dir button:disabled{opacity:.45;cursor:default}\n.ink-ref-dir small{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-list{flex:1;min-height:200px;overflow:auto;padding:6px}\n.ink-ref-list button{display:flex;width:100%;min-height:28px;align-items:center;justify-content:space-between;gap:10px;border:0;border-radius:5px;padding:4px 9px;color:var(--dsw-alias-label-primary);background:transparent;text-align:left;font:12.5px/1.5 var(--dsw-font-family);cursor:pointer}\n.ink-ref-list button > span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-ref-list button small{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-list button:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-ref-list button[data-on=\"true\"]{background:color-mix(in srgb,var(--os-accent) 18%,transparent);font-weight:600}\n.ink-ref-foot{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:9px 12px;border-top:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-foot > span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-muted);font-size:11px}\n.ink-ref-foot > div{display:flex;flex:none;gap:8px}\n.ink-ref-foot button{min-height:26px;padding:2px 16px;border:1px solid var(--os-border);border-radius:6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);cursor:pointer;font:11.5px/1.5 var(--dsw-font-family)}\n.ink-ref-foot button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ref-foot button:disabled{opacity:.45;cursor:default}\n.ink-ref-foot .ink-ref-open{border-color:var(--os-accent);color:var(--dsw-alias-bg-base);background:var(--os-accent)}\n.ink-ref-foot .ink-ref-open:disabled{border-color:var(--os-border);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}\n.ink-ref-browse-empty{padding:10px 8px;color:var(--os-muted);font-size:11px;text-align:center}\n.ink-ctx-toggle{border:1px solid var(--os-border);border-radius:6px;padding:3px 11px;color:var(--os-muted);background:var(--dsw-alias-bg-layer-1);cursor:pointer;font:11px/1.5 var(--dsw-font-family);white-space:nowrap}\n.ink-ctx-toggle:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ctx-toggle[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent);background:color-mix(in srgb, var(--os-accent) 12%, transparent)}\n.ink-ctx{flex:none;display:flex;flex-direction:column;gap:3px;max-height:40%;overflow:auto;padding:8px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1);font:11.5px/1.6 var(--dsw-font-family);color:var(--dsw-alias-label-primary)}\n.ink-ctx-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:3px}\n.ink-ctx-head span{color:var(--os-muted);font-size:10.5px}\n.ink-ctx-line{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:1px 0}\n.ink-ctx-line span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-ctx-line small{flex:none;color:var(--os-muted);font-size:10px}\n.ink-ctx-constraints{margin-top:5px;padding-top:5px;border-top:1px dashed var(--os-border);display:flex;flex-direction:column;gap:2px}\n.ink-ctx-constraints > strong{font-size:10.5px;color:var(--os-accent)}\n.ink-brandbar{grid-column:1/-1;grid-row:1;display:flex;align-items:center;gap:10px;padding:0 132px 0 14px;border-bottom:1px solid var(--os-border);background:linear-gradient(90deg,color-mix(in srgb,var(--os-accent) 9%,transparent),transparent 45%)}\n.ink-logo{display:grid;place-items:center;width:22px;height:22px;flex:none;border-radius:7px;background:color-mix(in srgb,var(--os-accent) 18%,transparent);color:var(--os-accent);font-size:12px;line-height:1}\n.ink-brandname{display:flex;align-items:baseline;gap:8px;min-width:0;flex:none}\n.ink-brandname b{font-size:14px;font-weight:600;letter-spacing:.16em;color:var(--dsw-alias-label-primary)}\n.ink-brandname i{font-style:normal;font-size:10.5px;letter-spacing:.05em;color:var(--os-muted)}\n.ink-brandspacer{flex:1;min-width:8px}\n.ink-brandstatus{min-width:0;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--os-muted);padding-left:10px;border-left:1px solid var(--os-border)}\n.ink-review{display:flex;flex-direction:column;gap:9px}\n.ink-review-head{display:flex;align-items:center;gap:8px}\n.ink-review-title{display:flex;align-items:baseline;gap:6px;min-width:0;flex:1}\n.ink-review-title b{font-size:12px;color:var(--dsw-alias-label-primary)}\n.ink-review-title span{font-size:11px;color:var(--os-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-dev{flex:none;padding:1px 7px;border-radius:999px;font-size:10px;border:1px solid var(--os-border);color:var(--os-muted)}\n.ink-dev[data-degree='major']{color:#ff8f8f;border-color:#ff8f8f66;background:#ff8f8f14}\n.ink-dev[data-degree='minor']{color:#ffc46b;border-color:#ffc46b66;background:#ffc46b14}\n.ink-dev[data-degree='none']{color:#6ff0c4;border-color:#6ff0c466;background:#6ff0c414}\n.ink-review-counts{display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--os-muted)}\n.ink-review-counts span{padding:1px 6px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}\n.ink-review-counts span[data-sev='high']{color:#ff8f8f;background:#ff8f8f14}\n.ink-review-counts span[data-sev='medium']{color:#ffc46b;background:#ffc46b14}\n.ink-review-counts span[data-sev='low']{color:var(--os-muted)}\n.ink-review-group{display:flex;flex-direction:column;gap:5px}\n.ink-review-gname{display:flex;align-items:center;gap:6px;font-size:10.5px;letter-spacing:.06em;color:var(--os-muted);padding-bottom:3px;border-bottom:1px dashed var(--os-border)}\n.ink-review-gname small{opacity:.7}\n.ink-obs{display:flex;gap:7px;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent);border-left:2px solid var(--os-border)}\n.ink-obs[data-sev='high']{border-left-color:#ff8f8f}\n.ink-obs[data-sev='medium']{border-left-color:#ffc46b}\n.ink-obs[data-sev='low']{border-left-color:var(--os-border)}\n.ink-obs-sev{flex:none;font-size:9.5px;line-height:16px;width:16px;height:16px;text-align:center;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--os-muted)}\n.ink-obs[data-sev='high'] .ink-obs-sev{color:#ff8f8f;background:#ff8f8f1a}\n.ink-obs[data-sev='medium'] .ink-obs-sev{color:#ffc46b;background:#ffc46b1a}\n.ink-obs-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}\n.ink-obs-body p{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-primary)}\n.ink-obs-body blockquote{margin:0;padding:3px 8px;border-left:2px solid var(--os-border);font-size:10.5px;line-height:1.55;color:var(--os-muted);background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);border-radius:0 4px 4px 0}\n.ink-review-overall{font-size:11px;line-height:1.6;color:var(--os-muted);padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--os-accent) 6%,transparent)}\n.ink-review-dev{font-size:10.5px;color:var(--os-muted)}\n.ink-review-dev summary{cursor:pointer;padding:3px 0;color:var(--os-muted)}\n.ink-dev-item{padding:4px 8px;margin-top:4px;border-radius:5px;line-height:1.55;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent)}\n.ink-dev-item[data-kind='miss']{border-left:2px solid #ff8f8f}\n.ink-dev-item[data-kind='add']{border-left:2px solid #6fb8ff}\n.ink-danger{color:#ff8f8f}\n.ink-danger:hover{background:#ff8f8f1a}\n.ink-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-left: auto; min-width: 0; }\n.ink-tools > .ink-ctx-toggle, .ink-more > .ink-ctx-toggle { padding: 4px 8px; }\n.ink-host .ink-ctx { font-size: 12px; padding: 10px 14px; }\n.ink-host .ink-ctx-head { align-items: center; }\n.ink-ctx button.ink-ctx-close { display: grid; place-items: center; width: 24px; height: 24px; }\n.ink-board { display: grid; gap: 4px; padding: 8px 0; border-top: 1px solid var(--os-border); overflow-wrap: anywhere; }\n.ink-conflict { padding: 10px 14px; font-size: 12px; max-height: 45%; overflow: auto; }\n.ink-conflict summary { cursor: pointer; margin-top: 6px; }\n.ink-conflict pre { white-space: pre-wrap; word-break: break-word; margin: 8px 0; padding: 8px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); }\n.ink-conflict > div, .ink-ref-bar { flex-wrap: wrap; }\n.ink-conflict button:first-child { border-color: currentColor; }\n.ink-error { overflow-wrap: anywhere; }\n.ink-notice { padding: 8px 14px; background: var(--os-accent-soft); color: var(--dsw-alias-label-primary); font-size: 12px; overflow-wrap: anywhere; }\n.ink-welcome { color: var(--os-muted); font-size: 13px; text-wrap: pretty; }\n.ink-welcome svg { color: var(--os-accent); }\n.ink-welcome h2 { font-size: 18px; margin: 12px 0 5px; font-weight: 600; color: var(--dsw-alias-label-primary); }\n.ink-welcome p { margin: 0 0 18px; }\n.ink-empty.ink-welcome button { padding: 6px 14px; color: var(--os-accent); background: var(--os-accent-soft); border-color: transparent; }\n.ink-new-chapter { margin-top: 8px; }\n.ink-new-chapter > button {\n  display: flex; align-items: center; justify-content: center; gap: 5px; width: 100%;\n  border: 1px dashed var(--os-border); color: var(--dsw-alias-label-primary);\n  border-radius: 7px; background: transparent; font: 12px/1.5 var(--dsw-font-family);\n  padding: 5px; cursor: pointer;\n}\n.ink-new-chapter > button:hover, .ink-new-chapter > button[aria-expanded=\"true\"] {\n  border-color: var(--os-accent); color: var(--os-accent); background: var(--os-accent-soft);\n}\n.ink-new-chapter .ink-newbook { padding-inline: 0; }\n.ink-analysis-notice { padding: 3px 0 7px; color: var(--dsw-alias-state-warn-label); }\n.ink-file-search { width: 100%; border: 1px solid var(--os-border); padding: 6px 9px; margin: 6px 0; color: inherit; background: var(--dsw-alias-bg-layer-1); border-radius: 7px; font: 12px/1.45 var(--dsw-font-family); }\n.ink-ref-item { display: block; width: 100%; border: 0; border-radius: 6px; padding: 5px 10px; cursor: pointer; color: inherit; background: transparent; text-align: left; font: 12px/1.45 var(--dsw-font-family); }\n.ink-ref-item:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.ink-ref-item[data-selected] { color: var(--os-accent); background: var(--os-accent-soft); }\n.ink-project-nav button[aria-current] { box-shadow: inset 2px 0 var(--os-accent); }\n.ink-host .ink-project-nav button { line-height: 1.5; padding-block: 6px; }\n.ink-dirty-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; }\n.ink-project-nav .ink-dirty-dot { color: var(--dsw-alias-state-warn-label); }\n.ink-brandbar .ink-drafts, .ink-pane-toggle {\n  font: 12px/1.4 var(--dsw-font-family);\n  display: inline-flex;\n  flex: none;\n  align-items: center;\n  gap: 5px;\n  padding: 5px 9px;\n  border-radius: 6px;\n  border: 1px solid transparent;\n  color: var(--os-muted);\n  background: transparent;\n  cursor: pointer;\n  white-space: nowrap;\n}\n.ink-brandbar .ink-drafts { color: var(--dsw-alias-state-warn-label); }\n.ink-pane-toggle[aria-pressed=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border-color: var(--os-border); }\n.ink-brandbar button:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.ink-host .ink-brandbar { gap: 7px; padding-right: clamp(12px, 10%, 132px); }\n.ink-host .ink-brandstatus { text-overflow: ellipsis; white-space: nowrap; }\n\n@container ink (max-width: 700px) {\n  .ink-brandname i { display: none; }\n  .ink-host .ink-brandbar { padding-right: 12px; }\n  .ink-host .ink-editor > header { padding-inline: 8px; gap: 6px; }\n  .ink-chat-head .ink-model-pop { width: min(300px, 80cqw); }\n}\n@container ink (max-width: 470px) {\n  .ink-brandbar .ink-brandstatus, .ink-host .ink-word-count { display: none; }\n  .ink-host .ink-brandbar { padding-inline: 8px; gap: 4px; }\n  .ink-brandbar .ink-drafts, .ink-pane-toggle { padding-inline: 5px; }\n  .ink-host .ink-editor textarea[data-format=\"prose\"], .ink-host .ink-markdown { padding-inline: 16px; }\n  .ink-review-head { flex-wrap: wrap; }\n}\n\n.ink-ctx-head button.ink-ctx-close{margin-left:auto;border:0;background:transparent;color:var(--os-muted);cursor:pointer;font-size:14px;line-height:1;padding:0 2px}\n.ink-ctx-actions{display:flex;gap:4px;flex:none}\n.ink-ctx-actions button,.ink-ctx-run{border:1px solid var(--os-border);border-radius:4px;padding:1px 7px;color:var(--dsw-alias-label-primary);background:transparent;cursor:pointer;font:10.5px/1.6 var(--dsw-font-family)}\n.ink-ctx-run{align-self:flex-start;margin-bottom:4px}\n.ink-ctx-actions button:hover,.ink-ctx-run:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-obs[data-sev=\"high\"] span{color:#f87171}\n.ink-obs[data-sev=\"medium\"] span{color:#fbbf24}\n.ink-obs[data-sev=\"low\"] span{color:var(--os-muted)}\n.ink-diff{margin-top:6px;border-top:1px dashed var(--os-border);padding-top:6px}\n.ink-diff pre{margin:4px 0 0;max-height:260px;overflow:auto;padding:6px 8px;border-radius:4px;background:var(--dsw-alias-markdown-code-block);color:var(--dsw-alias-label-primary);font:10.5px/1.5 var(--os-mono);white-space:pre-wrap}\n.ink-model-scope{display:flex;align-items:center;gap:6px;padding:0 8px 6px}\n.ink-model-scope button{border:1px solid var(--os-border);border-radius:999px;padding:2px 10px;color:var(--os-muted);background:transparent;cursor:pointer;font:11px/1.6 var(--dsw-font-family)}\n.ink-model-scope button[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent);background:color-mix(in srgb, var(--os-accent) 10%, transparent)}\n.ink-model-scope span{margin-left:auto;color:var(--os-muted);font-size:10px}\n.ink-model-row{display:flex;align-items:center;gap:2px;border-radius:6px}\n.ink-model-row:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-model-row[data-on=\"true\"] .ink-model-pick{color:var(--os-accent);font-weight:600}\n.ink-model-pick{display:flex;flex:1;min-width:0;align-items:baseline;justify-content:space-between;gap:8px;border:0;border-radius:6px;padding:6px 8px;color:inherit;background:transparent;cursor:pointer;font:12px/1.5 var(--dsw-font-family);text-align:left}\n.ink-model-pick > span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-model-pick > small{flex:none;color:var(--os-muted);font-size:10px}\n.ink-model-star{flex:none;width:26px;height:26px;border:0;border-radius:6px;color:var(--os-muted);background:transparent;cursor:pointer;font-size:13px;line-height:1}\n.ink-model-star:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}\n.ink-model-star[data-on=\"true\"]{color:#fbbf24}\n.ink-model-list .ink-model-row{display:flex;width:100%;align-items:center}\n.ink-model-list .ink-model-pick{flex:1 1 auto;width:auto;min-width:0}\n.ink-model-list .ink-model-star{width:26px;height:26px;flex:0 0 auto}\n.ink-more{position:relative;flex:none}\n.ink-more-menu button.ink-danger{color:var(--dsw-alias-state-error-primary)}\n.ink-more-menu{max-height:min(300px,55vh);overflow:auto}\n.ink-tools .ink-more-menu button{white-space:nowrap}\n.ink-more-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:45;display:flex;flex-direction:column;gap:2px;min-width:110px;padding:5px;border:1px solid var(--os-border);border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:0 10px 28px rgb(0 0 0 / 45%)}\n.ink-more-menu button{border:0;border-radius:5px;padding:5px 9px;color:var(--dsw-alias-label-primary);background:transparent;text-align:left;cursor:pointer;font:12px/1.5 var(--dsw-font-family)}\n.ink-more-menu button:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-more-menu button[data-on=\"true\"]{color:var(--os-accent)}\n.ink-idea-form{display:flex;gap:6px;margin-bottom:5px}\n.ink-idea-form input{flex:1;min-width:0;min-height:26px;border:1px solid var(--os-border);border-radius:5px;padding:2px 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11.5px/1.5 var(--dsw-font-family);outline:none}\n.ink-idea-form button{flex:none;border:1px solid var(--os-border);border-radius:5px;padding:2px 9px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);cursor:pointer;font:11.5px/1.5 var(--dsw-font-family)}\n.ink-aux{display:flex;flex-direction:column;gap:4px;padding:0 0 6px;border-bottom:1px dashed var(--os-border);margin-bottom:5px}\n.ink-aux-row{display:flex;align-items:center;gap:8px}\n.ink-aux span{color:var(--os-muted);font-size:10.5px;flex:none;min-width:48px}\n.ink-aux select{flex:1;min-width:0;min-height:24px;border:1px solid var(--os-border);border-radius:5px;padding:1px 6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.5 var(--dsw-font-family)}\n.ink-more-custom{margin-top:3px;border-top:1px solid var(--os-border)!important;border-radius:0 0 5px 5px!important;color:var(--os-muted)!important}\n.ink-ctx-run[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent)}\n.ink-chat-msg[data-role=\"assistant\"]{white-space:normal}\n.ink-chat-md{font:13px/1.65 var(--dsw-font-family);overflow-wrap:anywhere}\n.ink-chat-md > :first-child{margin-top:0}\n.ink-chat-md > :last-child{margin-bottom:0}\n.ink-chat-md h1,.ink-chat-md h2,.ink-chat-md h3,.ink-chat-md h4,.ink-chat-md h5,.ink-chat-md h6{margin:.9em 0 .4em;line-height:1.35;font-size:1.05em}\n.ink-chat-md h1{font-size:1.18em}\n.ink-chat-md h2{font-size:1.12em}\n.ink-chat-md p{margin:.45em 0}\n.ink-chat-md ul,.ink-chat-md ol{margin:.4em 0;padding-left:1.35em}\n.ink-chat-md li{margin:.15em 0}\n.ink-chat-md blockquote{margin:.5em 0;padding:.05em .75em;border-left:2px solid var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-secondary)}\n.ink-chat-md code{padding:.1em .3em;border-radius:3px;background:var(--dsw-alias-markdown-inline-code);font:.88em/1.5 var(--os-mono)}\n.ink-chat-md pre{margin:.5em 0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-markdown-code-block);overflow:auto}\n.ink-chat-md pre code{padding:0;background:transparent}\n.ink-chat-md a{color:var(--dsw-alias-state-business-primary)}\n.ink-chat-md del{color:var(--os-muted)}\n.ink-chat-md hr{margin:.8em 0;border:0;border-top:1px solid var(--os-border)}\n.ink-chat-md .ink-markdown-table{overflow:auto;margin:.5em 0}\n.ink-chat-md table{border-collapse:collapse;font-size:12px}\n.ink-chat-md th,.ink-chat-md td{padding:3px 7px;border:1px solid var(--os-border);text-align:left}\n.ink-chat-md th{background:var(--dsw-alias-bg-base);font-weight:600}\n.ink-findbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex:none;padding:6px 10px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1);font:11.5px/1.4 var(--dsw-font-family)}\n.ink-findbar input{width:150px;min-width:96px;max-width:220px;flex:1 1 120px;height:26px;border:1px solid var(--os-border);border-radius:5px;padding:0 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:12px/1.4 var(--dsw-font-family);outline:none}\n.ink-findbar input:focus{border-color:var(--os-accent)}\n.ink-findbar button{flex:none;height:24px;border:1px solid var(--os-border);border-radius:5px;padding:0 8px;color:var(--dsw-alias-label-primary);background:transparent;cursor:pointer;font:11px/1.4 var(--dsw-font-family)}\n.ink-findbar button:hover:not(:disabled){background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-findbar button:disabled{opacity:.45;cursor:not-allowed}\n.ink-findbar-count{flex:none;min-width:44px;color:var(--os-muted);font-variant-numeric:tabular-nums;text-align:center}\n.ink-findbar-close{border:0!important;padding:0 4px!important;color:var(--os-muted)!important;font-size:14px!important}\n.ink-autosave-toggle{flex:none;border:1px solid var(--os-border);border-radius:999px;padding:1px 8px;color:var(--os-muted);background:transparent;cursor:pointer;font:11px/1.5 var(--dsw-font-family)}\n.ink-autosave-toggle[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent);background:color-mix(in srgb, var(--os-accent) 10%, transparent)}\n\n"

// Upstream WORKBENCH_MODES order and labels.
const WORKBENCHES = [
  { id: 'story', label: '小说' },
  { id: 'drama', label: '短剧' },
  { id: 'game', label: '互动游戏' },
  { id: 'video', label: '视频解说' }
]

// 和 skills/ink/ 下实际注册的技能保持一致。
const INK_SKILLS = [
  { name: "browser-cdp", label: "browser-cdp · 浏览器 CDP 控制" },
  { name: "story", label: "story · 网络小说工具箱主入口" },
  { name: "story-cover", label: "story-cover · 小说封面生成与提示词设计" },
  { name: "story-deslop", label: "story-deslop · 网文去AI味" },
  { name: "story-import", label: "story-import · 逆向导入已有小说" },
  { name: "story-long-analyze", label: "story-long-analyze · 长篇网文拆文" },
  { name: "story-long-scan", label: "story-long-scan · 长篇网文扫榜" },
  { name: "story-long-write", label: "story-long-write · 长篇网文规划与写作" },
  { name: "story-publish", label: "story-publish · 小说发布准备" },
  { name: "story-review", label: "story-review · 多视角对抗式审查" },
  { name: "story-setup", label: "story-setup · 网文写作工具集基础设施部署与检查" },
  { name: "story-short-analyze", label: "story-short-analyze · 短篇网文拆文" },
  { name: "story-short-scan", label: "story-short-scan · 短篇网文扫榜" },
  { name: "story-short-write", label: "story-short-write · 短篇网文写作" },
]

const BOOK_SESSIONS_KEY = 'ink.book-sessions.v1'
// 素材库是全局的，自己一条会话；用保留名，避免和真实书名撞。
const REFERENCE_SESSION_KEY = '@reference'
// 写作台会话默认跟随桌面端当前激活的智能体；右栏「智能体」下拉可以指定一个固定 profile，
// 选择只记在本机 localStorage（换 profile 就换一条会话）。
const SESSION_PROFILE_KEY = 'ink.session.profile'
const DEFAULT_SESSION_PROFILE = ''

function loadBookSessions() {
  try {
    const map = JSON.parse(localStorage.getItem(BOOK_SESSIONS_KEY) || '{}')
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {}
  } catch { return {} }
}

function saveBookSessions(map) {
  try { localStorage.setItem(BOOK_SESSIONS_KEY, JSON.stringify(map)) } catch (err) { /* ignore */ }
}

// 窗口内同一本书只发出一个建会话请求，兼容 StrictMode 和快速切走再切回。
const pendingSessions = new Map()

async function ensureBookSession(book, cwd, profile) {
  const key = JSON.stringify([profile || '', book, cwd])
  if (pendingSessions.has(key)) return pendingSessions.get(key)
  const request = startBookSession(book, cwd, profile)
  pendingSessions.set(key, request)
  try {
    return await request
  } finally {
    pendingSessions.delete(key)
  }
}

async function startBookSession(book, cwd, profile) {
  const map = loadBookSessions()
  // 会话绑定按「智能体 + 主体」分开存：换智能体不会复用别人的会话。
  const key = (profile ? profile + '|' : '') + book
  const record = map[key]
  const owner = profile ? { profile } : {}
  if (record && record.stored) {
    try {
      const resumed = await host.request('session.resume', { session_id: record.stored, ...owner })
      const runtime = resumed && resumed.session_id ? resumed.session_id : record.runtime
      map[key] = { runtime, stored: record.stored }
      saveBookSessions({ ...loadBookSessions(), [key]: map[key] })
      return { ...map[key], fresh: false }
    } catch (err) { /* stored session gone: fall through and create a new one */ }
  }
  const created = await host.request('session.create', {
    cols: 120,
    cwd,
    source: 'desktop',
    title: '写作台·' + (book === REFERENCE_SESSION_KEY ? '素材库' : book),
    ...owner
  })
  if (!created?.session_id) throw new Error('宿主未返回会话 ID')
  map[key] = { runtime: created.session_id, stored: created.stored_session_id }
  saveBookSessions({ ...loadBookSessions(), [key]: map[key] })
  return { ...map[key], fresh: true }
}

function messageText(message) {
  if (typeof message.text === 'string' && message.text !== '') return message.text
  const content = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n')
  }
  return ''
}

async function readBookHistory(sessionId) {
  const result = await host.request('session.history', { session_id: sessionId })
  const messages = result && Array.isArray(result.messages) ? result.messages : []
  return messages
    .filter(message => message && (message.role === 'user' || message.role === 'assistant'))
    .filter(message => !message.display_kind)
    .map(message => ({ role: message.role, text: messageText(message) }))
    .filter(message => message.text.trim() !== '')
}

const PORTED = new Set(['story'])
const WORKSPACE_FOR = { story: 'novel', drama: 'drama', game: 'game', video: 'recap' }

async function api(path, init = {}) {
  // 插件自己的后端：走 SDK 的 host.rest（命名空间由宿主注入，天然限定在
  // /api/plugins/ink 下）。老的 window.hermesDesktop.api 只在没有 rest 时兜底。
  const body = init.body ? (typeof init.body === 'string' ? JSON.parse(init.body) : init.body) : undefined
  const method = init.method || 'GET'
  const options = { method, ...(body !== undefined ? { body } : {}) }
  if (host && typeof host.rest === 'function') {
    return await host.rest(path, options)
  }
  const bridge = typeof window !== 'undefined' ? window.hermesDesktop : null
  if (bridge && typeof bridge.api === 'function') {
    return await withFallback(base => bridge.api({ path: base + path, ...options }))
  }
  return await withFallback(async base => {
    const res = await fetch(base + path, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    if (!res.ok) throw Object.assign(new Error((await res.text()) || res.statusText), { status: res.status })
    return res.json()
  })
}

/** 命名空间兜底：先试上次成功的基址，404/未知插件时换另一个再试一次。 */
function missingRoute(err) {
  const { status, message } = apiError(err)
  // 素材、书目等资源也会返回 404，此时不要把同一请求重发给旧插件。
  if (status && status !== 404 && status !== 400) return false
  if (/unknown plugin|no such plugin|plugin not found/i.test(message)) return true
  if (status === 404 && !message) return true
  return (!status || status === 404) && /^(?:not found|request failed with status code 404)$/i.test(message)
}

async function withFallback(run) {
  const order = [API].concat(API_BASES.filter(base => base !== API))
  let last = null
  for (const base of order) {
    try {
      const out = await run(base)
      API = base
      return out
    } catch (err) {
      last = err
      if (!missingRoute(err)) throw err
    }
  }
  throw last || new Error('plugin api unavailable')
}

/** 宿主级 REST（/api/model/* 这类不属于插件命名空间的接口）。 */
async function hostApi(path) {
  const bridge = typeof window !== 'undefined' ? window.hermesDesktop : null
  if (!bridge || typeof bridge.api !== 'function') throw new Error('host api unavailable')
  return await bridge.api({ path, method: 'GET' })
}

/* ── upstream file-tree helpers (file-tree.ts) ─────────────────────────────── */

function flatten(entries, out = []) {
  for (const entry of entries || []) {
    if (entry.dir) flatten(entry.children, out)
    else out.push({ path: entry.path, bytes: entry.size || 0 })
  }
  return out
}

const basename = path => path.split('/').at(-1) || path
const dirname = path => (path.includes('/') ? path.split('/').slice(0, -1).join('/') : '')
const TOOL_ITEMS = [
  { kind: 'ctx', label: '上下文', title: '这一章会喂给模型什么（token 估算、保护层级）' },
  { kind: 'hist', label: '历史', title: '历史版本、行级差异、回滚', needsFile: true },
  { kind: 'review', label: '审校', title: '审校这一章：连续性 / 大纲偏离 / 节奏 / 文风' },
  { kind: 'pacing', label: '节奏', title: '节奏打分与四条规则检测' },
  { kind: 'usage', label: '成本', title: '这本书的 token 用量与估算费用' },
  { kind: 'volume', label: '卷摘要', title: '把若干章摘要压成卷摘要' },
  { kind: 'ideas', label: '灵感', title: '灵感库：记一条、标记已用/弃用' },
  { kind: 'style', label: '文风', title: '从已完稿章节提炼文风指纹' },
  { kind: 'boards', label: '白板', title: '这本书的白板：人物关系、卷结构、伏笔（只读摘要）' }
]
const DEFAULT_TOOL_PINS = ['ctx', 'hist', 'review', 'pacing']

const PANEL_TITLES = {
  ctx: '这一章会读到',
  hist: '历史版本',
  review: '审校意见',
  pacing: '节奏体检',
  usage: '成本',
  volume: '卷摘要',
  ideas: '灵感库',
  style: '文风指纹',
  boards: '白板',
  tools: '自定义按钮'
}

const fmtNum = value => {
  const n = Number(value) || 0
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k'
  return String(n)
}

function splitAux(raw) {
  const cut = raw.indexOf('|')
  return cut < 0 ? [raw, ''] : [raw.slice(0, cut), raw.slice(cut + 1)]
}

function modelsFor(providers, id) {
  const entry = providers.find(item => item.id === id)
  if (!entry) return []
  const listed = Array.isArray(entry.models) ? entry.models : []
  return entry.model && !listed.includes(entry.model) ? [entry.model, ...listed] : listed
}

function nextAux(providers, { auxProvider, auxModelName }, id) {
  const entry = id && providers.find(item => item.id === id)
  if (!entry) return ''
  const models = modelsFor(providers, id)
  const keep = id === auxProvider && models.includes(auxModelName) ? auxModelName : ''
  const model = keep || entry.model || models[0] || ''
  return model ? id + '|' + model : ''
}

/** 「第235章 标题」→ 235；取不到返回 0。 */
function chapterNoOf(title) {
  const m = /第\s*0*(\d+)\s*章/.exec(title || '')
  return m ? Number(m[1]) : 0
}

function analysisFor(rows, chapter, path) {
  if (!chapter) return rows.at(-1) || null
  const matches = rows.filter(row => Number(row.chapter) === chapter)
  return matches.find(row => row.path === path) || matches.find(row => !row.path) || null
}

/** 章节摘要按 100 章一段，返回 [[段名, 条目], …]。 */
function chunkChapters(entries) {
  const buckets = new Map()
  for (const entry of entries) {
    const n = chapterNoOf(entry.title)
    const start = n ? Math.floor((n - 1) / 100) * 100 + 1 : 0
    if (!buckets.has(start)) buckets.set(start, [])
    buckets.get(start).push(entry)
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, rows]) => [start ? `第 ${start}–${start + 99} 章` : '未编号', rows])
}

const fileOrder = new Intl.Collator('zh-Hans-CN', { numeric: true })
const groupOrder = ['大纲', '正文', '设定', '追踪', '素材', '参考']

function groupFiles(files) {
  const groups = new Map()
  for (const file of files) {
    const dir = dirname(file.display || file.path) || '.'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(file)
  }
  const rank = dir => {
    const index = groupOrder.indexOf(dir.split('/')[0])
    return index < 0 ? groupOrder.length : index
  }
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || fileOrder.compare(a, b))
    .map(([dir, list]) => [dir, list.sort((a, b) => fileOrder.compare(a.path, b.path))])
}

function humanSize(bytes) {
  const kb = Math.max(1, Math.round((Number(bytes) || 0) / 1024))
  return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'
}

function chapterNav(files, selected) {
  const chapters = files
    .filter(file => /^正文\/.*\.md$/i.test(file.display || file.path) && !/\.草稿-\d+\.md$/i.test(file.path))
    .sort((a, b) => fileOrder.compare(a.path, b.path))
  const index = chapters.findIndex(file => file.path === selected)
  if (index < 0) return { index: undefined, total: chapters.length }
  return {
    index,
    total: chapters.length,
    prev: chapters[index - 1]?.path,
    next: chapters[index + 1]?.path
  }
}

/* ── upstream markdown preview (markdown-preview.tsx), reduced ─────────────── */

// Safety: every text node is escaped BEFORE any tag is added, so the HTML this
// produces can only contain the tags below — no author HTML reaches the DOM.
// The result is rendered with dangerouslySetInnerHTML for that reason only.
function countHan(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) n++
  }
  return n
}

function findMatches(text, query) {
  if (!text || !query) return []
  const hay = text.toLowerCase()
  const needle = query.toLowerCase()
  const hits = []
  let from = 0
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from)
    if (idx < 0) break
    hits.push({ start: idx, end: idx + needle.length })
    from = idx + needle.length
  }
  return hits
}

function replaceMatch(text, match, replacement) {
  if (!match) return { content: text, nextCursor: 0 }
  const rep = String(replacement ?? '')
  return {
    content: text.slice(0, match.start) + rep + text.slice(match.end),
    nextCursor: match.start + rep.length
  }
}

function replaceAllMatches(text, query, replacement) {
  const hits = findMatches(text, query)
  if (!hits.length) return { content: text, count: 0 }
  const rep = String(replacement ?? '')
  let out = ''
  let cursor = 0
  for (const hit of hits) {
    out += text.slice(cursor, hit.start) + rep
    cursor = hit.end
  }
  out += text.slice(cursor)
  return { content: out, count: hits.length }
}

const escapeHtml = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inline(text) {
  // 每个片段只处理一次，代码和链接内部的 * 与 _ 按字面显示。
  const pieces = /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~/g
  let out = ''
  let start = 0
  for (const token of text.matchAll(pieces)) {
    out += escapeHtml(text.slice(start, token.index))
    if (token[1]) out += '<code>' + escapeHtml(token[1]) + '</code>'
    else if (token[2]) out += '<a href="' + escapeHtml(token[3]) + '" target="_blank" rel="noreferrer noopener">' + escapeHtml(token[2]) + '</a>'
    else if (token[4]) out += '<strong>' + escapeHtml(token[4]) + '</strong>'
    else if (token[5]) out += '<em>' + escapeHtml(token[5]) + '</em>'
    else out += '<del>' + escapeHtml(token[6]) + '</del>'
    start = token.index + token[0].length
  }
  return out + escapeHtml(text.slice(start))
}

function tableCells(line) {
  return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
}

function renderMarkdown(source) {
  const lines = String(source || '').split(/\r?\n/)
  const html = []
  let list = null
  const closeList = () => {
    if (list) {
      html.push(`</${list}>`)
      list = null
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd()
    if (!line) {
      closeList()
      continue
    }
    const fence = /^\s*(```|~~~)/.exec(line)
    if (fence) {
      closeList()
      const start = ++i
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[1])) i++
      html.push('<pre><code>' + escapeHtml(lines.slice(start, i).join('\n')) + '</code></pre>')
      continue
    }
    if (line.includes('|') && lines[i + 1]?.includes('|')) {
      const head = tableCells(line)
      const rule = tableCells(lines[i + 1])
      if (head.length === rule.length && rule.every(cell => /^:?-{3,}:?$/.test(cell))) {
        closeList()
        i++
        html.push('<div class="ink-markdown-table"><table><thead><tr>',
          ...head.map(cell => '<th>' + inline(cell) + '</th>'), '</tr></thead><tbody>')
        while (lines[i + 1]?.includes('|')) {
          const cells = tableCells(lines[++i])
          html.push('<tr>', ...head.map((_, j) => '<td>' + inline(cells[j] || '') + '</td>'), '</tr>')
        }
        html.push('</tbody></table></div>')
        continue
      }
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      continue
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      closeList()
      html.push('<hr>')
      continue
    }
    if (/^\s*>\s?/.test(line)) {
      closeList()
      html.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`)
      continue
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (bullet) {
      if (list !== 'ul') {
        closeList()
        html.push('<ul>')
        list = 'ul'
      }
      html.push(`<li>${inline(bullet[1])}</li>`)
      continue
    }
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (ordered) {
      if (list !== 'ol') {
        closeList()
        html.push('<ol>')
        list = 'ol'
      }
      html.push(`<li>${inline(ordered[1])}</li>`)
      continue
    }
    closeList()
    html.push(`<p>${inline(line)}</p>`)
  }
  closeList()
  return html.join('\n')
}

function inkIcon(name, size = 15) {
  const paths = {
    pen: 'M12 19l7-7 3-10-10 3-7 7 7 7z M2 22l9-9 M13 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z M4 15l5 5',
    book: 'M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
    files: 'M3 4h18v16H3z M9 4v16 M5.5 8h1 M5.5 12h1',
    chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M7 9h10 M7 13h6',
    add: 'M5 12h14 M12 5v14',
    refresh: 'M20 5v6h-6 M20 11a8 8 0 1 0-2 7',
    trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7'
  }
  return jsx('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, children: jsx('path', { d: paths[name] }) })
}

// 草稿驻留内存，同时按防抖快照写入 localStorage，降低崩溃或误刷新丢稿风险。
const manuscriptDrafts = new Map()
const DRAFTS_STORAGE_KEY = 'ink.drafts.v1'
const MAX_PERSISTED_DRAFT_CHARS = 500000
const MAX_PERSISTED_DRAFTS_TOTAL = 2000000
const blankPage = () => ({ path: null, content: '', saved: '', revision: null, stamp: '', readonly: false, conflict: null })
const draftKey = (workspace, path) => workspace + '/' + path
const dirtyPage = page => page.content !== page.saved || Boolean(page.conflict)

function saveDraftSnapshot(draftsMap = manuscriptDrafts) {
  if (typeof localStorage === 'undefined' || !localStorage) return false
  try {
    const entries = {}
    let total = 0
    let count = 0
    for (const [key, value] of draftsMap.entries()) {
      if (!value || !value.path || !dirtyPage(value)) continue
      const content = String(value.content ?? '')
      const saved = String(value.saved ?? '')
      const size = content.length + saved.length
      if (size > MAX_PERSISTED_DRAFT_CHARS || total + size > MAX_PERSISTED_DRAFTS_TOTAL) continue
      total += size
      count++
      entries[key] = {
        path: value.path,
        content,
        saved,
        revision: value.revision ?? null,
        stamp: value.stamp || '',
        readonly: Boolean(value.readonly),
        conflict: value.conflict || null
      }
    }
    if (!count) {
      if (typeof localStorage.removeItem === 'function') localStorage.removeItem(DRAFTS_STORAGE_KEY)
      else localStorage.setItem(DRAFTS_STORAGE_KEY, '')
    } else {
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(entries))
    }
    return true
  } catch {
    return false
  }
}

function restoreDraftSnapshot(draftsMap = manuscriptDrafts) {
  if (typeof localStorage === 'undefined' || !localStorage) return 0
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 0
    let restored = 0
    for (const [key, value] of Object.entries(parsed)) {
      if (draftsMap.has(key) || !value || typeof value !== 'object' || typeof value.path !== 'string') continue
      const page = {
        path: value.path,
        content: typeof value.content === 'string' ? value.content : '',
        saved: typeof value.saved === 'string' ? value.saved : '',
        revision: value.revision ?? null,
        stamp: typeof value.stamp === 'string' ? value.stamp : '',
        readonly: Boolean(value.readonly),
        conflict: value.conflict && typeof value.conflict === 'object' ? value.conflict : null
      }
      if (!dirtyPage(page)) continue
      draftsMap.set(key, page)
      restored++
    }
    return restored
  } catch {
    return 0
  }
}

function diskPage(file) {
  const text = file.content || ''
  return { path: file.path, content: text, saved: text, stamp: file.stamp || '',
    revision: file.revision || null, readonly: Boolean(file.readonly), conflict: null }
}

function syncPage(page, file) {
  if (file.unchanged || page.path !== file.path) return page
  const disk = diskPage(file)
  if (!dirtyPage(page) || page.content === disk.content) return disk
  if (page.saved === disk.saved) return { ...disk, content: page.content }
  return { ...page, stamp: disk.stamp, conflict: disk }
}

function missingFile(err) {
  return err?.status === 404 || /文件已移走或删除|文件不存在/.test(errorMessage(err))
}

function missingPage(page) {
  // 只有后端明确报告文件消失才标记。断网时不改变草稿或保存状态。
  if (page.conflict?.missing) return page
  return { ...page, stamp: '', conflict: { missing: true, revision: '' } }
}

function fileURL(workspace, path, stamp = '') {
  return '/file?ws=' + encodeURIComponent(workspace) + '&path=' + encodeURIComponent(path)
    + (stamp ? '&if_stamp=' + encodeURIComponent(stamp) : '')
}

// fetch 保留 status，Electron 有时只传回带远程方法名和 HTTP 状态的 message。
function apiError(err) {
  const raw = String(err?.message || (typeof err === 'string' ? err : '')).trim()
    .replace(/^(?:Error:\s*)?Error invoking remote method ['"][^'"]+['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
  // 允许 “409: …” 和 “HTTP 409 Conflict: …”，保留 “409 章.md” 等普通文件名。
  const prefix = raw.match(/^HTTP(?:\/[\d.]+)?\s+([45]\d\d)\b\s*:?\s*/i)
    || raw.match(/^([45]\d\d)(?=\s*[:{]|$|\s+(?:Not Found|Conflict)\b)\s*:?\s*/i)
  const status = Number(err?.status || err?.statusCode || prefix?.[1]) || 0
  let detail = err?.detail || (prefix ? raw.slice(prefix[0].length) : raw)
  if (typeof detail === 'string' && detail.endsWith('}') && detail.includes('{')) {
    try {
      const data = JSON.parse(detail.slice(detail.indexOf('{')))
      detail = data.detail || data.message || detail
    } catch { /* 普通文本也可能含花括号。 */ }
  }
  if (Array.isArray(detail)) detail = detail.map(item => item?.msg).filter(Boolean).join('，')
  const message = typeof detail === 'string' ? detail.trim() : ''
  return { status, message, reason: message || (status ? '请求失败（HTTP ' + status + '）' : '请求失败，请重试') }
}

function errorMessage(err) {
  return apiError(err).reason
}

function importFeedback(err) {
  const { status, message, reason } = apiError(err)
  // 只有素材导入接口的 409 表示保留了项目副本。旧宿主可能只转发 detail。
  const conflict = '项目里已有同名但内容不同的素材，已保留原文件'
  if (status === 409 || (!status && message === conflict)) {
    const notice = !message || /^(?:Conflict$|\{)/i.test(message) ? conflict : message
    return { notice, error: null }
  }
  return { notice: '', error: '导入失败：' + reason }
}

function useManuscript(workspace, book, setError, closePanel) {
  const [page, setPage] = useState(blankPage)
  const current = useRef(page)
  const generation = useRef(0)
  const inFlight = useRef(false)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const savedTimer = useRef(null)
  const persistTimer = useRef(null)
  const restoredDrafts = useRef(false)
  if (!restoredDrafts.current) {
    restoredDrafts.current = true
    if (!manuscriptDrafts.size) restoreDraftSnapshot()
  }
  const publish = useCallback(next => {
    let dirty = false
    if (next.path) {
      const key = draftKey(workspace, next.path)
      if (dirtyPage(next)) {
        manuscriptDrafts.set(key, next)
        dirty = true
      } else {
        manuscriptDrafts.delete(key)
      }
    }
    clearTimeout(persistTimer.current)
    if (dirty) {
      persistTimer.current = setTimeout(() => {
        persistTimer.current = null
        saveDraftSnapshot()
      }, 500)
    } else {
      persistTimer.current = null
      saveDraftSnapshot()
    }
    current.current = next
    setPage(next)
    setJustSaved(false)
  }, [workspace])

  useEffect(() => {
    const warn = event => {
      if (persistTimer.current) {
        clearTimeout(persistTimer.current)
        persistTimer.current = null
        saveDraftSnapshot()
      }
      if (!manuscriptDrafts.size) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      generation.current++
      clearTimeout(savedTimer.current)
      if (persistTimer.current) {
        clearTimeout(persistTimer.current)
        persistTimer.current = null
        saveDraftSnapshot()
      }
    }
  }, [])

  const reset = useCallback(() => {
    if (inFlight.current) return false
    generation.current++
    publish(blankPage())
    closePanel()
    return true
  }, [publish, closePanel])

  const open = useCallback(async path => {
    if (inFlight.current || !path) return
    if (book && !path.startsWith(book + '/')) return
    const id = ++generation.current
    if (current.current.path === path) return
    const key = draftKey(workspace, path)
    try {
      const file = await api(fileURL(workspace, path))
      if (id !== generation.current) return
      const draft = manuscriptDrafts.get(key)
      publish(draft ? syncPage(draft, file) : diskPage(file))
      closePanel()
      setError(null)
      try {
        localStorage.setItem('ink.last.' + workspace + '.' + (book || 'default'), path)
      } catch { /* 不影响打开文件 */ }
    } catch (err) {
      if (id !== generation.current) return
      const draft = manuscriptDrafts.get(key)
      if (draft) {
        publish(missingFile(err) ? missingPage(draft) : draft)
        closePanel()
      }
      setError(draft && missingFile(err) ? null : '打开失败：' + errorMessage(err))
    }
  }, [workspace, book, publish, closePanel])

  const edit = useCallback(content => {
    const before = current.current
    if (before.readonly || !before.path) return
    publish(before.conflict && !before.conflict.missing && content === before.conflict.content
      ? before.conflict : { ...before, content })
  }, [publish])

  const commit = useCallback(async (mode, name) => {
    const before = current.current
    if (!before.path || before.readonly || inFlight.current) return false
    const restore = mode === 'restore'
    const copy = mode === 'copy'
    if (!restore && !dirtyPage(before) && !before.conflict) return false
    if (before.conflict && mode === 'save') return false
    if (restore && (dirtyPage(before) || before.conflict)) {
      setError('请先保存草稿或处理磁盘变更，再恢复历史版本。')
      return false
    }
    if (restore && !window.confirm('恢复这个历史版本？当前正文会先归档。')) return false
    if (mode === 'overwrite' && !window.confirm(before.conflict?.missing
      ? '在原路径重新创建文件？如果同名文件已出现，本次保存会取消。' : '用当前草稿替换磁盘上的最新版本？')) return false
    let path = before.path
    if (copy) {
      const suffix = path.match(/\.[^/.]+$/)?.[0] || ''
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17)
      path = path.split('/')[0] + '/草稿/' + basename(suffix ? path.slice(0, -suffix.length) : path) + '-' + stamp + suffix
    }
    const expected = copy ? '' : (before.conflict || before).revision
    const id = ++generation.current
    inFlight.current = true
    setSaving(true)
    try {
      const result = await api(restore ? '/restore' : '/file', {
        method: restore ? 'POST' : 'PUT',
        body: { ws: workspace, path, ...(restore ? { book, name } : { content: before.content }),
          ...(expected === null ? {} : { expected_revision: expected }) }
      })
      if (id !== generation.current) return false
      if (copy) {
        setError(null)
        return path
      }
      const latest = current.current
      const saved = restore ? result.content : before.content
      if (typeof saved !== 'string') throw new Error('请重启网关以加载新版保存接口。')
      const changedWhileSaving = latest.content !== before.content
      publish({ ...latest, content: changedWhileSaving ? latest.content : saved, saved, conflict: null,
        revision: result.revision || null, stamp: result.stamp || '' })
      setError(null)
      if (!changedWhileSaving) {
        setJustSaved(true)
        clearTimeout(savedTimer.current)
        savedTimer.current = setTimeout(() => setJustSaved(false), 2000)
      }
      return true
    } catch (err) {
      if (id !== generation.current) return false
      const message = errorMessage(err)
      if (!copy) {
        try {
          const disk = await api(fileURL(workspace, before.path))
          if (id !== generation.current) return false
          const next = syncPage(current.current, disk)
          publish(next)
          if (next.conflict) return false
        } catch (readError) {
          if (id !== generation.current) return false
          if (missingFile(readError)) {
            publish(missingPage(current.current))
            return false
          }
        }
      }
      setError('保存失败：' + message)
      return false
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }, [workspace, book, publish, setError])

  const useDisk = useCallback(() => {
    const disk = current.current.conflict
    if (!disk || inFlight.current) return
    if (disk.missing) {
      if (!window.confirm('原文件已移走。确定放弃窗口中保留的内容？')) return
      manuscriptDrafts.delete(draftKey(workspace, current.current.path))
      saveDraftSnapshot()
      reset()
    } else {
      if (!window.confirm('放弃当前草稿，载入磁盘版本？')) return
      publish(disk)
    }
    setError(null)
  }, [publish, setError, reset, workspace])

  useEffect(() => {
    if (!page.path) return
    let alive = true
    let reading = false
    const poll = async () => {
      if (document.hidden || reading || inFlight.current) return
      const snapshot = current.current
      if (snapshot.path !== page.path) return
      const id = generation.current
      reading = true
      try {
        const file = await api(fileURL(workspace, page.path, snapshot.stamp))
        if (!alive || id !== generation.current || file.unchanged || inFlight.current) return
        const latest = current.current
        if (latest.path !== page.path || latest.revision !== snapshot.revision) return
        const next = syncPage(latest, file)
        if (next !== latest) publish(next)
      } catch (err) {
        if (alive && id === generation.current && !inFlight.current && missingFile(err)) {
          const latest = current.current
          if (!latest.readonly && latest.path === page.path && !latest.conflict?.missing) publish(missingPage(latest))
        }
      }
      finally { reading = false }
    }
    const timer = setInterval(poll, 3000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      alive = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [workspace, page.path, publish])

  return { page, dirty: dirtyPage(page), edit, open, reset, commit, saving, justSaved, useDisk }
}

const ProjectFileNav = memoize(function ProjectFileNav({ groups, workspace, selected, busy, saving, query, onOpen }) {
  if (!groups.length) {
    return jsx('nav', {
      className: 'ink-project-nav',
      'aria-label': '小说项目文件',
      children: jsx('div', { className: 'ink-ref-browse-empty', children: query ? '没有匹配的文件' : busy ? '加载中…' : '暂无文件' })
    })
  }
  return jsx('nav', {
    className: 'ink-project-nav',
    'aria-label': '小说项目文件',
    children: groups.map(([dir, list]) => jsxs('details', {
      className: 'ink-file-group',
      open: true,
      children: [
        jsxs('summary', { children: [dir, jsx('span', { children: list.length })] }),
        list.map(file => jsxs('button', {
          type: 'button',
          disabled: busy || saving,
          'aria-current': file.path === selected ? 'page' : undefined,
          title: file.display,
          onClick: () => onOpen(file.path),
          children: [
            jsx('span', { children: basename(file.display) }),
            manuscriptDrafts.has(draftKey(workspace, file.path))
              ? jsx('i', { className: 'ink-dirty-dot', title: '未保存', 'aria-label': '未保存' }) : null
          ]
        }, file.path))
      ]
    }, dir))
  })
})

const ChatLog = memoize(function ChatLog({ messages, sending, streamText, waited, chatRef }) {
  if (messages.length === 0 && !(sending && streamText) && !sending) {
    return jsx('div', { className: 'ink-chat-hint', children: '问一句：帮我写第 3 章 / 这段去 AI 味 / 列出伏笔' })
  }
  return jsx('div', {
    className: 'ink-chat-log',
    ref: chatRef,
    children: messages
      .map((message, index) => jsx('div', {
        className: 'ink-chat-msg',
        'data-role': message.role,
        children: message.role === 'assistant'
          ? jsx('div', { className: 'ink-chat-md', dangerouslySetInnerHTML: { __html: renderMarkdown(message.text) } })
          : message.text
      }, index))
      .concat(sending && streamText
        ? [jsx('div', {
            className: 'ink-chat-msg',
            'data-role': 'assistant',
            'data-streaming': 'true',
            children: jsx('div', { className: 'ink-chat-md', dangerouslySetInnerHTML: { __html: renderMarkdown(streamText) } })
          }, 'stream')]
        : [])
      .concat(sending
        ? [jsx('div', {
            className: 'ink-chat-msg',
            'data-role': 'system',
            children: '正在处理…（已 ' + waited + ' 秒）'
          }, 'working')]
        : [])
  })
})

const FindReplaceBar = memoize(function FindReplaceBar({
  findQuery, findReplace, matchCount, activeIndex, readonly,
  onQueryChange, onReplaceChange, onPrev, onNext, onReplaceOne, onReplaceAll, onClose
}) {
  return jsxs('div', {
    className: 'ink-findbar',
    role: 'search',
    'aria-label': '查找与替换',
    children: [
      jsx('input', {
        autoFocus: true,
        value: findQuery,
        placeholder: '查找…',
        'aria-label': '查找内容',
        onChange: event => onQueryChange(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose() }
          else if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            if (event.shiftKey) onPrev()
            else onNext()
          }
        }
      }),
      jsx('span', {
        className: 'ink-findbar-count',
        children: findQuery ? (matchCount ? (activeIndex + 1) + ' / ' + matchCount : '0 / 0') : ''
      }),
      jsx('button', { type: 'button', disabled: !matchCount, title: '上一个（Shift+Enter）', onClick: onPrev, children: '↑' }),
      jsx('button', { type: 'button', disabled: !matchCount, title: '下一个（Enter）', onClick: onNext, children: '↓' }),
      readonly ? null : jsx('input', {
        value: findReplace,
        placeholder: '替换为…',
        'aria-label': '替换为',
        onChange: event => onReplaceChange(event.target.value),
        onKeyDown: event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose() }
          else if (event.key === 'Enter' && !event.nativeEvent?.isComposing) {
            event.preventDefault()
            onReplaceOne()
          }
        }
      }),
      readonly ? null : jsx('button', { type: 'button', disabled: !matchCount, onClick: onReplaceOne, children: '替换' }),
      readonly ? null : jsx('button', { type: 'button', disabled: !matchCount, onClick: onReplaceAll, children: '全部' }),
      jsx('button', { type: 'button', className: 'ink-findbar-close', 'aria-label': '关闭查找', onClick: onClose, children: '×' })
    ]
  })
})

function Workbench() {
  const workbench = 'story'
  const [files, setFiles] = useState([])
  const [editorMode, setEditorMode] = useState('source')
  const [filesOpen, setFilesOpen] = useState(true)
  const [chatOpen, setChatOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [compact, setCompact] = useState(false)
  const [drawer, setDrawer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [leftView, setLeftView] = useState('project')
  const [reference, setReference] = useState(null)
  const [refEntry, setRefEntry] = useState(null)
  const [refBusy, setRefBusy] = useState(false)
  const [refFilter, setRefFilter] = useState('')
  const [refSource, setRefSource] = useState('')
  const [refBookName, setRefBookName] = useState('')
  const [refBrowse, setRefBrowse] = useState(null)
  const [refPick, setRefPick] = useState(null)
  const [panel, setPanel] = useState(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const panelRequest = useRef(0)
  const closePanel = useCallback(() => {
    panelRequest.current++
    setPanel(null)
    setToolsOpen(false)
  }, [])
  const [toolPins, setToolPins] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.tools.pinned') || 'null')
      if (Array.isArray(raw)) return raw.filter(kind => TOOL_ITEMS.some(item => item.kind === kind))
    } catch (err) { /* ignore */ }
    return DEFAULT_TOOL_PINS
  })

  const toggleTool = useCallback(kind => {
    setToolPins(current => {
      const next = current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind]
      try { localStorage.setItem('ink.tools.pinned', JSON.stringify(next)) } catch (err) { /* ignore */ }
      return next
    })
  }, [])
  const [ideaDraft, setIdeaDraft] = useState('')
  const [ideaBusy, setIdeaBusy] = useState(false)
  const [auditModel, setAuditModel] = useState(() => {
    try { return localStorage.getItem('ink.audit.model') || '' } catch (err) { return '' }
  })
  const [auxModels, setAuxModels] = useState([])
  // 「白板」是可选的扩展：只有装了 Whiteboard 插件、且板子数据可见时才出现这个按钮。
  const [boardsReady, setBoardsReady] = useState(false)
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const data = await api('/boards')
        if (alive) setBoardsReady(Boolean(data && data.available))
      } catch (err) { /* 没装白板：当作没有这个扩展 */ }
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const data = await api('/aux-models')
        if (alive) setAuxModels((data && data.providers) || [])
      } catch (err) { /* 拉不到就只显示「默认」 */ }
    })()
    return () => { alive = false }
  }, [])

  const pickAuditModel = useCallback(value => {
    setAuditModel(value)
    try { localStorage.setItem('ink.audit.model', value) } catch (err) { /* ignore */ }
  }, [])
  // 辅助模型分两级：provider + 具体模型。存的仍是 `provider|model`，后端一字不改。
  const [auxProvider, auxModelName] = useMemo(() => splitAux(auditModel), [auditModel])
  const auxModelChoices = useMemo(() => modelsFor(auxModels, auxProvider), [auxModels, auxProvider])
  const pickAuxProvider = useCallback(id => {
    pickAuditModel(nextAux(auxModels, { auxProvider, auxModelName }, id))
  }, [auxModels, auxProvider, auxModelName, pickAuditModel])
  const [books, setBooks] = useState([])
  const [book, setBook] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [storedSession, setStoredSession] = useState('')
  const sessionEpoch = useRef(0)
  const chatDrafts = useRef(new Map())
  const chatTicker = useRef(null)
  const streamActivityRef = useRef({ lastDeltaAt: 0, done: false })
  const defaultRouteRef = useRef(null)
  const scrollPositionsRef = useRef(new Map())
  const editorRef = useRef(null)
  const [autoSave, setAutoSave] = useState(() => {
    try { return localStorage.getItem('ink.autosave') === '1' } catch { return false }
  })
  const toggleAutoSave = useCallback(() => {
    setAutoSave(current => {
      const next = !current
      try { localStorage.setItem('ink.autosave', next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }, [])
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findReplace, setFindReplace] = useState('')
  const [findIndex, setFindIndex] = useState(0)
  const [sessionProfile, setSessionProfile] = useState(() => {
    try { return localStorage.getItem(SESSION_PROFILE_KEY) || DEFAULT_SESSION_PROFILE } catch (err) { return DEFAULT_SESSION_PROFILE }
  })
  const [profiles, setProfiles] = useState([])
  const [streamText, setStreamText] = useState('')
  const [modelRoute, setModelRoute] = useState(null)
  const [modelChoices, setModelChoices] = useState([])
  const [modelBusy, setModelBusy] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [modelPins, setModelPins] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.model.pins') || '[]')
      return Array.isArray(raw) ? raw : []
    } catch (err) { return [] }
  })
  const [modelScope, setModelScope] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('ink.model.pins') || '[]')
      return Array.isArray(raw) && raw.length ? 'pinned' : 'all'
    } catch (err) { return 'all' }
  })

  const togglePin = useCallback((provider, model) => {
    const key = provider + '|' + model
    setModelPins(current => {
      const next = current.includes(key) ? current.filter(item => item !== key) : [...current, key]
      try { localStorage.setItem('ink.model.pins', JSON.stringify(next)) } catch (err) { /* ignore */ }
      return next
    })
  }, [])
  const [skillOpen, setSkillOpen] = useState(false)
  const [skillQuery, setSkillQuery] = useState('')
  const [newChapterOpen, setNewChapterOpen] = useState(false)
  const [chapterTitle, setChapterTitle] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [newBookOpen, setNewBookOpen] = useState(false)
  const [newBookName, setNewBookName] = useState('')
  const [sessionError, setSessionError] = useState(null)
  const [waited, setWaited] = useState(0)
  const chatRef = useRef(null)
  const rootRef2 = useRef('')
  const [treeW, setTreeW] = useState(() => {
    try { return Number(localStorage.getItem('ink.tree-w')) || 210 } catch (err) { return 210 }
  })
  const [chatW, setChatW] = useState(() => {
    try { return Number(localStorage.getItem('ink.chat-w')) || 380 } catch (err) { return 380 }
  })
  const hostRef = useRef(null)
  const dragRef = useRef(null)
  const treeRequest = useRef(0)
  const workspace = WORKSPACE_FOR[workbench]
  const { page, dirty, open, reset, edit, commit, saving, justSaved, useDisk } =
    useManuscript(workspace, book, setError, closePanel)
  const { path: selected, content, readonly, conflict } = page
  const project = leftView === 'project'
  const activeTools = useMemo(() => TOOL_ITEMS.filter(item => item.kind !== 'boards' || boardsReady), [boardsReady])
  const changeBook = useCallback(next => {
    if (next === book || !reset()) return
    restoredRef.current = ''
    setNewChapterOpen(false)
    setChapterTitle('')
    setIdeaDraft('')
    setQuery('')
    setError(null)
    setNotice('')
    setBook(next)
  }, [book, reset])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      setCompact(entry.contentRect.width < 900)
    })
    observer.observe(hostRef.current)
    return () => observer.disconnect()
  }, [])

  // The upstream stylesheet is injected once; the pane then renders exactly the
  // markup it styles.
  useEffect(() => {
    const existing = document.getElementById(STYLE_ID)
    if (existing) {
      if (existing.textContent !== CSS) existing.textContent = CSS
      return
    }
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
  }, [])

  const reload = useCallback(async () => {
    if (!PORTED.has(workbench)) return
    const id = ++treeRequest.current
    setBusy(true)
    try {
      const tree = await api('/tree?ws=' + workspace)
      if (id !== treeRequest.current) return
      const entries = tree.entries || []
      rootRef2.current = tree.root || ''
      const found = entries.filter(entry => entry.dir).map(entry => entry.name)
      // 外部移走整本书后，仍可从未保存列表切回该书并另存草稿。
      for (const key of manuscriptDrafts.keys()) {
        if (!key.startsWith(workspace + '/')) continue
        const owner = key.split('/')[1]
        if (!found.includes(owner)) found.push(owner)
      }
      setFiles(flatten(entries))
      setBooks(found)
      setBook(current => current || found[0] || '')
      setError(null)
    } catch (err) {
      if (id === treeRequest.current) setError(errorMessage(err))
    } finally {
      if (id === treeRequest.current) setBusy(false)
    }
  }, [workbench, workspace])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    if (book && !books.includes(book) && !busy && !saving) changeBook(books[0] || '')
  }, [book, books, busy, saving, changeBook])

  const deleteBook = useCallback(async () => {
    if (!book || busy || saving) return
    const prefix = draftKey(workspace, book + '/')
    if ([...manuscriptDrafts.keys()].some(key => key.startsWith(prefix))) {
      setError('这本书还有未保存的草稿。请先处理标有圆点的文件，再删除书目。')
      return
    }
    if (!window.confirm('删除整本书「' + book + '」？\n所有文件和历史版本都会删除，无法撤销。')) return
    setBusy(true)
    setDeleting(true)
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, book } })
      const map = loadBookSessions()
      for (const key of Object.keys(map)) {
        if (key === book || key.endsWith('|' + book)) delete map[key]
      }
      saveBookSessions(map)
      changeBook('')
      await reload()
    } catch (err) {
      setError('删除失败：' + errorMessage(err))
    } finally {
      setDeleting(false)
      setBusy(false)
    }
  }, [book, workspace, reload, busy, saving, changeBook])

  const deleteFile = useCallback(async path => {
    if (!path || busy || saving || readonly || dirty) return
    if (!window.confirm('删除「' + basename(path) + '」及其所有历史版本？此操作无法撤销。')) return
    setBusy(true)
    setDeleting(true)
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, path, expected_revision: page.revision } })
      reset()
      await reload()
    } catch (err) {
      setError('删除失败：' + errorMessage(err))
    } finally {
      setDeleting(false)
      setBusy(false)
    }
  }, [workspace, page.revision, busy, saving, readonly, dirty, reload, reset])

  const createBook = useCallback(async () => {
    const name = newBookName.trim()
    if (!name || busy || saving) return
    setBusy(true)
    try {
      const created = await api('/book', { method: 'POST', body: { ws: workspace, book: name } })
      setNewBookOpen(false)
      setNewBookName('')
      setLeftView('project')
      setDrawer('')
      try { localStorage.setItem('ink.last.' + workspace + '.' + name, created.path) } catch { /* optional */ }
      await reload()
      setBooks(current => (current.includes(name) ? current : [...current, name]))
      changeBook(name)
    } catch (err) {
      setError('新建书失败：' + errorMessage(err))
    } finally {
      setBusy(false)
    }
  }, [newBookName, workspace, reload, changeBook, busy, saving])

  const createChapter = useCallback(async () => {
    if (!book || busy || saving) return
    setBusy(true)
    try {
      const result = await api('/chapter', { method: 'POST', body: { ws: workspace, book, title: chapterTitle.trim() } })
      setChapterTitle('')
      setNewChapterOpen(false)
      setQuery('')
      setDrawer('')
      setEditorMode('source')
      await open(result.path)
      await reload()
    } catch (err) {
      setError('新建章节失败：' + errorMessage(err))
    } finally {
      setBusy(false)
    }
  }, [workspace, book, chapterTitle, busy, saving, open, reload])

  const restoredRef = useRef('')
  useEffect(() => {
    if (selected !== null || !book || busy || !books.includes(book)) return
    const key = 'ink.last.' + workspace + '.' + book
    if (restoredRef.current === key) return
    restoredRef.current = key
    let last = ''
    try { last = localStorage.getItem(key) || '' } catch { /* optional */ }
    if (last && (files.some(file => file.path === last) || manuscriptDrafts.has(draftKey(workspace, last)))) void open(last)
  }, [files, selected, workspace, book, books, open, busy])

  const saveCopy = useCallback(async () => {
    const path = await commit('copy')
    if (path) {
      setNotice('草稿副本已保存到 ' + path)
      void reload()
    }
  }, [commit, reload])

  const onKeyDown = useCallback(event => {
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && key === 's') {
      event.preventDefault()
      if (!busy && !saving && dirty && !conflict) void commit('save')
    } else if (mod && (key === 'f' || key === 'h')) {
      if (project && selected !== null) {
        event.preventDefault()
        setEditorMode('source')
        setFindOpen(true)
      }
    } else if (event.key === 'Escape' && findOpen) {
      setFindOpen(false)
    }
  }, [commit, busy, saving, dirty, conflict, project, selected, findOpen])

  const startDrag = useCallback(which => event => {
    event.preventDefault()
    const host = hostRef.current
    if (!host) return
    const rect = host.getBoundingClientRect()
    dragRef.current = { which, x: event.clientX, treeW, chatW, left: rect.left, right: rect.right }
    const move = moveEvent => {
      const drag = dragRef.current
      if (!drag) return
      if (drag.which === 'tree') {
        const next = Math.round(Math.max(150, Math.min(420, drag.treeW + (moveEvent.clientX - drag.x))))
        setTreeW(next)
        try { localStorage.setItem('ink.tree-w', String(next)) } catch (err) { /* ignore */ }
      } else {
        const next = Math.round(Math.max(280, Math.min(620, drag.chatW - (moveEvent.clientX - drag.x))))
        setChatW(next)
        try { localStorage.setItem('ink.chat-w', String(next)) } catch (err) { /* ignore */ }
      }
    }
    const up = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }, [treeW, chatW])

  const loadReference = useCallback(async () => {
    setRefBusy(true)
    try {
      const data = await api('/reference/list')
      // AGENTS.md 是插件写给 agent 的说明书，素材库里不该露出来
      if (data && Array.isArray(data.books)) {
        data.books = data.books.map(book => ({ ...book, entries: (book.entries || []).filter(entry => entry.title !== 'AGENTS') }))
      }
      setReference(data)
    } catch (err) {
      setError('参考库读取失败：' + errorMessage(err))
    } finally {
      setRefBusy(false)
    }
  }, [])

  useEffect(() => {
    if (leftView === 'reference') void loadReference()
  }, [leftView, loadReference])

  const refRequest = useRef(0)
  const openReference = useCallback(async (bookName, path) => {
    const id = ++refRequest.current
    try {
      const entry = await api('/reference/file?book=' + encodeURIComponent(bookName) + '&path=' + encodeURIComponent(path))
      if (id !== refRequest.current) return
      setRefEntry({ book: bookName, path, content: entry.content || '' })
      if (compact) setDrawer('')
    } catch (err) {
      if (id === refRequest.current) setError('参考条目读取失败：' + errorMessage(err))
    }
  }, [compact])

  const attachReference = useCallback(() => {
    if (!refEntry) return
    // 只插一条引用，不把全文灌进输入框；需要原文时让 agent 自己去素材库取。
    const ref = refEntry.book + '/' + refEntry.path
    const block = '\n\n【参考素材】' + ref +
      '\n（要原文时用 ink_workspace 工具 read，workspace="reference"，path="' + ref + '"，不要凭空引用）\n'
    if (book) {
      const key = sessionProfile + '|' + book
      chatDrafts.current.set(key, (chatDrafts.current.get(key) || '') + block)
      setLeftView('project')
    } else {
      setDraft(current => current + block)
    }
    setChatOpen(true)
    setDrawer(compact ? 'chat' : '')
    setRefEntry(null)
  }, [refEntry, sessionProfile, book, compact])

  const importReference = useCallback(async () => {
    if (!refEntry || !book) return
    const targetBook = book
    setRefBusy(true)
    setNotice('')
    try {
      const imported = await api('/reference/import', {
        method: 'POST',
        body: { book: refEntry.book, path: refEntry.path, workspace, target_book: targetBook }
      })
      setNotice((imported.changed ? '已导入 ' : '项目中已有相同素材 ') + imported.path)
      setError(null)
      void reload()
    } catch (err) {
      const feedback = importFeedback(err)
      setNotice(feedback.notice)
      setError(feedback.error)
    } finally {
      setRefBusy(false)
    }
  }, [refEntry, book, workspace, reload])

  // Each book owns one Hermes session: resume it, then show its history.
  // 素材库是全局的，用自己那条会话（标题「写作台·素材库」），不依附任何一本书。
  const sessionOwner = leftView === 'reference' ? REFERENCE_SESSION_KEY : book
  const sessionKey = sessionProfile + '|' + sessionOwner
  const modelKey = 'ink.model.' + (sessionProfile ? sessionProfile + '|' : '') + sessionOwner
  useEffect(() => {
    setDraft(chatDrafts.current.get(sessionKey) || '')
  }, [sessionKey])
  const editChat = useCallback(text => {
    chatDrafts.current.set(sessionKey, text)
    setDraft(text)
  }, [sessionKey])

  useEffect(() => {
    const id = ++sessionEpoch.current
    setSessionError(null)
    setSessionId('')
    setStoredSession('')
    setMessages([])
    setSending(false)
    setWaited(0)
    setStreamText('')
    setModelBusy(false)
    if (!sessionOwner) return
    void (async () => {
      try {
        const root = rootRef2.current
        const isReference = sessionOwner === REFERENCE_SESSION_KEY
        const cwd = root && !isReference ? root + '/' + sessionOwner : (root || undefined)
        const record = await ensureBookSession(sessionOwner, cwd, sessionProfile)
        if (id !== sessionEpoch.current) return
        try {
          const history = await readBookHistory(record.runtime)
          if (id !== sessionEpoch.current) return
          setMessages(history)
        } catch (err) {
          if (id !== sessionEpoch.current) return
          setSessionError('历史记录暂不可用：' + errorMessage(err))
        }
        setSessionId(record.runtime)
        setStoredSession(record.stored || record.runtime)
        if (record.fresh) {
          let saved = null
          try { saved = JSON.parse(localStorage.getItem(modelKey) || 'null') } catch { /* optional */ }
          const fallback = defaultRouteRef.current
          if (saved?.model && (!fallback || saved.model !== fallback.model || (saved.provider || '') !== (fallback.provider || ''))) {
            try {
              const command = '/model ' + saved.model + (saved.provider ? ' --provider ' + saved.provider : '')
              await host.request('slash.exec', { session_id: record.runtime, command })
              if (id === sessionEpoch.current) setModelRoute({ provider: saved.provider || '', model: saved.model })
            } catch {
              if (id === sessionEpoch.current) setModelRoute(fallback)
            }
          }
        }
      } catch (err) {
        if (id === sessionEpoch.current) setSessionError('会话建立失败：' + errorMessage(err))
      }
    })()
    return () => {
      sessionEpoch.current++
      clearInterval(chatTicker.current)
    }
  }, [sessionOwner, sessionProfile, modelKey])

  // 智能体（profile）列表：写作台会话建在谁名下，由右栏「智能体」下拉决定。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const data = await hostApi('/api/profiles')
        if (alive) setProfiles((data && data.profiles) || [])
      } catch (err) { /* 拉不到就只用默认那个 */ }
    })()
    return () => { alive = false }
  }, [])

  const pickSessionProfile = useCallback(name => {
    const next = (name || '').trim()
    setSessionProfile(next)
    try { localStorage.setItem(SESSION_PROFILE_KEY, next) } catch (err) { /* ignore */ }
  }, [])

  const profileOptions = useMemo(() => {
    const rows = [{ name: '', label: '跟随当前智能体' }].concat((profiles || []).map(item => {
      const meta = (item.ui_meta && item.ui_meta['hermes-bots']) || {}
      return { name: item.name, label: item.display_name || meta.title || item.name }
    }))
    if (sessionProfile && !rows.some(row => row.name === sessionProfile)) {
      rows.push({ name: sessionProfile, label: sessionProfile })
    }
    return rows
  }, [profiles, sessionProfile])

  // 每个会话有自己的模型选择，模型列表只加载一次。
  const [defaultRoute, setDefaultRoute] = useState(null)
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const options = await hostApi('/api/model/options?explicit_only=1')
        if (!alive) return
        const flat = []
        for (const provider of options.providers || []) {
          for (const entry of provider.models || []) {
            const model = typeof entry === 'string' ? entry : entry?.id || entry?.name
            if (typeof model !== 'string' || !model) continue
            flat.push({ provider: provider.slug || '', providerName: provider.name || provider.slug || '', model })
          }
        }
        setModelChoices(flat)
      } catch (err) { /* 模型列表拿不到就不显示下拉 */ }
      try {
        const info = await hostApi('/api/model/info')
        if (!alive) return
        const route = info && (info.route || info.model || {})
        const provider = info.provider || (route && route.provider) || ''
        const model = typeof route === 'string' ? route : (route.model || info.model_name || '')
        if (model) {
          const next = { provider, model }
          defaultRouteRef.current = next
          setDefaultRoute(next)
        }
      } catch { /* 模型不可用时仍可写作 */ }
    })()
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let saved
    try { saved = JSON.parse(localStorage.getItem(modelKey) || 'null') } catch { /* optional */ }
    setModelRoute(saved?.model ? saved : defaultRoute)
  }, [modelKey, defaultRoute])

  const switchModel = useCallback(async (provider, model) => {
    if (!model || !sessionId) return
    const id = sessionEpoch.current
    setModelBusy(true)
    try {
      const command = '/model ' + model + (provider ? ' --provider ' + provider : '')
      await host.request('slash.exec', { session_id: sessionId, command })
      try { localStorage.setItem(modelKey, JSON.stringify({ provider, model })) } catch { /* optional */ }
      if (id !== sessionEpoch.current) return
      setModelRoute({ provider, model })
      setError(null)
    } catch (err) {
      if (id === sessionEpoch.current) setError('切换模型失败：' + errorMessage(err))
    } finally {
      if (id === sessionEpoch.current) setModelBusy(false)
    }
  }, [sessionId, modelKey])

  useEffect(() => {
    if (!modelOpen) return
    const onDown = event => {
      const combo = document.querySelector('.ink-model-combo')
      if (combo && !combo.contains(event.target)) setModelOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [modelOpen])

  useEffect(() => {
    if (!skillOpen) return
    const onDown = event => {
      const combo = document.querySelector('.ink-skill-combo')
      if (combo && !combo.contains(event.target)) setSkillOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [skillOpen])

  const pickSkill = useCallback(name => {
    if (!name) return
    editChat('请先使用 skill_view 加载 ink:' + name + '，再按技能流程处理以下需求。\n' + draft)
  }, [draft, editChat])

  // Live text: the gateway streams deltas for this session; show them while the
  // durable history catches up (the poll below still lands the final answer).
  useEffect(() => {
    if (!sessionId) return
    if (typeof host.onEvent !== 'function') return
    const doneEvents = new Set([
      'turn.end', 'turn.complete', 'session.idle', 'prompt.complete', 'message.end', 'message.complete'
    ])
    const dispose = host.onEvent('*', event => {
      if (!event || typeof event !== 'object') return
      const sid = event.session_id || event.sessionId || (event.payload && event.payload.session_id)
      if (sid !== sessionId && sid !== storedSession) return
      if (event.type === 'message.start') {
        streamActivityRef.current.lastDeltaAt = Date.now()
        setStreamText('')
      } else if (event.type === 'message.delta') {
        streamActivityRef.current.lastDeltaAt = Date.now()
        const text = (event.payload && event.payload.text) || ''
        if (text) setStreamText(current => current + text)
      } else if (doneEvents.has(event.type)) {
        streamActivityRef.current.done = true
      }
    })
    return () => { try { dispose() } catch (err) { /* already gone */ } }
  }, [sessionId, storedSession])

  // 右侧对话直接使用宿主会话。切书后丢弃旧会话迟到的回复和计时事件。
  const send = useCallback(async override => {
    const prompt = (typeof override === 'string' ? override : draft).trim()
    if (!prompt || sending) return
    if (!sessionId) {
      // 静默丢弃过一次：素材库里点「拆解原文」看起来毫无反应，其实是这里没会话。
      setMessages(current => [...current, {
        role: 'system',
        text: '这条没有发出去：会话还没建立好。看右栏上方有没有红色提示，稍等一下再发一次。'
      }])
      return
    }
    const epoch = sessionEpoch.current
    const active = () => epoch === sessionEpoch.current
    const typed = typeof override !== 'string'
    if (typed) editChat('')
    setStreamText('')
    setMessages(current => [...current, { role: 'user', text: prompt }])
    setSending(true)
    setWaited(0)
    const startedAt = Date.now()
    streamActivityRef.current = { lastDeltaAt: startedAt, done: false }
    const ticker = setInterval(() => { if (active()) setWaited(Math.round((Date.now() - startedAt) / 1000)) }, 1000)
    chatTicker.current = ticker
    let submitted = false
    try {
      let before = messages.filter(row => row.role === 'assistant').length
      let prevHistoryLen = messages.length
      try {
        const baseline = await readBookHistory(sessionId)
        if (!active()) return
        before = baseline.filter(row => row.role === 'assistant').length
        prevHistoryLen = baseline.length
      } catch { /* fallback to in-memory count */ }
      await host.request('prompt.submit', {
        session_id: sessionId,
        submission_id: 'ink-' + Date.now(),
        text: prompt
      })
      submitted = true
      let lastActivity = Date.now()
      let seenDeltaAt = streamActivityRef.current.lastDeltaAt
      while (active() && Date.now() - lastActivity < 180000) {
        for (let step = 0; step < 8 && active() && !streamActivityRef.current.done; step++) {
          await new Promise(resolve => setTimeout(resolve, 250))
        }
        if (!active()) return
        if (streamActivityRef.current.lastDeltaAt > seenDeltaAt) {
          seenDeltaAt = streamActivityRef.current.lastDeltaAt
          lastActivity = Math.max(lastActivity, seenDeltaAt)
        }
        const history = await readBookHistory(sessionId)
        if (!active()) return
        if (history.length > prevHistoryLen) {
          prevHistoryLen = history.length
          lastActivity = Date.now()
        }
        const answers = history.filter(row => row.role === 'assistant')
        const idleAfterDelta = Date.now() - streamActivityRef.current.lastDeltaAt >= 3000
        if (answers.length > before && history.at(-1)?.role === 'assistant'
          && (streamActivityRef.current.done || idleAfterDelta)) {
          setMessages(history)
          if (sessionOwner === REFERENCE_SESSION_KEY) void loadReference()
          else void reload()
          return
        }
      }
      if (active()) setMessages(current => [...current, {
        role: 'system', text: '3 分钟内没有收到新进展。任务可能仍在执行，请稍后切回本书查看历史。'
      }])
    } catch (err) {
      if (!active()) return
      if (!submitted && typed && !chatDrafts.current.get(sessionKey)) editChat(prompt)
      const prefix = submitted ? '已提交，读取回复失败：' : '发送失败：'
      setMessages(current => [...current, { role: 'system', text: prefix + errorMessage(err) }])
    } finally {
      clearInterval(ticker)
      if (active()) {
        setSending(false)
        setWaited(0)
        setStreamText('')
      }
    }
  }, [draft, sending, sessionId, messages, sessionOwner, sessionKey, editChat, reload, loadReference])

  const openBrowse = useCallback(async target => {
    setRefPick(null)
    setRefBrowse(current => ({ ...(current || {}), loading: true, error: null }))
    try {
      const data = await api('/browse?path=' + encodeURIComponent(target || ''))
      setRefBrowse({ ...data, loading: false, error: null })
    } catch (err) {
      setRefBrowse(current => ({ ...(current || {}), loading: false, error: errorMessage(err) }))
    }
  }, [])

  const pickRefFile = useCallback(file => {
    if (!file) return
    setRefSource(file.path)
    setRefBookName(current => (current.trim() ? current : file.name.replace(/\.[^.]+$/, '')))
    setRefPick(null)
    setRefBrowse(null)
  }, [])

  const chapter = selected?.startsWith(book + '/正文/') ? chapterNoOf(basename(selected)) : 0
  const currentFile = selected?.slice(book.length + 1)
  const analysisNotice = entry => {
    if (!entry || !chapter) return null
    const stale = dirty || (entry.revision && page.revision && entry.revision !== page.revision)
    const parts = []
    if (stale) parts.push('正文已修改，以下为旧稿的分析。保存后可重新分析。')
    else if (!entry.revision) parts.push('这是旧版记录，无法核对正文版本。')
    if (entry.truncated) parts.push('本章超过 20,000 字，仅分析了前 20,000 字。')
    if (!parts.length) return null
    return jsx('div', { role: 'status', className: 'ink-analysis-notice', children: parts.join(' ') })
  }
  const bookQuery = '?ws=' + workspace + '&book=' + encodeURIComponent(book)
  const fileQuery = bookQuery + '&path=' + encodeURIComponent(selected || '')

  const openPanel = useCallback(async kind => {
    if (panel?.kind === kind) { closePanel(); return }
    const request = ++panelRequest.current
    if (kind === 'tools') { setPanel({ kind }); return }
    if (!book) { setError('请先选择一本书。'); return }
    if (kind === 'usage' && !storedSession) {
      setPanel({ kind, error: '这本书还没有会话，先发一句话再来看用量' })
      return
    }
    const urls = {
      hist: '/versions' + fileQuery,
      review: '/review' + bookQuery,
      pacing: '/review' + bookQuery,
      usage: '/usage?session=' + encodeURIComponent(storedSession),
      volume: '/volume' + bookQuery,
      ideas: '/ideas' + bookQuery + '&chapter=' + chapter,
      style: '/style' + bookQuery,
      boards: '/boards' + bookQuery,
      ctx: '/context' + fileQuery
    }
    setPanel({ kind, loading: true })
    try {
      const data = await api(urls[kind])
      if (request === panelRequest.current) setPanel({ kind, data })
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind, error: errorMessage(err) })
    }
  }, [panel, book, bookQuery, fileQuery, chapter, storedSession, closePanel])

  const runTool = useCallback(async kind => {
    const audit = kind === 'review' || kind === 'pacing'
    if (audit && (!chapter || !selected?.startsWith(book + '/正文/') || /\.草稿-\d+\.md$/.test(selected))) {
      setError('先打开一章正文，例如「正文/第001章.md」。')
      return
    }
    if (audit && (dirty || saving || conflict)) {
      setError('请先保存本章并处理磁盘变更，再分析正文。')
      return
    }
    const request = ++panelRequest.current
    setPanel({ kind, loading: true })
    try {
      const body = { ws: workspace, book, model: auditModel,
        ...(audit ? { chapter, path: selected, expected_revision: page.revision } : {}) }
      const result = await api('/' + kind, { method: 'POST', body })
      if (request !== panelRequest.current) return
      // POST /review 返回单条，POST /pacing 返回 entry；面板统一使用 GET 的嵌套结构。
      const data = kind === 'volume' ? await api('/volume' + bookQuery)
        : kind === 'review' ? { review: { chapters: [result] } }
        : kind === 'pacing' ? { pacing: { chapters: [result.entry] }, problems: result.problems }
        : result
      if (request !== panelRequest.current) return
      setPanel({ kind, data })
      void reload()
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind, error: errorMessage(err) })
    }
  }, [chapter, selected, workspace, book, bookQuery, auditModel, page.revision, dirty, saving, conflict, reload])

  const updateIdea = useCallback(async (action, id) => {
    const text = ideaDraft.trim()
    if (ideaBusy || (action === 'add' && !text)) return
    setIdeaBusy(true)
    const request = ++panelRequest.current
    try {
      const fields = action === 'add' ? { text, placed_chapter: chapter } : { id, chapter }
      await api('/idea', { method: 'POST', body: { ws: workspace, book, action, ...fields } })
      if (request !== panelRequest.current) return
      if (action === 'add') setIdeaDraft(current => current.trim() === text ? '' : current)
      const data = await api('/ideas' + bookQuery + '&chapter=' + chapter)
      if (request === panelRequest.current) setPanel({ kind: 'ideas', data })
      void reload()
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'ideas', error: errorMessage(err) })
    } finally {
      setIdeaBusy(false)
    }
  }, [ideaDraft, ideaBusy, workspace, book, bookQuery, chapter, reload])
  const addIdea = () => updateIdea('add')
  const markIdea = (id, action) => updateIdea(action, id)

  const openDiff = useCallback(async name => {
    const request = ++panelRequest.current
    setPanel(current => ({ ...current, diffLoading: name }))
    try {
      const data = await api('/version-diff' + fileQuery + '&name=' + encodeURIComponent(name))
      if (request !== panelRequest.current) return
      setPanel(current => ({ ...current, diffLoading: null, diff: { name, ...data } }))
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'hist', error: errorMessage(err) })
    }
  }, [fileQuery])

  const restoreVersion = useCallback(async name => {
    const request = ++panelRequest.current
    if (!await commit('restore', name) || request !== panelRequest.current) return
    try {
      const data = await api('/versions' + fileQuery)
      if (request === panelRequest.current) setPanel({ kind: 'hist', data })
    } catch (err) {
      if (request === panelRequest.current) setPanel({ kind: 'hist', error: errorMessage(err) })
    }
  }, [fileQuery, commit])

  const startAnalysis = useCallback(() => {
    setChatOpen(true)
    setDrawer(compact ? 'chat' : '')
    const source = refSource.trim()
    if (!source) {
      setMessages(current => [...current, {
        role: 'system',
        text: '先给一个原文：点「选择…」挑一个 txt / md，或者把路径直接填进「原文路径」。'
      }])
      return
    }
    const fallback = source.split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
    const target = refBookName.trim() || fallback || '未命名素材'
    const prompt = [
      '[拆解参考小说]',
      '原文路径：' + source,
      '目标：把这本书拆成五份素材，全部写到 workspace="reference" 下，目录名用「' + target + '」：',
      '1. 章节摘要/第NNN章.md —— 每章 200-300 字剧情摘要 + 出场角色 + 新出现的设定 + 本章伏笔',
      '2. 全书概要.md —— 一句话主线 + 整体剧情 + 主要矛盾与节奏 + 结局状态',
      '3. 角色档案.md —— 每个角色：姓名/身份/性格/目标/关系/关键事件',
      '4. 世界观.md —— 时代背景/地理/势力/规则体系/专有名词',
      '5. 金手指.md —— 主角的核心优势/来源/限制/成长路径/代价（没有就写明没有）',
      '要求：只做客观拆解，不编造；每完成一份就用 ink_workspace 写盘，写完告诉我完成了哪些文件。'
    ].join('\n')
    void send(prompt)
  }, [refSource, refBookName, send, compact])


  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight
  }, [messages, streamText])

  const scoped = useMemo(() => {
    const prefix = book ? book + '/' : ''
    return files.filter(file => file.path.startsWith(prefix) && basename(file.path) !== 'AGENTS.md')
      .map(file => ({ ...file, display: file.path.slice(prefix.length) }))
  }, [files, book])
  const groups = useMemo(() => {
    const term = query.trim().toLowerCase()
    return groupFiles(term ? scoped.filter(file => file.display.toLowerCase().includes(term)) : scoped)
  }, [scoped, query])
  const nav = useMemo(() => chapterNav(scoped, selected), [scoped, selected])
  const wordCount = useMemo(() => countHan(content), [content])
  const markdown = selected ? /\.(md|markdown)$/i.test(selected) : false
  const editorMatches = useMemo(() => (findOpen && project && selected !== null ? findMatches(content, findQuery) : []), [findOpen, project, selected, content, findQuery])
  const activeMatchIndex = editorMatches.length ? Math.min(findIndex, editorMatches.length - 1) : 0

  const selectMatch = useCallback((index, list = editorMatches) => {
    if (!list.length) return
    const target = ((index % list.length) + list.length) % list.length
    setFindIndex(target)
    const el = editorRef.current
    if (el && typeof el.setSelectionRange === 'function') {
      const hit = list[target]
      el.focus()
      el.setSelectionRange(hit.start, hit.end)
    }
  }, [editorMatches])

  const handleFindQueryChange = useCallback(value => {
    setFindQuery(value)
    setFindIndex(0)
  }, [])
  const handleFindPrev = useCallback(() => selectMatch(activeMatchIndex - 1), [selectMatch, activeMatchIndex])
  const handleFindNext = useCallback(() => selectMatch(activeMatchIndex + 1), [selectMatch, activeMatchIndex])
  const handleReplaceOne = useCallback(() => {
    if (readonly || !editorMatches.length) return
    const hit = editorMatches[activeMatchIndex]
    const next = replaceMatch(content, hit, findReplace)
    edit(next.content)
  }, [readonly, editorMatches, activeMatchIndex, content, findReplace, edit])
  const handleReplaceAll = useCallback(() => {
    if (readonly || !findQuery) return
    const next = replaceAllMatches(content, findQuery, findReplace)
    if (next.count > 0) {
      edit(next.content)
      setNotice('已替换 ' + next.count + ' 处')
    }
  }, [readonly, findQuery, content, findReplace, edit])
  const closeFindBar = useCallback(() => setFindOpen(false), [])

  useEffect(() => {
    if (!autoSave || !dirty || conflict || saving || readonly || !selected) return
    clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(() => {
      void commit('save')
    }, 2500)
    return () => clearTimeout(autoSaveTimer.current)
  }, [autoSave, dirty, conflict, saving, readonly, selected, content, commit])

  const showFiles = compact ? drawer === 'files' : filesOpen
  const showChat = compact ? drawer === 'chat' : chatOpen
  const showPreview = editorMode === 'preview' && markdown
  useEffect(() => {
    if (!showPreview && editorRef.current && selected) {
      const savedTop = scrollPositionsRef.current.get(selected)
      if (typeof savedTop === 'number') editorRef.current.scrollTop = savedTop
    }
  }, [showPreview, selected])
  const preview = useMemo(() => {
    if (!project) return refEntry ? renderMarkdown(refEntry.content) : ''
    return showPreview ? renderMarkdown(content) : ''
  }, [project, refEntry, showPreview, content])
  const drafts = [...manuscriptDrafts.keys()].filter(key => key.startsWith(draftKey(workspace, '')))
  const openProjectFile = useCallback(path => {
    setDrawer('')
    void open(path)
  }, [open])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!toolsOpen && !drawer) return
    const dismiss = event => {
      if (event.key === 'Escape') {
        if (toolsOpen) setToolsOpen(false)
        else setDrawer('')
      }
    }
    const outside = event => { if (!event.target.closest?.('.ink-more')) setToolsOpen(false) }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('keydown', dismiss)
      document.removeEventListener('mousedown', outside)
    }
  }, [toolsOpen, drawer])

  const body = (() => {
    if (leftView === 'reference' && refEntry) {
      return jsxs('div', {
        className: 'ink-ref-view',
        children: [
          jsxs('header', {
            className: 'ink-ref-bar',
            children: [
              jsx('strong', { children: refEntry.book }),
              jsx('span', { children: refEntry.path }),
              jsx('div', { style: { flex: 1 } }),
              jsx('button', { type: 'button', onClick: attachReference, children: '附加到对话' }),
              jsx('button', { type: 'button', disabled: refBusy || !book, title: book ? '导入《' + book + '》' : '请先选择一本书', onClick: () => void importReference(), children: '导入项目' }),
              jsx('button', { type: 'button', onClick: () => setRefEntry(null), children: '关闭' })
            ]
          }),
          jsx('div', {
            className: 'ink-markdown',
            dangerouslySetInnerHTML: { __html: preview }
          })
        ]
      })
    }
    if (leftView === 'reference') {
      return jsx('div', {
        className: 'ink-empty',
        children: jsx('p', { children: '左边选一条拆解素材查看；可以直接附加到对话，或导入项目变成可检索文件。' })
      })
    }
    if (!PORTED.has(workbench)) {
      const label = WORKBENCHES.find(item => item.id === workbench)?.label || workbench
      return jsxs('div', {
        className: 'ink-empty',
        children: [
          jsx('p', { children: `${label}工作台还没移植。` }),
          jsx('p', { children: '小说工作台已可用；短剧（无限画布/制作详情）、互动游戏、视频解说按原项目逐个补。' })
        ]
      })
    }
    if (selected === null) {
      return jsxs('div', {
        className: 'ink-empty ink-welcome',
        children: [
          inkIcon('book', 30),
          jsx('h2', { children: book ? '《' + book + '》' : '开始一本新书' }),
          jsx('p', { children: book ? '打开目录选择文件或新建章节，也可以让 Hermes 起草下一章。' : '输入书名后，Ink 会为你建好目录和一份总纲。' }),
          jsx('button', {
            type: 'button',
            onClick: () => {
              setFilesOpen(true)
              if (compact) setDrawer('files')
              if (!book) setNewBookOpen(true)
            },
            children: book ? '打开目录' : '新建书目'
          })
        ]
      })
    }
    if (showPreview) {
      return jsx('div', {
        className: 'ink-markdown',
        dangerouslySetInnerHTML: { __html: preview }
      }, selected)
    }
    return jsx('textarea', {
      ref: editorRef,
      value: content,
      'aria-label': '编辑 ' + basename(selected),
      readOnly: readonly || deleting,
      'data-format': 'prose',
      onScroll: event => {
        if (selected) scrollPositionsRef.current.set(selected, event.target.scrollTop)
      },
      onChange: event => edit(event.target.value),
      spellCheck: false
    }, selected)
  })()

  const errorBox = error ? jsxs('div', {
    className: 'ink-error', role: 'alert',
    children: [
      jsx('span', { children: error }),
      project && dirty && !conflict ? jsx('button', { type: 'button', disabled: saving, onClick: () => void saveCopy(), children: '另存草稿' }) : null,
      jsx('button', { type: 'button', onClick: () => setError(null), children: '关闭' })
    ]
  }) : null

  return jsxs('div', {
    className: 'ink-host',
    ref: hostRef,
    style: { '--os-tree-w': treeW + 'px', '--os-chat-w': chatW + 'px' },
    'data-compact': compact ? 'true' : undefined,
    'data-files': showFiles ? 'open' : 'closed',
    'data-chat': showChat ? 'open' : 'closed',
    'data-workbench': workbench,
    children: [
      jsxs('div', {
        className: 'ink-brandbar',
        children: [
          jsx('span', { className: 'ink-logo', children: inkIcon('pen', 16) }),
          jsxs('span', { className: 'ink-brandname', children: [
            jsx('b', { children: 'Ink' }),
            jsx('i', { children: '长篇小说工作台' })
          ] }),
          jsx('span', {
            className: 'ink-brandstatus',
            children: !project ? '素材库' : book
              ? book + (selected ? ' · ' + selected.split('/').pop().replace(/\.md$/, '') : '')
                + ' · ' + wordCount.toLocaleString('zh-Hans-CN') + ' 字'
              : '未选择书目'
          }),
          jsx('span', { className: 'ink-brandspacer' }),
          drafts.length ? jsxs('button', {
            type: 'button', className: 'ink-drafts',
            title: '当前窗口内暂存。关闭窗口前请保存所有草稿。点击定位未保存的文件。',
            disabled: saving || busy,
            onClick: () => {
              const paths = drafts.map(key => key.slice(workspace.length + 1))
              const path = paths.find(item => item !== selected) || paths[0]
              const targetBook = path.split('/')[0]
              setLeftView('project')
              setDrawer('')
              if (targetBook !== book) {
                try { localStorage.setItem('ink.last.' + workspace + '.' + targetBook, path) } catch { /* optional */ }
                changeBook(targetBook)
              } else void open(path)
            },
            children: [jsx('i', { className: 'ink-dirty-dot' }), drafts.length + ' 未保存']
          }) : null,
          jsxs('button', {
            type: 'button', className: 'ink-pane-toggle', 'aria-pressed': showFiles,
            onClick: () => compact ? setDrawer(showFiles ? '' : 'files') : setFilesOpen(value => !value),
            children: [inkIcon('files'), '目录']
          }),
          jsxs('button', {
            type: 'button', className: 'ink-pane-toggle', 'aria-pressed': showChat,
            onClick: () => compact ? setDrawer(showChat ? '' : 'chat') : setChatOpen(value => !value),
            children: [inkIcon('chat'), '对话']
          })
        ]
      }),
      jsxs('div', {
      className: 'ink-split-surface',
      'data-open': 'true',
      'data-workbench': workbench,
        children: [
        jsxs('aside', {
          className: 'ink-tree',
          hidden: !showFiles,
          style: { gridColumn: 1, gridRow: 2 },
          children: [
            jsxs('div', {
              className: 'ink-brand',
              children: [
                jsxs('span', {
                  className: 'ink-brand-cluster',
                  children: [
                    inkIcon('book', 16),
                    books.length > 0
                      ? jsx('select', {
                          className: 'ink-book-picker',
                          value: book,
                          title: '切换书目（每本书一个 Hermes 会话，切书就切会话）',
                          disabled: busy || saving,
                          'aria-label': '切换书目',
                          onChange: event => changeBook(event.target.value),
                          children: books.map(name => jsx('option', { value: name, children: name }, name))
                        })
                      : jsx('span', { className: 'ink-kind', children: '还没有书' })
                  ]
                }),
                jsxs('span', {
                  className: 'ink-brand-actions',
                  children: [
                    jsx('button', {
                      type: 'button',
                      title: '新建一本书',
                      'aria-label': '新建一本书',
                      onClick: () => { setNewChapterOpen(false); setNewBookName(''); setNewBookOpen(open => !open) },
                      children: inkIcon('add')
                    }),
                    jsx('button', {
                      type: 'button',
                      onClick: () => { void reload(); if (leftView === 'reference') void loadReference() },
                      title: '刷新',
                      'aria-label': '刷新',
                      disabled: busy || saving,
                      children: inkIcon('refresh')
                    }),
                    book
                      ? jsx('button', {
                          type: 'button',
                          className: 'ink-danger',
                          disabled: busy || saving,
                          title: '删除这本书（连同目录下所有文件）',
                          'aria-label': '删除这本书',
                          onClick: () => void deleteBook(),
                          children: inkIcon('trash')
                        })
                      : null
                  ]
                })
              ]
            }),
            newBookOpen
              ? jsxs('div', {
                  className: 'ink-newbook',
                  children: [
                    jsx('input', {
                      autoFocus: true,
                      value: newBookName,
                      placeholder: '新书名字，回车创建',
                      onChange: event => setNewBookName(event.target.value),
                      onKeyDown: event => {
                        if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void createBook()
                        if (event.key === 'Escape') setNewBookOpen(false)
                      }
                    }),
                    jsx('button', {
                      type: 'button',
                      disabled: busy || saving || !newBookName.trim(),
                      onClick: () => void createBook(),
                      children: '创建'
                    })
                  ]
                })
              : null,
            jsx('div', {
              className: 'ink-subtabs',
              role: 'tablist',
              'aria-label': '小说分区',
              children: [
                ['project', '项目'],
                ['reference', '素材库']
              ].map(([id, label]) => jsx('button', {
                type: 'button',
                role: 'tab',
                'aria-selected': leftView === id,
                onClick: () => { closePanel(); setLeftView(id) },
                children: label
              }, id))
            }),
            compact && showFiles ? errorBox : null,
            project && book ? jsxs('div', {
              className: 'ink-new-chapter',
              children: [
                jsxs('button', {
                  type: 'button', disabled: busy || saving, 'aria-expanded': newChapterOpen,
                  onClick: () => { setNewBookOpen(false); setNewChapterOpen(value => !value) },
                  children: [inkIcon('add', 14), newChapterOpen ? '收起' : '新建章节']
                }),
                newChapterOpen ? jsxs('div', {
                  className: 'ink-newbook',
                  children: [
                    jsx('input', {
                      autoFocus: true, maxLength: 120, 'aria-label': '章节标题',
                      value: chapterTitle, placeholder: '标题可选，自动续号',
                      onChange: event => setChapterTitle(event.target.value),
                      onKeyDown: event => {
                        if (event.nativeEvent?.isComposing) return
                        if (event.key === 'Enter') void createChapter()
                        if (event.key === 'Escape') setNewChapterOpen(false)
                      }
                    }),
                    jsx('button', { type: 'button', disabled: busy || saving, onClick: () => void createChapter(), children: '创建' })
                  ]
                }) : null
              ]
            }) : null,
            project && files.length ? jsx('input', {
              type: 'search', className: 'ink-file-search', value: query,
              'aria-label': '筛选本书文件',
              placeholder: '筛选章号、标题或目录',
              onChange: event => setQuery(event.target.value),
              onKeyDown: event => { if (event.key === 'Escape') setQuery('') }
            }) : null,
            leftView === 'reference'
              ? jsxs('nav', {
                  className: 'ink-ref-nav',
                  'aria-label': '参考小说库',
                  children: [
                    jsxs('div', {
                      className: 'ink-ref-form',
                      children: [
                        jsxs('div', {
                          className: 'ink-ref-pick',
                          children: [
                            jsx('input', {
                              value: refSource,
                              placeholder: '原文路径',
                              onChange: event => setRefSource(event.target.value)
                            }),
                            jsx('button', {
                              type: 'button',
                              title: '从磁盘选一个 txt / md',
                              onClick: () => void (refBrowse ? setRefBrowse(null) : openBrowse(refSource.trim())),
                              children: '选择…'
                            })
                          ]
                        }),
                        jsxs('div', {
                          className: 'ink-ref-pick',
                          children: [
                            jsx('input', {
                              value: refBookName,
                              placeholder: '书名',
                              onChange: event => setRefBookName(event.target.value)
                            }),
                            jsx('button', {
                              type: 'button',
                              title: '把这个 txt / md 拆成章节摘要、全书概要、角色档案、世界观、金手指五份素材',
                              disabled: refBusy,
                              onClick: () => void startAnalysis(),
                              children: '拆解原文'
                            })
                          ]
                        })
                      ]
                    }),
                    reference?.books?.length ? jsx('input', {
                      type: 'search', className: 'ink-file-search', value: refFilter,
                      'aria-label': '筛选素材', placeholder: '筛选章号或素材标题',
                      onChange: event => setRefFilter(event.target.value)
                    }) : null,
                    reference
                      ? jsx('div', {
                          className: 'ink-ref-count',
                          children: '全局素材库 · ' + reference.books.length + ' 本书 · '
                            + reference.books.reduce((total, item) => total + item.entries.length, 0) + ' 条'
                        })
                      : null,
                    refBusy ? jsx('div', { className: 'ink-warning', children: '读取中…' }) : null,
                    reference === null
                      ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '选择原文后点击「拆解原文」，结果会保存在全局素材库。' }) })
                      : (reference.books.length === 0
                          ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '还没有拆解结果。' }) })
                          : reference.books.map(bookItem => {
                              const query = refFilter.trim().toLowerCase()
                              const hits = bookItem.entries.filter(entry => !query
                                || entry.title.toLowerCase().includes(query)
                                || (chapterNoOf(entry.title) > 0 && String(chapterNoOf(entry.title)).includes(query)))
                              const byKind = new Map()
                              for (const entry of hits) {
                                if (!byKind.has(entry.kind)) byKind.set(entry.kind, [])
                                byKind.get(entry.kind).push(entry)
                              }
                              const order = ['章节摘要', '卷摘要', '全书概要', '角色档案', '世界观', '金手指', '其他']
                              const kinds = order.filter(kind => byKind.has(kind))
                                .concat([...byKind.keys()].filter(kind => !order.includes(kind)))
                              const entryButton = entry => jsx('button', {
                                type: 'button',
                                'data-selected': refEntry && refEntry.book === bookItem.book && refEntry.path === entry.path ? 'true' : undefined,
                                title: entry.path + ' · ' + entry.chars + ' 字',
                                onClick: () => void openReference(bookItem.book, entry.path),
                                className: 'ink-ref-item',
                                children: entry.title
                              }, bookItem.book + ':' + entry.path)
                              return jsxs('details', {
                                className: 'ink-file-group',
                                open: true,
                                children: [
                                  jsxs('summary', {
                                    children: [
                                      bookItem.book,
                                      jsx('span', {
                                        children: query ? hits.length + '/' + bookItem.entries.length : bookItem.entries.length
                                      })
                                    ]
                                  }),
                                  kinds.length === 0
                                    ? jsx('div', { className: 'ink-ref-browse-empty', children: '没有匹配的素材' })
                                    : kinds.map(kind => {
                                        const rows = byKind.get(kind)
                                        const sections = kind === '章节摘要' ? chunkChapters(rows) : [['', rows]]
                                        return jsxs('details', {
                                          className: 'ink-file-folder',
                                          open: Boolean(query) || kind !== '章节摘要',
                                          children: [
                                            jsxs('summary', { children: [kind, jsx('span', { children: rows.length })] }),
                                            ...sections.map(([label, list], index) => label
                                              ? jsxs('details', {
                                                  className: 'ink-file-folder',
                                                  open: Boolean(query) || index === 0,
                                                  style: { marginLeft: '10px' },
                                                  children: [
                                                    jsxs('summary', { children: [label, jsx('span', { children: list.length })] }),
                                                    ...list.map(entryButton)
                                                  ]
                                                }, kind + ':' + label)
                                              : list.map(entryButton))
                                          ]
                                        }, kind)
                                      })
                                ]
                              }, bookItem.book)
                            }))
                  ]
                })
              : jsx(ProjectFileNav, {
                  groups, workspace, selected, busy, saving, query, onOpen: openProjectFile
                })
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          hidden: compact || !showFiles,
          style: { gridColumn: 2, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整文件树宽度',
          onMouseDown: startDrag('tree')
        }),
        jsxs('main', {
          className: 'ink-editor',
          hidden: compact && Boolean(drawer),
          onKeyDown,
          style: { gridColumn: 3, gridRow: 2 },
          children: [
            project ? jsxs('header', {
              children: [
                    selected !== null ? jsx('span', {
                      className: 'ink-word-count',
                      'aria-label': `正文 ${wordCount} 字`,
                      children: `${wordCount.toLocaleString('zh-Hans-CN')} 字`
                    }) : null,
                    justSaved ? jsx('span', { className: 'ink-saved-pill', role: 'status', children: '✓ 已保存' }) : null,
                    selected !== null && markdown ? jsx('div', {
                      className: 'ink-editor-tabs',
                      role: 'tablist',
                      'aria-label': 'Markdown 查看方式',
                      children: [['preview', '预览'], ['source', '源码']].map(([mode, label]) => jsx('button', {
                        type: 'button',
                        role: 'tab',
                        'aria-selected': editorMode === mode,
                        tabIndex: 0,
                        onClick: () => setEditorMode(mode),
                        children: label
                      }, mode))
                    }) : null,
                    book ? jsxs('div', {
                      className: 'ink-tools',
                      children: [
                        ...activeTools.filter(item => toolPins.includes(item.kind)).map(item => jsx('button', {
                          type: 'button',
                          className: 'ink-ctx-toggle',
                          'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                          title: item.title,
                          disabled: item.needsFile ? selected === null : false,
                          onClick: () => void openPanel(item.kind),
                          children: item.label
                        }, item.kind)),
                        jsxs('div', {
                          className: 'ink-more',
                          children: [
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-toggle',
                              'aria-expanded': toolsOpen,
                              onClick: () => setToolsOpen(open => !open),
                              children: '更多 ▾'
                            }),
                            toolsOpen
                              ? jsxs('div', {
                                  className: 'ink-more-menu',
                                  children: [
                                    ...activeTools.filter(item => !toolPins.includes(item.kind)).map(item => jsx('button', {
                                      type: 'button',
                                      'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                                      disabled: item.needsFile ? selected === null : false,
                                      onClick: () => { setToolsOpen(false); void openPanel(item.kind) },
                                      children: item.label
                                    }, item.kind)),
                                    jsx('button', {
                                      type: 'button',
                                      className: 'ink-more-custom',
                                      onClick: () => { setToolsOpen(false); void openPanel('tools') },
                                      children: '自定义…'
                                    }),
                                    selected && !readonly ? jsx('button', {
                                      type: 'button',
                                      className: 'ink-danger',
                                      disabled: busy || saving || dirty,
                                      title: dirty ? '请先保存当前草稿' : '删除当前文件及其所有历史版本',
                                      onClick: () => { setToolsOpen(false); void deleteFile(selected) },
                                      children: '删除当前文件'
                                    }) : null
                                  ]
                                })
                              : null
                          ]
                        })
                      ]
                    }) : null,
                    readonly ? jsx('span', { className: 'ink-word-count', title: '由追踪数据自动生成，请通过对应工具更新', children: '只读' }) : null,
                    selected && !readonly ? jsx('button', {
                      type: 'button',
                      className: 'ink-autosave-toggle',
                      'data-on': autoSave ? 'true' : undefined,
                      'aria-pressed': autoSave,
                      title: autoSave ? '自动保存已开启（停止输入 2.5 秒后保存）' : '点击开启自动保存',
                      onClick: toggleAutoSave,
                      children: autoSave ? '自动保存' : '手动保存'
                    }) : null,
                    dirty && !conflict ? jsx('button', {
                      type: 'button',
                      className: 'ink-save',
                      'data-dirty': 'true',
                      title: '保存（Ctrl+S）',
                      disabled: busy || saving,
                      onClick: () => void commit('save'),
                      children: saving ? '保存中…' : '保存'
                    }) : null
                  ]
                }) : null,
                !compact || !drawer ? errorBox : null,
                notice ? jsx('div', { className: 'ink-notice', role: 'status', children: notice }) : null,
                project && conflict ? jsxs('div', {
                  className: 'ink-conflict', role: 'alert',
                  children: [
                    jsx('strong', { children: conflict.missing
                      ? '原文件已移走或删除，窗口中仍有副本。' : '磁盘版本已更改。你的草稿仍保留在编辑器里。' }),
                    conflict.missing ? null : jsxs('details', { children: [
                      jsx('summary', { children: '查看磁盘版本' }),
                      jsx('pre', { children: conflict.content || '（空文件）' })
                    ] }),
                    jsxs('div', { children: [
                      jsx('button', { type: 'button', disabled: saving, onClick: () => void saveCopy(), children: '另存草稿' }),
                      jsx('button', { type: 'button', disabled: saving, onClick: useDisk, children: conflict.missing ? '放弃副本' : '载入磁盘版' }),
                      jsx('button', { type: 'button', disabled: saving, onClick: () => void commit('overwrite'), children: conflict.missing ? '重新创建' : '用草稿覆盖' })
                    ] })
                  ]
                }) : null,
                panel ? jsxs('div', { className: 'ink-ctx', children: [
                  jsxs('div', { className: 'ink-ctx-head', children: [
                    jsx('strong', { children: PANEL_TITLES[panel.kind] || '面板' }),
                    jsx('button', {
                      type: 'button',
                      className: 'ink-ctx-close',
                      onClick: closePanel,
                      'aria-label': '关闭面板',
                      children: '×'
                    })
                  ] }),
                  panel.loading ? jsx('div', { className: 'ink-ctx-line', role: 'status', children: '正在加载…' }) : null,
                  panel.error ? jsx('div', { className: 'ink-ctx-line', children: '失败：' + panel.error }) : null,
                  !panel.loading && !panel.error && panel.kind === 'ctx'
                    ? jsxs('div', { children: [
                        jsxs('div', { className: 'ink-ctx-line', children: [
                          jsx('span', { children: '受保护 ' + panel.data.protected_tokens + ' / 合计 ' + panel.data.total_tokens + ' tokens' })
                        ] }),
                        ...(panel.data.items || []).map(item => jsxs('div', {
                          className: 'ink-ctx-line',
                          children: [
                            jsx('span', { children: item.path }),
                            jsx('small', { children: (item.protection === 'protected' ? '🔒 ' : '') + item.tokens + ' tok · ' + item.chars + ' 字' })
                          ]
                        }, item.path)),
                        (panel.data.constraints || []).length
                          ? jsxs('div', { className: 'ink-ctx-constraints', children: [
                              jsx('strong', { children: '硬约束（不能被压缩）' }),
                              ...panel.data.constraints.map((row, index) => jsxs('div', {
                                className: 'ink-ctx-line',
                                children: [jsx('span', { children: row.text }), jsx('small', { children: row.file })]
                              }, 'c' + index))
                            ] })
                          : null
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'hist'
                    ? jsxs('div', { children: [
                        (panel.data.versions || []).length === 0
                          ? jsx('div', { className: 'ink-ctx-line', children: '还没有历史版本（改一次正文就会自动归档）' })
                          : null,
                        ...(panel.data.versions || []).map(row => jsxs('div', {
                          className: 'ink-ctx-line',
                          children: [
                            jsx('span', { children: new Date(row.ts * 1000).toLocaleString('zh-CN') + ' · ' + row.chars + ' 字' }),
                            jsxs('span', { className: 'ink-ctx-actions', children: [
                              jsx('button', {
                                type: 'button',
                                disabled: panel.diffLoading === row.name,
                                onClick: () => void openDiff(row.name),
                                children: panel.diffLoading === row.name ? '…' : '差异'
                              }),
                              jsx('button', {
                                type: 'button',
                                disabled: saving || dirty || Boolean(conflict) || readonly,
                                title: dirty ? '请先保存当前草稿' : '恢复历史版本',
                                onClick: () => void restoreVersion(row.name),
                                children: '恢复'
                              })
                            ] })
                          ]
                        }, row.name)),
                        panel.diff
                          ? jsxs('div', { className: 'ink-diff', children: [
                              jsxs('div', { className: 'ink-ctx-line', children: [
                                jsx('span', { children: panel.diff.name }),
                                jsx('small', { children: '+' + panel.diff.added + ' / −' + panel.diff.removed })
                              ] }),
                              jsx('pre', { children: panel.diff.diff || '（没有差异）' }),
                              panel.diff.truncated ? jsx('small', { children: '仅展示前 400 行差异' }) : null
                            ] })
                          : null
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'review'
                    ? (() => {
                        const KIND = { continuity: '连续性', outline: '细纲', character: '人物', style: '文风', pacing: '节奏', other: '其他' }
                        const SEV = { high: '高', medium: '中', low: '低' }
                        const rows = (panel.data.review && panel.data.review.chapters) || []
                        const entry = analysisFor(rows, chapter, currentFile)
                        if (entry === null) {
                          return jsxs('div', { children: [
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-run',
                              onClick: () => void runTool('review'),
                              children: '审校当前章'
                            }),
                            jsx('div', { className: 'ink-ctx-line', children: chapter ? '第 ' + chapter + ' 章还没有审校记录' : '还没有审校记录' })
                          ] })
                        }
                        const obs = entry.observations || []
                        const counts = { high: 0, medium: 0, low: 0 }
                        obs.forEach(row => { counts[row.severity] = (counts[row.severity] || 0) + 1 })
                        const groups = Object.keys(KIND)
                          .map(key => ({ key, items: obs.filter(row => (Object.hasOwn(KIND, row.kind) ? row.kind : 'other') === key) }))
                          .filter(group => group.items.length)
                        const dev = entry.deviation || {}
                        const miss = dev.missing_beats || []
                        const add = dev.added_content || []
                        return jsxs('div', { className: 'ink-review', children: [
                          analysisNotice(entry),
                          jsxs('div', { className: 'ink-review-head', children: [
                            jsxs('div', { className: 'ink-review-title', children: [
                              jsx('b', { children: '第' + entry.chapter + '章' }),
                              jsx('span', { children: entry.title || '' })
                            ] }),
                            jsx('span', {
                              className: 'ink-dev',
                              'data-degree': dev.degree || 'none',
                              children: '偏离 ' + ({ none: '无', minor: '轻微', major: '明显' }[dev.degree] || '无')
                            }),
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-run',
                              onClick: () => void runTool('review'),
                              children: '重新审校'
                            })
                          ] }),
                          jsxs('div', { className: 'ink-review-counts', children: [
                            jsx('span', { children: obs.length + ' 条' }),
                            counts.high ? jsx('span', { 'data-sev': 'high', children: '高 ' + counts.high }) : null,
                            counts.medium ? jsx('span', { 'data-sev': 'medium', children: '中 ' + counts.medium }) : null,
                            counts.low ? jsx('span', { 'data-sev': 'low', children: '低 ' + counts.low }) : null
                          ] }),
                          ...groups.map(group => jsxs('div', { className: 'ink-review-group', children: [
                            jsxs('div', { className: 'ink-review-gname', children: [
                              jsx('span', { children: KIND[group.key] || group.key }),
                              jsx('small', { children: group.items.length })
                            ] }),
                            ...group.items.map((row, index) => jsxs('div', {
                              className: 'ink-obs',
                              'data-sev': row.severity,
                              children: [
                                jsx('span', { className: 'ink-obs-sev', children: SEV[row.severity] || row.severity }),
                                jsxs('div', { className: 'ink-obs-body', children: [
                                  jsx('p', { children: row.text }),
                                  row.evidence ? jsx('blockquote', { children: row.evidence }) : null
                                ] })
                              ]
                            }, group.key + index))
                          ] }, group.key)),
                          entry.overall
                            ? jsx('div', { className: 'ink-review-overall', children: entry.overall })
                            : null,
                          (miss.length || add.length)
                            ? jsxs('details', { className: 'ink-review-dev', children: [
                                jsx('summary', { children: '细纲偏差：漏写 ' + miss.length + ' · 多写 ' + add.length }),
                                ...miss.map((text, index) => jsx('div', {
                                  className: 'ink-dev-item',
                                  'data-kind': 'miss',
                                  children: text
                                }, 'm' + index)),
                                ...add.map((text, index) => jsx('div', {
                                  className: 'ink-dev-item',
                                  'data-kind': 'add',
                                  children: text
                                }, 'a' + index))
                              ] })
                            : null
                        ] })
                      })()
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'pacing'
                    ? (() => {
                        const rows = (panel.data.pacing && panel.data.pacing.chapters) || []
                        const entry = analysisFor(rows, chapter, currentFile)
                        return jsxs('div', { children: [
                          jsx('button', {
                            type: 'button',
                            className: 'ink-ctx-run',
                            onClick: () => void runTool('pacing'),
                            children: entry ? '重新给当前章打分' : '给当前章打分'
                          }),
                          analysisNotice(entry),
                          entry === null
                            ? jsx('div', { className: 'ink-ctx-line', children: chapter ? '第 ' + chapter + ' 章还没有节奏数据' : '还没有节奏数据' })
                            : jsxs('div', { children: [
                                jsxs('div', { className: 'ink-ctx-line', children: [
                                  jsx('span', { children: '第' + entry.chapter + '章 · ' + entry.pace + ' · ' + (entry.mood || '') }),
                                  jsx('small', { children: '张力 ' + entry.tension + ' / 情绪 ' + entry.emotion + ' / 信息 ' + entry.info_density + (entry.cliffhanger ? ' · 有钩子' : ' · 无钩子') })
                                ] }),
                                ...(panel.data.problems || []).map((row, index) => jsxs('div', {
                                  className: 'ink-ctx-line ink-obs',
                                  'data-sev': row.severity,
                                  children: [jsx('span', { children: '[' + row.kind + '] ' + row.text })]
                                }, 'p' + index))
                              ] })
                        ] })
                      })()
                    : null,
                  ['review', 'pacing', 'style', 'volume'].includes(panel.kind)
                    ? jsxs('div', { className: 'ink-aux', children: [
                        jsxs('div', { className: 'ink-aux-row', children: [
                          jsx('span', { children: '辅助模型' }),
                          jsxs('select', {
                            value: auxProvider,
                            onChange: event => pickAuxProvider(event.target.value),
                            children: [
                              jsx('option', { value: '', children: '默认（config.yaml）' }),
                              ...auxModels.map(item => jsx('option', {
                                value: item.id,
                                children: item.label
                              }, item.id))
                            ]
                          })
                        ] }),
                        auxProvider && auxModelChoices.length
                          ? jsxs('div', { className: 'ink-aux-row', children: [
                              jsx('span', { children: '模型' }),
                              jsxs('select', {
                                value: auxModelName || auxModelChoices[0],
                                onChange: event => pickAuditModel(auxProvider + '|' + event.target.value),
                                children: auxModelChoices.map(name => jsx('option', {
                                  value: name,
                                  children: name
                                }, name))
                              })
                            ] })
                          : null
                      ] })
                    : null,
                  panel.kind === 'tools'
                    ? jsxs('div', { children: [
                        jsxs('div', { className: 'ink-ctx-line', children: [jsx('span', { children: '点亮「主栏」的显示在工具栏，其余收进「更多」' })] }),
                        ...activeTools.map(item => {
                          const on = toolPins.includes(item.kind)
                          return jsxs('div', {
                            className: 'ink-ctx-line',
                            children: [
                              jsx('span', { children: item.label }),
                              jsx('button', {
                                type: 'button',
                                className: 'ink-ctx-run',
                                'data-on': on ? 'true' : undefined,
                                onClick: () => toggleTool(item.kind),
                                children: on ? '主栏' : '更多'
                              })
                            ]
                          }, item.kind)
                        })
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'usage'
                    ? jsxs('div', { children: [
                        jsxs('div', { className: 'ink-ctx-line', children: [
                          jsx('span', { children: '合计 ' + panel.data.calls + ' 次调用' }),
                          jsx('small', { children: '$' + Number(panel.data.cost || 0).toFixed(2) })
                        ] }),
                        jsxs('div', { className: 'ink-ctx-line', children: [
                          jsx('span', { children: '输入 ' + fmtNum(panel.data.input_tokens) + ' / 输出 ' + fmtNum(panel.data.output_tokens) }),
                          jsx('small', { children: '缓存读 ' + fmtNum(panel.data.cache_read_tokens) })
                        ] }),
                        ...(panel.data.models || []).map(row => jsxs('div', {
                          className: 'ink-ctx-line',
                          children: [
                            jsx('span', { children: row.model + ' · ' + row.calls + ' 次' }),
                            jsx('small', { children: fmtNum(row.input_tokens) + '→' + fmtNum(row.output_tokens) + ' · $' + Number(row.cost || 0).toFixed(2) })
                          ]
                        }, row.model + row.provider))
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'volume'
                    ? jsxs('div', { children: [
                        jsx('button', {
                          type: 'button',
                          className: 'ink-ctx-run',
                          onClick: () => void runTool('volume'),
                          children: '把接下来 10 章压成卷摘要'
                        }),
                        ((panel.data && panel.data.volumes) || []).length === 0
                          ? jsx('div', { className: 'ink-ctx-line', children: '还没有卷摘要（章节摘要攒够 10 章再压）' })
                          : (panel.data.volumes || []).map(row => jsxs('div', {
                              className: 'ink-ctx-line',
                              children: [
                                jsx('span', { children: '第' + row.from_chapter + '–' + row.to_chapter + '章' }),
                                jsx('small', { children: (row.summary || '').slice(0, 40) })
                              ]
                            }, 'v' + row.from_chapter))
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'ideas'
                    ? jsxs('div', { children: [
                        jsxs('div', { className: 'ink-idea-form', children: [
                          jsx('input', {
                            value: ideaDraft,
                            placeholder: '记一条灵感（场景/反转/对白…）',
                            onChange: event => setIdeaDraft(event.target.value),
                            onKeyDown: event => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void addIdea() }
                          }),
                          jsx('button', { type: 'button', disabled: ideaBusy || !ideaDraft.trim(), onClick: () => void addIdea(), children: '记一条' })
                        ] }),
                        ((panel.data && panel.data.ideas) || []).length === 0
                          ? jsx('div', { className: 'ink-ctx-line', children: '灵感库还是空的' })
                          : (panel.data.ideas || []).map(row => jsxs('div', {
                              className: 'ink-ctx-line',
                              children: [
                                jsx('span', { children: (row.status === 'used' ? '✔ ' : row.status === 'dropped' ? '× ' : '○ ') + row.text }),
                                jsxs('span', { className: 'ink-ctx-actions', children: [
                                  row.status === 'pending'
                                    ? jsx('button', { type: 'button', disabled: ideaBusy, onClick: () => void markIdea(row.id, 'use'), children: '已用' })
                                    : null,
                                  row.status === 'pending'
                                    ? jsx('button', { type: 'button', disabled: ideaBusy, onClick: () => void markIdea(row.id, 'drop'), children: '弃' })
                                    : null
                                ] })
                              ]
                            }, row.id))
                      ] })
                    : null,
                  panel.kind === 'boards' && !panel.loading && !panel.error
                    ? jsxs('div', { children: [
                        jsx('div', { className: 'ink-ctx-line', children: '只读摘要 · 在「白板」页改，写作时按它走' }),
                        (panel.data && panel.data.boards && panel.data.boards.length)
                          ? jsx('div', { children: ((panel.data && panel.data.boards) || []).map(board =>
                              jsxs('div', { className: 'ink-board', children: [
                                jsxs('div', { children: [
                                  jsx('strong', { children: board.name }),
                                  jsx('span', { children: '　' + (board.sections || 0) + ' 段 · ' + (board.notes || 0) + ' 条' + (board.match ? ' · 本书' : '') })
                                ] }),
                                ...((board.sections_detail || []).slice(0, 4).map(section =>
                                  jsx('div', { children: '· ' + section.title + '：' + ((section.notes || []).slice(0, 3).join('；') || '（空）') }, section.title)
                                )),
                                jsx('button', { type: 'button', className: 'ink-ctx-run', onClick: () => host.navigate('/whiteboard'), children: '打开白板' }, 'open')
                              ] }, board.id)
                            ) })
                          : jsx('div', { className: 'ink-ctx-line', children: '还没有白板。让我在建板时把书名写进板名，这里就会自动认出来。' })
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'style'
                    ? jsxs('div', { children: [
                        jsx('button', {
                          type: 'button',
                          className: 'ink-ctx-run',
                          onClick: () => void runTool('style'),
                          children: (panel.data && panel.data.fingerprint && panel.data.fingerprint.length) ? '重新提取文风' : '从已完稿章节提取文风'
                        }),
                        panel.data && panel.data.summary
                          ? jsxs('div', { className: 'ink-ctx-line', children: [jsx('span', { children: panel.data.summary })] })
                          : jsx('div', { className: 'ink-ctx-line', children: '还没有文风指纹' }),
                        ...((panel.data && panel.data.fingerprint) || []).map((point, index) => jsx('div', {
                          className: 'ink-ctx-line',
                          children: jsx('span', { children: '· ' + point })
                        }, 's' + index)),
                        ...Object.entries((panel.data && panel.data.character_voices) || {}).map(([name, voice]) => jsxs('div', {
                          className: 'ink-ctx-line',
                          children: [jsx('span', { children: name + '：' + voice })]
                        }, 'v' + name))
                      ] })
                    : null
                ] }) : null,
                project && findOpen && selected !== null && !showPreview ? jsx(FindReplaceBar, {
                  findQuery,
                  findReplace,
                  matchCount: editorMatches.length,
                  activeIndex: activeMatchIndex,
                  readonly: readonly || deleting,
                  onQueryChange: handleFindQueryChange,
                  onReplaceChange: setFindReplace,
                  onPrev: handleFindPrev,
                  onNext: handleFindNext,
                  onReplaceOne: handleReplaceOne,
                  onReplaceAll: handleReplaceAll,
                  onClose: closeFindBar
                }) : null,
                body,
                project && nav.index !== undefined ? jsxs('nav', {
                  className: 'ink-chapter-nav', 'aria-label': '章节切换',
                  children: [
                    jsx('button', { type: 'button', disabled: saving || busy || !nav.prev, onClick: () => void open(nav.prev), children: '← 上一章' }),
                    jsx('span', { children: (nav.index + 1) + ' / ' + nav.total }),
                    jsx('button', { type: 'button', disabled: saving || busy || !nav.next, onClick: () => void open(nav.next), children: '下一章 →' })
                  ]
                }) : null
              ]
            }),
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          hidden: compact || !showChat,
          style: { gridColumn: 4, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整对话栏宽度',
          onMouseDown: startDrag('chat')
        }),
        jsxs('section', {
          className: 'ink-chat',
          hidden: !showChat,
          style: { gridColumn: 5, gridRow: 2 },
          'aria-label': '对话',
          children: [
            compact && showChat ? errorBox : null,
            jsxs('header', {
              className: 'ink-chat-head',
              children: [
                jsx('strong', { children: '对话' }),
                jsx('span', { children: project ? (book || '未选择书目') : '素材库' }),
                jsx('div', { style: { flex: 1 } }),
                jsx('select', {
                  className: 'ink-model-picker',
                  style: { maxWidth: '104px' },
                  title: '写作台会话建在哪个智能体名下（换一个就换一条会话）',
                  value: sessionProfile,
                  onChange: event => pickSessionProfile(event.target.value),
                  children: profileOptions.map(row => jsx('option', {
                    value: row.name,
                    children: row.label
                  }, row.name))
                }),
                jsxs('div', {
                  className: 'ink-model-combo',
                  children: [
                    jsx('button', {
                      type: 'button',
                      className: 'ink-model-picker',
                      title: '切换这本书会话用的模型（/model，会话级）',
                      disabled: !sessionId || modelBusy || modelChoices.length === 0,
                      'aria-expanded': modelOpen,
                      onClick: () => { setModelQuery(''); setModelOpen(open => !open) },
                      children: (modelRoute ? modelRoute.model : '模型…') + (modelOpen ? ' ▴' : ' ▾')
                    }),
                    modelOpen
                      ? jsxs('div', {
                          className: 'ink-model-pop',
                          children: [
                            jsx('input', {
                              className: 'ink-model-search',
                              autoFocus: true,
                              value: modelQuery,
                              placeholder: '搜索模型 / 供应商…',
                              onChange: event => setModelQuery(event.target.value),
                              onKeyDown: event => { if (event.key === 'Escape') setModelOpen(false) }
                            }),
                            jsxs('div', {
                              className: 'ink-model-scope',
                              children: [
                                jsx('button', { type: 'button', 'data-on': modelScope === 'pinned' ? 'true' : undefined,
                                  onClick: () => setModelScope('pinned'), children: '★ 收藏 ' + modelPins.length }),
                                jsx('button', { type: 'button', 'data-on': modelScope === 'all' ? 'true' : undefined,
                                  onClick: () => setModelScope('all'), children: '全部 ' + modelChoices.length }),
                                jsx('span', { children: '点 ☆ 收藏' })
                              ]
                            }),
                            jsx('div', {
                              className: 'ink-model-list',
                              children: (() => {
                                const q = modelQuery.trim().toLowerCase()
                                const hits = modelChoices.filter(choice => {
                                  const key = choice.provider + '|' + choice.model
                                  if (modelScope === 'pinned' && !modelPins.includes(key)) return false
                                  return !q
                                    || choice.model.toLowerCase().includes(q)
                                    || choice.provider.toLowerCase().includes(q)
                                    || choice.providerName.toLowerCase().includes(q)
                                })
                                if (hits.length === 0) {
                                  return jsx('div', {
                                    className: 'ink-model-empty',
                                    children: modelScope === 'pinned'
                                      ? '还没有收藏的模型 —— 切到「全部」，点模型右边的 ☆'
                                      : '没有匹配的模型'
                                  })
                                }
                                return hits.slice(0, 400).map(choice => {
                                  const key = choice.provider + '|' + choice.model
                                  const pinned = modelPins.includes(key)
                                  return jsxs('div', {
                                    className: 'ink-model-row',
                                    'data-on': modelRoute && modelRoute.provider === choice.provider && modelRoute.model === choice.model ? 'true' : undefined,
                                    children: [
                                      jsxs('button', {
                                        type: 'button',
                                        className: 'ink-model-pick',
                                        title: choice.providerName + ' / ' + choice.model,
                                        onClick: () => { setModelOpen(false); void switchModel(choice.provider, choice.model) },
                                        children: [
                                          jsx('span', { children: choice.model }),
                                          jsx('small', { children: choice.providerName })
                                        ]
                                      }),
                                      jsx('button', {
                                        type: 'button',
                                        className: 'ink-model-star',
                                        'data-on': pinned ? 'true' : undefined,
                                        title: pinned ? '取消收藏' : '收藏（只在「收藏」里显示）',
                                        onClick: () => togglePin(choice.provider, choice.model),
                                        children: pinned ? '★' : '☆'
                                      })
                                    ]
                                  }, key)
                                })
                              })()
                            }),
                            jsx('div', {
                              className: 'ink-model-count',
                              children: modelScope === 'pinned'
                                ? `收藏 ${modelPins.length} 个 · 全部 ${modelChoices.length} 个`
                                : (modelQuery.trim()
                                  ? `匹配 ${modelChoices.filter(choice => (choice.model + ' ' + choice.provider + ' ' + choice.providerName).toLowerCase().includes(modelQuery.trim().toLowerCase())).length} 个`
                                  : `共 ${modelChoices.length} 个模型 · 已收藏 ${modelPins.length}`)
                            })
                          ]
                        })
                      : null
                  ]
                }),
                jsxs('div', {
                  className: 'ink-skill-combo',
                  children: [
                    jsx('button', {
                      type: 'button',
                      className: 'ink-skill-picker',
                      title: '让 Hermes 加载所选的 ink 写作技能',
                      'aria-expanded': skillOpen,
                      onClick: () => { setSkillQuery(''); setSkillOpen(open => !open) },
                      children: (skillOpen ? '技能 ▴' : '技能 ▾')
                    }),
                    skillOpen
                      ? jsxs('div', {
                          className: 'ink-model-pop ink-skill-pop',
                          children: [
                            jsx('input', {
                              className: 'ink-model-search',
                              autoFocus: true,
                              value: skillQuery,
                              placeholder: '搜索技能…',
                              onChange: event => setSkillQuery(event.target.value),
                              onKeyDown: event => { if (event.key === 'Escape') setSkillOpen(false) }
                            }),
                            jsx('div', {
                              className: 'ink-model-list',
                              children: (() => {
                                const q = skillQuery.trim().toLowerCase()
                                const hits = INK_SKILLS.filter(skill => !q
                                  || skill.name.toLowerCase().includes(q)
                                  || skill.label.toLowerCase().includes(q))
                                if (hits.length === 0) {
                                  return jsx('div', { className: 'ink-model-empty', children: '没有匹配的技能' })
                                }
                                return hits.map(skill => jsxs('button', {
                                  type: 'button',
                                  title: 'ink:' + skill.name,
                                  onClick: () => { setSkillOpen(false); pickSkill(skill.name) },
                                  children: [
                                    jsx('span', { children: skill.label }),
                                    jsx('small', { children: 'ink:' + skill.name })
                                  ]
                                }, skill.name))
                              })()
                            })
                          ]
                        })
                      : null
                  ]
                }),
                sessionError !== null ? jsx('span', { className: 'ink-chat-warn', children: sessionError }) : null
              ]
            }),
            jsx(ChatLog, { messages, sending, streamText, waited, chatRef }),
            jsxs('div', {
              className: 'ink-chat-form',
              children: [
                jsx('textarea', {
                  value: draft,
                  placeholder: '向 Hermes 提问（Ctrl+Enter 发送）',
                  onChange: event => editChat(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && !event.nativeEvent?.isComposing && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault()
                      void send()
                    }
                  }
                }),
                jsx('button', {
                  type: 'button',
                  disabled: sending || !draft.trim() || !sessionId,
                  onClick: () => void send(),
                  children: sending ? '…' : '发送'
                })
              ]
            })
          ]
        }),
      refBrowse
        ? jsx('div', {
            className: 'ink-ref-dialog',
            role: 'presentation',
            tabIndex: -1,
            ref: node => { if (node && node.dataset.ready !== '1') { node.dataset.ready = '1'; node.focus() } },
            onMouseDown: event => { if (event.target === event.currentTarget) setRefBrowse(null) },
            onKeyDown: event => {
              if (event.key === 'Escape') { event.preventDefault(); setRefBrowse(null) }
              if (event.key === 'Enter' && refPick) { event.preventDefault(); pickRefFile(refPick) }
            },
            children: jsxs('div', {
              className: 'ink-ref-window',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': '选择原文文件',
              children: [
                jsxs('div', {
                  className: 'ink-ref-title',
                  children: [
                    jsx('strong', { children: '选择原文文件' }),
                    jsx('button', {
                      type: 'button',
                      className: 'ink-ref-close',
                      title: '关闭',
                      'aria-label': '关闭',
                      onClick: () => setRefBrowse(null),
                      children: '×'
                    })
                  ]
                }),
                jsxs('div', {
                  className: 'ink-ref-dir',
                  children: [
                    jsx('button', {
                      type: 'button',
                      disabled: !refBrowse.parent || refBrowse.loading,
                      onClick: () => void openBrowse(refBrowse.parent || ''),
                      children: '↑ 上级'
                    }),
                    jsx('input', {
                      className: 'ink-ref-path',
                      key: refBrowse.path || 'path',
                      defaultValue: refBrowse.path || '',
                      title: '可以直接输入路径（例如 D:\\小说），回车跳转',
                      spellCheck: false,
                      onKeyDown: event => {
                        if (event.key !== 'Enter') return
                        event.preventDefault()
                        const value = event.target.value.trim()
                        if (value) void openBrowse(value)
                      }
                    }),
                    jsx('small', {
                      children: (refBrowse.dirs || []).length + ' 个文件夹 · '
                        + (refBrowse.files || []).length + ' 个文件'
                    })
                  ]
                }),
                jsxs('div', {
                  className: 'ink-ref-places',
                  children: [
                    jsx('span', { children: '位置' }),
                    jsx('select', {
                      value: '',
                      title: '跳到常用目录或别的盘',
                      onChange: event => {
                        const value = event.target.value
                        if (value) void openBrowse(value)
                      },
                      children: [jsx('option', { value: '', children: '选择盘符 / 常用位置' })].concat(
                        (refBrowse.places || []).map(place => jsx('option', {
                          value: place.path,
                          children: place.name
                        }, place.path))
                      )
                    })
                  ]
                }),
                jsx('div', {
                  className: 'ink-ref-list',
                  children: refBrowse.error
                    ? jsx('div', { className: 'ink-ref-browse-empty', children: refBrowse.error })
                    : (((refBrowse.dirs || []).length + (refBrowse.files || []).length) === 0
                      ? jsx('div', { className: 'ink-ref-browse-empty', children: '这个目录里没有 txt / md' })
                    : (refBrowse.dirs || [])
                      .map(item => jsxs('button', {
                        type: 'button',
                        title: item.path,
                        onClick: () => void openBrowse(item.path),
                        children: [jsx('span', { children: '📁 ' + item.name })]
                      }, item.path))
                      .concat((refBrowse.files || []).map(item => jsxs('button', {
                        type: 'button',
                        title: item.path,
                        'data-on': refPick && refPick.path === item.path ? 'true' : undefined,
                        onClick: () => setRefPick(item),
                        onDoubleClick: () => pickRefFile(item),
                        children: [
                          jsx('span', { children: '📄 ' + item.name }),
                          jsx('small', { children: humanSize(item.size) })
                        ]
                      }, item.path))))
                }),
                jsxs('div', {
                  className: 'ink-ref-foot',
                  children: [
                    jsx('span', {
                      children: refPick
                        ? '📄 ' + refPick.name
                        : '单击文件选中，双击直接打开'
                    }),
                    jsxs('div', {
                      children: [
                        jsx('button', { type: 'button', onClick: () => setRefBrowse(null), children: '取消' }),
                        jsx('button', {
                          type: 'button',
                          className: 'ink-ref-open',
                          disabled: !refPick,
                          onClick: () => pickRefFile(refPick),
                          children: '打开'
                        })
                      ]
                    })
                  ]
                })
              ]
            })
          })
        : null
      ]
    })
}

export default {
  id: PANE_ID,
  name: 'Ink',
  register(ctx) {
    ctx.registerMany([
      // One surface: the page the sidebar row opens. Its grid is the upstream
      // three columns — file tree | editor | conversation — so the workbench
      // keeps the original layout instead of being split across a pane and a
      // page (which rendered two copies).
      { area: ROUTES_AREA, id: 'page', data: { path: ROUTE }, title: '写作台', render: () => jsx(Workbench, {}) },
      { area: SIDEBAR_NAV_AREA, id: 'nav', data: { codicon: 'book', label: '写作台', path: ROUTE } },
      {
        area: PALETTE_AREA,
        id: 'open',
        data: {
          id: 'ink.open',
          keywords: ['oh story', '写作', '小说', 'workbench', 'novel'],
          label: '打开写作台',
          run: () => host.navigate(ROUTE)
        }
      }
    ])
  }
}
