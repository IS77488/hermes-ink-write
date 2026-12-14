# Ink · Long-form novel writing desk

[简体中文](README.md) · **English**

A **long-form novel** writing plugin for the [Hermes Agent](https://github.com/NousResearch/hermes-agent) desktop app:
file tree + Markdown editor + chat with Hermes, with every chapter's state settlement written to an auditable ledger
instead of being carried in context.

Repo: `hermes-ink-write` · plugin id: `ink` · license: MIT

> **What is actually implemented: long-form novels only.**
> The upstream project has four workbenches. Only the novel one is finished here; short-drama,
> interactive-game and video-recap are **not implemented** — the code and docs only leave room for them
> (see [Reserved slots](#reserved-slots-the-other-three-workbenches)).
> They are not "needs polish", they are "not built": their skill packs sit untouched in `skills/_reserved/`,
> unregistered and with no UI. Extend them yourself or send a PR.

![Workbench: brand bar · file tree · editor · chat panel](assets/screenshot-workbench.png)

Started from [the upstream project](https://github.com/zenstory-ai/oh-story-dsh) (MIT, skill packs at `b920a75afe`),
keeping its novel workbench layout and skill pack. It has since grown into a project of its own: on top of the
continuity ledger, review, pacing, style fingerprint, volume summaries, version history and cost stats, much more
has been added.

## Implemented (novel)

| Feature | What it does |
|---|---|
| File tree | Organised as `outline / chapters / settings / tracking / material`; `AGENTS.md` and `tracking/*.json` are hidden (humans read the `.md` projections) |
| Editor | Preview / source panes, word count, archives the previous version to `chapters/.versions/` on save |
| Version history | List versions, line-level diff, one-click restore (the current version is archived again first) |
| Continuity ledger | Four tables — facts / foreshadows / possessions / promises — with state machines (`planted→resolved`, `held→lost`, `open→fulfilled`) |
| Review | Chapter text + ledger + this chapter's outline + recap → one model call producing `observations` (each with a quoted source line) plus outline deviation; grouped by continuity / character / style / pacing, reports problems without a pass/fail verdict |
| Pacing | Seven scores (tension / emotion / information density / pace / mood / cliffhanger) and four pure-rule warnings (flat valley, climax overload, monotone mood, missing hook) |
| Style | Extracts a style fingerprint and per-character voice samples for later chapters |
| Volume summary | Builds a volume-level recap from chapter summaries, inserted at the top of `recap.md` |
| Idea bank | Idea pool with used / dropped / placed-in-chapter markers |
| Cost | Reads `state.db` per session and totals calls and tokens |
| Aux model | Review / pacing / style / volume can each pick their own provider and model (direct provider call, bypassing the gateway) |
| Delete | 🗑 next to the book name removes the whole book directory; with a file open, a 「删除」 button in the editor toolbar removes that file (with its version history). Both ask for confirmation |
| One session per book | Created when a book is first selected, titled `写作台·<book>`; switching books switches context |

## Install

```bash
git clone https://github.com/IS77488/hermes-ink-write.git "$HOME/.hermes/plugins/ink"
# Windows: %LOCALAPPDATA%\hermes\plugins\ink

hermes plugins enable ink
hermes gateway run --replace        # route changes only mount after a gateway restart
```

The desktop sidebar then shows 「写作台」. Requires Hermes >= 0.23.6.

## Data

Workspaces live in `~/Documents/ink-workspaces/`, one directory per book:

```
ink-workspaces/novel/my-book/
├── AGENTS.md          writing conventions (auto-generated, editable)
├── outline/ chapters/ settings/ material/
└── tracking/
    ├── continuity.json   four-table ledger (authoritative, append-only)
    ├── chapter-summaries.json
    ├── review.json  pacing.json  style.json  ideas.json  volume-summary.json
    └── *.md              Markdown projections of the above (for humans)
```

Rule: **JSON is authoritative, Markdown is a projection.** The agent never edits JSON by hand; it writes through
the `ink_workspace` tool's `track` / `summary` / `idea` actions.

## Tool and commands

- Tool `ink_workspace`: `list` `read` `write` `search` `replace` `track` `summary` `idea`
- Command `/story`
- 14 skills under the `ink:*` namespace (`ink:story-long-write`, `ink:story-review`, `ink:story-deslop`, ...)

## Configuration

Aux models are read from the `providers` section of `~/.hermes/config.yaml` (`base_url` / `model` / `key_env` / `api_key`).
API keys are only read server-side and never sent to the page. With no aux model selected, the gateway default is used.

## Security boundaries

What it does and does not do:

| Behaviour | Detail |
|---|---|
| Loopback only | The panel API is mounted under the Hermes gateway at `/api/plugins/ink/*`; the gateway listens on `127.0.0.1` by default and requires a signed-in session |
| File scope | Workspaces are fixed to `~/Documents/ink-workspaces/`; `_safe()` resolves the path and checks parents, returning 400 on escape |
| Directory browse | `/browse` (used by material import) starts at `~/Documents` and falls back to it when `relative_to(home)` fails — it cannot leave the home directory |
| Hooks | Registers `pre_llm_call` / `post_tool_call`: the first only injects workspace context, the second only refreshes the ledger after a write. Neither alters model output nor blocks tools |
| Model calls | Chat and aux models are issued **server-side**; API keys come from `config.yaml` and never reach the page. Aux models only call the `base_url` you configured |
| Manuscript destination | Sent only to the model API you configured; the plugin itself uploads nothing |

## Reserved slots: the other three workbenches

Upstream has four workbenches; this plugin **implements only the novel one**. The other three keep their
integration points — nothing was scrubbed or hidden. Change the four places below, or send a PR.

| Workbench | Skill pack | Status |
|---|---|---|
| Novel | `skills/ink/` (14) | ✅ **implemented and registered** |
| Short drama | `skills/_reserved/short-drama/` (12) | ⬜ reserved: pack present, unregistered, no UI |
| Interactive game | `skills/_reserved/novel-to-game/` (5) | ⬜ reserved: pack present, unregistered, no UI |
| Video recap | `skills/_reserved/video-recap/` (2) | ⬜ reserved: pack present, unregistered, no UI |

The three reserved packs sit as-is in `skills/_reserved/`; `_register_skills()` only walks `PACKS`
(currently `ink` alone), so they never appear in the `ink:*` skill list and have no command or UI.

Four places to wire one up:

1. **Skill pack**: move `skills/_reserved/<pack>/` to `skills/<pack>/` (or take the latest from upstream).
   `_register_skills()` then registers each as `ink:<skill>` automatically.
2. **`__init__.py`**: add `<pack>: "<label>"` to `PACKS`, add `<pack>` to `WORKSPACES`, and call
   `ctx.register_command("<command>", _command_handler("<pack>"))`.
3. **`dashboard/plugin_api.py`**: add `<pack>` to `WORKSPACES` (tree, read/write and import all follow that enum).
4. **`desktop/plugin.js`**: add a workbench tab. Today the brand bar has three columns; switching workbench is
   just re-fetching `/tree` with a different `workspace` argument — the `WORKBENCHES` constant is still there.

Cost note: the short-drama pack ships its own dashboard server (`scripts/dashboard_server.py`) and an infinite
canvas, so it is not plain Markdown and is more expensive to wire up than the other two.

**Contributions welcome.** Please bring your own implementation rather than copying upstream files wholesale —
see the license section below.

## Optional extension: Whiteboard

Upstream: [Adolanium/hermes-whiteboard](https://github.com/Adolanium/hermes-whiteboard) (MIT) — the Hermes
Desktop whiteboard plugin (route / columns / map layouts).

**Both extensions below are optional.** Without Whiteboard the workbench behaves exactly as before: no
button, no write-back, no errors.

### Prerequisites

1. Install Whiteboard: `hermes plugins install whiteboard` (or from Hermes Market).
2. Open the Whiteboard page → Settings → turn on **Chats can read my boards** (off by default; without it
   the workbench cannot see any board).
3. Put the book title in the board name (e.g. "Some Book · Characters"). The workbench matches boards by
   name, so that is how it knows which boards belong to the open book.

### Extension 1: board → writing (reference)

- Workbench toolbar → "More" → **白板 / Boards**: lists this book's boards with "N sections · M notes" and
  the first few notes per section, plus an "Open Whiteboard" button.
- When you write through the workbench chat, the matched boards' notes are appended to the system prompt as
  "写作参考（来自白板…）" (capped at 1400 characters), so a change made on the board applies on the next turn.
- Read-only: the workbench never edits board content.

### Extension 2: writing → board (automatic write-back)

- Every finished chapter — saved in the workbench as `正文/第N章.md`, or written by the agent through
  `ink_workspace write` — appends a progress note ("已写 第N章 · M 字") to the **last section** of that
  book's board.
- It is delivered as a `kind=edit` message in the Whiteboard page's inbox, so it lands in seconds with no
  accept step.
- Without Whiteboard, or when no board name matches the book, it is skipped silently.

### Where the code lives (easy to remove)

| File | What |
|---|---|
| `dashboard/plugin_api.py` | `_whiteboard_dir / whiteboards / _board_context / board_note`, route `GET /boards`, the `/chat` injection, the write-back in `PUT /file` |
| `__init__.py` | `_note_board()`, hooked into `post_tool_call` for agent writes |
| `desktop/plugin.js` | the "白板" button and its panel branch (search `boardsReady`) |

## License

MIT, see [LICENSE](LICENSE). The original workbench design and novel skill pack come from
[the upstream project](https://github.com/zenstory-ai/oh-story-dsh) (MIT, `b920a75afe`); copyright belongs to its authors.

See [`docs/provenance.md`](docs/provenance.md) for the file-by-file provenance record.

### Design references (no code included)

Several design choices in the state layer, review and pacing were informed by two projects.
**Only ideas were borrowed; no code was copied.**

| Project | License | What was borrowed |
|---|---|---|
| [Narcooo/inkos](https://github.com/Narcooo/inkos) | AGPL-3.0 | Settle state after each chapter; review emits observations without a pass/fail verdict; token estimation approach |
| [redmaplewww/novel-ai-agent](https://github.com/redmaplewww/novel-ai-agent) | no LICENSE | Counter-example: it overwrites several JSON state files wholesale, so this plugin uses append-only + state transitions; the "constraints vs. description" idea for the injected context |

inkos is AGPL-3.0 and novel-ai-agent declares no license, so neither permits taking code. This project is an
independent implementation and contains none of their source. **Contributions carrying AGPL or unlicensed code are
not accepted** — discuss the licensing approach first if you need one.
