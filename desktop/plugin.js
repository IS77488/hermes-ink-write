/**
 * INK — the upstream workbench (zenstory-ai/ink-dsh) as a Hermes
 * Desktop plugin.
 *
 * This file is a PORT, not a redesign: the DOM below keeps the upstream class
 * names (`ink-split-surface`, `ink-tree`, `ink-editor`, …) and
 * the upstream stylesheet ships unmodified as desktop/workbench.css, with one
 * bridge block mapping DSH design tokens (--dsw-alias-*, --os-*) onto Hermes
 * theme values. Layout, labels and interactions follow the original; the one
 * structural difference is the host: DSH turns the conversation scroll
 * container into a 3-column grid (tree | editor | chat), while here the
 * workbench is a pane and the native chat is the pane beside it.
 *
 * Runtime limits: no JSX (jsx()/jsxs()), only the plugin SDK, react and the jsx
 * runtime resolve.
 */

import { PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, host } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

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
const CSS = "/* ── Hermes bridge ────────────────────────────────────────────────────────\n   The upstream stylesheet speaks DSH design tokens (--dsw-alias-*, --os-*).\n   Hermes themes do not define them, so map them once on our host element.\n   Everything below this block is the upstream plugin.css, unmodified. */\n.ink-host{\n  --os-accent: var(--ui-accent, #6ff0c4);\n  --os-accent-soft: color-mix(in srgb, var(--os-accent) 18%, transparent);\n  --os-border: var(--ui-border, color-mix(in srgb, var(--foreground, #ecebf5) 18%, transparent));\n  --os-muted: var(--ui-muted-foreground, color-mix(in srgb, var(--foreground, #ecebf5) 62%, transparent));\n  --os-mono: ui-monospace, SFMono-Regular, Menlo, monospace;\n  --dsw-alias-bg-base: var(--background, #0b0d12);\n  --dsw-alias-bg-layer-1: color-mix(in srgb, var(--foreground, #ecebf5) 4%, transparent);\n  --dsw-alias-border-l1: color-mix(in srgb, var(--foreground, #ecebf5) 12%, transparent);\n  --dsw-alias-border-l2: var(--os-border);\n  --dsw-alias-button-ghost-active-fill: color-mix(in srgb, var(--foreground, #ecebf5) 12%, transparent);\n  --dsw-alias-interactive-bg-hover: color-mix(in srgb, var(--foreground, #ecebf5) 7%, transparent);\n  --dsw-alias-label-primary: var(--ui-foreground, var(--foreground, #ecebf5));\n  --dsw-alias-label-secondary: var(--os-muted);\n  --dsw-alias-markdown-code-block: color-mix(in srgb, #000 38%, transparent);\n  --dsw-alias-markdown-inline-code: color-mix(in srgb, var(--foreground, #ecebf5) 10%, transparent);\n  --dsw-alias-state-business-primary: var(--os-accent);\n  --dsw-alias-state-error-primary: #f87171;\n  --dsw-alias-state-success-primary: #4ade80;\n  --dsw-alias-state-warn-label: #fbbf24;\n  --dsw-alias-static-white: #ffffff;\n  --dsw-font-family: var(--ui-font-family, inherit);\n  --dsw-specific-sidebar-fill: color-mix(in srgb, #000 22%, transparent);\n  --dsw-specific-tip: color-mix(in srgb, var(--foreground, #ecebf5) 5%, transparent);\n\n  /* The upstream surface is `display:contents` and lets the HOST's conversation\n     scroll container become the grid (tree | editor | native chat). A pane here\n     only owns the first two columns — the native chat sits in the pane next to\n     it — so this host is that grid, with the upstream column widths. */\n  display: grid;\n  /* Columns are user-resizable: the two seams are real grid tracks, so a\n     drag rewrites --os-tree-w / --os-chat-w and the editor takes the rest. */\n  grid-template-columns: var(--os-tree-w, 210px) 7px minmax(0, 1fr) 7px var(--os-chat-w, 380px);\n  grid-template-rows: 40px minmax(0, 1fr);\n  box-sizing: border-box;\n  min-height: 0;\n  height: 100%;\n  overflow: hidden;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n  font-family: var(--dsw-font-family);\n}\n.ink-host > .ink-split-surface{ display: contents; }\n/* Upstream hides the tree below 720px and swaps in a compact bar; in a pane the\n   tree stays available (the user picked this width) — keep its toggle working. */\n.ink-host[data-story-files=\"closed\"] > .ink-split-surface > .ink-tree{ display: none; }\n.ink-host[data-story-files=\"closed\"]{ grid-template-columns: minmax(0, 1fr) 7px var(--os-chat-w, 380px); }\n.ink-host[data-story-files=\"closed\"] > .ink-split-surface > .ink-resizer:first-of-type{ display: none; }\n/* The seam tracks draw the rules now, so the columns drop their own borders. */\n.ink-host > .ink-split-surface > .ink-tree{ border-right: 0; }\n\n/* The seam: a 1px rule centred in a 7px grab zone. */\n.ink-resizer{ position: relative; cursor: col-resize; background: transparent; }\n.ink-resizer::after{\n  content: \"\"; position: absolute; inset: 0 auto 0 3px; width: 1px;\n  background: var(--os-border); transition: background .12s, width .12s, left .12s;\n}\n.ink-resizer:hover::after, .ink-resizer[data-dragging=\"true\"]::after{\n  left: 2px; width: 3px; background: var(--os-accent);\n}\n\n.ink-bridge-marker { display: none; }\n.ink-welcome {\n  box-sizing: border-box;\n  order: -1;\n  flex-shrink: 0;\n  width: min(640px, calc(100% - 32px));\n  max-height: 45%;\n  overflow-y: auto;\n  margin: 16px auto 0;\n  padding: 20px 24px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 12px;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n  font: 14px/1.7 var(--dsw-font-family);\n  overflow-wrap: anywhere;\n}\n.ink-welcome h2 { margin: 0; font-size: 20px; }\n.ink-welcome p { margin: 8px 0 0; }\n.ink-welcome ol { margin: 12px 0; padding-left: 24px; }\n.ink-welcome code,\n.ink-plugin-config code {\n  padding: 1px 5px;\n  border-radius: 4px;\n  background: var(--dsw-alias-markdown-inline-code);\n  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;\n}\n.ink-welcome-header {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px 12px;\n  margin-bottom: 8px;\n}\n.ink-welcome-dismiss {\n  min-height: 28px;\n  flex: none;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 999px;\n  color: var(--dsw-alias-label-secondary);\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 11px;\n  cursor: pointer;\n  font: 12px/1.4 var(--dsw-font-family);\n}\n.ink-welcome-dismiss:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-welcome-dismiss:focus-visible,\n.ink-plugin-switch:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.ink-welcome-dismiss:disabled,\n.ink-plugin-switch:disabled { opacity: .5; cursor: default; }\n.ink-welcome-note { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.ink-welcome-starters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 12px 0; }\n.ink-welcome-starter {\n  display: flex;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 3px;\n  min-width: 0;\n  padding: 10px 12px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 9px;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-layer-1);\n  text-align: left;\n  cursor: pointer;\n  font: 13px/1.45 var(--dsw-font-family);\n  transition: border-color .15s ease, background-color .15s ease;\n}\n.ink-welcome-starter:hover { border-color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-welcome-starter:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.ink-welcome-starter strong { font-size: 13.5px; font-weight: 600; }\n.ink-welcome-starter span { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }\n.ink-welcome-starter code { margin-top: 2px; font-size: 11px; color: var(--dsw-alias-state-business-primary); }\n.ink-welcome-details { margin-top: 8px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }\n.ink-welcome-details summary { cursor: pointer; font-weight: 500; color: var(--dsw-alias-label-primary); }\n.ink-welcome-details ol { margin: 8px 0 4px; padding-left: 20px; }\n@media (max-width: 460px) {\n  .ink-welcome-starters { grid-template-columns: minmax(0, 1fr); }\n}\n.ink-plugin-config {\n  box-sizing: border-box;\n  display: grid;\n  gap: 8px;\n  padding: 14px 16px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 10px;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-layer-1);\n  font: 13px/1.55 var(--dsw-font-family);\n}\n.ink-plugin-config-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 14px;\n}\n.ink-plugin-config-copy { display: grid; min-width: 0; gap: 3px; }\n.ink-plugin-config-copy strong { font-size: 13px; font-weight: 600; }\n.ink-plugin-config-copy span { color: var(--dsw-alias-label-secondary); font-size: 12px; }\n.ink-plugin-switch {\n  position: relative;\n  width: 38px;\n  height: 22px;\n  flex: none;\n  padding: 2px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 999px;\n  background: var(--dsw-alias-bg-base);\n  cursor: pointer;\n  transition: background-color .15s ease, border-color .15s ease;\n}\n.ink-plugin-switch[aria-checked=\"true\"] {\n  border-color: var(--dsw-alias-state-business-primary);\n  background: var(--dsw-alias-state-business-primary);\n}\n.ink-plugin-switch > i {\n  display: block;\n  width: 16px;\n  height: 16px;\n  border-radius: 50%;\n  background: var(--dsw-alias-label-secondary);\n  transition: transform .15s ease, background-color .15s ease;\n}\n.ink-plugin-switch[aria-checked=\"true\"] > i { transform: translateX(16px); background: #fff; }\n.ink-plugin-config-error { margin: 0; color: var(--dsw-alias-state-error-primary); font-size: 12px; }\n.ink-split-surface { display: contents; font-family: var(--dsw-font-family); }\n\n/* Collapsed, the plugin owns nothing but this control: DSH renders the\n   conversation exactly as it does without the plugin installed. The launcher is\n   fixed to the conversation column's own corner, which the bridge publishes,\n   because the surrounding shell is not ours to place things in. */\n.ink-launcher {\n  box-sizing: border-box;\n  display: flex;\n  position: fixed;\n  z-index: 9;\n  top: calc(var(--ink-seam-top, 0px) + 10px);\n  right: calc(var(--ink-seam-right, 0px) + 14px);\n  min-height: 28px;\n  align-items: center;\n  gap: 6px;\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 999px;\n  color: var(--dsw-alias-label-secondary);\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 11px;\n  cursor: pointer;\n  font-family: var(--dsw-font-family);\n  font-size: 12px;\n  line-height: 20px;\n}\n.ink-launcher b { font-weight: 500; }\n.ink-launcher:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-launcher:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n\n/* DSH documents every [data-slot] wrapper as a stable addressable styling\n   seam. The official Session body and composer stay mounted; this only turns\n   their scroll host into a three-column writing surface. */\n[data-conversation-scroll]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  --os-border: var(--dsw-alias-border-l2);\n  --os-muted: var(--dsw-alias-label-secondary);\n  display: grid;\n  grid-template-columns: clamp(184px, 16%, 200px) minmax(240px, 1fr) clamp(408px, 40%, 520px);\n  grid-template-rows: minmax(0, 1fr);\n  min-height: 0;\n  overflow-x: hidden;\n  overflow-y: auto;\n  position: relative;\n  scrollbar-gutter: stable;\n  scroll-padding-bottom: calc(max(var(--dsh-composer-height, 152px), var(--ink-composer-height, 0px)) + 16px);\n}\n\n/* Keep the final Chat flow above the overlapping official Composer. */\n[data-conversation-scroll]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface) {\n  grid-column: 3;\n  grid-row: 1;\n  min-width: 0;\n  min-height: 100%;\n  border-left: 1px solid var(--os-border);\n}\n\n/* DSH 0.1.7 nests a data-chat-flow inside every step-process group; only the top-level flow needs room. */\n[data-conversation-scroll]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  [data-chat-flow]:not([data-step-process-content]) {\n  padding-bottom: calc(max(var(--dsh-composer-height, 152px), var(--ink-composer-height, 0px)) + 16px);\n}\n\n[data-conversation-scroll]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-composer-seat] {\n  grid-column: 3;\n  grid-row: 1;\n  align-self: start;\n  min-width: 0;\n  width: 100%;\n  position: sticky;\n  top: calc(var(--ink-scroll-height, 720px) - max(var(--dsh-composer-height, 152px), var(--ink-composer-height, 0px)));\n  bottom: auto;\n}\n\n/* Game mode keeps the official Conversation on the right but merges the two\n   creator columns into one playable Studio. */\n[data-conversation-scroll][data-ink-workbench=\"game\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  --game-stage: #0d100e;\n  --game-stage-raised: #161a17;\n  --game-accent: var(--dsw-alias-state-business-primary);\n  --game-warning: #f4bd55;\n  --game-danger: #f06b63;\n  grid-template-columns: minmax(0, 1fr) clamp(400px, 34%, 520px);\n  overflow: hidden;\n}\n\n[data-conversation-scroll][data-ink-workbench=\"game\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"game\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-composer-seat] { grid-column: 2; }\n\n/* DSH 0.1.2 lays two 40px column-resize strips (z-index 8) over the whole\n   conversation area. The workbench replaces that column geometry, so the strip\n   no longer marks a real column seam here — it just swallows clicks on the\n   right edge of the file tree. The creator panes take the clicks back. */\n.ink-tree,\n.ink-editor {\n  box-sizing: border-box;\n  grid-row: 1;\n  position: sticky;\n  z-index: 9;\n  top: 0;\n  align-self: start;\n  min-width: 0;\n  min-height: 0;\n  height: 100%;\n  color: inherit;\n  background: var(--dsw-alias-bg-base);\n}\n\n.oh-game-studio {\n  box-sizing: border-box;\n  display: flex;\n  grid-column: 1;\n  grid-row: 1;\n  position: sticky;\n  z-index: 9;\n  top: 0;\n  min-width: 0;\n  min-height: 0;\n  height: 100%;\n  align-self: start;\n  overflow: hidden;\n  flex-direction: column;\n  border-right: 1px solid var(--os-border);\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n}\n.oh-game-studio[hidden] { display: none; }\n\n.oh-game-toolbar {\n  box-sizing: border-box;\n  display: grid;\n  min-height: 56px;\n  flex: none;\n  grid-template-columns: auto minmax(160px, 1fr) auto;\n  align-items: center;\n  gap: 9px;\n  padding: 8px 12px;\n  border-bottom: 1px solid var(--os-border);\n  background: var(--dsw-alias-bg-base);\n}\n\n.oh-game-mode-tabs {\n  display: flex;\n  margin-right: 2px;\n  padding-right: 9px;\n  border-right: 1px solid var(--os-border);\n}\n.oh-game-mode-tabs button {\n  min-width: 42px;\n  min-height: 36px;\n  border: 0;\n  border-radius: 5px;\n  color: var(--os-muted);\n  background: transparent;\n  padding: 4px 7px;\n  cursor: pointer;\n  white-space: nowrap;\n  font: 11px/1 var(--dsw-font-family);\n}\n.oh-game-mode-tabs button:hover { color: var(--dsw-alias-label-primary); }\n.oh-game-mode-tabs button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-button-ghost-active-fill); font-weight: 500; }\n\n.oh-game-project { display: flex; min-width: 0; align-items: center; gap: 7px; color: var(--os-muted); font-size: 11px; }\n.oh-game-project > span { flex: none; }\n.oh-game-project select {\n  min-width: 0;\n  max-width: 360px;\n  min-height: 36px;\n  flex: 1;\n  overflow: hidden;\n  border: 1px solid var(--os-border);\n  border-radius: 8px;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n  padding: 6px 28px 6px 9px;\n  text-overflow: ellipsis;\n  font: inherit;\n  font-weight: 500;\n}\n.oh-game-project select:focus-visible,\n.oh-game-mode-tabs button:focus-visible,\n.oh-game-tabs button:focus-visible,\n.oh-game-preview-status button:focus-visible,\n.oh-game-mobile-switcher button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }\n\n.oh-game-tabs,\n.oh-game-mobile-switcher {\n  display: flex;\n  padding: 2px;\n  border: 1px solid var(--os-border);\n  border-radius: 9px;\n  background: var(--dsw-alias-bg-base);\n}\n.oh-game-tabs button,\n.oh-game-mobile-switcher button {\n  min-width: 56px;\n  min-height: 36px;\n  border: 0;\n  border-radius: 6px;\n  color: var(--os-muted);\n  background: transparent;\n  cursor: pointer;\n  font: 12px/1 var(--dsw-font-family);\n}\n.oh-game-tabs button:hover,\n.oh-game-mobile-switcher button:hover { color: var(--dsw-alias-label-primary); }\n.oh-game-tabs button[aria-selected=\"true\"],\n.oh-game-mobile-switcher button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-button-ghost-active-fill); box-shadow: 0 1px 2px rgb(0 0 0 / 7%); font-weight: 600; }\n.oh-game-panels,\n.oh-game-panel {\n  display: flex;\n  min-width: 0;\n  min-height: 0;\n  flex: 1;\n  overflow: hidden;\n  flex-direction: column;\n}\n.oh-game-panel[hidden] { display: none; }\n\n.oh-game-preview-shell {\n  display: grid;\n  min-width: 0;\n  min-height: 0;\n  flex: 1;\n  grid-template-rows: 40px minmax(0, 1fr);\n  position: relative;\n  overflow: hidden;\n  border-top: 2px solid var(--game-accent);\n  background-color: var(--game-stage);\n}\n.oh-game-preview-shell[data-state=\"building\"] { border-top-color: var(--game-warning); animation: oh-game-build-line 1.4s linear infinite; }\n.oh-game-preview-shell[data-state=\"error\"] { border-top-color: var(--game-danger); }\n.oh-game-preview-status {\n  display: flex;\n  min-width: 0;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n  padding: 0 10px 0 12px;\n  color: rgb(244 248 240 / 76%);\n  background: var(--game-stage-raised);\n  font-size: 11px;\n}\n.oh-game-runtime-state { display: inline-flex; overflow: hidden; min-width: 0; align-items: center; gap: 7px; text-overflow: ellipsis; white-space: nowrap; }\n.oh-game-runtime-state > i { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--dsw-alias-state-success-primary, #45b96f); }\n.oh-game-preview-shell[data-state=\"loading\"] .oh-game-runtime-state > i { background: rgb(255 255 255 / 42%); box-shadow: none; }\n.oh-game-preview-shell[data-state=\"building\"] .oh-game-runtime-state > i { background: var(--game-warning); }\n.oh-game-preview-shell[data-state=\"error\"] .oh-game-runtime-state > i { background: var(--game-danger); }\n.oh-game-preview-status > div { display: flex; flex: none; gap: 6px; }\n.oh-game-preview-status button {\n  min-height: 36px;\n  border: 1px solid rgb(255 255 255 / 14%);\n  border-radius: 6px;\n  color: rgb(255 255 255 / 84%);\n  background: rgb(255 255 255 / 5%);\n  padding: 3px 8px;\n  cursor: pointer;\n  font: inherit;\n}\n.oh-game-preview-status button:hover { background: rgb(255 255 255 / 11%); }\n.oh-game-reload { display: inline-flex; align-items: center; gap: 5px; }\n.oh-game-reload b { font: inherit; font-weight: 500; }\n.oh-game-iframe-stage { position: relative; display: grid; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: var(--game-stage); }\n.oh-game-preview-shell iframe { width: 100%; height: 100%; min-width: 0; min-height: 0; border: 0; background: var(--game-stage); }\n.oh-game-runtime-error { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-bottom: 1px solid color-mix(in srgb, var(--game-danger) 35%, var(--os-border)); color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--game-danger) 10%, var(--dsw-alias-bg-base)); font-size: 11px; }\n.oh-game-runtime-error-copy { display: flex; min-width: 0; flex-direction: column; gap: 2px; }\n.oh-game-runtime-error-copy strong { color: var(--dsw-alias-state-error-primary, var(--game-danger)); font-weight: 600; }\n.oh-game-runtime-error-copy span { display: -webkit-box; overflow: hidden; color: var(--dsw-alias-label-secondary); -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal; }\n.oh-game-runtime-error-list { margin: 6px 0 0; padding-left: 18px; max-height: 120px; overflow: auto; color: var(--dsw-alias-label-secondary); font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }\n.oh-game-runtime-error-list li { margin: 2px 0; overflow-wrap: anywhere; }\n.oh-game-workspace-error { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-bottom: 1px solid color-mix(in srgb, var(--game-danger) 35%, var(--os-border)); color: var(--dsw-alias-state-error-primary, var(--game-danger)); background: color-mix(in srgb, var(--game-danger) 10%, var(--dsw-alias-bg-base)); font-size: 12px; }\n.oh-game-workspace-error button { flex: none; min-height: 26px; border: 1px solid var(--os-border); border-radius: 5px; padding: 2px 9px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); cursor: pointer; font: inherit; }\n.oh-game-runtime-error-actions { display: flex; flex: none; align-items: center; gap: 6px; }\n.oh-game-runtime-error-actions button { min-height: 26px; border: 1px solid var(--os-border); border-radius: 5px; padding: 2px 8px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); cursor: pointer; font: inherit; }\n.oh-game-error-overlay { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, transparent); text-align: center; }\n.oh-game-error-overlay p { margin: 0; max-width: 420px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }\n.oh-game-error-overlay > div { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }\n.oh-game-error-overlay button { min-height: 30px; border: 1px solid var(--os-border); border-radius: 6px; padding: 4px 10px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); cursor: pointer; font: 12px/1.4 var(--dsw-font-family); }\n.oh-game-focus-hint { flex: none; margin-left: auto; color: rgb(255 255 255 / 52%); font-size: 10px; white-space: nowrap; }\n.oh-game-focus-hint[data-focused] { color: var(--game-accent); }\n.oh-game-studio[data-oh-game-narrow] .oh-game-focus-hint { display: none; }\n\n.oh-game-preview-empty,\n.oh-game-design-empty {\n  display: grid;\n  max-width: 560px;\n  margin: auto;\n  padding: 36px;\n  place-items: center;\n  gap: 8px;\n  color: var(--os-muted);\n  text-align: center;\n  line-height: 1.65;\n}\n.oh-game-preview-empty { width: 100%; max-width: none; min-height: 0; flex: 1; box-sizing: border-box; align-content: center; color: rgb(244 248 240 / 70%); background: var(--game-stage); }\n.oh-game-preview-empty > span { color: var(--game-accent); font-size: 30px; }\n.oh-game-preview-empty strong,\n.oh-game-design-empty strong { color: inherit; font-size: 15px; }\n.oh-game-preview-empty p,\n.oh-game-design-empty p { margin: 0; }\n.oh-game-preview-empty code,\n.oh-game-design-empty code { font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }\n.oh-game-prompt-example { display: grid; max-width: 560px; gap: 4px; margin-top: 8px; padding: 10px 12px; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); text-align: left; }\n.oh-game-prompt-example span { color: var(--game-accent); font-size: 10px; font-weight: 600; }\n.oh-game-prompt-example q { color: var(--dsw-alias-label-secondary); quotes: none; font-size: 11px; }\n\n.oh-game-source { box-sizing: border-box; min-height: 0; flex: 1; overflow: auto; margin: 0; padding: 18px 22px 48px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-markdown-code-block); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.65 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }\n\n.oh-game-mobile-switcher { display: none; }\n\n@keyframes oh-game-build-line { 50% { border-top-color: var(--game-accent); } }\n\n.ink-tree {\n  grid-column: 1;\n  overflow: auto;\n  padding: 14px 10px 24px;\n  border-right: 1px solid var(--os-border);\n  background: var(--dsw-specific-sidebar-fill);\n}\n\n.ink-editor {\n  display: flex;\n  grid-column: 2;\n  overflow: hidden;\n  flex-direction: column;\n}\n\n.ink-brand,\n.ink-editor header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n\n.ink-brand { min-height: 28px; gap: 4px; padding: 0 2px 8px 4px; font-size: 13px; font-weight: 500; white-space: nowrap; }\n.ink-brand-cluster { display: flex; min-width: 0; align-items: center; gap: 5px; }\n.ink-brand-cluster strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: inherit; }\n.ink-kind { flex: none; padding: 1px 6px; border-radius: 5px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-button-ghost-active-fill); font-size: 11px; line-height: 16px; font-weight: 500; }\n\n.ink-brand button,\n.ink-save {\n  border: 1px solid var(--dsw-alias-border-l2);\n  border-radius: 999px;\n  color: var(--dsw-alias-label-secondary);\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 9px;\n  cursor: pointer;\n  font: inherit;\n}\n\n.ink-brand button { display: grid; width: 28px; height: 28px; place-items: center; border: 0; padding: 0; background: transparent; font-size: 16px; }\n.ink-brand button:hover,\n.ink-save:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-brand button:focus-visible,\n.ink-save:focus-visible,\n.ink-mode-tabs button:focus-visible,\n.ink-editor-tabs button:focus-visible,\n.ink-project-nav button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: -2px; }\n.ink-save:disabled { opacity: .48; cursor: default; }\n.ink-save[data-dirty] { border-color: var(--dsw-alias-state-business-primary); color: #fff; background: var(--dsw-alias-state-business-primary); }\n.ink-save[data-dirty]:hover:not(:disabled) { color: #fff; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 88%, #000); }\n\n.ink-brand-actions { display: flex; flex: none; align-items: center; gap: 2px; }\n\n.oh-workbench-cluster { display: flex; min-width: 0; align-items: center; gap: 6px; }\n.oh-workbench-collapse {\n  display: grid;\n  width: 28px;\n  height: 28px;\n  flex: none;\n  place-items: center;\n  border: 0;\n  border-radius: 5px;\n  color: var(--os-muted);\n  background: transparent;\n  padding: 0;\n  cursor: pointer;\n  font: inherit;\n  font-size: 16px;\n}\n.oh-workbench-collapse:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.oh-workbench-collapse:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: -2px; }\n\n.ink-workbench-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 0 4px 8px; }\n.ink-workbench-nav .ink-mode-tabs { flex: 1 0 100%; min-width: 0; margin: 0; box-sizing: border-box; }\n.ink-workbench-nav .oh-workbench-settings-toggle { margin-left: auto; }\n.oh-workbench-settings-toggle { flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 5px; color: var(--os-muted); background: transparent; cursor: pointer; font: 16px var(--dsw-font-family); }\n.oh-workbench-settings-toggle:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.oh-workbench-settings-toggle:focus-visible,\n.oh-workbench-settings button:focus-visible,\n.oh-workbench-settings input:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.oh-workbench-settings { box-sizing: border-box; width: min(440px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); overflow: auto; padding: 0; border: 1px solid var(--os-border); border-radius: 10px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: 13px/1.6 var(--dsw-font-family); }\n.oh-workbench-settings::backdrop { background: rgb(0 0 0 / 30%); }\n.oh-workbench-settings-body { padding: 20px; }\n.oh-workbench-settings-body > header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }\n.oh-workbench-settings h2 { margin: 0; font-size: 16px; }\n.oh-workbench-settings h3 { margin: 20px 0 8px; font-size: 13px; }\n.oh-workbench-settings p { margin: 8px 0; color: var(--os-muted); }\n.oh-workbench-settings fieldset { min-width: 0; margin: 16px 0 0; padding: 0; border: 0; }\n.oh-workbench-settings legend { font-weight: 500; }\n.oh-workbench-settings-options { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 12px 0; }\n.oh-workbench-settings-options label { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid var(--os-border); border-radius: 6px; cursor: pointer; }\n.oh-workbench-settings input { accent-color: var(--dsw-alias-state-business-primary); }\n.oh-workbench-settings button { padding: 4px 10px; border: 1px solid var(--os-border); border-radius: 5px; color: inherit; background: var(--dsw-alias-bg-layer-1); cursor: pointer; font: inherit; }\n.oh-workbench-settings-body > header > button { border: 0; background: transparent; font-size: 18px; }\n\n.ink-mode-tabs { display: flex; margin: 0 4px 8px; padding: 2px; border: 1px solid var(--os-border); border-radius: 7px; background: var(--dsw-alias-bg-layer-1); }\n\n.ink-mode-tabs button,\n.ink-editor-tabs button {\n  position: relative;\n  min-height: 24px;\n  flex: 1;\n  border: 0;\n  color: var(--os-muted);\n  background: transparent;\n  border-radius: 5px;\n  cursor: pointer;\n  font: inherit;\n  font-size: 11px;\n}\n\n.ink-mode-tabs button:hover,\n.ink-editor-tabs button:hover { color: var(--dsw-alias-label-primary); }\n.ink-mode-tabs button[aria-selected=\"true\"],\n.ink-editor-tabs button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px rgb(0 0 0 / 8%); font-weight: 500; }\n\n.ink-file-group,\n.ink-file-folder { margin: 0; }\n.ink-file-group > summary,\n.ink-file-folder > summary {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  min-height: 26px;\n  padding: 0 7px;\n  border-radius: 6px;\n  color: var(--os-muted);\n  cursor: pointer;\n  list-style: none;\n  font-size: 11px;\n  font-weight: 600;\n}\n.ink-file-folder > summary { padding-left: min(calc(7px + var(--ink-indent, 0px)), 49px); }\n.ink-file-group > summary { margin-top: 3px; }\n.ink-file-group > summary::-webkit-details-marker,\n.ink-file-folder > summary::-webkit-details-marker { display: none; }\n.ink-file-group > summary::before,\n.ink-file-folder > summary::before { width: 8px; content: \"›\"; transform: rotate(0); transition: transform .12s ease; }\n.ink-file-group[open] > summary::before,\n.ink-file-folder[open] > summary::before { transform: rotate(90deg); }\n.ink-file-group > summary:hover,\n.ink-file-folder > summary:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-file-group > summary span,\n.ink-file-folder > summary span { margin-left: auto; color: var(--dsw-alias-label-secondary); font-weight: 400; }\n\n.ink-project-nav button {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 6px;\n  width: 100%;\n  overflow: hidden;\n  padding: 6px 8px 6px min(calc(14px + var(--ink-indent, 0px)), 56px);\n  border: 0;\n  border-radius: 6px;\n  color: inherit;\n  background: transparent;\n  text-align: left;\n  cursor: pointer;\n  font: inherit;\n  font-size: 12px;\n}\n.ink-project-nav button > span { overflow: hidden; min-width: 0; flex: 1; text-overflow: ellipsis; white-space: nowrap; }\n.ink-dirty-dot { width: 5px; height: 5px; flex: none; border-radius: 50%; background: var(--dsw-alias-state-business-primary); }\n.ink-compact-bar { display: none; flex: none; align-items: center; gap: 6px; padding: 6px 116px 6px 8px; border-bottom: 1px solid var(--os-border); background: var(--dsw-alias-bg-base); }\n.ink-compact-bar .ink-mode-tabs { margin: 0; flex: none; }\n.ink-compact-bar .ink-mode-tabs button { padding-inline: 6px; }\n.ink-files-toggle { display: inline-flex; flex: none; align-items: center; min-height: 26px; padding: 2px 8px; border: 1px solid var(--os-border); border-radius: 6px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); cursor: pointer; font: 11px/1.3 var(--dsw-font-family); }\n.ink-files-toggle[aria-expanded=\"true\"] { color: var(--dsw-alias-state-business-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, var(--os-border)); }\n.ink-project-nav button:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.ink-project-nav button[aria-current=\"page\"] { font-weight: 500; color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent); }\n.ink-project-nav button[data-missing] { color: var(--dsw-alias-state-warn-label); }\n.ink-project-nav button[data-agent-target] { box-shadow: inset 2px 0 var(--dsw-alias-state-business-primary); }\n\n.ink-editor > header {\n  min-height: 44px;\n  flex: none;\n  padding: 0 14px;\n  border-bottom: 1px solid var(--os-border);\n}\n\n.ink-editor-path {\n  overflow: hidden;\n  min-width: 0;\n  flex: 1;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-size: 12px;\n  color: var(--os-muted);\n}\n.ink-editor-path > span { overflow: hidden; display: block; text-overflow: ellipsis; }\n.ink-editor-path > strong { display: none; overflow: hidden; text-overflow: ellipsis; font: inherit; }\n.ink-editor-breadcrumb { font-style: normal; color: var(--os-muted); }\n.ink-editor-filename { font-weight: 500; color: var(--dsw-alias-label-primary); }\n.ink-sidebar-toggle { display: grid; width: 28px; height: 28px; flex: none; place-items: center; border: 0; border-radius: 5px; padding: 0; color: var(--os-muted); background: transparent; cursor: pointer; font: 14px/1 var(--dsw-font-family); }\n.ink-sidebar-toggle:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-sidebar-toggle:focus-visible,\n.ink-chapter-step:focus-visible,\n.ink-chapter-nav button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }\n.ink-chapter-steps { display: flex; flex: none; align-items: center; gap: 4px; }\n.ink-chapter-step,\n.ink-chapter-nav button { min-height: 24px; border: 1px solid var(--os-border); border-radius: 6px; padding: 2px 8px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); cursor: pointer; font: 11px/1.3 var(--dsw-font-family); white-space: nowrap; }\n.ink-chapter-step:hover:not(:disabled),\n.ink-chapter-nav button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }\n.ink-chapter-step:disabled,\n.ink-chapter-nav button:disabled { opacity: .45; cursor: default; }\n.ink-chapter-nav { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 16px; border-top: 1px solid var(--os-border); background: var(--dsw-alias-bg-base); color: var(--os-muted); font-size: 11.5px; }\n.ink-chapter-nav span { font-variant-numeric: tabular-nums; }\n.ink-word-count { flex: none; color: var(--os-muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.ink-saved-pill { flex: none; color: var(--dsw-alias-state-success-primary); font-size: 11px; white-space: nowrap; }\n\n.ink-editor-actions { display: flex; flex: none; align-items: center; gap: 8px; }\n.ink-editor-tabs {\n  display: flex;\n  padding: 2px;\n  border: 1px solid var(--os-border);\n  border-radius: 7px;\n  background: var(--dsw-alias-bg-layer-1);\n}\n.ink-editor-tabs button { min-height: 24px; padding: 0 9px; border-radius: 5px; font-size: 11px; }\n.ink-save { min-height: 28px; }\n\n.ink-editor textarea {\n  box-sizing: border-box;\n  width: 100%;\n  min-height: 0;\n  flex: 1;\n  resize: none;\n  border: 0;\n  outline: 0;\n  padding: clamp(20px, 6%, 48px) clamp(22px, 10%, 84px) 48px;\n  color: var(--dsw-alias-label-primary);\n  background: transparent;\n  font: 16px/1.9 ui-serif, \"Songti SC\", \"STSong\", Georgia, serif;\n}\n.ink-editor textarea[data-format=\"prose\"] {\n  padding-inline: max(24px, calc((100% - 42rem) / 2));\n}\n.ink-editor textarea[data-format=\"structured\"] {\n  tab-size: 2;\n  font: 13px/1.65 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;\n}\n\n.ink-markdown {\n  box-sizing: border-box;\n  width: 100%;\n  min-height: 0;\n  flex: 1;\n  overflow: auto;\n  padding: clamp(24px, 8%, 56px) clamp(24px, 10%, 92px) 64px;\n  color: var(--dsw-alias-label-primary);\n  font: 16px/1.85 ui-serif, \"Songti SC\", \"STSong\", Georgia, serif;\n  overflow-wrap: anywhere;\n}\n.ink-editor > .ink-markdown > :not(.ink-markdown-table):not(pre),\n.oh-game-document-body > .ink-markdown > :not(.ink-markdown-table):not(pre) { max-width: 42rem; margin-inline: auto; }\n.ink-markdown > :first-child { margin-top: 0; }\n.ink-markdown > :last-child { margin-bottom: 0; }\n.ink-markdown h1,\n.ink-markdown h2,\n.ink-markdown h3,\n.ink-markdown h4,\n.ink-markdown h5,\n.ink-markdown h6 { margin: 1.45em 0 .6em; font-family: var(--dsw-font-family); line-height: 1.35; letter-spacing: -.01em; }\n.ink-markdown h1 { font-size: 1.75em; }\n.ink-markdown h2 { padding-bottom: .35em; border-bottom: 1px solid var(--os-border); font-size: 1.35em; }\n.ink-markdown h3 { font-size: 1.15em; }\n.ink-markdown p { margin: .75em 0; }\n.ink-markdown ul,\n.ink-markdown ol { box-sizing: border-box; margin: .75em 0; padding-left: 1.6em; }\n.ink-markdown li { margin: .28em 0; }\n.ink-markdown .ink-task-item { list-style: none; margin-left: -1.35em; }\n.ink-task-item input { margin: 0 .55em 0 0; accent-color: var(--dsw-alias-state-business-primary); }\n.ink-markdown blockquote { box-sizing: border-box; margin: 1em 0; padding: .1em 1em; border-left: 3px solid var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-secondary); }\n/* DSH gives inline code its own alias; the block fill is a different surface. */\n.ink-markdown code { padding: .15em .4em; border-radius: 4px; background: var(--dsw-alias-markdown-inline-code); font: .86em/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }\n.ink-markdown pre { overflow: auto; margin: 1em 0; padding: 14px 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-markdown-code-block); }\n.ink-markdown pre code { padding: 0; background: transparent; }\n.ink-markdown a { color: var(--dsw-alias-state-business-primary); text-decoration-thickness: 1px; text-underline-offset: 3px; }\n.ink-markdown del { color: var(--os-muted); }\n.ink-markdown-table { overflow-x: auto; margin: 1em 0; border: 1px solid var(--os-border); border-radius: 10px; }\n.ink-markdown table { width: 100%; border-collapse: collapse; font-family: ui-sans-serif, system-ui, \"PingFang SC\", sans-serif; font-size: 13px; line-height: 1.55; }\n.ink-markdown th,\n.ink-markdown td { min-width: 96px; padding: 9px 12px; border-right: 1px solid var(--os-border); border-bottom: 1px solid var(--os-border); vertical-align: top; }\n.ink-markdown th:last-child,\n.ink-markdown td:last-child { border-right: 0; }\n.ink-markdown tbody tr:last-child td { border-bottom: 0; }\n.ink-markdown th { background: var(--dsw-alias-bg-layer-1); font-weight: 600; }\n.ink-markdown hr { margin: 2em 0; border: 0; border-top: 1px solid var(--os-border); }\n.ink-markdown-image { display: block; max-width: 100%; height: auto; margin: 1em 0; border-radius: 6px; }\n.ink-markdown-empty { margin: auto; color: var(--os-muted); font-size: 13px; }\n\n.ink-jsonl {\n  box-sizing: border-box;\n  display: flex;\n  width: 100%;\n  min-height: 0;\n  flex: 1;\n  overflow: hidden;\n  flex-direction: column;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n}\n.ink-jsonl-summary { display: flex; min-height: 42px; flex: none; align-items: center; gap: 10px; padding: 0 18px; border-bottom: 1px solid var(--os-border); font-size: 12px; }\n.ink-jsonl-summary strong { font-weight: 600; }\n.ink-jsonl-summary span { color: var(--os-muted); }\n.ink-jsonl-records { overflow: auto; padding: 14px 18px 36px; }\n.ink-jsonl details,\n.ink-jsonl-error { overflow: hidden; margin-bottom: 10px; border: 1px solid var(--os-border); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }\n.ink-jsonl summary { display: flex; min-height: 42px; align-items: center; gap: 9px; padding: 0 12px; cursor: pointer; list-style: none; font: 12px/1.4 var(--dsw-font-family); }\n.ink-jsonl summary::-webkit-details-marker { display: none; }\n.ink-jsonl summary::before { content: \"›\"; color: var(--os-muted); font-size: 16px; transition: transform .12s ease; }\n.ink-jsonl details[open] summary::before { transform: rotate(90deg); }\n.ink-jsonl summary > span { flex: none; color: var(--os-muted); font-variant-numeric: tabular-nums; }\n.ink-jsonl summary > strong { overflow: hidden; min-width: 80px; flex: 1; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }\n.ink-jsonl summary > code,\n.ink-jsonl summary > em { flex: none; padding: 2px 6px; border-radius: 5px; background: var(--dsw-alias-button-ghost-active-fill); color: var(--dsw-alias-label-secondary); font: 11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace; font-style: normal; }\n.ink-jsonl pre { overflow: auto; max-height: 520px; margin: 0; padding: 14px 16px; border-top: 1px solid var(--os-border); background: var(--dsw-alias-markdown-code-block); color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }\n.ink-jsonl-error { display: grid; gap: 5px; padding: 12px; border-color: var(--dsw-alias-state-error-primary); font-size: 12px; }\n.ink-jsonl-error > strong { color: var(--dsw-alias-state-error-primary); }\n.ink-jsonl-error > span { color: var(--os-muted); }\n.ink-jsonl-error pre { margin: 3px -12px -12px; }\n\n.ink-stream,\n.ink-conflict,\n.ink-warning {\n  flex: none;\n  padding: 7px 12px;\n  border-bottom: 1px solid var(--os-border);\n  font-size: 11px;\n  line-height: 1.4;\n}\n\n.ink-stream { color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-stream[data-stage=\"streaming\"] { animation: ink-pulse 1.2s ease-in-out infinite alternate; }\n.ink-conflict { color: var(--dsw-alias-state-warn-label); background: var(--dsw-specific-tip); }\n.ink-conflict > div { display: flex; gap: 6px; margin-top: 6px; }\n.ink-conflict button,\n.ink-empty button {\n  border: 1px solid var(--os-border);\n  border-radius: 6px;\n  color: inherit;\n  background: var(--dsw-alias-bg-base);\n  padding: 3px 8px;\n  cursor: pointer;\n  font: inherit;\n}\n.ink-warning { color: var(--dsw-alias-state-warn-label); background: var(--dsw-specific-tip); }\n.ink-tracking-guard { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }\n.ink-tracking-guard button,\n.ink-missing-draft-actions button,\n.ink-error-boundary button { border: 1px solid var(--os-border); border-radius: 6px; color: inherit; background: var(--dsw-alias-bg-base); padding: 3px 9px; cursor: pointer; font: inherit; }\n.ink-missing-draft-panel { display: flex; min-height: 0; flex: 1; flex-direction: column; }\n.ink-missing-draft-actions { display: flex; gap: 6px; margin-top: 6px; }\n.ink-missing-draft-panel p { margin: 6px 0 0; }\n.ink-missing-draft { min-height: 0; flex: 1; }\n.ink-empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 12px; }\n.ink-error-boundary { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; min-height: 160px; flex: 1; padding: 24px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); text-align: center; font: 13px/1.6 var(--dsw-font-family); }\n.ink-error-boundary p { margin: 0; max-width: 440px; color: var(--os-muted); }\n.ink-error-boundary > div { display: flex; gap: 8px; }\n\n.oh-loading-state { animation: ink-pulse 1.4s ease-in-out infinite alternate; }\n@keyframes ink-pulse { to { opacity: .62; } }\n@media (prefers-reduced-motion: reduce) {\n  .ink-stream[data-stage=\"streaming\"],\n  .oh-loading-state { animation: none; }\n}\n\n.ink-empty { margin: auto; max-width: 480px; padding: 30px; color: var(--os-muted); line-height: 1.7; text-align: center; }\n.ink-error { margin: 8px; padding: 8px 10px; border-radius: 8px; color: var(--dsw-alias-state-error-primary); background: var(--dsw-specific-tip); font-size: 12px; }\n\n/* Short-drama production views are projections of the creator Markdown and\n   DSH Session state. They intentionally use only DSH semantic tokens. */\n.ink-production { min-height: 0; flex: 1; overflow: auto; background: var(--dsw-alias-bg-base); font: 12px/1.5 var(--dsw-font-family); }\n.ink-production button,\n.ink-production select { border: 1px solid var(--os-border); border-radius: 6px; color: inherit; background: var(--dsw-alias-bg-base); padding: 4px 8px; cursor: pointer; font: inherit; }\n.ink-production button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }\n.ink-production button:disabled { opacity: .45; cursor: default; }\n.ink-production button:focus-visible,\n.ink-canvas article:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.ink-production-bar,\n.ink-production-notice,\n.ink-production-actions,\n.ink-sequence-summary { display: flex; align-items: center; gap: 8px; }\n.ink-production-bar { position: sticky; z-index: 5; top: 0; justify-content: space-between; min-height: 44px; box-sizing: border-box; padding: 6px 12px; border-bottom: 1px solid var(--os-border); background: color-mix(in srgb, var(--dsw-alias-bg-base) 94%, transparent); backdrop-filter: blur(12px); }\n.ink-production-tabs { display: flex; align-self: stretch; gap: 16px; }\n.ink-production-tabs button { position: relative; border: 0; border-radius: 0; padding: 0; background: transparent; color: var(--os-muted); }\n.ink-production-tabs button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); }\n.ink-production-tabs button[aria-selected=\"true\"]::after { position: absolute; right: 0; bottom: -6px; left: 0; height: 2px; border-radius: 2px; background: var(--dsw-alias-state-business-primary); content: \"\"; }\n.ink-production-meta { display: flex; align-items: center; gap: 8px; }\n.ink-production-meta > button { padding-block: 2px; color: var(--os-muted); }\n.ink-production-summary { color: var(--os-muted); white-space: nowrap; }\n.ink-production-notice { justify-content: space-between; margin: 8px 12px 0; padding: 7px 9px; border: 1px solid var(--os-border); border-radius: 7px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-1); }\n.ink-production-notice button { border: 0; background: transparent; }\n.ink-shot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); align-items: start; gap: 12px; }\n.ink-shot-card,\n.ink-asset-card,\n.ink-task-board > article { min-width: 0; overflow: hidden; border: 1px solid var(--os-border); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }\n.ink-shot-card:focus-visible,\n.ink-asset-card:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.ink-shot-card[data-selected],\n.ink-asset-card[data-selected] { border-color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 4%, var(--dsw-alias-bg-layer-1)); }\n.ink-media-preview { display: block; width: 100%; height: 168px; border-radius: 7px; background: var(--dsw-alias-bg-base); object-fit: contain; }\n.ink-media-document { display: grid; min-height: 0; flex: 1; overflow: auto; place-items: center; padding: 24px; }\n.ink-media-document img,\n.ink-media-document video { display: block; max-width: 100%; max-height: 100%; object-fit: contain; }\n.ink-media-document audio { width: min(520px, 100%); }\n.ink-version-strip { display: flex; gap: 5px; overflow-x: auto; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--os-border); }\n.ink-version-strip > button { position: relative; width: 64px; min-width: 64px; padding: 2px; }\n.ink-version-strip > button[data-selected] { border-color: var(--dsw-alias-state-business-primary); }\n.ink-version-strip .ink-media-preview { height: 72px; }\n.ink-version-strip span { position: absolute; right: 3px; bottom: 3px; padding: 0 3px; border-radius: 3px; background: var(--dsw-alias-bg-base); font-size: 10px; }\n.ink-media-library { margin: 0 12px 14px; padding-top: 12px; border-top: 1px solid var(--os-border); }\n.ink-media-library > header { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }\n.ink-media-library > header > div { display: flex; align-items: center; gap: 7px; }\n.ink-media-library > header span { color: var(--os-muted); }\n.ink-media-library input { width: 180px; box-sizing: border-box; border: 1px solid var(--os-border); border-radius: 6px; padding: 5px 8px; color: inherit; background: var(--dsw-alias-bg-base); font: inherit; }\n.ink-media-library > .ink-projection-note { margin-bottom: 10px; }\n.ink-media-library-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }\n.ink-media-library-grid > article { display: flex; min-width: 0; flex-direction: column; gap: 5px; padding: 7px; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.ink-media-library-grid .ink-media-preview { height: 116px; }\n.ink-media-library-grid > article > span { overflow: hidden; color: var(--os-muted); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }\n.ink-media-library-grid footer { display: flex; gap: 4px; margin-top: auto; }\n.ink-media-library-grid footer button { min-width: 0; flex: 1; padding-inline: 4px; }\n.ink-media-library-grid footer button[aria-pressed=\"true\"] { color: var(--dsw-alias-state-business-primary); border-color: var(--dsw-alias-state-business-primary); }\n.ink-task-board { display: grid; gap: 10px; padding: 12px; }\n.ink-task-board > article { padding: 11px; }\n.ink-task-board > article[data-status=\"dispatched_unknown\"] { border-color: var(--dsw-alias-state-warn-label); }\n.ink-task-board > article[data-status=\"dispatched_unknown\"] .ink-error { color: var(--dsw-alias-state-warn-label); background: var(--dsw-specific-tip); }\n.ink-task-board article > header strong { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; }\n.ink-task-board article > header span { padding: 1px 5px; border-radius: 5px; color: var(--os-muted); background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-task-progress { height: 3px; overflow: hidden; margin-top: 8px; border-radius: 3px; background: var(--os-border); }\n.ink-task-progress i { display: block; height: 100%; background: var(--dsw-alias-state-business-primary); transition: width .2s ease; }\n.ink-task-board details { margin-top: 8px; color: var(--os-muted); }\n.ink-task-board details summary { cursor: pointer; }\n.ink-task-board details p { max-height: 120px; overflow: auto; margin: 6px 0; padding: 8px; border-radius: 6px; background: var(--dsw-alias-bg-base); white-space: pre-wrap; }\n.ink-task-board footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; margin-top: 8px; }\n.ink-projection-note { padding: 7px 10px; border: 1px solid var(--os-border); border-radius: 7px; color: var(--os-muted); background: var(--dsw-alias-bg-layer-1); }\n/* Shared rhythm for every production tab: 12px gutters, 10–12px radii, mono for IDs,\n   one primary action per surface, status as quiet dots rather than red walls. */\n.ink-production { --os-mono: 10.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; --os-accent: var(--dsw-alias-state-business-primary); --os-accent-soft: color-mix(in srgb, var(--dsw-alias-state-business-primary) 9%, transparent); }\n.ink-production-tabs button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: transparent; }\n\n/* Status row: one pill per concern; the detail opens underneath on demand. */\n.ink-production-status { margin: 10px 12px 0; }\n.ink-status-pills { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }\n.ink-pipeline-strip { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }\n.ink-production .ink-pipeline-pill { min-height: 24px; padding: 1px 8px; border-radius: 999px; color: var(--os-muted); background: var(--dsw-alias-bg-layer-1); font-size: 11px; white-space: nowrap; }\n.ink-production .ink-pipeline-pill[data-done] { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, var(--os-border)); color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); }\n.ink-production .ink-status-pill { display: inline-flex; min-height: 26px; align-items: center; gap: 6px; padding: 0 10px 0 9px; border-radius: 999px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-1); white-space: nowrap; }\n.ink-production .ink-status-pill[aria-expanded=\"true\"] { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }\n.ink-status-pill > i { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--os-muted); }\n.ink-status-pill[data-tone=\"ready\"] > i { background: var(--dsw-alias-state-success-primary); }\n.ink-status-pill[data-tone=\"partial\"] > i,\n.ink-status-pill[data-tone=\"warning\"] > i { background: var(--dsw-alias-state-warn-label); }\n.ink-status-pill[data-tone=\"error\"] > i { background: var(--dsw-alias-state-error-primary); }\n.ink-status-pill[data-tone=\"idle\"] > i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--os-muted); }\n.ink-status-pill em { overflow: hidden; min-width: 0; color: var(--os-muted); font-style: normal; text-overflow: ellipsis; }\n.ink-production .ink-status-pill { max-width: 100%; overflow: hidden; }\n.ink-status-pill > b { width: 4px; height: 4px; margin-left: 1px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; opacity: .5; transform: translateY(-1px) rotate(45deg); transition: transform .15s ease; }\n.ink-status-pill[aria-expanded=\"true\"] > b { transform: translateY(1px) rotate(-135deg); }\n.ink-status-panel { margin-top: 8px; padding: 8px 12px 10px; border: 1px solid var(--os-border); border-radius: 10px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-1); }\n.ink-provider-list { display: grid; margin: 0; padding: 0; list-style: none; }\n.ink-provider-list li { display: grid; grid-template-columns: 6px 30px minmax(84px, max-content) minmax(0, 1fr); align-items: baseline; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--os-border); }\n.ink-provider-list li:last-child { border-bottom: 0; }\n.ink-provider-list i { width: 6px; height: 6px; align-self: start; margin-top: 6px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--os-muted); }\n.ink-provider-list li[data-ready] i { background: var(--dsw-alias-state-success-primary); box-shadow: none; }\n.ink-provider-list span { color: var(--os-muted); font-size: 11px; }\n.ink-provider-list strong { color: var(--dsw-alias-label-primary); font-weight: 500; white-space: nowrap; }\n.ink-provider-list small { display: flex; min-width: 0; flex-wrap: wrap; align-items: baseline; gap: 4px; color: var(--os-muted); font-size: 11px; }\n.ink-provider-list li[data-ready] small { color: var(--dsw-alias-state-success-primary); }\n.ink-provider-list li[data-partial] i { background: var(--dsw-alias-state-warn-label); box-shadow: none; }\n.ink-provider-list li[data-partial] small { color: var(--dsw-alias-state-warn-label); }\n.ink-provider-list li[data-error] i { background: var(--dsw-alias-state-error-primary); box-shadow: none; }\n.ink-provider-list li[data-error] small { color: var(--dsw-alias-state-error-primary); }\n.ink-provider-optional-env { grid-column: 2 / -1; display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 2px; font-size: 10.5px; color: var(--os-muted); }\n.ink-provider-env-item { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 4px; }\n.ink-provider-env-item em { font-style: normal; }\n.ink-provider-env-item[data-configured] em { color: var(--dsw-alias-state-success-primary); }\n.ink-audio-preview { width: 100%; height: 36px; align-self: center; }\n.ink-shot-card > .ink-media-preview,\n.ink-asset-media > .ink-media-preview { background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-status-panel code { max-width: 100%; overflow: hidden; padding: 0 5px; border-radius: 4px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-button-ghost-active-fill); font: var(--os-mono); text-overflow: ellipsis; white-space: nowrap; }\n.ink-status-panel > p { margin: 8px 0 0; color: var(--os-muted); line-height: 1.6; }\n.ink-status-panel > footer { display: flex; min-width: 0; align-items: center; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--os-border); color: var(--os-muted); font-size: 11px; }\n.ink-status-panel > footer > span { flex: none; }\n.ink-status-panel > footer code { min-width: 0; flex: 1; }\n.ink-status-panel > footer button { flex: none; padding: 1px 8px; }\n.ink-production-diagnostics ul { display: grid; margin: 0; padding: 0; list-style: none; }\n.ink-production-diagnostics li { display: grid; grid-template-columns: minmax(92px, max-content) minmax(0, 1fr); align-items: baseline; gap: 10px; padding: 5px 0; border-bottom: 1px solid var(--os-border); }\n.ink-production-diagnostics li:last-child { border-bottom: 0; }\n.ink-production .ink-production-diagnostics li button { border: 0; padding: 0; color: var(--os-accent); background: transparent; font: var(--os-mono); text-align: left; white-space: nowrap; }\n.ink-production-diagnostics li button span { color: var(--os-muted); }\n.ink-production-diagnostics li[data-severity=\"error\"] > span { color: var(--dsw-alias-state-error-primary); }\n.ink-production-diagnostics p { margin: 6px 0 0; color: var(--os-muted); }\n\n/* Shot board */\n.ink-shot-board { padding: 12px; }\n.ink-production-actions { justify-content: flex-end; gap: 6px; margin-bottom: 10px; }\n.ink-production .ink-production-actions button:last-child { border-color: color-mix(in srgb, var(--os-accent) 40%, var(--os-border)); color: var(--os-accent); background: var(--os-accent-soft); }\n.ink-shot-card { padding: 8px 8px 10px; border-radius: 12px; cursor: pointer; transition: border-color .15s ease, background-color .15s ease, box-shadow .15s ease; }\n.ink-shot-card:hover { border-color: var(--dsw-alias-border-l2); box-shadow: 0 2px 10px rgb(0 0 0 / 5%); }\n.ink-shot-card > .ink-media-preview,\n.ink-shot-placeholder { height: 156px; border-radius: 8px; }\n.ink-shot-placeholder { display: grid; box-sizing: border-box; place-content: center; gap: 2px; border: 1px dashed var(--os-border); color: var(--os-muted); background: repeating-linear-gradient(135deg, transparent 0 9px, color-mix(in srgb, var(--os-border) 35%, transparent) 9px 10px); text-align: center; }\n.ink-shot-placeholder strong { color: var(--dsw-alias-label-secondary); font: 600 20px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; }\n.ink-shot-placeholder span { font-size: 11px; }\n.ink-shot-card > header,\n.ink-task-board article > header { display: flex; min-height: 0; align-items: center; gap: 8px; padding: 0; border: 0; }\n.ink-shot-card > header { margin: 9px 2px 0; }\n.ink-production .ink-shot-card > header > button { overflow: hidden; min-width: 0; flex: 1; border: 0; padding: 0; color: var(--os-muted); background: transparent; font: var(--os-mono); text-align: left; text-overflow: ellipsis; white-space: nowrap; }\n.ink-production .ink-shot-card > header > button:hover { color: var(--os-accent); background: transparent; }\n.ink-shot-card > header > span { padding: 0 6px; border-radius: 999px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-button-ghost-active-fill); font: var(--os-mono); }\n.ink-shot-card h3,\n.ink-asset-card h3 { margin: 4px 2px 2px; color: var(--dsw-alias-label-primary); font-size: 13.5px; font-weight: 600; line-height: 1.4; }\n.ink-shot-card > p,\n.ink-task-board article > p { margin: 0 2px; color: var(--os-muted); }\n.ink-shot-card dl { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 4px 6px; margin: 8px 2px; }\n.ink-shot-card dt { width: 16px; height: 16px; margin-top: 1px; border-radius: 4px; color: var(--os-accent); background: var(--os-accent-soft); font-size: 10px; line-height: 16px; text-align: center; }\n.ink-shot-card dd { min-width: 0; margin: 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }\n.ink-shot-status,\n.ink-reference-links { display: flex; flex-wrap: wrap; gap: 4px; margin: 6px 2px 0; }\n.ink-shot-status span { display: inline-flex; align-items: center; gap: 3px; padding: 0 7px; border-radius: 999px; color: var(--os-muted); background: var(--dsw-alias-button-ghost-active-fill); font-size: 11px; line-height: 20px; }\n.ink-shot-status span[data-ready=\"true\"] { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }\n.ink-shot-status span > i { font-size: 10px; font-style: normal; }\n.ink-shot-status > span:last-child:not([data-ready]) { margin-left: auto; padding: 0; background: transparent; font-variant-numeric: tabular-nums; }\n.ink-production .ink-reference-links button { max-width: 100%; overflow: hidden; padding: 0 6px; border-color: var(--os-border); border-radius: 5px; color: var(--dsw-alias-label-secondary); background: transparent; font: var(--os-mono); line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }\n.ink-production .ink-reference-links button:hover:not(:disabled) { border-color: var(--os-accent); color: var(--os-accent); background: var(--os-accent-soft); }\n.ink-card-actions { display: flex; gap: 6px; margin: 10px 2px 0; padding-top: 10px; border-top: 1px solid var(--os-border); }\n.ink-card-actions button { min-width: 0; flex: 1; padding-block: 5px; }\n.ink-production .ink-card-actions button:last-child { border-color: color-mix(in srgb, var(--os-accent) 40%, var(--os-border)); color: var(--os-accent); background: var(--os-accent-soft); }\n\n/* Asset board */\n.ink-asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; padding: 12px; }\n.ink-asset-card { display: flex; flex-direction: column; padding: 8px 8px 10px; border-radius: 12px; }\n.ink-asset-media { position: relative; }\n.ink-asset-media > .ink-media-preview,\n.ink-asset-placeholder { height: 136px; border-radius: 8px; }\n.ink-asset-placeholder { display: grid; place-items: center; color: color-mix(in srgb, var(--os-accent) 55%, var(--os-muted)); background: linear-gradient(160deg, var(--os-accent-soft), var(--dsw-alias-button-ghost-active-fill)); font-size: 34px; font-weight: 300; }\n.ink-asset-media[data-kind=\"scene\"] .ink-asset-placeholder { color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 60%, var(--os-muted)); background: linear-gradient(160deg, color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, transparent), var(--dsw-alias-button-ghost-active-fill)); }\n.ink-asset-media[data-kind=\"prop\"] .ink-asset-placeholder { color: color-mix(in srgb, var(--dsw-alias-state-warn-label) 65%, var(--os-muted)); background: linear-gradient(160deg, color-mix(in srgb, var(--dsw-alias-state-warn-label) 9%, transparent), var(--dsw-alias-button-ghost-active-fill)); }\n.ink-asset-media > small { position: absolute; top: 8px; left: 8px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 999px; color: var(--dsw-alias-label-secondary); background: color-mix(in srgb, var(--dsw-alias-bg-base) 86%, transparent); backdrop-filter: blur(6px); font-size: 10.5px; line-height: 18px; }\n.ink-asset-head { display: flex; min-width: 0; flex-direction: column; margin-top: 9px; }\n.ink-asset-head h3 { margin-top: 0; }\n.ink-production .ink-asset-head > button { overflow: hidden; max-width: 100%; align-self: flex-start; margin-left: 2px; border: 0; padding: 0; color: var(--os-muted); background: transparent; font: var(--os-mono); text-overflow: ellipsis; white-space: nowrap; }\n.ink-production .ink-asset-head > button:hover { color: var(--os-accent); background: transparent; }\n.ink-asset-description { display: -webkit-box; overflow: hidden; margin: 6px 2px 0; color: var(--os-muted); font-size: 11.5px; line-height: 1.55; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; }\n.ink-asset-card > .ink-card-actions { margin-top: auto; }\n.ink-asset-card > .ink-asset-description + .ink-card-actions { margin-top: 10px; }\n\n/* Task board */\n.ink-board-hint { margin: 0; color: var(--os-muted); font-size: 11.5px; line-height: 1.6; }\n.ink-production-empty { margin: 4px 0; padding: 36px 20px; border: 1px dashed var(--os-border); border-radius: 12px; color: var(--os-muted); text-align: center; }\n.ink-production-empty strong { display: block; margin-bottom: 4px; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 600; }\n.ink-production-empty p { max-width: 36em; margin: 0 auto; line-height: 1.6; }\n.ink-production-empty button { margin-top: 12px; }\n.ink-shot-board > .ink-production-empty,\n.ink-assets > .ink-production-empty,\n.ink-canvas-shell > .ink-production-empty { margin: 12px; }\n\n/* Final-cut sequence */\n.ink-sequence { padding: 12px; }\n.ink-sequence-cut { display: grid; gap: 8px; margin-bottom: 12px; padding: 10px; border: 1px solid var(--os-border); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }\n.ink-sequence-cut-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }\n.ink-sequence-cut-head > div { display: flex; align-items: baseline; gap: 8px; min-width: 0; }\n.ink-sequence-cut-head strong { color: var(--dsw-alias-label-primary); font-size: 12px; }\n.ink-sequence-cut-head span { overflow: hidden; color: var(--os-muted); font: var(--os-mono); text-overflow: ellipsis; white-space: nowrap; }\n.ink-sequence-cut-player { display: block; width: 100%; max-height: 280px; border-radius: 6px; background: #000; object-fit: contain; }\n.ink-sequence-summary { flex-wrap: wrap; margin-bottom: 10px; }\n.ink-sequence-summary strong { color: var(--dsw-alias-label-primary); font-size: 13px; }\n.ink-sequence-summary span { margin-left: auto; color: var(--os-muted); }\n.ink-production .ink-sequence-summary button { border-color: transparent; color: #fff; background: var(--os-accent); }\n.ink-production .ink-sequence-summary button:hover:not(:disabled) { background: color-mix(in srgb, var(--os-accent) 88%, #000); }\n.ink-sequence-issues { margin: 0 0 10px; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-label) 35%, var(--os-border)); border-radius: 10px; color: var(--dsw-alias-label-secondary); background: var(--dsw-specific-tip); list-style: none; }\n.ink-sequence-issues li { position: relative; padding-left: 14px; line-height: 1.7; }\n.ink-sequence-issues li::before { position: absolute; top: .72em; left: 2px; width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-state-warn-label); content: \"\"; }\n.ink-sequence ol { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }\n.ink-sequence > ol > li { display: grid; min-height: 60px; grid-template-columns: 22px 64px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 6px 8px; border: 1px solid var(--os-border); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }\n.ink-sequence > ol > li > span { color: var(--os-muted); font: var(--os-mono); text-align: right; }\n.ink-sequence > ol > li .ink-media-preview,\n.ink-sequence-missing { width: 64px; height: 48px; border-radius: 6px; }\n.ink-sequence > ol > li .ink-media-preview { object-fit: cover; }\n.ink-sequence-missing { display: grid; box-sizing: border-box; place-items: center; border: 1px dashed color-mix(in srgb, var(--dsw-alias-state-warn-label) 50%, var(--os-border)); color: var(--dsw-alias-state-warn-label); font-size: 10.5px; }\n.ink-sequence-main { display: grid; min-width: 0; gap: 4px; }\n.ink-sequence-main strong { overflow: hidden; color: var(--dsw-alias-label-primary); font: 500 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; text-overflow: ellipsis; white-space: nowrap; }\n.ink-sequence-main select { width: 100%; min-width: 0; padding-block: 3px; }\n.ink-sequence-move { display: grid; gap: 3px; }\n.ink-production .ink-sequence-move button { width: 26px; height: 22px; padding: 0; line-height: 1; }\n/* Project media library: same card language as the asset board. */\n.ink-media-library { margin: 4px 12px 16px; padding-top: 14px; }\n.ink-media-library > header strong { color: var(--dsw-alias-label-primary); font-size: 13px; }\n.ink-media-library > .ink-projection-note { padding: 0; border: 0; background: transparent; font-size: 11.5px; line-height: 1.6; }\n.ink-media-library-grid > article { gap: 4px; padding: 8px; border-radius: 12px; }\n.ink-media-library-grid .ink-media-preview { border-radius: 8px; background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-media-library-grid > article > strong { margin-top: 4px; overflow: hidden; color: var(--dsw-alias-label-primary); font: 500 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; text-overflow: ellipsis; white-space: nowrap; }\n.ink-media-library-grid > article > span { font: var(--os-mono); font-size: 10px; }\n.ink-media-library-grid footer { margin-top: 6px; }\n.ink-production:has(> .ink-canvas-shell) { display: flex; flex-direction: column; }\n.ink-production:has(> .ink-canvas-shell) > :not(.ink-canvas-shell) { flex: none; }\n.ink-canvas-shell { position: relative; display: flex; min-height: 420px; flex: 1 0 420px; flex-direction: column; overflow: hidden; }\n.ink-canvas-toolbar { display: flex; flex: none; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--os-border); }\n.ink-canvas-filter { display: inline-flex; flex: none; align-items: center; overflow: hidden; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.ink-production .ink-canvas-filter button { height: 26px; border: 0; border-radius: 0; padding: 0 9px; color: var(--os-muted); background: transparent; font-size: 11px; white-space: nowrap; }\n.ink-production .ink-canvas-filter button + button { border-left: 1px solid var(--os-border); }\n.ink-production .ink-canvas-filter button[aria-pressed=\"true\"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-base)); font-weight: 500; }\n.ink-canvas-help { overflow: hidden; min-width: 0; flex: 1; color: var(--os-muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }\n.ink-canvas-controls { display: flex; flex: none; align-items: center; overflow: hidden; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.ink-production .ink-canvas-controls button { min-width: 28px; height: 26px; border: 0; border-radius: 0; padding: 0 8px; background: transparent; }\n.ink-production .ink-canvas-controls .oh-canvas-zoom-readout { min-width: 48px; color: var(--dsw-alias-label-secondary); font: var(--os-mono); font-variant-numeric: tabular-nums; }\n.ink-production .ink-canvas-controls button + button,\n.ink-production .ink-canvas-controls span + button { border-left: 1px solid var(--os-border); }\n.ink-canvas-controls span { min-width: 44px; border-left: 1px solid var(--os-border); color: var(--dsw-alias-label-secondary); font: var(--os-mono); line-height: 26px; text-align: center; font-variant-numeric: tabular-nums; }\n.ink-status-chip { display: inline-flex; align-items: center; gap: 5px; padding: 1px 7px; border-radius: 999px; font-size: 10.5px; color: var(--os-muted); background: var(--dsw-alias-button-ghost-active-fill); white-space: nowrap; }\n.ink-status-chip > i { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--os-muted); }\n.ink-status-chip[data-status=\"ready\"] { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }\n.ink-status-chip[data-status=\"ready\"] > i { background: var(--dsw-alias-state-success-primary); }\n.ink-status-chip[data-status=\"working\"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent); }\n.ink-status-chip[data-status=\"working\"] > i { background: var(--dsw-alias-state-business-primary); }\n.ink-status-chip[data-status=\"warning\"] { color: var(--dsw-alias-state-warn-label); background: color-mix(in srgb, var(--dsw-alias-state-warn-label) 12%, transparent); }\n.ink-status-chip[data-status=\"warning\"] > i { background: var(--dsw-alias-state-warn-label); }\n.ink-status-chip[data-status=\"error\"] { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }\n.ink-status-chip[data-status=\"error\"] > i { background: var(--dsw-alias-state-error-primary); }\n.ink-status-chip[data-status=\"idle\"] > i { background: transparent; box-shadow: inset 0 0 0 1.5px var(--os-muted); }\n.ink-canvas-viewport { position: relative; width: 100%; min-height: 0; flex: 1; overflow: hidden; cursor: grab; touch-action: none; overscroll-behavior: contain; background-color: var(--dsw-alias-bg-base); background-image: radial-gradient(var(--os-border) 1px, transparent 1px); background-size: 20px 20px; }\n.ink-canvas-viewport[data-panning] { cursor: grabbing; }\n.ink-canvas-viewport:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: -2px; }\n.ink-canvas { position: absolute; top: 0; left: 0; width: 0; height: 0; overflow: visible; transform-origin: 0 0; }\n.ink-canvas svg { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: visible; pointer-events: none; }\n.ink-canvas path { fill: none; opacity: .6; stroke: var(--dsw-alias-border-l2); stroke-width: 1.5; }\n.ink-canvas path[data-active] { opacity: .9; stroke-width: 2.5; stroke: var(--dsw-alias-state-business-primary); }\n.ink-canvas article { position: absolute; display: flex; width: 180px; min-height: 76px; box-sizing: border-box; flex-direction: column; gap: 4px; padding: 10px; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); box-shadow: 0 4px 14px rgb(0 0 0 / 8%); cursor: grab; user-select: none; touch-action: none; }\n.ink-canvas article:active,\n.ink-canvas article[data-dragging] { z-index: 2; cursor: grabbing; }\n.ink-canvas article[data-selected] { z-index: 1; }\n.ink-canvas article[data-node-type=\"shot\"] { border-color: var(--dsw-alias-state-business-primary); }\n.ink-canvas article[data-selected] { box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 28%, transparent), 0 4px 14px rgb(0 0 0 / 8%); }\n.ink-canvas article small { color: var(--os-muted); text-transform: uppercase; }\n.ink-canvas article strong,\n.ink-canvas article span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ink-canvas article span { color: var(--os-muted); font-size: 10px; }\n\n[data-conversation-scroll][data-ink-layout=\"medium\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  grid-template-columns: clamp(104px, 18%, 184px) minmax(200px, 1fr) clamp(300px, 45%, 408px);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-sidebar=\"collapsed\"]:not([data-ink-layout=\"compact\"]):has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  grid-template-columns: 0 minmax(240px, 1fr) clamp(408px, 40%, 520px);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"medium\"][data-ink-sidebar=\"collapsed\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  grid-template-columns: 0 minmax(200px, 1fr) clamp(300px, 45%, 408px);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-sidebar=\"collapsed\"]:not([data-ink-layout=\"compact\"]) .ink-tree {\n  display: none;\n}\n\n[data-conversation-scroll][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  grid-template-columns: clamp(80px, 16%, 104px) minmax(0, 1fr) clamp(228px, 48%, 300px);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  overflow: hidden;\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"chat\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  overflow-y: auto;\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) .ink-editor {\n  grid-column: 1;\n  grid-row: 1;\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"] > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"] > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"chat\"] .ink-editor,\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"chat\"] .ink-tree {\n  display: none;\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .oh-game-mobile-switcher {\n  display: flex;\n  grid-column: 1;\n  grid-row: 1;\n  align-self: start;\n  justify-self: end;\n  position: sticky;\n  top: 6px;\n  margin: 6px 8px 0 0;\n  z-index: 20;\n  border-color: var(--dsw-alias-border-l1);\n  box-shadow: 0 4px 14px rgb(0 0 0 / 12%);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .oh-game-mobile-switcher button { min-width: 48px; min-height: 28px; }\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .ink-compact-bar { display: flex; flex-wrap: wrap; }\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .ink-tree > .ink-workbench-nav { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .ink-tree {\n  display: none;\n  position: absolute;\n  z-index: 16;\n  top: var(--ink-compact-bar-height, 42px);\n  left: 0;\n  width: min(240px, 78%);\n  height: calc(100% - var(--ink-compact-bar-height, 42px));\n  box-shadow: 6px 0 22px rgb(0 0 0 / 12%);\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"][data-ink-files=\"open\"][data-oh-studio-pane=\"studio\"] .ink-tree {\n  display: block;\n}\n[data-conversation-scroll][data-ink-workbench=\"story\"][data-ink-layout=\"compact\"] .ink-editor > header {\n  display: flex;\n  flex-wrap: wrap;\n  min-height: 40px;\n  padding: 4px 8px;\n  gap: 6px;\n}\n\n[data-ink-layout=\"medium\"] .ink-file-folder > summary { padding-left: min(calc(7px + var(--ink-indent, 0px)), 35px); }\n[data-ink-layout=\"medium\"] .ink-project-nav button { padding-left: min(calc(14px + var(--ink-indent, 0px)), 42px); }\n[data-ink-layout=\"medium\"] .ink-editor textarea { padding-right: 28px; padding-left: 28px; }\n\n[data-ink-layout=\"compact\"] .ink-tree { padding-inline: 4px; }\n[data-ink-layout=\"compact\"] .ink-brand { gap: 4px; padding-inline: 2px; font-size: 11px; }\n[data-ink-layout=\"compact\"] .ink-brand-cluster { gap: 4px; }\n[data-ink-layout=\"compact\"] .ink-brand-cluster strong > span { display: none; }\n[data-ink-layout=\"compact\"] .ink-kind { padding-inline: 4px; font-size: 11px; }\n[data-ink-layout=\"compact\"] .ink-brand button { width: 24px; height: 24px; }\n[data-ink-layout=\"compact\"] .ink-mode-tabs { margin-inline: 0; }\n[data-ink-layout=\"compact\"] .ink-mode-tabs button { padding-inline: 3px; font-size: 11px; }\n[data-ink-layout=\"compact\"] .ink-workbench-nav,\n[data-ink-layout=\"medium\"] .ink-workbench-nav { margin-inline: 0; }\n[data-ink-layout=\"compact\"] .ink-workbench-nav .ink-mode-tabs,\n[data-ink-layout=\"medium\"] .ink-workbench-nav .ink-mode-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }\n[data-ink-layout=\"compact\"] .ink-file-folder > summary { padding-left: min(calc(5px + var(--ink-indent, 0px)), 19px); }\n[data-ink-layout=\"compact\"] .ink-project-nav button { padding-right: 4px; padding-left: min(calc(7px + var(--ink-indent, 0px)), 21px); }\n[data-ink-layout=\"compact\"] .ink-editor > header {\n  display: grid;\n  min-height: 68px;\n  grid-template-columns: minmax(0, 1fr);\n  grid-template-rows: 24px 36px;\n  align-content: center;\n  gap: 0;\n  padding: 4px 3px;\n}\n[data-ink-layout=\"compact\"] .ink-editor-path > span { display: none; }\n[data-ink-layout=\"compact\"] .ink-editor-path > strong { display: block; font-size: 11px; line-height: 24px; }\n[data-ink-layout=\"compact\"] .ink-editor-actions { width: 100%; min-width: 0; justify-content: flex-end; gap: 4px; }\n[data-ink-layout=\"compact\"] .ink-editor-tabs { min-width: 0; flex: 1; }\n[data-ink-layout=\"compact\"] .ink-editor-tabs button { min-width: 0; padding-inline: 2px; white-space: nowrap; }\n[data-ink-layout=\"compact\"] .ink-save { flex: none; padding-inline: 4px; white-space: nowrap; font-size: 11px; }\n[data-ink-layout=\"compact\"] .ink-word-count,\n[data-ink-layout=\"compact\"] .ink-sidebar-toggle,\n[data-ink-layout=\"compact\"] .ink-chapter-steps { display: none; }\n[data-ink-layout=\"compact\"] .ink-editor textarea { padding: 16px 12px 40px; }\n[data-ink-layout=\"compact\"] .ink-markdown { padding: 18px 12px 48px; }\n[data-ink-layout=\"compact\"] .ink-jsonl-summary { padding-inline: 10px; }\n[data-ink-layout=\"compact\"] .ink-jsonl-records { padding: 8px 7px 28px; }\n[data-ink-layout=\"compact\"] .ink-jsonl summary { gap: 6px; padding-inline: 7px; }\n[data-ink-layout=\"compact\"] .ink-jsonl summary > span { display: none; }\n[data-ink-layout=\"compact\"] .ink-jsonl summary > strong { min-width: 32px; }\n[data-ink-layout=\"compact\"] .ink-jsonl summary > code,\n[data-ink-layout=\"compact\"] .ink-jsonl summary > em { display: none; }\n\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"medium\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  grid-template-columns: minmax(0, 1fr) clamp(360px, 42%, 440px);\n}\n[data-ink-workbench=\"game\"][data-ink-layout=\"medium\"] .oh-game-toolbar { grid-template-columns: auto minmax(140px, 1fr) auto; }\n\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  overflow: hidden;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) .oh-game-studio {\n  grid-column: 1;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"]\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"]\n  > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"chat\"] .oh-game-studio { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-mobile-switcher {\n  display: flex;\n  position: absolute;\n  top: 8px;\n  right: 8px;\n  z-index: 20;\n  border-color: var(--dsw-alias-border-l1);\n  box-shadow: 0 4px 14px rgb(0 0 0 / 12%);\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-mobile-switcher button { min-width: 52px; min-height: 32px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-toolbar {\n  min-height: 101px;\n  grid-template-columns: auto minmax(0, 1fr) 112px;\n  grid-template-rows: 44px 44px;\n  align-content: center;\n  gap: 5px;\n  padding: 4px 8px;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-toolbar > .oh-workbench-cluster { grid-column: 1; grid-row: 1; width: fit-content; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-project > span { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-project { grid-column: 1 / -1; grid-row: 2; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-project select { max-width: none; width: 100%; min-height: 44px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-tabs { grid-column: 2; grid-row: 1; width: fit-content; justify-self: end; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-mode-tabs button,\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-tabs button { min-height: 44px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-shell { grid-template-rows: 46px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-status button { min-height: 36px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-reload b { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-status { padding-left: 8px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-status > .oh-game-runtime-state { max-width: 40%; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-focus-hint { display: none; }\n.oh-game-runtime-state > em { display: block; overflow: hidden; min-width: 0; font-style: normal; text-overflow: ellipsis; white-space: nowrap; }\n\n/* DSH may keep its navigation drawer open at a 500 px browser viewport,\n   leaving the conversation center close to 212 px wide. The Studio publishes\n   its measured width because a container style query cannot style the\n   container itself. Row one stays clear for the 制作 / 对话 switch. */\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-toolbar {\n  min-height: 193px;\n  grid-template-columns: minmax(0, 1fr);\n  grid-template-rows: repeat(4, 44px);\n  align-content: center;\n  padding: 4px 8px;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-toolbar > .oh-workbench-cluster {\n  grid-column: 1;\n  grid-row: 2;\n  justify-self: start;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-tabs {\n  grid-column: 1;\n  grid-row: 3;\n  justify-self: start;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-project {\n  grid-column: 1;\n  grid-row: 4;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-project select {\n  width: 100%;\n  max-width: none;\n  min-height: 44px;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-status {\n  gap: 4px;\n  padding-right: 6px;\n  padding-left: 6px;\n}\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-status > .oh-game-runtime-state { max-width: 36%; }\n\n@media (prefers-reduced-motion: reduce) {\n  .oh-game-preview-shell[data-state=\"building\"] { animation: none; }\n}\n\n@media (prefers-contrast: more) {\n  .oh-game-preview-status button,\n  .oh-game-tabs,\n  .oh-game-mode-tabs,\n  .oh-game-mobile-switcher { border-width: 2px; }\n}\n[data-ink-layout=\"compact\"] .ink-production-summary { display: none; }\n[data-ink-layout=\"compact\"] .ink-production-bar { flex-wrap: wrap; padding-inline: 4px; }\n[data-ink-layout=\"compact\"] .ink-production-tabs { width: 100%; gap: 0; }\n[data-ink-layout=\"compact\"] .ink-production-tabs button { min-width: 0; flex: 1; padding-inline: 0; font-size: 11px; }\n[data-ink-layout=\"compact\"] .ink-production-meta { width: 100%; justify-content: flex-end; }\n[data-ink-layout=\"compact\"] .ink-shot-grid,\n[data-ink-layout=\"compact\"] .ink-asset-grid { grid-template-columns: minmax(0, 1fr); }\n[data-ink-layout=\"compact\"] .ink-media-library > header { align-items: stretch; flex-direction: column; }\n[data-ink-layout=\"compact\"] .ink-media-library > header > div:last-child { display: grid; grid-template-columns: minmax(0, 1fr) auto; }\n[data-ink-layout=\"compact\"] .ink-media-library input { width: 100%; }\n[data-ink-layout=\"compact\"] .ink-canvas-toolbar { flex-wrap: wrap; }\n[data-ink-layout=\"compact\"] .ink-canvas-help { flex-basis: 100%; white-space: normal; }\n[data-ink-layout=\"compact\"] .ink-canvas-controls { max-width: 100%; flex-wrap: wrap; }\n[data-ink-layout=\"compact\"] .ink-production .ink-canvas-controls button { flex: 1; }\n[data-ink-layout=\"compact\"] .ink-sequence { padding-inline: 6px; }\n[data-ink-layout=\"compact\"] .ink-sequence-summary span { display: none; }\n[data-ink-layout=\"compact\"] .ink-sequence > ol > li { grid-template-columns: 44px minmax(0, 1fr) auto; gap: 6px; padding: 6px; }\n[data-ink-layout=\"compact\"] .ink-sequence > ol > li > span { display: none; }\n[data-ink-layout=\"compact\"] .ink-sequence > ol > li .ink-media-preview,\n[data-ink-layout=\"compact\"] .ink-sequence-missing { width: 44px; height: 44px; }\n[data-ink-layout=\"compact\"] .ink-sequence-main { display: contents; }\n[data-ink-layout=\"compact\"] .ink-sequence-main select { grid-column: 1 / -1; grid-row: 2; }\n[data-ink-layout=\"compact\"] .ink-sequence-move { grid-row: 1; grid-column: 3; }\n[data-ink-layout=\"compact\"] .ink-provider-list li { grid-template-columns: 6px minmax(0, 1fr); }\n[data-ink-layout=\"compact\"] .ink-provider-list li > span { display: none; }\n[data-ink-layout=\"compact\"] .ink-provider-list li > small { grid-column: 2; }\n[data-ink-layout=\"compact\"] .ink-production-diagnostics li { grid-template-columns: minmax(0, 1fr); gap: 0; }\n[data-ink-layout=\"compact\"] .ink-status-panel > footer { flex-wrap: wrap; }\n\n/* Video mode intentionally stays a preview surface: one player, a read-only artifact view,\n   and the official DSH Conversation. It shares no nonlinear-editor or timeline runtime. */\n[data-conversation-scroll][data-ink-workbench=\"video\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  --video-stage: #0b0d10;\n  --video-stage-raised: #15181d;\n  --video-accent: var(--dsw-alias-state-business-primary);\n  --video-warning: #f4bd55;\n  --video-danger: #f06b63;\n  grid-template-columns: minmax(0, 1fr) clamp(400px, 34%, 520px);\n  overflow: hidden;\n}\n[data-conversation-scroll][data-ink-workbench=\"video\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"video\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-composer-seat] { grid-column: 2; }\n\n.oh-video-studio {\n  box-sizing: border-box;\n  display: flex;\n  grid-column: 1;\n  grid-row: 1;\n  position: sticky;\n  z-index: 9;\n  top: 0;\n  min-width: 0;\n  min-height: 0;\n  height: 100%;\n  align-self: start;\n  overflow: hidden;\n  flex-direction: column;\n  border-right: 1px solid var(--os-border);\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n}\n.oh-video-studio[hidden] { display: none; }\n.oh-video-toolbar {\n  box-sizing: border-box;\n  display: grid;\n  min-height: 100px;\n  flex: none;\n  grid-template-columns: minmax(0, 1fr) auto;\n  grid-template-rows: 40px 40px;\n  align-items: center;\n  gap: 4px 12px;\n  padding: 8px 12px 9px;\n  border-bottom: 1px solid var(--os-border);\n  background: var(--dsw-alias-bg-base);\n}\n.oh-video-mode-tabs { display: flex; width: fit-content; grid-column: 1; grid-row: 1; padding: 2px; border: 1px solid var(--os-border); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); }\n.oh-video-mode-tabs button,\n.oh-video-tabs button,\n.oh-video-version-tabs button {\n  min-height: 36px;\n  border: 0;\n  border-radius: 6px;\n  padding: 4px 8px;\n  color: var(--os-muted);\n  background: transparent;\n  cursor: pointer;\n  white-space: nowrap;\n  font: 12px/1 var(--dsw-font-family);\n}\n.oh-video-mode-tabs button { min-width: 48px; }\n.oh-video-mode-tabs button:hover,\n.oh-video-tabs button:hover,\n.oh-video-version-tabs button:hover { color: var(--dsw-alias-label-primary); }\n.oh-video-mode-tabs button[aria-selected=\"true\"],\n.oh-video-tabs button[aria-selected=\"true\"],\n.oh-video-version-tabs button[aria-selected=\"true\"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); box-shadow: 0 1px 2px rgb(0 0 0 / 9%); font-weight: 600; }\n.oh-video-project { display: flex; min-width: 0; grid-column: 1; grid-row: 2; align-items: center; gap: 9px; color: var(--os-muted); font-size: 11px; }\n.oh-video-project select {\n  width: min(100%, 440px);\n  min-width: 0;\n  min-height: 36px;\n  border: 1px solid var(--os-border);\n  border-radius: 8px;\n  padding: 6px 28px 6px 9px;\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  font: inherit;\n  font-weight: 500;\n}\n.oh-video-tabs,\n.oh-video-version-tabs { display: flex; padding: 2px; border: 1px solid var(--os-border); border-radius: 9px; }\n.oh-video-tabs { grid-column: 2; grid-row: 1; }\n.oh-video-tabs button { min-width: 56px; }\n.oh-video-panels,\n.oh-video-panels > [role=\"tabpanel\"] { display: flex; min-width: 0; min-height: 0; flex: 1; overflow: hidden; flex-direction: column; }\n.oh-video-panels > [hidden] { display: none; }\n\n.oh-video-preview-shell { display: grid; min-width: 0; min-height: 0; flex: 1; grid-template-rows: 48px minmax(0, 1fr); overflow: hidden; border-top: 2px solid var(--video-accent); background: var(--video-stage); }\n.oh-video-preview-shell[data-state=\"building\"] { border-top-color: var(--video-warning); }\n.oh-video-preview-shell[data-state=\"error\"] { border-top-color: var(--video-danger); }\n.oh-video-stagebar { display: grid; min-width: 0; grid-template-columns: auto minmax(80px, 1fr) auto; align-items: center; gap: 10px; padding: 0 10px; color: rgb(244 248 255 / 74%); background: var(--video-stage-raised); font-size: 11px; }\n.oh-video-version-tabs { border-color: rgb(255 255 255 / 13%); }\n.oh-video-version-tabs button[aria-selected=\"true\"] { color: #fff; background: rgb(255 255 255 / 12%); }\n.oh-video-preview-actions { display: flex; gap: 5px; }\n.oh-video-preview-actions button,\n.oh-video-preview-actions a { display: grid; min-width: 34px; min-height: 34px; box-sizing: border-box; place-items: center; border: 1px solid rgb(255 255 255 / 14%); border-radius: 6px; padding: 3px 8px; color: rgb(255 255 255 / 84%); background: rgb(255 255 255 / 5%); cursor: pointer; text-decoration: none; font: inherit; }\n.oh-video-preview-actions svg { width: 16px; height: 16px; }\n.oh-video-preview-actions button:hover,\n.oh-video-preview-actions a:hover { background: rgb(255 255 255 / 11%); }\n.oh-video-player-stage { display: grid; min-width: 0; min-height: 0; place-items: center; overflow: hidden; padding: 14px; background: radial-gradient(circle at 50% 40%, #1b2027, var(--video-stage) 62%); }\n.oh-video-player-stage video { display: block; width: min(100%, 1200px); height: auto; max-width: 100%; max-height: 100%; border-radius: 4px; object-fit: contain; background: #000; box-shadow: 0 16px 50px rgb(0 0 0 / 32%); }\n.oh-video-preview-shell:fullscreen { width: 100vw; height: 100vh; }\n\n.oh-video-preview-empty { display: grid; width: 100%; min-height: 0; box-sizing: border-box; flex: 1; margin: auto; place-items: center; align-content: center; gap: 9px; padding: 36px; color: rgb(244 248 255 / 70%); background: var(--video-stage); text-align: center; line-height: 1.65; }\n.oh-video-preview-empty > span { color: var(--video-accent); font-size: 32px; }\n.oh-video-preview-empty strong { color: rgb(255 255 255 / 92%); }\n.oh-video-preview-empty p { max-width: 560px; margin: 0; }\n.oh-video-preview-empty code { color: var(--dsw-alias-label-primary); }\n\n.oh-video-environment { display: grid; gap: 5px; margin-bottom: 8px; padding: 8px; border: 1px solid var(--os-border); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }\n.oh-video-environment strong { font-size: 11px; }\n.oh-video-environment span { color: var(--os-muted); font-size: 10px; }\n.oh-video-environment em { color: var(--os-muted); font-size: 10px; font-style: normal; line-height: 1.5; }\n.oh-video-environment code { font-size: 10px; }\n.oh-video-environment span::before { content: \"●\"; margin-right: 5px; color: var(--video-danger); }\n.oh-video-environment span[data-ready]::before { color: var(--dsw-alias-state-success-primary, #45b96f); }\n.oh-video-environment button { min-height: 30px; border: 1px solid var(--os-border); border-radius: 6px; color: inherit; background: var(--dsw-alias-bg-base); cursor: pointer; font: inherit; }\n\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"medium\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { grid-template-columns: minmax(0, 1fr) clamp(360px, 42%, 440px); }\n[data-ink-workbench=\"video\"][data-ink-layout=\"medium\"] .oh-video-project select { width: 100%; }\n\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { display: grid; grid-template-columns: minmax(0, 1fr); overflow: hidden; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"])\n  > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) .oh-video-studio { grid-column: 1; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"]\n  > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"studio\"]\n  > [data-composer-seat],\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"][data-oh-studio-pane=\"chat\"] .oh-video-studio { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-game-mobile-switcher { display: flex; position: absolute; top: 8px; right: 8px; z-index: 20; border-color: var(--dsw-alias-border-l1); box-shadow: 0 4px 14px rgb(0 0 0 / 12%); }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-toolbar { min-height: 142px; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: 44px 44px 38px; align-content: center; gap: 2px 6px; padding: 4px 8px; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-toolbar > .oh-workbench-cluster { grid-column: 1 / -1; grid-row: 1; width: fit-content; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-tabs { grid-column: 2; grid-row: 2; justify-self: end; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-project { grid-column: 1; grid-row: 2; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-stagebar { grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: 42px 38px; gap: 2px 6px; padding: 3px 7px; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-preview-shell { grid-template-rows: 86px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-version-tabs { grid-column: 1; grid-row: 1; }\n[data-conversation-scroll][data-ink-workbench=\"video\"][data-ink-layout=\"compact\"] .oh-video-preview-actions { grid-column: 2; grid-row: 1 / 3; }\n\n/* The short-drama studio occupies only the plugin seat. DSH keeps its own Chat,\n   Composer, model, approvals and history mounted beside this surface. */\n[data-conversation-scroll][data-ink-workbench=\"drama\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) {\n  --oh-drama-files-width: 0px;\n  --oh-drama-chat-width: 0px;\n  grid-template-columns: var(--oh-drama-files-width) minmax(0, 1fr) var(--oh-drama-chat-width);\n  grid-template-rows: var(--oh-drama-toolbar-height, 44px) minmax(0, 1fr);\n  overflow: hidden;\n}\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-oh-drama-files=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { --oh-drama-files-width: 200px; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-oh-drama-chat=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { --oh-drama-chat-width: clamp(320px, 34%, 440px); overflow-y: auto; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"drama\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-composer-seat] { grid-column: 3; grid-row: 1 / 3; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-oh-drama-chat=\"closed\"] > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-oh-drama-chat=\"closed\"] > [data-composer-seat] { display: none; }\n[data-workbench=\"drama\"] > .ink-tree { grid-column: 1; grid-row: 2; top: var(--oh-drama-toolbar-height, 44px); height: calc(var(--ink-scroll-height, 100%) - var(--oh-drama-toolbar-height, 44px)); border-top: 1px solid var(--os-border); }\n[data-workbench=\"drama\"][data-drama-files=\"closed\"] > .ink-tree { display: none; }\n[data-workbench=\"drama\"] > .ink-tree > .ink-brand { display: none; }\n[data-workbench=\"drama\"] > .ink-editor { grid-column: 2; grid-row: 2; top: var(--oh-drama-toolbar-height, 44px); height: calc(var(--ink-scroll-height, 100%) - var(--oh-drama-toolbar-height, 44px)); min-width: 0; border-left: 0; }\n[data-workbench=\"drama\"] > .ink-editor[data-drama-canvas] > header { display: none; }\n.oh-drama-workspace-toolbar { position: sticky; z-index: 12; top: 0; align-self: start; display: flex; min-width: 0; min-height: 44px; grid-column: 1 / 3; grid-row: 1 / -1; align-items: center; flex-wrap: wrap; gap: 8px 12px; box-sizing: border-box; padding: 7px 12px; border-bottom: 1px solid var(--os-border); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: 12px/1.5 var(--dsw-font-family); }\n.oh-drama-workspace-brand { display: flex; min-width: 0; align-items: center; gap: 12px; }\n.oh-drama-workspace-brand .ink-mode-tabs { margin: 0; padding: 2px; }\n.oh-drama-workspace-brand .ink-mode-tabs button { min-height: 24px; padding: 1px 7px; }\n.oh-drama-episode-picker { display: flex; min-width: 0; align-items: center; gap: 6px; color: var(--os-muted); font-size: 11px; }\n.oh-drama-episode-picker select { max-width: 150px; min-width: 72px; height: 28px; box-sizing: border-box; border: 1px solid var(--os-border); border-radius: 6px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: inherit; }\n.oh-drama-workspace-views { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--os-border); border-radius: 6px; }\n.oh-drama-workspace-views button { min-height: 24px; border: 0; border-radius: 4px; padding: 0 9px; color: var(--os-muted); background: transparent; cursor: pointer; font: inherit; font-size: 11px; }\n.oh-drama-workspace-views button[aria-selected=\"true\"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent); }\n.oh-drama-workspace-actions { display: flex; flex: 1; justify-content: flex-end; align-items: center; gap: 5px; }\n.oh-drama-workspace-actions button { min-height: 27px; box-sizing: border-box; border: 1px solid var(--os-border); border-radius: 5px; padding: 2px 8px; color: var(--os-muted); background: var(--dsw-alias-bg-base); cursor: pointer; font: inherit; font-size: 11px; white-space: nowrap; }\n.oh-drama-workspace-actions button[aria-expanded=\"true\"] { color: var(--dsw-alias-state-business-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, var(--os-border)); }\n.oh-drama-workspace-toolbar button:hover { background: var(--dsw-alias-interactive-bg-hover); }\n.oh-drama-workspace-toolbar button:focus-visible,\n.oh-drama-workspace-toolbar select:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n[data-drama-canvas] > .ink-production { overflow: hidden; }\n.ink-production-details { position: relative; flex: none; }\n.ink-production .ink-shot-list-trigger { color: var(--os-muted); }\n.ink-production .ink-shot-list-trigger[aria-pressed=\"true\"] { color: var(--dsw-alias-state-business-primary); }\n.ink-card-details { margin-top: 8px; color: var(--os-muted); font-size: 11px; }\n.ink-card-details summary { cursor: pointer; }\n.ink-card-details > :not(summary) { margin-top: 6px; }\n.ink-production:has(> .ink-canvas-shell) { height: 100%; min-height: 0; }\n.ink-production:has(> .ink-canvas-shell) .ink-production-status { position: relative; margin-top: 0; }\n.ink-production:has(> .ink-canvas-shell) .ink-status-pills { padding: 7px 12px; }\n.ink-production:has(> .ink-canvas-shell) .ink-production-details { position: absolute; z-index: 15; top: 100%; right: 12px; left: 12px; display: flex; flex-direction: column; gap: 8px; max-height: min(55vh, 420px, calc(var(--ink-scroll-height, 720px) - 120px)); overflow: auto; box-shadow: 0 6px 24px rgb(0 0 0 / 10%); }\n.ink-production:has(> .ink-canvas-shell) .ink-production-details .ink-status-panel { position: static; margin-top: 0; max-height: none; box-shadow: none; }\n.ink-canvas-shell { min-height: 240px; flex: 1 1 0; }\n.ink-canvas-viewport { background-color: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 75%, var(--dsw-alias-bg-base)); }\n.ink-canvas-toolbar { order: 2; justify-content: space-between; border-top: 1px solid var(--os-border); border-bottom: 0; background: var(--dsw-alias-bg-base); }\n.ink-canvas-help { max-width: 70%; font-size: 10px; }\n.ink-canvas-group-label { position: absolute; color: var(--dsw-alias-label-secondary); font: 500 14px/1.5 var(--dsw-font-family); white-space: nowrap; pointer-events: none; }\n.ink-canvas article.ink-canvas-node { display: flex; overflow: visible; gap: 0; padding: 0; border-color: var(--os-border); border-radius: 9px; background: var(--dsw-alias-bg-base); box-shadow: 0 2px 8px rgb(0 0 0 / 4%); cursor: default; transition: opacity .15s ease; }\n.ink-canvas article.ink-canvas-node[data-dimmed=\"true\"],\n.ink-canvas svg g[data-dimmed=\"true\"] { opacity: .25; }\n.ink-canvas article.ink-canvas-node[data-selected] { border-color: var(--dsw-alias-state-business-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent), 0 2px 8px rgb(0 0 0 / 4%); }\n.ink-canvas article.ink-canvas-node[data-node-type=\"story\"] { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-label) 18%, var(--os-border)); background: color-mix(in srgb, var(--dsw-alias-state-warn-label) 4%, var(--dsw-alias-bg-base)); }\n.ink-canvas-node-head { display: flex; min-height: 36px; flex: none; justify-content: space-between; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--os-border); border-radius: 8px 8px 0 0; cursor: grab; }\n.ink-canvas-node-head strong { color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 500; }\n.ink-canvas-node-head small { flex: none; font-size: 10px; }\n.ink-canvas-node-media { position: relative; display: flex; height: 154px; min-height: 0; flex: none; justify-content: center; align-items: center; overflow: hidden; background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-canvas-node-media img,\n.ink-canvas-node-media video { display: block; width: 100%; height: 100%; object-fit: contain; }\n.ink-canvas-node-placeholder { display: flex; width: 100%; height: 100%; justify-content: center; align-items: center; color: var(--os-muted); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 3%, var(--dsw-alias-bg-base)); font-size: 12px; }\n.ink-canvas-node-copy { min-height: 0; flex: none; overflow: hidden; margin: 10px 12px 5px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.7; white-space: pre-line; overflow-wrap: anywhere; }\n.ink-canvas-node-meta { display: flex; min-height: 20px; flex: none; align-items: center; flex-wrap: wrap; gap: 6px; padding: 0 12px; color: var(--os-muted); font-size: 10px; }\n.ink-canvas-node-actions { display: flex; min-height: 33px; flex: none; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px; margin-top: auto; padding: 6px 10px; border-top: 1px solid var(--os-border); }\n.ink-production .ink-canvas-node-actions button { min-height: 25px; border: 0; padding: 3px 5px; color: var(--dsw-alias-state-business-primary); background: transparent; font-size: 10.5px; }\n.ink-canvas-node-versions { display: flex; min-height: 32px; flex: none; align-items: center; gap: 5px; overflow-x: auto; padding: 2px 12px 6px; }\n.ink-production .ink-canvas-node-versions button { position: relative; width: 26px; height: 20px; overflow: hidden; flex: none; padding: 0; border-radius: 3px; }\n.ink-canvas-version-badge { position: absolute; inset: auto 0 0 0; padding: 0 2px; color: #fff; background: rgb(0 0 0 / 62%); font-size: 8.5px; line-height: 11px; text-align: center; pointer-events: none; }\n.ink-canvas-node-versions button[aria-pressed=\"true\"] { outline: 1px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }\n.ink-canvas-node-versions img,\n.ink-canvas-node-versions video { width: 100%; height: 100%; object-fit: cover; }\n.ink-canvas-node-versions > span { font-size: 10px; }\n.ink-canvas-context { display: flex; min-height: 38px; flex: none; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 12px; border-top: 1px solid var(--os-border); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); font-size: 11px; }\n.ink-canvas-context-copy { overflow: hidden; min-width: 0; text-overflow: ellipsis; white-space: nowrap; }\n.ink-canvas-context button { flex: none; }\n.ink-canvas .ink-canvas-node p,\n.ink-canvas .ink-canvas-node span { white-space: normal; }\n.ink-canvas .ink-canvas-node strong { min-width: 0; }\n.ink-canvas .ink-canvas-node-meta span { white-space: nowrap; }\n\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"][data-oh-drama-files=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { --oh-drama-files-width: 160px; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"][data-oh-drama-chat=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { --oh-drama-chat-width: clamp(240px, 34%, 320px); }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"] .ink-production-bar { flex-wrap: wrap; gap: 8px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"] .ink-production-tabs { min-height: 28px; flex-shrink: 0; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"] .ink-production-tabs button { white-space: nowrap; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"medium\"] .ink-production-meta { flex-wrap: wrap; white-space: nowrap; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { --oh-drama-files-width: 0px; --oh-drama-chat-width: 0px; grid-template-columns: 0 minmax(0, 1fr) 0; }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"][data-oh-drama-chat=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { grid-template-columns: 0 0 minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"][data-oh-drama-chat=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"][data-oh-drama-chat=\"open\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) > [data-composer-seat] { grid-row: 2; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-workspace-toolbar { grid-column: 1 / -1; gap: 5px 7px; padding: 6px 8px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-workspace-brand { gap: 7px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-workspace-brand .ink-mode-tabs button { padding-inline: 5px; font-size: 10px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-episode-picker > span { display: none; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-episode-picker select { max-width: 78px; min-width: 65px; font-size: 10px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-workspace-actions { flex: 1; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .oh-drama-workspace-actions button { padding-inline: 6px; font-size: 10px; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .ink-tree { position: absolute; z-index: 16; top: var(--oh-drama-toolbar-height, 44px); left: 0; width: min(220px, 70%); height: calc(100% - var(--oh-drama-toolbar-height, 44px)); box-shadow: 5px 0 18px rgb(0 0 0 / 8%); }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"][data-oh-drama-chat=\"open\"] .ink-editor,\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"][data-oh-drama-chat=\"open\"] .ink-tree { display: none; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .ink-canvas-help { display: none; }\n[data-ink-workbench=\"drama\"][data-ink-layout=\"compact\"] .ink-canvas-toolbar { justify-content: flex-start; }\n.ink-canvas-edge-label { fill: var(--dsw-alias-label-secondary); opacity: .45; paint-order: stroke; stroke: var(--dsw-alias-bg-base); stroke-width: 5px; stroke-linejoin: round; text-anchor: middle; font: 10px var(--dsw-font-family); }\n.ink-canvas-edge-label[data-active] { opacity: .9; fill: var(--dsw-alias-state-business-primary); }\n.ink-canvas g[data-edge-kind=\"sequence\"] path:not([data-active]) { opacity: .3; stroke-dasharray: 5 5; }\n.ink-canvas-node-copy > strong { display: block; margin-bottom: 5px; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; }\n.ink-canvas-node-copy > p { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; margin: 0; }\n.ink-canvas-node-head > span { flex: none; font-size: 10px; }\n.ink-canvas-context-copy > small { margin-right: 7px; color: var(--os-muted); }\n.ink-canvas-context-copy > strong { font-weight: 500; }\n.ink-canvas .ink-canvas-node-head { min-height: 50px; gap: 8px; }\n.ink-canvas-node-head > div { min-width: 0; }\n.ink-canvas-node-head > div > small { display: block; margin-bottom: 2px; font-size: 9px; }\n.ink-canvas-node-head > div > strong { display: block; overflow: hidden; font-size: 13px; line-height: 1.5; text-overflow: ellipsis; white-space: nowrap; }\n.ink-canvas-node-media { height: 136px; }\n.ink-canvas-node[data-node-type=\"asset\"] .ink-canvas-node-media { height: 124px; }\n.ink-canvas-node-copy { margin: 8px 12px 4px; line-height: 1.5; }\n.ink-canvas-node[data-node-type=\"story\"] .ink-canvas-node-copy > p { -webkit-line-clamp: 5; }\n.ink-canvas-node-actions:empty { display: none; }\n.ink-canvas-node-actions { min-height: 29px; padding-block: 4px; }\n.ink-canvas-node-versions { min-height: 27px; padding-bottom: 4px; }\n.ink-canvas-node-meta { min-height: 18px; }\n.ink-canvas-edge-label { opacity: 0; }\n.ink-canvas-edge-label[data-active] { opacity: .85; }\n.ink-canvas path:not([data-active]) { opacity: .35; }\n.oh-drama-empty-workspace { display: flex; min-height: 240px; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 32px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); font: 13px/1.8 var(--dsw-font-family); text-align: center; }\n.oh-drama-empty-workspace strong { color: var(--dsw-alias-label-primary); font-size: 17px; font-weight: 500; }\n.oh-drama-empty-workspace p { max-width: 400px; margin: 0; }\n.oh-drama-empty-workspace button { margin-top: 8px; border: 1px solid var(--os-border); border-radius: 6px; padding: 7px 14px; color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-layer-1); cursor: pointer; font: inherit; }\n\n/* Games share the host theme and conversation; only their creator seat changes. */\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-oh-game-chat=\"closed\"]:has(> [data-slot=\"conversation.session\"] > .ink-split-surface[data-open=\"true\"]) { grid-template-columns: minmax(0, 1fr) 0; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-oh-game-chat=\"closed\"] > [data-slot=\"conversation.session\"] > :not(.ink-split-surface),\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-oh-game-chat=\"closed\"] > [data-composer-seat] { display: none; }\n.oh-game-studio .oh-game-toolbar { display: flex; min-height: 56px; flex-wrap: wrap; gap: 8px 12px; padding: 9px 14px; }\n.oh-game-studio .oh-workbench-cluster { display: flex; min-width: 0; align-items: center; gap: 10px; }\n.oh-game-studio .oh-game-mode-tabs { gap: 1px; margin: 0; padding: 2px; border: 1px solid var(--os-border); border-radius: 6px; }\n.oh-game-studio .oh-game-mode-tabs button { min-width: 0; min-height: 26px; padding: 3px 7px; font-size: 11px; }\n.oh-game-studio .oh-game-project { min-width: 0; max-width: 330px; flex: 1 1 165px; }\n.oh-game-studio .oh-game-project > span { display: none; }\n.oh-game-studio .oh-game-project select { width: 100%; min-height: 32px; border-radius: 6px; font-size: 11px; }\n.oh-game-toolbar-actions { display: flex; flex: none; align-items: center; gap: 5px; }\n.oh-game-toolbar-actions > button,\n.oh-game-document-body > header button,\n.oh-game-create-empty button,\n.oh-game-design-empty > button { min-height: 30px; border: 1px solid var(--os-border); border-radius: 6px; padding: 4px 10px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); cursor: pointer; font: 11px/1.5 var(--dsw-font-family); }\n.oh-game-toolbar-actions > button:hover,\n.oh-game-document-body > header button:hover,\n.oh-game-create-empty button:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); }\n.oh-game-toolbar-actions > button[aria-expanded=\"true\"] { color: var(--dsw-alias-state-business-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, var(--os-border)); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 4%, var(--dsw-alias-bg-base)); }\n.oh-game-studio .oh-game-tabs { min-width: 0; flex: none; gap: 2px; margin-left: auto; border-radius: 6px; }\n.oh-game-studio .oh-game-tabs button { min-width: 0; min-height: 29px; padding: 4px 11px; font-size: 11px; white-space: nowrap; }\n.oh-game-studio button:focus-visible,\n.oh-game-documents select:focus-visible,\n.oh-game-documents textarea:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }\n.oh-game-play-panel { gap: 15px; box-sizing: border-box; padding: 22px 24px 14px; background: var(--dsw-alias-bg-layer-1); }\n.oh-game-play-panel > .oh-game-preview-shell { min-height: 180px; border: 1px solid var(--os-border); border-radius: 8px; grid-template-rows: 40px minmax(0, 1fr); box-shadow: 0 2px 12px rgb(0 0 0 / 3%); }\n.oh-game-play-panel > .oh-game-preview-shell[data-update=\"pending\"],\n.oh-game-play-panel > .oh-game-preview-shell[data-runtime-error] { grid-template-rows: auto 40px minmax(0, 1fr); }\n.oh-game-play-panel > .oh-game-preview-shell[data-update=\"pending\"][data-runtime-error] { grid-template-rows: auto auto 40px minmax(0, 1fr); }\n.oh-game-preview-shell:fullscreen { border: 0; border-radius: 0; width: 100%; height: 100%; }\n.oh-game-preview-status { color: var(--dsw-alias-label-secondary); border-bottom: 1px solid var(--os-border); background: var(--dsw-alias-bg-base); }\n.oh-game-preview-status button { min-height: 28px; border-color: var(--os-border); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); font-size: 10px; }\n.oh-game-preview-status button:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); }\n.oh-game-focus-hint { color: var(--dsw-alias-label-secondary); }\n.oh-game-preview-status .oh-game-device { width: 27px; padding-inline: 3px; }\n.oh-game-device[aria-pressed=\"true\"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 7%, var(--dsw-alias-bg-base)); }\n.oh-game-preview-shell[data-device=\"phone\"] .oh-game-iframe-stage { place-items: center; }\n.oh-game-preview-shell[data-device=\"phone\"] iframe { aspect-ratio: 9 / 19.5; width: auto; max-width: min(390px, 100%); height: 100%; max-height: 100%; border: 1px solid rgb(255 255 255 / 18%); border-radius: 14px; justify-self: center; align-self: center; }\n.oh-game-preview-shell:fullscreen[data-device=\"phone\"] iframe { aspect-ratio: 9 / 19.5; width: auto; max-width: min(430px, 100vw); height: 100%; max-height: 100%; }\n.oh-game-new-version { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 13px; color: var(--dsw-alias-label-primary); border-bottom: 1px solid var(--os-border); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 5%, var(--dsw-alias-bg-base)); }\n.oh-game-new-version > div { min-width: 0; display: flex; flex-direction: column; gap: 4px; }\n.oh-game-new-version strong { font-size: 11px; font-weight: 500; }\n.oh-game-new-version span { color: var(--dsw-alias-label-secondary); font-size: 10px; }\n.oh-game-new-version > button { flex: none; min-height: 29px; border: 1px solid var(--os-border); border-radius: 5px; padding: 3px 9px; color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-base); font: 11px var(--dsw-font-family); cursor: pointer; }\n.oh-game-play-panel .oh-game-preview-empty { color: var(--dsw-alias-label-secondary); border-radius: 8px; background: var(--dsw-alias-bg-base); }\n.oh-game-documents { display: flex; flex: 1; min-height: 0; overflow: hidden; background: var(--dsw-alias-bg-base); }\n.oh-game-documents > nav { width: 178px; min-width: 0; flex: none; overflow: auto; box-sizing: border-box; padding: 21px 10px; border-right: 1px solid var(--os-border); background: var(--dsw-alias-bg-layer-1); }\n.oh-game-documents nav button { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 6px; min-height: 34px; border: 0; border-radius: 5px; padding: 8px 9px; color: var(--dsw-alias-label-secondary); background: transparent; text-align: left; font: 11px/1.7 var(--dsw-font-family); cursor: pointer; overflow-wrap: anywhere; }\n.oh-game-documents nav button[aria-current=\"page\"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 7%, transparent); }\n.oh-game-documents nav button > i { width: 5px; height: 5px; flex: none; border-radius: 50%; background: var(--dsw-alias-state-business-primary); }\n.oh-game-documents nav details { margin-top: 17px; color: var(--dsw-alias-label-secondary); font-size: 10px; }\n.oh-game-documents nav summary { padding: 8px; cursor: pointer; }\n.oh-game-document-body { display: flex; min-height: 0; min-width: 0; flex: 1; flex-direction: column; overflow: auto; }\n.oh-game-document-body > header { display: flex; flex: none; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 23px 26px 20px; border-bottom: 1px solid var(--os-border); }\n.oh-game-document-body > header h2 { margin: 0; color: var(--dsw-alias-label-primary); font-size: 19px; font-weight: 550; line-height: 1.5; }\n.oh-game-document-body > header > div:last-child { display: flex; align-items: center; gap: 6px; }\n.oh-game-draft-label { display: block; margin-top: 8px; color: var(--dsw-alias-label-secondary); font-size: 10px; }\n.oh-game-document-body > textarea { display: block; box-sizing: border-box; width: 100%; min-height: 240px; flex: 1; resize: none; border: 0; padding: 24px 28px 40px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: 13px/1.9 var(--dsw-font-family); outline-offset: -3px; }\n.oh-game-document-body > .ink-markdown { min-width: 0; overflow: visible; padding: 24px 28px 35px; font-size: 13px; }\n.oh-game-document-source { flex: none; padding: 15px 27px 20px; border-top: 1px solid var(--os-border); color: var(--dsw-alias-label-secondary); font-size: 10px; }\n.oh-game-document-source summary { cursor: pointer; }\n.oh-game-document-source code { display: block; margin-top: 12px; overflow-wrap: anywhere; }\n.oh-game-doc-picker { display: none; }\n.oh-game-create-empty { display: flex; min-height: 0; flex: 1; overflow: auto; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box; gap: 17px; padding: 35px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-1); text-align: center; }\n.oh-game-create-empty > span { display: grid; width: 64px; height: 64px; place-items: center; border: 1px solid var(--os-border); border-radius: 18px; color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-base); font-size: 31px; }\n.oh-game-create-empty > small { font-size: 11px; }\n.oh-game-create-empty h2 { margin: 0; color: var(--dsw-alias-label-primary); font-weight: 500; font-size: 24px; line-height: 1.8; }\n.oh-game-create-empty p { margin: 0; font-size: 12px; line-height: 2; }\n.oh-game-create-empty > div { display: flex; justify-content: center; flex-wrap: wrap; gap: 9px; }\n.oh-game-create-empty .oh-game-primary { padding: 8px 15px; border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-static-white, white); background: var(--dsw-alias-state-business-primary); }\n.oh-game-studio[data-oh-game-narrow] .oh-game-play-panel { gap: 12px; padding: 15px 10px 10px; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-documents { flex-direction: column; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-documents > nav { display: none; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-doc-picker { display: flex; flex: none; align-items: center; gap: 8px; padding: 10px; color: var(--dsw-alias-label-secondary); font-size: 10px; }\n.oh-game-doc-picker select { width: 100%; min-width: 0; flex: 1; border: 1px solid var(--os-border); border-radius: 5px; padding: 5px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: inherit; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-document-body > header { padding: 15px 13px; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-document-body > header h2 { font-size: 16px; }\n.oh-game-studio[data-oh-game-narrow] .oh-game-document-body > textarea,\n.oh-game-studio[data-oh-game-narrow] .oh-game-document-body > .ink-markdown { padding: 18px 13px; }\n/* 制作/对话 owns the chat drawer toggle below 720px; keep the workspace refresh button reachable. */\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-chat-toggle { display: none; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-toolbar { min-height: 0; padding: 9px 10px; gap: 7px 9px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-toolbar > .oh-workbench-cluster { width: calc(100% - 128px); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-toolbar { min-height: 0; padding: 51px 10px 9px; gap: 7px 9px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-toolbar > .oh-workbench-cluster { width: 100%; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-mode-tabs button,\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-tabs button { min-height: 31px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-project { min-width: 0; max-width: none; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-project select { min-height: 32px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-play-panel > .oh-game-preview-shell { grid-template-rows: 40px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-play-panel > .oh-game-preview-shell[data-update=\"pending\"],\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-play-panel > .oh-game-preview-shell[data-runtime-error] { grid-template-rows: auto 40px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-play-panel > .oh-game-preview-shell[data-update=\"pending\"][data-runtime-error] { grid-template-rows: auto auto 40px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-status button { min-height: 28px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-preview-status { gap: 5px; padding-inline: 7px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-status { flex-wrap: wrap; align-content: center; padding-block: 4px; }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-shell { grid-template-rows: 72px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-shell[data-update=\"pending\"],\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-shell[data-runtime-error] { grid-template-rows: auto 72px minmax(0, 1fr); }\n[data-conversation-scroll][data-ink-workbench=\"game\"][data-ink-layout=\"compact\"] .oh-game-studio[data-oh-game-narrow] .oh-game-preview-shell[data-update=\"pending\"][data-runtime-error] { grid-template-rows: auto auto 72px minmax(0, 1fr); }\n\n.ink-context-fallback { position:fixed;z-index:30;left:18px;bottom:18px;box-sizing:border-box;width:min(400px,calc(100vw - 36px));max-height:45dvh;overflow:auto;padding:16px;border:1px solid var(--dsw-alias-border-l2,#dbe2ed);border-radius:10px;box-shadow:0 8px 32px rgb(0 0 0 / 14%);color:var(--dsw-alias-label-primary,#222);background:var(--dsw-alias-bg-base,#fff);font:12px/1.8 var(--dsw-font-family,system-ui); }\n.ink-context-fallback header { display:flex;align-items:center;justify-content:space-between;gap:15px; }.ink-context-fallback strong { font-size:13px; }.ink-context-fallback button { cursor:pointer;border:1px solid var(--dsw-alias-border-l2,#dbe2ed);border-radius:5px;padding:4px 9px;color:inherit;background:var(--dsw-alias-bg-layer-1,#f6f7fa);font:inherit; }.ink-context-fallback header button { border:0;background:transparent;font-size:18px; }.ink-context-fallback p { margin:9px 0;color:var(--dsw-alias-label-secondary,#697386); }.ink-context-fallback summary { margin-top:10px;cursor:pointer; }.ink-context-fallback pre { white-space:pre-wrap;overflow-wrap:anywhere;font:inherit; }.ink-context-fallback button:focus-visible,.ink-context-fallback summary:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#668be3);outline-offset:2px; }\n\n.oh-confirm-inline { display: inline-flex; align-items: center; gap: 6px; }\n.oh-confirm-danger { border-color: var(--dsw-alias-state-error-primary) !important; color: var(--dsw-alias-state-error-primary) !important; background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-base)) !important; font-weight: 600; }\n.oh-confirm-cancel { opacity: .82; }\n.oh-canvas-controls-sep { width: 1px; height: 14px; margin-inline: 2px; background: var(--os-border); flex: none; }\n.oh-canvas-filter-empty { position: absolute; inset: 12px auto auto 50%; transform: translateX(-50%); z-index: 4; display: inline-flex; align-items: center; gap: 10px; padding: 6px 12px; border: 1px solid var(--os-border); border-radius: 999px; background: var(--dsw-alias-bg-base); box-shadow: 0 4px 16px rgb(0 0 0 / 10%); font-size: 12px; color: var(--os-muted); }\n.oh-canvas-filter-empty button { cursor: pointer; border: 1px solid var(--os-border); border-radius: 999px; padding: 2px 10px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); font: inherit; }\n.ink-collapsed-nav { display: inline-flex; align-items: center; gap: 4px; flex: none; }\n.ink-collapsed-nav > button { cursor: pointer; border: 1px solid var(--os-border); border-radius: 5px; padding: 3px 7px; color: var(--dsw-alias-label-secondary); background: transparent; font: inherit; line-height: 1.2; }\n.ink-collapsed-nav > button:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); }\n.ink-error { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }\n.ink-error > button { cursor: pointer; flex: none; border: 1px solid currentcolor; border-radius: 5px; padding: 2px 8px; color: inherit; background: transparent; font: inherit; }\n\n/* ── third column: the conversation ──────────────────────────────────────\n   Upstream's third column is DSH's native chat, so its stylesheet has no\n   rules for one. This block draws it with the same tokens (and the same\n   serif-free UI font) so the three columns read as one surface. */\n.ink-chat{\n  display:flex;flex-direction:column;min-width:0;min-height:0;\n  background:var(--dsw-specific-sidebar-fill);\n}\n.ink-chat-head{\n  display:flex;align-items:center;gap:8px;\n  padding:10px 12px;border-bottom:1px solid var(--os-border);\n  font:12px/1.4 var(--dsw-font-family);color:var(--os-muted);\n}\n.ink-chat-head strong{color:var(--dsw-alias-label-primary);font-weight:600;font-size:12.5px}\n.ink-chat-log{\n  flex:1;min-height:0;overflow:auto;padding:12px;\n  display:flex;flex-direction:column;gap:10px;\n  font:13px/1.7 var(--dsw-font-family);color:var(--dsw-alias-label-primary);\n}\n.ink-chat-msg{white-space:pre-wrap;overflow-wrap:anywhere;border-radius:10px;padding:8px 10px;max-width:100%}\n.ink-chat-msg[data-role=\"user\"]{background:var(--os-accent-soft);align-self:flex-end;max-width:92%}\n.ink-chat-msg[data-role=\"assistant\"]{background:var(--dsw-alias-bg-layer-1)}\n.ink-chat-msg[data-role=\"system\"]{background:transparent;color:var(--os-muted);font-size:12px;padding:2px 4px}\n.ink-chat-hint{\n  margin:auto;text-align:center;color:var(--os-muted);\n  font:13px/1.9 var(--dsw-font-family);padding:0 16px;\n}\n.ink-chat-form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--os-border)}\n.ink-chat-form textarea{\n  flex:1;min-height:60px;max-height:160px;resize:vertical;\n  border:1px solid var(--os-border);border-radius:10px;padding:8px 10px;\n  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);\n  font:13px/1.6 var(--dsw-font-family);outline:none;\n}\n.ink-chat-form textarea:focus{border-color:var(--os-accent)}\n.ink-chat-form button{\n  align-self:flex-end;border:1px solid var(--os-border);border-radius:999px;\n  padding:6px 14px;background:var(--os-accent-soft);color:var(--dsw-alias-label-primary);\n  font:12px/1.4 var(--dsw-font-family);cursor:pointer;\n}\n.ink-chat-form button:disabled{opacity:.5;cursor:default}\n/* 书目选择器：每本书一个会话，切书就切会话。 */\n.ink-book-picker{\n  max-width: 130px; min-width: 0; overflow: hidden;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 2px 6px; text-overflow: ellipsis;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 11px/1.6 var(--dsw-font-family); cursor: pointer;\n}\n.ink-chat-warn{ color: var(--dsw-alias-state-error-primary); font-size: 11px; }\n/* ── 参考小说库 ────────────────────────────────────────────────────────── */\n.ink-brand-actions button[data-on=\"true\"]{\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-button-ghost-active-fill);\n}\n.ink-ref-form{\n  display: grid; gap: 6px; padding: 8px 8px 10px;\n  border-bottom: 1px solid var(--os-border); margin-bottom: 6px;\n}\n.ink-ref-form input{\n  width: 100%; box-sizing: border-box; min-height: 26px;\n  border: 1px solid var(--os-border); border-radius: 5px;\n  padding: 3px 7px; color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-bg-base); font: 11px/1.5 var(--dsw-font-family);\n}\n.ink-ref-form button{\n  min-height: 26px; border: 1px solid var(--os-border); border-radius: 5px;\n  padding: 3px 8px; cursor: pointer; font: 11px/1.5 var(--dsw-font-family);\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n}\n.ink-ref-form button:disabled{ opacity: .5; cursor: default; }\n.ink-ref-view{ display: flex; flex-direction: column; min-height: 0; flex: 1; }\n.ink-ref-bar{\n  display: flex; align-items: center; gap: 8px; flex: none;\n  padding: 7px 12px; border-bottom: 1px solid var(--os-border);\n  font: 12px/1.5 var(--dsw-font-family); color: var(--os-muted);\n}\n.ink-ref-bar strong{ color: var(--dsw-alias-label-primary); font-weight: 600; }\n.ink-ref-bar button{\n  min-height: 26px; border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 3px 10px; cursor: pointer; font: 11px/1.5 var(--dsw-font-family);\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n}\n.ink-ref-bar button:hover{ background: var(--dsw-alias-bg-layer-1); }\n/* 贯穿顶栏：四个工作台（小说/短剧/互动游戏/视频解说）在这里切换。 */\n.ink-topbar{\n  grid-column: 1 / -1;\n  grid-row: 1;\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 6px 12px;\n  border-bottom: 1px solid var(--os-border);\n  background: var(--dsw-specific-sidebar-fill);\n}\n/* 小说下面的两个分区：项目 / 素材库 */\n.ink-subtabs{\n  display: flex; gap: 4px; padding: 6px 8px;\n  border-bottom: 1px solid var(--os-border);\n}\n.ink-subtabs button{\n  flex: 1; min-height: 26px;\n  border: 1px solid transparent; border-radius: 6px;\n  padding: 3px 8px; cursor: pointer;\n  color: var(--os-muted); background: transparent;\n  font: 12px/1.5 var(--dsw-font-family);\n}\n.ink-subtabs button:hover{ color: var(--dsw-alias-label-primary); }\n.ink-subtabs button[aria-selected=\"true\"]{\n  color: var(--dsw-alias-label-primary);\n  background: var(--dsw-alias-button-ghost-active-fill);\n  border-color: var(--os-border);\n  font-weight: 500;\n}\n/* 右栏头部：模型 / 技能选择器 */\n.ink-model-picker,\n.ink-skill-picker{\n  max-width: 132px; min-width: 0; overflow: hidden;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  padding: 2px 4px; text-overflow: ellipsis;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 11px/1.6 var(--dsw-font-family); cursor: pointer;\n}\n.ink-skill-picker{ max-width: 108px; }\n/* 右栏头部：标题一行，模型/技能换到第二行，避免把书名挤断。 */\n.ink-chat-head{ flex-wrap: wrap; row-gap: 6px; align-content: center; }\n.ink-chat-head > strong{ flex: none; white-space: nowrap; }\n.ink-chat-head > span{ flex: 1 1 60px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n/* 模型组合框：可搜索的模型筛选 */\n.ink-model-combo{ position: relative; flex: none; }\n.ink-model-pop{\n  position: absolute; right: 0; top: calc(100% + 4px); z-index: 40;\n  width: min(330px, 88vw); display: flex; flex-direction: column; gap: 0;\n  border: 1px solid var(--os-border); border-radius: 8px;\n  background: var(--dsw-alias-bg-base);\n  box-shadow: 0 10px 28px rgb(0 0 0 / 45%);\n  overflow: hidden;\n}\n.ink-model-search{\n  flex: none; margin: 8px 8px 6px; min-height: 28px;\n  border: 1px solid var(--os-border); border-radius: 6px; padding: 3px 8px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1, transparent);\n  font: 12px/1.5 var(--dsw-font-family); outline: none;\n}\n.ink-model-search:focus{ border-color: var(--os-accent); }\n.ink-model-list{ flex: 1 1 auto; min-height: 0; max-height: 320px; overflow-y: auto; padding: 0 4px 8px; }\n.ink-model-list button{\n  display: flex; width: 100%; align-items: baseline; justify-content: space-between;\n  gap: 8px; border: 0; border-radius: 6px; padding: 6px 8px; cursor: pointer;\n  color: var(--dsw-alias-label-primary); background: transparent;\n  font: 12px/1.5 var(--dsw-font-family); text-align: left;\n}\n.ink-model-list button:hover{ background: var(--dsw-alias-button-ghost-active-fill); }\n.ink-model-list button[data-on=\"true\"]{ color: var(--os-accent); font-weight: 600; }\n.ink-model-list button > span{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.ink-model-list button > small{ flex: none; color: var(--os-muted); font-size: 10px; }\n.ink-model-empty{ padding: 14px 10px; color: var(--os-muted); font-size: 12px; text-align: center; }\n.ink-model-count{\n  flex: none; padding: 5px 10px 7px; border-top: 1px solid var(--os-border);\n  color: var(--os-muted); font-size: 11px;\n}\n/* 技能组合框：与模型一致的可搜索下拉 */\n.ink-skill-combo{ position: relative; flex: none; }\n.ink-skill-pop{ width: min(300px, 86vw); }\n/* 新建书：品牌行下面一条输入 */\n.ink-newbook{\n  display: flex; gap: 6px; padding: 6px 8px;\n  border-bottom: 1px solid var(--os-border);\n}\n.ink-newbook input{\n  flex: 1; min-width: 0; min-height: 26px;\n  border: 1px solid var(--os-border); border-radius: 6px; padding: 3px 8px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 12px/1.5 var(--dsw-font-family); outline: none;\n}\n.ink-newbook input:focus{ border-color: var(--os-accent); }\n.ink-newbook button{\n  flex: none; min-height: 26px; padding: 3px 10px; cursor: pointer;\n  border: 1px solid var(--os-border); border-radius: 6px;\n  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);\n  font: 12px/1.5 var(--dsw-font-family);\n}\n.ink-newbook button:disabled{ opacity: .5; cursor: default; }\n/* 素材库计数：说明它是全局的 */\n.ink-ref-count{\n  padding: 6px 10px; color: var(--os-muted); font-size: 11px;\n  border-bottom: 1px solid var(--os-border);\n}\n/* 选文件：顶部先给出当前目录（可换行，永远看得见），下面才是列表 */\n.ink-ref-pick{display:flex;gap:6px;align-items:center}\n.ink-ref-pick input{flex:1;min-width:0}\n.ink-ref-pick button{flex:none;width:auto}\n.ink-ref-dialog{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:rgb(0 0 0 / 46%);outline:none}\n.ink-ref-window{display:flex;flex-direction:column;width:min(560px,92vw);max-height:min(520px,82vh);overflow:hidden;border:1px solid var(--os-border);border-radius:10px;background:var(--dsw-alias-bg-base);box-shadow:0 24px 64px rgb(0 0 0 / 55%)}\n.ink-ref-title{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid var(--os-border)}\n.ink-ref-title strong{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}\n.ink-ref-close{width:24px;height:24px;flex:none;border:0;border-radius:5px;color:var(--os-muted);background:transparent;cursor:pointer;font:16px/1 var(--dsw-font-family)}\n.ink-ref-close:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-ref-path{flex:1;min-width:0;height:24px;box-sizing:border-box;border:1px solid var(--os-border);border-radius:5px;padding:1px 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.4 var(--os-mono);outline:none}\n.ink-ref-path:focus{border-color:var(--os-accent)}\n.ink-ref-places{display:flex;flex:none;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-places > span{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-places select{flex:1;min-width:0;min-height:24px;border:1px solid var(--os-border);border-radius:5px;padding:1px 6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.5 var(--dsw-font-family)}\n.ink-ref-dir{display:flex;flex:none;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-dir button{flex:none;width:auto;min-height:24px;padding:2px 10px;border:1px solid var(--os-border);border-radius:5px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);cursor:pointer;font:11.5px/1.4 var(--dsw-font-family)}\n.ink-ref-dir button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ref-dir button:disabled{opacity:.45;cursor:default}\n.ink-ref-dir small{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-list{flex:1;min-height:200px;overflow:auto;padding:6px}\n.ink-ref-list button{display:flex;width:100%;min-height:28px;align-items:center;justify-content:space-between;gap:10px;border:0;border-radius:5px;padding:4px 9px;color:var(--dsw-alias-label-primary);background:transparent;text-align:left;font:12.5px/1.5 var(--dsw-font-family);cursor:pointer}\n.ink-ref-list button > span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-ref-list button small{flex:none;color:var(--os-muted);font-size:10.5px}\n.ink-ref-list button:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-ref-list button[data-on=\"true\"]{background:color-mix(in srgb,var(--os-accent) 18%,transparent);font-weight:600}\n.ink-ref-foot{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:9px 12px;border-top:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1)}\n.ink-ref-foot > span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--os-muted);font-size:11px}\n.ink-ref-foot > div{display:flex;flex:none;gap:8px}\n.ink-ref-foot button{min-height:26px;padding:2px 16px;border:1px solid var(--os-border);border-radius:6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);cursor:pointer;font:11.5px/1.5 var(--dsw-font-family)}\n.ink-ref-foot button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ref-foot button:disabled{opacity:.45;cursor:default}\n.ink-ref-foot .ink-ref-open{border-color:var(--os-accent);color:var(--dsw-alias-bg-base);background:var(--os-accent)}\n.ink-ref-foot .ink-ref-open:disabled{border-color:var(--os-border);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base)}\n.ink-ref-browse-empty{padding:10px 8px;color:var(--os-muted);font-size:11px;text-align:center}\n.ink-ctx-toggle{border:1px solid var(--os-border);border-radius:6px;padding:3px 11px;color:var(--os-muted);background:var(--dsw-alias-bg-layer-1);cursor:pointer;font:11px/1.5 var(--dsw-font-family);white-space:nowrap}\n.ink-ctx-toggle:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}\n.ink-ctx-toggle[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent);background:color-mix(in srgb, var(--os-accent) 12%, transparent)}\n.ink-ctx{flex:none;display:flex;flex-direction:column;gap:3px;max-height:40%;overflow:auto;padding:8px 12px;border-bottom:1px solid var(--os-border);background:var(--dsw-alias-bg-layer-1);font:11.5px/1.6 var(--dsw-font-family);color:var(--dsw-alias-label-primary)}\n.ink-ctx-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:3px}\n.ink-ctx-head span{color:var(--os-muted);font-size:10.5px}\n.ink-ctx-line{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:1px 0}\n.ink-ctx-line span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-ctx-line small{flex:none;color:var(--os-muted);font-size:10px}\n.ink-ctx-constraints{margin-top:5px;padding-top:5px;border-top:1px dashed var(--os-border);display:flex;flex-direction:column;gap:2px}\n.ink-ctx-constraints > strong{font-size:10.5px;color:var(--os-accent)}\n.ink-brandbar{grid-column:1/-1;grid-row:1;display:flex;align-items:center;gap:10px;padding:0 132px 0 14px;border-bottom:1px solid var(--os-border);background:linear-gradient(90deg,color-mix(in srgb,var(--os-accent) 9%,transparent),transparent 45%)}\n.ink-logo{display:grid;place-items:center;width:22px;height:22px;flex:none;border-radius:7px;background:color-mix(in srgb,var(--os-accent) 18%,transparent);color:var(--os-accent);font-size:12px;line-height:1}\n.ink-brandname{display:flex;align-items:baseline;gap:8px;min-width:0;flex:none}\n.ink-brandname b{font-size:14px;font-weight:600;letter-spacing:.16em;color:var(--dsw-alias-label-primary)}\n.ink-brandname i{font-style:normal;font-size:10.5px;letter-spacing:.05em;color:var(--os-muted)}\n.ink-brandspacer{flex:1;min-width:8px}\n.ink-brandstatus{min-width:0;max-width:52%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--os-muted);padding-left:10px;border-left:1px solid var(--os-border)}\n.ink-review{display:flex;flex-direction:column;gap:9px}\n.ink-review-head{display:flex;align-items:center;gap:8px}\n.ink-review-title{display:flex;align-items:baseline;gap:6px;min-width:0;flex:1}\n.ink-review-title b{font-size:12px;color:var(--dsw-alias-label-primary)}\n.ink-review-title span{font-size:11px;color:var(--os-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-dev{flex:none;padding:1px 7px;border-radius:999px;font-size:10px;border:1px solid var(--os-border);color:var(--os-muted)}\n.ink-dev[data-degree='major']{color:#ff8f8f;border-color:#ff8f8f66;background:#ff8f8f14}\n.ink-dev[data-degree='minor']{color:#ffc46b;border-color:#ffc46b66;background:#ffc46b14}\n.ink-dev[data-degree='none']{color:#6ff0c4;border-color:#6ff0c466;background:#6ff0c414}\n.ink-review-counts{display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--os-muted)}\n.ink-review-counts span{padding:1px 6px;border-radius:5px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 6%,transparent)}\n.ink-review-counts span[data-sev='high']{color:#ff8f8f;background:#ff8f8f14}\n.ink-review-counts span[data-sev='medium']{color:#ffc46b;background:#ffc46b14}\n.ink-review-counts span[data-sev='low']{color:var(--os-muted)}\n.ink-review-group{display:flex;flex-direction:column;gap:5px}\n.ink-review-gname{display:flex;align-items:center;gap:6px;font-size:10.5px;letter-spacing:.06em;color:var(--os-muted);padding-bottom:3px;border-bottom:1px dashed var(--os-border)}\n.ink-review-gname small{opacity:.7}\n.ink-obs{display:flex;gap:7px;padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent);border-left:2px solid var(--os-border)}\n.ink-obs[data-sev='high']{border-left-color:#ff8f8f}\n.ink-obs[data-sev='medium']{border-left-color:#ffc46b}\n.ink-obs[data-sev='low']{border-left-color:var(--os-border)}\n.ink-obs-sev{flex:none;font-size:9.5px;line-height:16px;width:16px;height:16px;text-align:center;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent);color:var(--os-muted)}\n.ink-obs[data-sev='high'] .ink-obs-sev{color:#ff8f8f;background:#ff8f8f1a}\n.ink-obs[data-sev='medium'] .ink-obs-sev{color:#ffc46b;background:#ffc46b1a}\n.ink-obs-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}\n.ink-obs-body p{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-label-primary)}\n.ink-obs-body blockquote{margin:0;padding:3px 8px;border-left:2px solid var(--os-border);font-size:10.5px;line-height:1.55;color:var(--os-muted);background:color-mix(in srgb,var(--dsw-alias-label-primary) 3%,transparent);border-radius:0 4px 4px 0}\n.ink-review-overall{font-size:11px;line-height:1.6;color:var(--os-muted);padding:6px 8px;border-radius:6px;background:color-mix(in srgb,var(--os-accent) 6%,transparent)}\n.ink-review-dev{font-size:10.5px;color:var(--os-muted)}\n.ink-review-dev summary{cursor:pointer;padding:3px 0;color:var(--os-muted)}\n.ink-dev-item{padding:4px 8px;margin-top:4px;border-radius:5px;line-height:1.55;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 4%,transparent)}\n.ink-dev-item[data-kind='miss']{border-left:2px solid #ff8f8f}\n.ink-dev-item[data-kind='add']{border-left:2px solid #6fb8ff}\n.ink-danger{color:#ff8f8f}\n.ink-danger:hover{background:#ff8f8f1a}\n.ink-tools{display:flex;align-items:center;gap:8px;flex:none;margin-left:6px;padding-left:10px;border-left:1px solid var(--os-border)}\n.ink-ctx-head button.ink-ctx-close{margin-left:auto;border:0;background:transparent;color:var(--os-muted);cursor:pointer;font-size:14px;line-height:1;padding:0 2px}\n.ink-ctx-actions{display:flex;gap:4px;flex:none}\n.ink-ctx-actions button,.ink-ctx-run{border:1px solid var(--os-border);border-radius:4px;padding:1px 7px;color:var(--dsw-alias-label-primary);background:transparent;cursor:pointer;font:10.5px/1.6 var(--dsw-font-family)}\n.ink-ctx-run{align-self:flex-start;margin-bottom:4px}\n.ink-ctx-actions button:hover,.ink-ctx-run:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-obs[data-sev=\"high\"] span{color:#f87171}\n.ink-obs[data-sev=\"medium\"] span{color:#fbbf24}\n.ink-obs[data-sev=\"low\"] span{color:var(--os-muted)}\n.ink-diff{margin-top:6px;border-top:1px dashed var(--os-border);padding-top:6px}\n.ink-diff pre{margin:4px 0 0;max-height:260px;overflow:auto;padding:6px 8px;border-radius:4px;background:var(--dsw-alias-markdown-code-block);color:var(--dsw-alias-label-primary);font:10.5px/1.5 var(--os-mono);white-space:pre-wrap}\n.ink-model-scope{display:flex;align-items:center;gap:6px;padding:0 8px 6px}\n.ink-model-scope button{border:1px solid var(--os-border);border-radius:999px;padding:2px 10px;color:var(--os-muted);background:transparent;cursor:pointer;font:11px/1.6 var(--dsw-font-family)}\n.ink-model-scope button[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent);background:color-mix(in srgb, var(--os-accent) 10%, transparent)}\n.ink-model-scope span{margin-left:auto;color:var(--os-muted);font-size:10px}\n.ink-model-row{display:flex;align-items:center;gap:2px;border-radius:6px}\n.ink-model-row:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-model-row[data-on=\"true\"] .ink-model-pick{color:var(--os-accent);font-weight:600}\n.ink-model-pick{display:flex;flex:1;min-width:0;align-items:baseline;justify-content:space-between;gap:8px;border:0;border-radius:6px;padding:6px 8px;color:inherit;background:transparent;cursor:pointer;font:12px/1.5 var(--dsw-font-family);text-align:left}\n.ink-model-pick > span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.ink-model-pick > small{flex:none;color:var(--os-muted);font-size:10px}\n.ink-model-star{flex:none;width:26px;height:26px;border:0;border-radius:6px;color:var(--os-muted);background:transparent;cursor:pointer;font-size:13px;line-height:1}\n.ink-model-star:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}\n.ink-model-star[data-on=\"true\"]{color:#fbbf24}\n.ink-model-list .ink-model-row{display:flex;width:100%;align-items:center}\n.ink-model-list .ink-model-pick{flex:1 1 auto;width:auto;min-width:0}\n.ink-model-list .ink-model-star{width:26px;height:26px;flex:0 0 auto}\n.ink-more{position:relative;flex:none}\n.ink-more-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:45;display:flex;flex-direction:column;gap:2px;min-width:110px;padding:5px;border:1px solid var(--os-border);border-radius:8px;background:var(--dsw-alias-bg-base);box-shadow:0 10px 28px rgb(0 0 0 / 45%)}\n.ink-more-menu button{border:0;border-radius:5px;padding:5px 9px;color:var(--dsw-alias-label-primary);background:transparent;text-align:left;cursor:pointer;font:12px/1.5 var(--dsw-font-family)}\n.ink-more-menu button:hover{background:var(--dsw-alias-button-ghost-active-fill)}\n.ink-more-menu button[data-on=\"true\"]{color:var(--os-accent)}\n.ink-idea-form{display:flex;gap:6px;margin-bottom:5px}\n.ink-idea-form input{flex:1;min-width:0;min-height:26px;border:1px solid var(--os-border);border-radius:5px;padding:2px 8px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11.5px/1.5 var(--dsw-font-family);outline:none}\n.ink-idea-form button{flex:none;border:1px solid var(--os-border);border-radius:5px;padding:2px 9px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);cursor:pointer;font:11.5px/1.5 var(--dsw-font-family)}\n.ink-aux{display:flex;flex-direction:column;gap:4px;padding:0 0 6px;border-bottom:1px dashed var(--os-border);margin-bottom:5px}\n.ink-aux-row{display:flex;align-items:center;gap:8px}\n.ink-aux span{color:var(--os-muted);font-size:10.5px;flex:none;min-width:48px}\n.ink-aux select{flex:1;min-width:0;min-height:24px;border:1px solid var(--os-border);border-radius:5px;padding:1px 6px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:11px/1.5 var(--dsw-font-family)}\n.ink-more-custom{margin-top:3px;border-top:1px solid var(--os-border)!important;border-radius:0 0 5px 5px!important;color:var(--os-muted)!important}\n.ink-ctx-run[data-on=\"true\"]{color:var(--os-accent);border-color:var(--os-accent)}\n"

// Upstream WORKBENCH_MODES order and labels.
const WORKBENCHES = [
  { id: 'story', label: '小说' },
  { id: 'drama', label: '短剧' },
  { id: 'game', label: '互动游戏' },
  { id: 'video', label: '视频解说' }
]

// Workbenches this port can read today. The other three tabs stay visible (the
// original has four) and state what is still missing instead of pretending.
// INK 插件自带的写作技能（右栏「技能」下拉直接用）。
const OH_SKILLS = [
  { name: "browser-cdp", label: "browser-cdp · 浏览器 CDP 控制" },
  { name: "game-build", label: "game-build · 游戏构建执行" },
  { name: "game-design", label: "game-design · 游戏策划与美术方向" },
  { name: "game-qa", label: "game-qa · 游戏实机盲玩与运行验收" },
  { name: "novel-game-analyze", label: "novel-game-analyze · 小说游戏化拆书" },
  { name: "novel-to-game", label: "novel-to-game · 把任意语言的原始小说、拆文库或写作工程转成忠于原著、可在" },
  { name: "short-drama", label: "short-drama · 创建或继续短剧、漫剧项目，处理全局配置、制作形态选型、视觉定" },
  { name: "short-drama-assets", label: "short-drama-assets · 从短剧剧本拆解并维护人物、造型、场景、道具、角" },
  { name: "short-drama-breakdown", label: "short-drama-breakdown · 拆解对标短剧或漫剧成片，测量集长、镜长、" },
  { name: "short-drama-develop", label: "short-drama-develop · 漫剧点子、梗概、已拆解的原著材料或多集完整剧" },
  { name: "short-drama-edit", label: "short-drama-edit · 将已生成的短剧镜头与配音剪成成片，编写剪辑单并完成" },
  { name: "short-drama-image-prompts", label: "short-drama-image-prompts · 道具设定图、视觉定调测试图、状态" },
  { name: "short-drama-novel-analyze", label: "short-drama-novel-analyze · 拆解长篇小说、连载网文或多章原著" },
  { name: "short-drama-produce", label: "short-drama-produce · 在创作者明确确认后，单条或按批调用已配置接口" },
  { name: "short-drama-review", label: "short-drama-review · 独立审查短剧原著拆解、对标拆解、大纲、剧本、视" },
  { name: "short-drama-storyboard", label: "short-drama-storyboard · 把短剧剧本和视觉设定拆成切镜有据、调度" },
  { name: "short-drama-video-prompts", label: "short-drama-video-prompts · 把短剧分镜和首帧写成可直接复制的" },
  { name: "short-drama-write", label: "short-drama-write · 编写、修订或格式化可拍摄的短剧与漫剧单集" },
  { name: "story", label: "story · 网络小说工具箱主入口" },
  { name: "story-cover", label: "story-cover · 小说封面生成与提示词设计" },
  { name: "story-deslop", label: "story-deslop · 网文去AI味" },
  { name: "story-import", label: "story-import · 逆向导入已有小说" },
  { name: "story-long-analyze", label: "story-long-analyze · 长篇网文拆文" },
  { name: "story-long-scan", label: "story-long-scan · 长篇网文扫榜" },
  { name: "story-long-write", label: "story-long-write · 长篇网文规划与写作" },
  { name: "story-publish", label: "story-publish · 小说发布准备：调用即生成并保存发布资料，缺失字段留空；按" },
  { name: "story-review", label: "story-review · 多视角对抗式审查" },
  { name: "story-setup", label: "story-setup · 网文写作工具集基础设施部署与检查" },
  { name: "story-short-analyze", label: "story-short-analyze · 短篇网文拆文" },
  { name: "story-short-scan", label: "story-short-scan · 短篇网文扫榜" },
  { name: "story-short-write", label: "story-short-write · 短篇网文写作" },
  { name: "video-recap", label: "video-recap · 通用视频剪辑与解说制作技能：用极简原子" },
  { name: "video-reference", label: "video-reference · 按需拆解优秀成片：本地实测镜头节奏、响度密度并抽帧拼" }
]

const BOOK_SESSIONS_KEY = 'ink.book-sessions.v1'
// 素材库是全局的，自己一条会话；用保留名，避免和真实书名撞。
const REFERENCE_SESSION_KEY = '@reference'
// 写作台会话默认跟随桌面端当前激活的智能体；右栏「智能体」下拉可以指定一个固定 profile，
// 选择只记在本机 localStorage（换 profile 就换一条会话）。
const SESSION_PROFILE_KEY = 'ink.session.profile'
const DEFAULT_SESSION_PROFILE = ''

function loadBookSessions() {
  try { return JSON.parse(localStorage.getItem(BOOK_SESSIONS_KEY) || '{}') } catch (err) { return {} }
}

function saveBookSessions(map) {
  try { localStorage.setItem(BOOK_SESSIONS_KEY, JSON.stringify(map)) } catch (err) { /* ignore */ }
}

/** One Hermes session per (profile, book): created on first use, resumed afterwards. */
async function ensureBookSession(book, cwd, profile) {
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
      saveBookSessions(map)
      return map[key]
    } catch (err) { /* stored session gone: fall through and create a new one */ }
  }
  const created = await host.request('session.create', {
    cols: 120,
    cwd,
    source: 'desktop',
    title: '写作台·' + (book === REFERENCE_SESSION_KEY ? '素材库' : book),
    ...owner
  })
  map[key] = { runtime: created.session_id, stored: created.stored_session_id }
  saveBookSessions(map)
  return map[key]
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
    if (!res.ok) throw new Error((await res.text()) || res.statusText)
    return res.json()
  })
}

/** 命名空间兜底：先试上次成功的基址，404/未知插件时换另一个再试一次。 */
function missingRoute(err) {
  const text = String((err && (err.message || err)) || '')
  return /404|not found|unknown|no such plugin/i.test(text)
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

/** 「第235章 标题」→ 235；取不到返回 0。 */
function chapterNoOf(title) {
  const m = /第0*(\d+)章/.exec(title || '')
  return m ? Number(m[1]) : 0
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

function groupFiles(files) {
  const groups = new Map()
  for (const file of files) {
    const dir = dirname(file.display || file.path) || '.'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(file)
  }
  return [...groups.entries()].map(([dir, list]) => [
    dir,
    [...list].sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }))
  ])
}

/** 正文/*.md in numeric order — the upstream chapter nav walks this list. */
function humanSize(bytes) {
  const kb = Math.max(1, Math.round((Number(bytes) || 0) / 1024))
  return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'
}

function chapterNav(files, selected) {
  const chapters = files
    .filter(file => file.path.startsWith('正文/') && file.path.endsWith('.md'))
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN', { numeric: true }))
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
const escapeHtml = text =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inline(text) {
  let out = escapeHtml(text)
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>')
  return out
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
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) {
      closeList()
      continue
    }
    if (/^\s*```/.test(line)) {
      closeList()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      closeList()
      const level = heading[1].length
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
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

/* ── the workbench ────────────────────────────────────────────────────────── */

function Workbench() {
  const [workbench, setWorkbench] = useState('story')
  const [files, setFiles] = useState([])
  const [selected, setSelected] = useState(null)
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState('')
  const [editorMode, setEditorMode] = useState('source')
  const [filesOpen, setFilesOpen] = useState(true)
  const [justSaved, setJustSaved] = useState(false)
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
  const [auxProvider, auxModelName] = useMemo(() => {
    const raw = auditModel || ''
    const cut = raw.indexOf('|')
    return cut < 0 ? [raw, ''] : [raw.slice(0, cut), raw.slice(cut + 1)]
  }, [auditModel])
  const auxModelChoices = useMemo(() => {
    const entry = auxModels.find(item => item.id === auxProvider)
    if (!entry) return []
    const listed = Array.isArray(entry.models) ? entry.models : []
    if (entry.model && !listed.includes(entry.model)) return [entry.model, ...listed]
    return listed.length ? listed : (entry.model ? [entry.model] : [])
  }, [auxModels, auxProvider])
  const pickAuxProvider = useCallback(id => {
    if (!id) { pickAuditModel(''); return }
    const entry = auxModels.find(item => item.id === id)
    const listed = (entry && Array.isArray(entry.models)) ? entry.models : []
    const keep = id === auxProvider && listed.includes(auxModelName) ? auxModelName : ''
    const model = keep || (entry && entry.model) || listed[0] || ''
    pickAuditModel(model ? id + '|' + model : '')
  }, [auxModels, auxProvider, auxModelName, pickAuditModel])
  const [books, setBooks] = useState([])
  const [book, setBook] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [sessionProfile, setSessionProfile] = useState(() => {
    try { return localStorage.getItem(SESSION_PROFILE_KEY) || DEFAULT_SESSION_PROFILE } catch (err) { return DEFAULT_SESSION_PROFILE }
  })
  const [profiles, setProfiles] = useState([])
  const [streamText, setStreamText] = useState('')
  const [modelRoute, setModelRoute] = useState(null)
  const [modelChoices, setModelChoices] = useState([])
  const [modelBusy, setModelBusy] = useState(false)
  const [skillPick, setSkillPick] = useState('')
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
  const savedTimer = useRef(null)

  const dirty = content !== saved
  const textRef = useRef(content)
  const savedRef = useRef(saved)
  textRef.current = content
  savedRef.current = saved

  // The upstream stylesheet is injected once; the pane then renders exactly the
  // markup it styles.
  useEffect(() => {
    if (document.getElementById(STYLE_ID)) return
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
  }, [])

  const workspace = WORKSPACE_FOR[workbench]

  const reload = useCallback(async () => {
    if (!PORTED.has(workbench)) return
    setBusy(true)
    try {
      const tree = await api(`/tree?ws=${workspace}`)
      // AGENTS.md 是插件写给 agent 的说明书，不属于用户文件树
      const prune = nodes => (nodes || []).filter(node => node.name !== 'AGENTS.md')
        .map(node => (node.children ? { ...node, children: prune(node.children) } : node))
      setFiles(flatten(prune(tree.entries)))
      rootRef2.current = tree.root || ''
      const found = (tree.entries || []).filter(entry => entry.dir).map(entry => entry.name)
      setBooks(found)
      setBook(current => (current && found.includes(current) ? current : (found[0] || '')))
      setError(null)
    } catch (err) {
      setError(String(err.message || err))
    } finally {
      setBusy(false)
    }
  }, [workbench, workspace])

  useEffect(() => { void reload() }, [reload])
  const deleteBook = useCallback(async () => {
    if (!book) return
    const ok = window.confirm('删除整本书「' + book + '」？\n目录下所有文件都会被删掉，不能撤销。')
    if (!ok) return
    setBusy(true)
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, book } })
      const map = loadBookSessions()
      delete map[book]
      saveBookSessions(map)
      setBook('')
      setSelected(null)
      setContent('')
      setSaved('')
      await reload()
      setError(null)
    } catch (err) {
      setError('删除失败：' + String((err && err.message) || err))
    } finally {
      setBusy(false)
    }
  }, [book, workspace, reload])

  const deleteFile = useCallback(async path => {
    if (!workspace || !path) return
    const name = path.split('/').pop()
    const ok = window.confirm('删除「' + name + '」？\n会同时删掉它的历史版本，不能撤销。')
    if (!ok) return
    try {
      await api('/delete', { method: 'POST', body: { ws: workspace, path } })
      if (selected === path) {
        setSelected(null)
        setContent('')
        setSaved('')
      }
      await reload()
      setError(null)
    } catch (err) {
      setError('删除失败：' + String((err && err.message) || err))
    }
  }, [workspace, selected, reload])

  const createBook = useCallback(async () => {
    const name = newBookName.trim()
    if (!name) return
    setBusy(true)
    try {
      // 写第一笔就会建目录，后端顺带补 AGENTS.md
      await api('/file', {
        method: 'PUT',
        body: { ws: workspace, path: name + '/大纲/总纲.md', content: '# ' + name + ' 总纲\n\n- 一句话主线：\n- 主要矛盾：\n' }
      })
      setNewBookOpen(false)
      setNewBookName('')
      setSelected(null)
      setContent('')
      setSaved('')
      await reload()
      setBook(name)
      setError(null)
    } catch (err) {
      setError('新建书失败：' + String(err.message || err))
    } finally {
      setBusy(false)
    }
  }, [newBookName, workspace, reload])


  const open = useCallback(async path => {
    try {
      const file = await api(`/file?ws=${workspace}&path=${encodeURIComponent(path)}`)
      setSelected(file.path)
      setContent(file.content || '')
      setSaved(file.content || '')
      try {
        localStorage.setItem('ink.last.' + workspace + '.' + (book || 'default'), file.path)
      } catch (err) { /* ignore */ }
    } catch (err) {
      setError(String(err.message || err))
    }
  }, [workspace, book])

  // 重开写作台时回到上次读的那一篇（按 工作区 + 书 记），省得每次重新点。
  const restoredRef = useRef('')
  useEffect(() => {
    if (selected !== null || files.length === 0) return
    const key = 'ink.last.' + workspace + '.' + (book || 'default')
    if (restoredRef.current === key) return
    restoredRef.current = key
    let last = ''
    try { last = localStorage.getItem(key) || '' } catch (err) { last = '' }
    const hit = last && files.find(file => file.path === last)
    if (hit) void open(hit.path)
  }, [files, selected, workspace, book, open])

  const save = useCallback(async () => {
    if (!selected) return
    setBusy(true)
    try {
      await api('/file', { method: 'PUT', body: { ws: workspace, path: selected, content } })
      setSaved(content)
      setJustSaved(true)
      clearTimeout(savedTimer.current)
      savedTimer.current = setTimeout(() => setJustSaved(false), 2000)
      void reload()
    } catch (err) {
      setError(String(err.message || err))
    } finally {
      setBusy(false)
    }
  }, [selected, workspace, content, reload])

  const onKeyDown = useCallback(event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault()
      void save()
    }
  }, [save])


  // Drag a seam: the two side columns are independent, the editor keeps the
  // remainder. Widths survive a reload (localStorage) like the pane splitter.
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
      setError('参考库读取失败：' + String(err.message || err))
    } finally {
      setRefBusy(false)
    }
  }, [])

  useEffect(() => {
    if (leftView === 'reference') void loadReference()
  }, [leftView, loadReference])

  const openReference = useCallback(async (bookName, path) => {
    try {
      const entry = await api('/reference/file?book=' + encodeURIComponent(bookName) + '&path=' + encodeURIComponent(path))
      setRefEntry({ book: bookName, path, content: entry.content || '' })
    } catch (err) {
      setError('参考条目读取失败：' + String(err.message || err))
    }
  }, [])

  const attachReference = useCallback(() => {
    if (!refEntry) return
    // 只插一条引用，不把全文灌进输入框；需要原文时让 agent 自己去素材库取。
    const ref = refEntry.book + '/' + refEntry.path
    const block = '\n\n【参考素材】' + ref +
      '\n（要原文时用 ink_workspace 工具 read，workspace="reference"，path="' + ref + '"，不要凭空引用）\n'
    setDraft(current => current + block)
    setRefEntry(null)
  }, [refEntry])

  const importReference = useCallback(async () => {
    if (!refEntry) return
    const targetBook = book || refEntry.book
    setRefBusy(true)
    try {
      await api('/reference/import', {
        method: 'POST',
        body: { book: refEntry.book, path: refEntry.path, workspace, target_book: targetBook }
      })
      setError(null)
      void reload()
    } catch (err) {
      setError('导入失败：' + String(err.message || err))
    } finally {
      setRefBusy(false)
    }
  }, [refEntry, book, workspace, reload])

  // Each book owns one Hermes session: resume it, then show its history.
  // 素材库是全局的，用自己那条会话（标题「写作台·素材库」），不依附任何一本书。
  const sessionOwner = leftView === 'reference' ? REFERENCE_SESSION_KEY : book
  useEffect(() => {
    if (!sessionOwner) return
    let alive = true
    setSessionError(null)
    setSessionId('')
    setMessages([])
    ;(async () => {
      try {
        const root = rootRef2.current
        const isReference = sessionOwner === REFERENCE_SESSION_KEY
        const cwd = root && !isReference ? root + '/' + book : (root || undefined)
        const record = await ensureBookSession(sessionOwner, cwd, sessionProfile)
        if (!alive) return
        setSessionId(record.runtime)
        const history = await readBookHistory(record.runtime)
        if (!alive) return
        setMessages(history)
      } catch (err) {
        if (alive) setSessionError('会话建立失败：' + String(err.message || err))
      }
    })()
    return () => { alive = false }
  }, [sessionOwner, book, sessionProfile])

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

  // 模型与技能：右栏是这个书的真实 Hermes 会话，所以 /model 是会话级切换。
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const options = await hostApi('/api/model/options?explicit_only=1')
        if (!alive) return
        const flat = []
        for (const provider of options.providers || []) {
          for (const model of provider.models || []) {
            flat.push({ provider: provider.slug, providerName: provider.name || provider.slug, model })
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
          let saved = null
          try { saved = JSON.parse(localStorage.getItem('ink.model.' + (book || 'default')) || 'null') } catch (err) { saved = null }
          setModelRoute(saved && saved.model ? saved : { provider, model })
        }
      } catch (err) { /* ignore */ }
    })()
    return () => { alive = false }
  }, [])

  const switchModel = useCallback(async (provider, model) => {
    if (!model) return
    setModelBusy(true)
    try {
      if (sessionId) {
        const command = '/model ' + model + (provider ? ' --provider ' + provider : '')
        await host.request('slash.exec', { session_id: sessionId, command })
      }
      setModelRoute({ provider, model })
      try { localStorage.setItem('ink.model.' + (book || 'default'), JSON.stringify({ provider, model })) } catch (err) { /* ignore */ }
      setError(null)
    } catch (err) {
      setError('切换模型失败：' + String(err.message || err))
    } finally {
      setModelBusy(false)
    }
  }, [sessionId])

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
    setSkillPick('')
    setDraft(current => (current ? `/${name} ` + current : `/${name} `))
  }, [])

  // Live text: the gateway streams deltas for this session; show them while the
  // durable history catches up (the poll below still lands the final answer).
  useEffect(() => {
    if (!sessionId) return
    const dispose = host.onEvent('*', event => {
      if (!event || typeof event !== 'object') return
      const sid = event.session_id || event.sessionId || (event.payload && event.payload.session_id)
      if (sid && sid !== sessionId) return
      if (event.type === 'message.start') setStreamText('')
      if (event.type === 'message.delta') {
        const text = (event.payload && event.payload.text) || ''
        if (text) setStreamText(current => current + text)
      }
    })
    return () => { try { dispose() } catch (err) { /* already gone */ } }
  }, [sessionId])

  // Third column: the conversation. It goes through the plugin backend, so the
  // page never touches the gateway key; the open file rides along as context.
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
    setDraft('')
    setStreamText('')
    setMessages(current => [...current, { role: 'user', text: prompt }])
    setSending(true)
    setWaited(0)
    const startedAt = Date.now()
    const ticker = setInterval(() => setWaited(Math.round((Date.now() - startedAt) / 1000)), 1000)
    try {
      await host.request('prompt.submit', {
        session_id: sessionId,
        submission_id: 'ohs-' + Date.now(),
        text: prompt
      })
      // The gateway streams deltas to the transcript; the book column reads the
      // durable history, so poll until the assistant answer lands.
      const before = messages.length
      let answered = false
      for (let attempt = 0; attempt < 90; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 2000))
        const history = await readBookHistory(sessionId)
        const hasAnswer = history.length > before && history[history.length - 1].role === 'assistant'
        setMessages(history)
        if (hasAnswer) { answered = true; break }
      }
      if (!answered) {
        setMessages(current => [...current, {
          role: 'system',
          text: '等了 3 分钟还没拿到回复。任务可能仍在后台跑（工具多时会这样），过一会儿点一下书目录的 ↻ 刷新，或直接问一句「刚才那件事做完了吗」。'
        }])
      }
    } catch (err) {
      setMessages(current => [...current, { role: 'system', text: '发送失败：' + String(err.message || err) }])
    } finally {
      clearInterval(ticker)
      setSending(false)
      setWaited(0)
      setStreamText('')
    }
  }, [draft, sending, sessionId, messages.length])

  const openBrowse = useCallback(async target => {
    setRefPick(null)
    setRefBrowse(current => ({ ...(current || {}), loading: true, error: null }))
    try {
      const data = await api('/browse?path=' + encodeURIComponent(target || ''))
      setRefBrowse({ ...data, loading: false, error: null })
    } catch (err) {
      setRefBrowse(current => ({ ...(current || {}), loading: false, error: String(err.message || err) }))
    }
  }, [])

  const pickRefFile = useCallback(file => {
    if (!file) return
    setRefSource(file.path)
    setRefBookName(current => (current.trim() ? current : file.name.replace(/\.[^.]+$/, '')))
    setRefPick(null)
    setRefBrowse(null)
  }, [])

  const chapterNo = useCallback(value => {
    const match = /第0*(\d+)章/.exec(value || '')
    return match ? Number(match[1]) : 0
  }, [])

  const openPanel = useCallback(async kind => {
    if (panel && panel.kind === kind) {
      setPanel(null)
      return
    }
    if (kind === 'tools') {
      setPanel({ kind })
      return
    }
    setPanel({ kind, loading: true })
    const base = '?ws=' + workspace + '&book=' + encodeURIComponent(book)
    try {
      let data
      if (kind === 'hist') {
        data = await api('/versions' + base + '&path=' + encodeURIComponent(selected || ''))
      } else if (kind === 'review' || kind === 'pacing') {
        data = await api('/review' + base)
      } else if (kind === 'usage') {
        if (!sessionId) {
          setPanel({ kind, error: '这本书还没有会话，先发一句话再来看用量' })
          return
        }
        data = await api('/usage?session=' + encodeURIComponent(sessionId))
      } else if (kind === 'volume') {
        data = await api('/volume' + base)
      } else if (kind === 'ideas') {
        data = await api('/ideas' + base + '&chapter=' + chapterNo(selected))
      } else if (kind === 'style') {
        data = await api('/style' + base)
      } else if (kind === 'boards') {
        data = await api('/boards' + base)
      } else {
        data = await api('/context' + base + '&path=' + encodeURIComponent(selected || ''))
      }
      setPanel({ kind, data })
    } catch (err) {
      setPanel({ kind, error: String(err.message || err) })
    }
  }, [panel, workspace, book, selected, sessionId, chapterNo])

  const runAudit = useCallback(async kind => {
    const chapter = chapterNo(selected)
    if (!chapter) {
      setPanel({ kind, error: '先打开一章正文（文件名里有「第NNN章」）' })
      return
    }
    setPanel({ kind, loading: true })
    try {
      const body = { ws: workspace, book, chapter, model: auditModel }
      const data = kind === 'pacing' ? await api('/pacing', { method: 'POST', body }) : await api('/review', { method: 'POST', body })
      setPanel({ kind, data, chapter })
    } catch (err) {
      setPanel({ kind, error: String(err.message || err) })
    }
  }, [chapterNo, selected, workspace, book, auditModel])

  const runTool = useCallback(async kind => {
    setPanel({ kind, loading: true })
    try {
      if (kind === 'volume') {
        const data = await api('/volume', { method: 'POST', body: { ws: workspace, book, model: auditModel } })
        const list = await api('/volume?ws=' + workspace + '&book=' + encodeURIComponent(book))
        setPanel({ kind: 'volume', data: list, fresh: data.volume })
      } else if (kind === 'style') {
        const data = await api('/style', { method: 'POST', body: { ws: workspace, book, model: auditModel } })
        setPanel({ kind: 'style', data })
      }
    } catch (err) {
      setPanel({ kind, error: String(err.message || err) })
    }
  }, [workspace, book, auditModel])

  const addIdea = useCallback(async () => {
    const text = ideaDraft.trim()
    if (!text) return
    try {
      await api('/idea', { method: 'POST', body: { ws: workspace, book, action: 'add', text, placed_chapter: chapterNo(selected) } })
      setIdeaDraft('')
      const data = await api('/ideas?ws=' + workspace + '&book=' + encodeURIComponent(book) + '&chapter=' + chapterNo(selected))
      setPanel({ kind: 'ideas', data })
    } catch (err) {
      setPanel(current => ({ ...(current || {}), error: String(err.message || err) }))
    }
  }, [ideaDraft, workspace, book, selected, chapterNo])

  const markIdea = useCallback(async (id, action) => {
    try {
      await api('/idea', { method: 'POST', body: { ws: workspace, book, action, id, chapter: chapterNo(selected) } })
      const data = await api('/ideas?ws=' + workspace + '&book=' + encodeURIComponent(book) + '&chapter=' + chapterNo(selected))
      setPanel({ kind: 'ideas', data })
    } catch (err) {
      setPanel(current => ({ ...(current || {}), error: String(err.message || err) }))
    }
  }, [workspace, book, selected, chapterNo])

  const openDiff = useCallback(async name => {
    setPanel(current => ({ ...(current || {}), diffLoading: name }))
    try {
      const query = '?ws=' + workspace + '&book=' + encodeURIComponent(book)
        + '&path=' + encodeURIComponent(selected || '') + '&name=' + encodeURIComponent(name)
      const data = await api('/version-diff' + query)
      setPanel(current => ({ ...(current || {}), diffLoading: null, diff: { name, ...data } }))
    } catch (err) {
      setPanel(current => ({ ...(current || {}), diffLoading: null, diff: null, error: String(err.message || err) }))
    }
  }, [workspace, book, selected])

  const restoreVersion = useCallback(async name => {
    try {
      await api('/restore', { method: 'POST', body: { ws: workspace, book, path: selected, name } })
      const file = await api('/file?ws=' + workspace + '&path=' + encodeURIComponent(selected || ''))
      setContent(file.content || '')
      setSaved(file.content || '')
      const data = await api('/versions?ws=' + workspace + '&book=' + encodeURIComponent(book)
        + '&path=' + encodeURIComponent(selected || ''))
      setPanel({ kind: 'hist', data, diff: null })
    } catch (err) {
      setPanel(current => ({ ...(current || {}), error: String(err.message || err) }))
    }
  }, [workspace, book, selected])

  const startAnalysis = useCallback(() => {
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
  }, [refSource, refBookName, send])


  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight
  }, [messages])

  // The agent writes through the ink_workspace tool; the pane follows the
  // disk and never overwrites an unsaved draft.
  useEffect(() => {
    if (!selected || !PORTED.has(workbench)) return
    const timer = setInterval(async () => {
      try {
        const file = await api(`/file?ws=${workspace}&path=${encodeURIComponent(selected)}`)
        if (textRef.current === savedRef.current && (file.content || '') !== savedRef.current) {
          setContent(file.content || '')
          setSaved(file.content || '')
        }
      } catch (err) { /* transient */ }
    }, 3000)
    return () => clearInterval(timer)
  }, [selected, workspace, workbench])

  const groups = useMemo(() => {
    const prefix = book ? book + '/' : ''
    // AGENTS.md 是给 Agent 的约定文件，不当稿子列出来
    const scoped = (prefix ? files.filter(file => file.path.startsWith(prefix)) : files)
      .filter(file => basename(file.path) !== 'AGENTS.md')
      .map(file => ({ ...file, display: prefix ? file.path.slice(prefix.length) : file.path }))
    return groupFiles(scoped)
  }, [files, book])
  const nav = useMemo(() => chapterNav(files, selected), [files, selected])
  const wordCount = useMemo(() => (content.match(/[\u4e00-\u9fa5]/g) || []).length, [content])
  const markdown = selected ? /\.(md|markdown)$/i.test(selected) : false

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
              jsx('button', { type: 'button', disabled: refBusy, onClick: () => void importReference(), children: '导入项目' }),
              jsx('button', { type: 'button', onClick: () => setRefEntry(null), children: '关闭' })
            ]
          }),
          jsx('div', {
            className: 'ink-markdown',
            dangerouslySetInnerHTML: { __html: renderMarkdown(refEntry.content) }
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
      return jsx('div', {
        className: 'ink-empty',
        children: jsx('p', { children: '从左边选一篇打开；这个工作区还是空的就让 Agent 写第一笔（/story 或 /story-long-write）。' })
      })
    }
    if (editorMode === 'preview' && markdown) {
      return jsxs('div', {
        children: [
          jsx('div', {
            className: 'ink-markdown',
            dangerouslySetInnerHTML: { __html: renderMarkdown(content) }
          }),
          nav.index !== undefined ? jsxs('nav', {
            className: 'ink-chapter-nav',
            'aria-label': '章节切换',
            children: [
              jsx('button', { type: 'button', disabled: nav.prev === undefined, onClick: () => { if (nav.prev) void open(nav.prev) }, children: '← 上一章' }),
              jsx('span', { children: `第 ${nav.index + 1} / ${nav.total} 章` }),
              jsx('button', { type: 'button', disabled: nav.next === undefined, onClick: () => { if (nav.next) void open(nav.next) }, children: '下一章 →' })
            ]
          }) : null
        ]
      })
    }
    return jsx('textarea', {
      value: content,
      'data-format': 'prose',
      onChange: event => setContent(event.target.value),
      onKeyDown,
      spellCheck: false
    })
  })()

  return jsx('div', {
    className: 'ink-host',
    ref: hostRef,
    style: { '--os-tree-w': treeW + 'px', '--os-chat-w': chatW + 'px' },
    'data-workbench': workbench,
    'data-story-files': filesOpen ? 'open' : 'closed',
    children: [
      jsxs('div', {
        className: 'ink-brandbar',
        children: [
          jsx('span', { className: 'ink-logo', children: '✦' }),
          jsxs('span', { className: 'ink-brandname', children: [
            jsx('b', { children: 'Ink' }),
            jsx('i', { children: '长篇小说工作台' })
          ] }),
          jsx('span', {
            className: 'ink-brandstatus',
            children: book
              ? book + (selected ? ' · ' + selected.split('/').pop().replace(/\.md$/, '') : '')
                + ' · ' + wordCount.toLocaleString('zh-Hans-CN') + ' 字'
              : '未选择书目'
          }),
          jsx('span', { className: 'ink-brandspacer' })
        ]
      }),
      jsxs('div', {
      className: 'ink-split-surface',
      'data-open': 'true',
      'data-workbench': workbench,
      'data-story-files': filesOpen ? 'open' : 'closed',
      children: [
        jsxs('aside', {
          className: 'ink-tree',
          style: { gridColumn: 1, gridRow: 2 },
          children: [
            jsxs('div', {
              className: 'ink-brand',
              children: [
                jsxs('span', {
                  className: 'ink-brand-cluster',
                  children: [
                    jsx('strong', { children: jsxs('span', { children: ['✦ ', jsx('span', { children: 'Ink' })] }) }),
                    books.length > 0
                      ? jsx('select', {
                          className: 'ink-book-picker',
                          value: book,
                          title: '切换书目（每本书一个 Hermes 会话，切书就切会话）',
                          onChange: event => {
                            const next = event.target.value
                            setSelected(null)
                            setContent('')
                            setSaved('')
                            setBook(next)
                          },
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
                      onClick: () => { setNewBookName(''); setNewBookOpen(open => !open) },
                      children: '＋'
                    }),
                    jsx('button', {
                      type: 'button',
                      onClick: () => { void reload(); if (leftView === 'reference') void loadReference() },
                      title: '刷新',
                      'aria-label': '刷新',
                      children: '↻'
                    }),
                    book
                      ? jsx('button', {
                          type: 'button',
                          className: 'ink-danger',
                          disabled: busy,
                          title: '删除这本书（连同目录下所有文件）',
                          'aria-label': '删除这本书',
                          onClick: () => void deleteBook(),
                          children: '🗑'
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
                        if (event.key === 'Enter') void createBook()
                        if (event.key === 'Escape') setNewBookOpen(false)
                      }
                    }),
                    jsx('button', {
                      type: 'button',
                      disabled: busy || !newBookName.trim(),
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
                onClick: () => setLeftView(id),
                children: label
              }, id))
            }),
            error !== null ? jsxs('div', {
              className: 'ink-error',
              role: 'alert',
              children: [
                jsx('span', { children: error }),
                jsx('button', { type: 'button', onClick: () => void reload(), children: '重试' })
              ]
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
                    reference
                      ? jsx('div', {
                          className: 'ink-ref-count',
                          children: '全局素材库 · ' + reference.books.length + ' 本书 · '
                            + reference.books.reduce((total, item) => total + item.entries.length, 0) + ' 条'
                        })
                      : null,
                    refBusy ? jsx('div', { className: 'ink-warning', children: '读取中…' }) : null,
                    reference === null
                      ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '素材库是全局的（四个工作台共用）。把要拆解的小说放进 _reference/<书名>/，或用下面「拆解原文」。' }) })
                      : (reference.books.length === 0
                          ? jsx('div', { className: 'ink-empty', children: jsx('p', { children: '还没有拆解结果。' }) })
                          : reference.books.map(bookItem => {
                              const query = refFilter.trim().toLowerCase()
                              const hits = bookItem.entries.filter(entry => !query
                                || entry.title.toLowerCase().includes(query)
                                || String(chapterNoOf(entry.title)).includes(query))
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
                                style: {
                                  display: 'flex', width: '100%', boxSizing: 'border-box',
                                  alignItems: 'baseline', gap: '6px',
                                  padding: '3px 8px', minHeight: '22px', lineHeight: '1.5',
                                  border: 0, borderRadius: '5px', background: 'transparent',
                                  color: 'inherit', textAlign: 'left', cursor: 'pointer',
                                  font: '11.5px/1.5 inherit'
                                },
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
                                  jsx('input', {
                                    className: 'ink-ref-search',
                                    value: refFilter,
                                    placeholder: '筛选：章号或标题…',
                                    onChange: event => setRefFilter(event.target.value),
                                    style: {
                                      width: '100%', boxSizing: 'border-box', minHeight: '24px',
                                      margin: '2px 0 6px', padding: '2px 7px',
                                      border: '1px solid var(--os-border)', borderRadius: '5px',
                                      color: 'inherit', background: 'var(--dsw-alias-bg-base)',
                                      font: '11px/1.5 inherit', outline: 'none'
                                    }
                                  }),
                                  kinds.length === 0
                                    ? jsx('div', { className: 'ink-ref-browse-empty', children: '没有匹配的素材' })
                                    : kinds.map(kind => {
                                        const rows = byKind.get(kind)
                                        const sections = kind === '章节摘要' ? chunkChapters(rows) : [['', rows]]
                                        return jsxs('details', {
                                          className: 'ink-file-folder',
                                          open: kind !== '章节摘要',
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
              : jsx('nav', {
              className: 'ink-project-nav',
              'aria-label': '小说项目文件',
              children: groups.map(([dir, list]) => jsxs('details', {
                className: 'ink-file-group',
                open: true,
                children: [
                  jsxs('summary', { children: [dir, jsx('span', { children: list.length })] }),
                  list.map(file => jsx('button', {
                    type: 'button',
                    'data-selected': file.path === selected ? 'true' : undefined,
                    title: file.display || file.path,
                    onClick: () => void open(file.path),
                    children: basename(file.display || file.path)
                  }, file.path))
                ]
              }, dir))
            })
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          style: { gridColumn: 2, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整文件树宽度',
          onMouseDown: startDrag('tree')
        }),
        jsxs('main', {
          className: 'ink-editor',
          style: { gridColumn: 3, gridRow: 2 },
          children: [
            jsxs('header', {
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
                        tabIndex: editorMode === mode ? 0 : -1,
                        onClick: () => setEditorMode(mode),
                        children: label
                      }, mode))
                    }) : null,
                    jsxs('div', {
                      className: 'ink-tools',
                      children: [
                        ...TOOL_ITEMS.filter(item => toolPins.includes(item.kind)).map(item => jsx('button', {
                          type: 'button',
                          className: 'ink-ctx-toggle',
                          'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                          title: item.title,
                          disabled: item.needsFile ? selected === null : false,
                          onClick: () => void openPanel(item.kind),
                          children: item.label
                        }, item.kind)),
                        selected
                          ? jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-toggle ink-danger',
                              title: '删除当前文件（含历史版本）',
                              onClick: () => void deleteFile(selected),
                              children: '删除'
                            })
                          : null,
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
                                    ...TOOL_ITEMS.filter(item => !toolPins.includes(item.kind)).map(item => jsx('button', {
                                      type: 'button',
                                      'data-on': panel && panel.kind === item.kind ? 'true' : undefined,
                                      disabled: item.needsFile ? selected === null : false,
                                      onClick: () => { setToolsOpen(false); void openPanel(item.kind) },
                                      children: item.label
                                    }, item.kind)),
                                    jsx('button', {
                                      type: 'button',
                                      className: 'ink-more-custom',
                                      onClick: () => { setToolsOpen(false); setPanel({ kind: 'tools' }) },
                                      children: '自定义…'
                                    })
                                  ]
                                })
                              : null
                          ]
                        })
                      ]
                    }),
                    dirty && selected !== null ? jsx('button', {
                      type: 'button',
                      className: 'ink-save',
                      'data-dirty': 'true',
                      title: '保存（Ctrl+S）',
                      disabled: busy,
                      onClick: () => void save(),
                      children: busy ? '保存中…' : '保存'
                    }) : null
                  ]
                }),
                panel ? jsxs('div', { className: 'ink-ctx', children: [
                  jsxs('div', { className: 'ink-ctx-head', children: [
                    jsx('strong', { children: PANEL_TITLES[panel.kind] || '面板' }),
                    jsx('button', {
                      type: 'button',
                      className: 'ink-ctx-close',
                      onClick: () => setPanel(null),
                      children: '×'
                    })
                  ] }),
                  panel.loading ? jsx('div', { className: 'ink-ctx-line', children: '处理中…（审校要一次模型调用，约 10–30 秒）' }) : null,
                  panel.error ? jsx('div', { className: 'ink-ctx-line', children: '失败：' + panel.error }) : null,
                  !panel.loading && !panel.error && panel.kind === 'ctx'
                    ? jsxs('div', { children: [
                        jsx('div', { className: 'ink-ctx-line', children: [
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
                                onClick: () => void restoreVersion(row.name),
                                children: '恢复'
                              })
                            ] })
                          ]
                        }, row.name)),
                        panel.diff
                          ? jsxs('div', { className: 'ink-diff', children: [
                              jsx('div', { className: 'ink-ctx-line', children: [
                                jsx('span', { children: panel.diff.name }),
                                jsx('small', { children: '+' + panel.diff.added + ' / −' + panel.diff.removed })
                              ] }),
                              jsx('pre', { children: panel.diff.diff || '（没有差异）' })
                            ] })
                          : null
                      ] })
                    : null,
                  !panel.loading && !panel.error && panel.kind === 'review'
                    ? (() => {
                        const KIND = { continuity: '连续性', character: '人物', style: '文风', pacing: '节奏', other: '其他' }
                        const SEV = { high: '高', medium: '中', low: '低' }
                        const rows = (panel.data.review && panel.data.review.chapters) || []
                        const want = chapterNo(selected)
                        const entry = (want && rows.find(row => Number(row.chapter) === want)) || (rows.length ? rows[rows.length - 1] : null)
                        if (entry === null) {
                          return jsxs('div', { children: [
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-run',
                              onClick: () => void runAudit('review'),
                              children: '审校当前章'
                            }),
                            jsx('div', { className: 'ink-ctx-line', children: '还没有审校记录' })
                          ] })
                        }
                        const obs = entry.observations || []
                        const counts = { high: 0, medium: 0, low: 0 }
                        obs.forEach(row => { counts[row.severity] = (counts[row.severity] || 0) + 1 })
                        const groups = ['continuity', 'character', 'style', 'pacing', 'other']
                          .map(key => ({ key, items: obs.filter(row => (row.kind || 'other') === key) }))
                          .filter(group => group.items.length)
                        const dev = entry.deviation || {}
                        const miss = dev.missing_beats || []
                        const add = dev.added_content || []
                        return jsxs('div', { className: 'ink-review', children: [
                          jsxs('div', { className: 'ink-review-head', children: [
                            jsxs('div', { className: 'ink-review-title', children: [
                              jsx('b', { children: '第' + entry.chapter + '章' }),
                              jsx('span', { children: entry.title || '' })
                            ] }),
                            jsx('span', {
                              className: 'ink-dev',
                              'data-degree': dev.degree || 'none',
                              children: '偏离 ' + (dev.degree || 'none')
                            }),
                            jsx('button', {
                              type: 'button',
                              className: 'ink-ctx-run',
                              onClick: () => void runAudit('review'),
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
                        const want = chapterNo(selected)
                        const entry = (want && rows.find(row => Number(row.chapter) === want)) || (rows.length ? rows[rows.length - 1] : null)
                        return jsxs('div', { children: [
                          jsx('button', {
                            type: 'button',
                            className: 'ink-ctx-run',
                            onClick: () => void runAudit('pacing'),
                            children: entry ? '重新给当前章打分' : '给当前章打分'
                          }),
                          entry === null
                            ? jsx('div', { className: 'ink-ctx-line', children: '还没有节奏数据' })
                            : jsxs('div', { children: [
                                jsx('div', { className: 'ink-ctx-line', children: [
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
                        jsx('div', { className: 'ink-ctx-line', children: [jsx('span', { children: '点亮「主栏」的显示在工具栏，其余收进「更多」' })] }),
                        ...TOOL_ITEMS.map(item => {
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
                            onKeyDown: event => { if (event.key === 'Enter') void addIdea() }
                          }),
                          jsx('button', { type: 'button', onClick: () => void addIdea(), children: '记一条' })
                        ] }),
                        ((panel.data && panel.data.ideas) || []).length === 0
                          ? jsx('div', { className: 'ink-ctx-line', children: '灵感库还是空的' })
                          : (panel.data.ideas || []).map(row => jsxs('div', {
                              className: 'ink-ctx-line',
                              children: [
                                jsx('span', { children: (row.status === 'used' ? '✔ ' : row.status === 'dropped' ? '× ' : '○ ') + row.text }),
                                jsxs('span', { className: 'ink-ctx-actions', children: [
                                  row.status === 'pending'
                                    ? jsx('button', { type: 'button', onClick: () => void markIdea(row.id, 'use'), children: '已用' })
                                    : null,
                                  row.status === 'pending'
                                    ? jsx('button', { type: 'button', onClick: () => void markIdea(row.id, 'drop'), children: '弃' })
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
                          ? jsxs('div', { children: ((panel.data && panel.data.boards) || []).map(board =>
                              jsxs('div', { className: 'ink-ctx-line', key: board.id, children: [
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
                          ? jsx('div', { className: 'ink-ctx-line', children: [jsx('span', { children: panel.data.summary })] })
                          : jsx('div', { className: 'ink-ctx-line', children: '还没有文风指纹' }),
                        ...((panel.data && panel.data.fingerprint) || []).map((point, index) => jsx('div', {
                          className: 'ink-ctx-line',
                          children: [jsx('span', { children: '· ' + point })]
                        }, 's' + index)),
                        ...Object.entries((panel.data && panel.data.character_voices) || {}).map(([name, voice]) => jsxs('div', {
                          className: 'ink-ctx-line',
                          children: [jsx('span', { children: name + '：' + voice })]
                        }, 'v' + name))
                      ] })
                    : null
                ] }) : null,
                body
              ]
            }),
          ]
        }),
        jsx('div', {
          className: 'ink-resizer',
          style: { gridColumn: 4, gridRow: 2 },
          role: 'separator',
          'aria-orientation': 'vertical',
          'aria-label': '拖动调整对话栏宽度',
          onMouseDown: startDrag('chat')
        }),
        jsxs('section', {
          className: 'ink-chat',
          style: { gridColumn: 5, gridRow: 2 },
          'aria-label': '对话',
          children: [
            jsxs('header', {
              className: 'ink-chat-head',
              children: [
                jsx('strong', { children: '对话' }),
                jsx('span', { children: book ? book : '未选择书目' }),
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
                      disabled: modelBusy || modelChoices.length === 0,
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
                      title: '插入一个写作技能指令（/技能名）',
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
                                const hits = OH_SKILLS.filter(skill => !q
                                  || skill.name.toLowerCase().includes(q)
                                  || skill.label.toLowerCase().includes(q))
                                if (hits.length === 0) {
                                  return jsx('div', { className: 'ink-model-empty', children: '没有匹配的技能' })
                                }
                                return hits.map(skill => jsx('button', {
                                  type: 'button',
                                  title: '/' + skill.name,
                                  onClick: () => { setSkillOpen(false); pickSkill(skill.name) },
                                  children: [
                                    jsx('span', { children: skill.label }),
                                    jsx('small', { children: '/' + skill.name })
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
            messages.length === 0
              ? jsx('div', { className: 'ink-chat-hint', children: '问一句：帮我写第 3 章 / 这段去 AI 味 / 列出伏笔' })
              : jsx('div', {
                  className: 'ink-chat-log',
                  ref: chatRef,
                  children: messages
                    .map((message, index) => jsx('div', {
                      className: 'ink-chat-msg',
                      'data-role': message.role,
                      children: message.text
                    }, index))
                    .concat(sending && streamText
                      ? [jsx('div', {
                          className: 'ink-chat-msg',
                          'data-role': 'assistant',
                          'data-streaming': 'true',
                          children: streamText
                        }, 'stream')]
                      : [])
                    .concat(sending
                      ? [jsx('div', {
                          className: 'ink-chat-msg',
                          'data-role': 'system',
                          children: '正在处理…（已 ' + waited + ' 秒）'
                        }, 'working')]
                      : [])
                }),
            jsxs('div', {
              className: 'ink-chat-form',
              children: [
                jsx('textarea', {
                  value: draft,
                  placeholder: '向 Hermes 提问（Ctrl+Enter 发送）',
                  onChange: event => setDraft(event.target.value),
                  onKeyDown: event => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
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
