# Ink · Long-form novel writing desk

[简体中文](README.md) · **English**

Ink is a long-form novel writing plugin for [Hermes Agent](https://github.com/NousResearch/hermes-agent) Desktop. Manage manuscripts, edit Markdown, and chat with Hermes. A continuity ledger and chapter summaries carry the story forward.

**0.9.5-rc.2 local candidate** · Plugin ID `ink` · MIT · [Hermes guide in Chinese](docs/hermes-guide.md) · [Changelog](CHANGELOG.md)

### Try a chapter

1. For an offline build, extract the ZIP and run `python -I -B tests/selftest.py` from `ink/`. The test uses a temporary book.
2. Open 写作台 and create a new test book with ＋. Select 新建章节 to create the next numbered Markdown chapter.
3. Save with Ctrl+S or ⌘S. Drafts survive switching files in this window. Save all drafts before refreshing or closing it.
4. When the file changes elsewhere, compare both versions. Save a separate copy in `草稿/` before choosing which version to keep.

Only the novel workbench is active. The three optional packs are stored in `skills/_reserved/`. See [Reserved slots](#reserved-slots-the-other-three-workbenches).

![Workbench layout from an earlier version](assets/screenshot-workbench.png)

The original layout and skill packs come from [the upstream project](https://github.com/zenstory-ai/oh-story-dsh) (MIT, `b920a75afe`).

## Implemented (novel)

| Feature | What it does |
|---|---|
| File tree | Filter by chapter number, folder or title. Collapse the directory and chat columns, or switch views in narrow windows |
| Editor | New chapters, preview and source modes, Chinese character counts, chapter navigation, draft indicators and a 2 MiB file limit |
| Version history | Up to 30 non-empty previous versions per chapter under the adjacent `.versions/` directory. Line-level diffs and restore |
| References | Dedicated session for source material. Imports preserve categories and leave edited copies intact |
| Continuity ledger | Four tables — facts / foreshadows / possessions / promises — with state machines (`planted→resolved`, `held→lost`, `open→fulfilled`) |
| Review | Chapter text + ledger + this chapter's outline + recap → one model call producing `observations` (each with a quoted source line) plus outline deviation; grouped by continuity / character / style / pacing, reports problems without a pass/fail verdict |
| Pacing | Scores for tension, emotion and information density, with pace, mood and cliffhanger assessments and four pure-rule warnings (flat valley, climax overload, monotone mood, missing hook) |
| Style | Extracts a style fingerprint and per-character voice samples for later chapters |
| Volume summary | Builds a volume-level recap from chapter summaries, inserted at the top of `recap.md` |
| Idea bank | Idea pool with used / dropped / placed-in-chapter markers |
| Cost | Reads `state.db` per session and totals calls and tokens |
| Aux model | Review / pacing / style / volume can each pick their own provider and model (direct provider call, bypassing the gateway) |
| Delete | The book trash icon removes the whole book. 更多 → 删除当前文件 removes the open file and its history. Both ask for confirmation |
| One session per book | Created when a book is first selected, titled `写作台·<book>`; switching books switches context |

## Install

Requires Hermes 0.23.6 or later. For an offline candidate follow the [Hermes guide](docs/hermes-guide.md). For a fresh GitHub installation of the remote version, run the following commands.

```bash
git clone https://github.com/IS77488/hermes-ink-write.git "$HOME/.hermes/plugins/ink"
hermes plugins enable ink
```

The usual Windows path is `%LOCALAPPDATA%\hermes\plugins\ink`. Back up any existing installation first. Save all drafts and restart the backend that loads plugins, then refresh the desktop window and open 写作台 in the sidebar.

## Data

Workspaces live in `~/Documents/ink-workspaces/`, one directory per book:

```
ink-workspaces/novel/my-book/
├── AGENTS.md          writing conventions (auto-generated, editable)
├── 大纲/ 正文/ 设定/ 素材/
└── 追踪/
    ├── 连续性.json  章节摘要.json
    ├── 审校.json  节奏.json  文风.json  灵感.json  卷摘要.json
    ├── 上下文.md           editable author notes
    └── other generated .md files
```

Use `track`, `summary`, `idea` and the dedicated panels to update records. The generated Markdown files are read-only. Global reference material lives under `~/Documents/ink-workspaces/_reference/`. Listing a book leaves it untouched. Editing a manuscript adds any missing `AGENTS.md` conventions while preserving custom instructions.

Specify `book` to work in one book. For new files set `expected_revision=""`. For edits read first, then pass `revision` back as `expected_revision`. Preview replacements and check `glob="正文/*.md"` before applying changes.

## Tool and commands

- Tool `ink_workspace`: `list` `read` `write` `search` `replace` `track` `summary` `idea`
- Command `/story`
- 14 skills under the `ink:*` namespace (`ink:story-long-write`, `ink:story-review`, `ink:story-deslop`, ...)

## Configuration

Aux models are read from the `providers` section of `~/.hermes/config.yaml` (`base_url` / `model` / `key_env` / `api_key`).
API keys are only read server-side and never sent to the page. The gateway default is used when no provider is selected. If the selected provider fails, choose another model manually before retrying.

## Security boundaries

| Behaviour | Detail |
|---|---|
| Loopback only | The panel API is mounted under the Hermes gateway at `/api/plugins/ink/*`; the gateway listens on `127.0.0.1` by default and requires a signed-in session |
| File scope | Workspaces are fixed to `~/Documents/ink-workspaces/`; `_safe()` resolves the path and checks parents, returning 400 on escape |
| Directory browse | The reference picker starts in Documents and can list files and directories on other drives accessible to the current account |
| Hooks | Use the active book for context. Successful changes to chapters can queue reminders and send optional board progress |
| Model calls | Chat, review, pacing, style, volume summaries and reference analysis may send manuscript excerpts to the configured model services and incur charges |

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
| `ink_boards.py` | Reads board snapshots for the current profile, prepares notes and queues progress on the most recently updated matching board |
| `dashboard/plugin_api.py` | `GET /boards`, legacy `/chat` context and progress after `PUT /file` |
| `__init__.py` | Session context and successful agent writes |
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
