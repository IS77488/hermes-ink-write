"""INK for Hermes — the writing workbench, ported from ink-dsh.

The upstream project (zenstory-ai/ink-dsh) is a DSH plugin that adds four
creative workbenches to the DSH web app. Its parts, and what they become here:

    packages/dsh-plugin/src/index.ts          -> this file
      context.skills.registerProvider(...)     -> ctx.register_skill(...) per bundled skill
      registerWorkspaceRoute(...)              -> dashboard/plugin_api.py (/api/plugins/ink/*)
      production / role tools                  -> the ink_workspace tool below
    packages/dsh-plugin/src/client/index.tsx  -> desktop/plugin.js (pane + full page)

The skills are bundled inside the plugin and stay read-only; the agent sees
them as ``ink:<name>``. The workspace is plain markdown under
``<Documents>/ink-workspaces/novel`` so the workbench
pane, the agent and the user all edit the same files.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path

logger = logging.getLogger(__name__)

PLUGIN_DIR = Path(__file__).parent
SKILLS_DIR = PLUGIN_DIR / "skills"
WORKSPACES = ("novel", "reference")
TEXT_SUFFIXES = {".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".csv"}

# pack directory -> what it ships (the four upstream packs)
PACKS = {
    "ink": "小说",
}

INTERNAL_FILES = {
    "AGENTS.md",
    "追踪/连续性.json", "追踪/章节摘要.json", "追踪/审校.json", "追踪/节奏.json",
    "追踪/灵感.json", "追踪/文风.json", "追踪/卷摘要.json",
}

WORKSPACE_TOOL = {
    "name": "ink_workspace",
    "description": (
        "Read and write the INK writing workbench. The workbench page in Hermes Desktop "
        "shows the same files, so anything written here appears there immediately. "
        "action='list' returns the file tree of the novel workspace; "
        "action='read' returns one file; action='write' replaces a file's full content "
        "(creates it when missing). "
        "For WHOLE-BOOK work use action='search' (regex across every file, returns path:line) "
        "then action='replace' with dry_run=true to preview a batch rewrite and dry_run=false "
        "to apply it. Use this instead of shell file edits when working on fiction, "
        "long-form Chinese novel projects. "
        "After finishing a chapter, ALWAYS record state with action='track' (kind=foreshadow|possession|"
        "promise|fact) and action='summary' (150-250 字本章摘要) — the next chapter is built from them. "
        "Use action='idea' to park a plot idea (priority 1-5, optional placed_chapter)."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "read", "write", "search", "replace", "track", "summary", "idea"]},
            "workspace": {"type": "string", "enum": list(WORKSPACES)},
            "path": {"type": "string", "description": "File path inside the workspace, e.g. '大纲/第001章细纲.md'"},
            "content": {"type": "string", "description": "Full new content, required for action='write'"},
            "pattern": {"type": "string", "description": "Python regex, required for 'search' and 'replace'"},
            "replacement": {"type": "string", "description": "Replacement text for 'replace' (backrefs \\1, \\2 supported)"},
            "glob": {"type": "string", "description": "Restrict to files matching this glob, e.g. '正文/*.md' (default: every text file)"},
            "dry_run": {"type": "boolean", "description": "For 'replace': true (default) previews, false writes"},
            "max_hits": {"type": "integer", "description": "Cap on returned matches (default 200)"},
            "book": {"type": "string", "description": "Book folder name, e.g. '示例书·长夜灯' (required for 'track' and 'summary')"},
            "kind": {"type": "string", "enum": ["foreshadow", "possession", "promise", "fact"],
                     "description": "Ledger table for action='track'"},
            "chapter": {"type": "integer", "description": "Chapter number for 'track'/'summary'"},
            "text": {"type": "string", "description": "Ledger entry text ('track') or chapter summary ('summary')"},
            "id": {"type": "string", "description": "Existing ledger id (e.g. 'F3') when closing it"},
            "status": {"type": "string",
                       "description": "For 'track' with an id: resolved|dropped (foreshadow), lost (possession), fulfilled|broken (promise)"},
            "owner": {"type": "string", "description": "possession owner"},
            "item": {"type": "string", "description": "possession item"},
            "maker": {"type": "string", "description": "promise maker"},
            "to": {"type": "string", "description": "promise receiver"},
            "plan": {"type": "string", "description": "foreshadow payoff plan, e.g. '第5-6章回收'"},
            "priority": {"type": "integer", "description": "Idea priority 1-5 (action='idea')"},
            "placed_chapter": {"type": "integer", "description": "Chapter this idea is meant for (action='idea')"},
            "status": {"type": "string", "description": "For action='idea' with an id: used|dropped"},
        },
        "required": ["action"],
    },
}


def _root() -> Path:
    return Path.home() / "Documents" / "ink-workspaces"


def _base(workspace: str) -> Path:
    if workspace not in WORKSPACES:
        raise ValueError(f"unknown workspace {workspace!r}; use one of {list(WORKSPACES)}")
    # 参考库是拆解素材的落点：<Documents>/ink-workspaces/_reference/
    base = (_root() / ("_reference" if workspace == "reference" else workspace)).resolve()
    base.mkdir(parents=True, exist_ok=True)
    return base


def _safe(base: Path, rel: str) -> Path:
    rel = (rel or "").strip().lstrip("/\\")
    if not rel:
        raise ValueError("path is required")
    target = (base / rel).resolve()
    if base != target and base not in target.parents:
        raise ValueError("path escapes the workspace")
    return target


def _tree(base: Path, node: Path, depth: int = 0) -> list[dict]:
    if depth > 5:
        return []
    out: list[dict] = []
    try:
        entries = sorted(node.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))
    except OSError:
        return out
    for entry in entries:
        if entry.name.startswith("."):
            continue
        rel_path = entry.relative_to(base).as_posix()
        tail = "/".join(rel_path.split("/")[-2:])
        if tail in INTERNAL_FILES or entry.name in INTERNAL_FILES:
            continue
        if entry.is_dir():
            out.append({"name": entry.name, "path": entry.relative_to(base).as_posix(),
                        "dir": True, "children": _tree(base, entry, depth + 1)})
        elif entry.suffix.lower() in TEXT_SUFFIXES:
            out.append({"name": entry.name, "path": entry.relative_to(base).as_posix(), "dir": False})
    return out


def _iter_text_files(base: Path, glob_pat: str = ""):
    """Every editable file under the workspace, optionally filtered by glob."""
    import fnmatch

    for path in base.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        rel = path.relative_to(base).as_posix()
        if glob_pat and not (fnmatch.fnmatch(rel, glob_pat) or fnmatch.fnmatch(path.name, glob_pat)):
            continue
        yield path, rel


def _search_or_replace(base: Path, action: str, args: dict) -> str:
    """Whole-book work: find a pattern everywhere, or rewrite it everywhere."""
    import re as _re

    pattern = str(args.get("pattern") or "")
    if not pattern:
        return json.dumps({"error": "pattern is required"}, ensure_ascii=False)
    try:
        rx = _re.compile(pattern, _re.MULTILINE)
    except _re.error as exc:
        return json.dumps({"error": f"bad regex: {exc}"}, ensure_ascii=False)

    glob_pat = str(args.get("glob") or "")
    max_hits = int(args.get("max_hits") or 200)

    if action == "search":
        matches: list[dict] = []
        truncated = False
        for path, rel in _iter_text_files(base, glob_pat):
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            for found in rx.finditer(text):
                line_no = text.count("\n", 0, found.start()) + 1
                start = text.rfind("\n", 0, found.start()) + 1
                end = text.find("\n", found.end())
                snippet = text[start: end if end != -1 else len(text)]
                matches.append({"path": rel, "line": line_no, "text": snippet.strip()[:200]})
                if len(matches) >= max_hits:
                    truncated = True
                    break
            if truncated:
                break
        return json.dumps({"pattern": pattern, "glob": glob_pat or "*", "hits": len(matches),
                           "truncated": truncated, "matches": matches}, ensure_ascii=False)

    replacement = args.get("replacement")
    if not isinstance(replacement, str):
        return json.dumps({"error": "replacement must be a string"}, ensure_ascii=False)
    dry_run = args.get("dry_run", True) is not False

    changed: list[dict] = []
    for path, rel in _iter_text_files(base, glob_pat):
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        new_text, count = rx.subn(replacement, text)
        if count == 0 or new_text == text:
            continue
        preview = []
        for before, after in zip(text.splitlines(), new_text.splitlines()):
            if before != after:
                preview.append({"before": before[:160], "after": after[:160]})
                if len(preview) >= 3:
                    break
        changed.append({"path": rel, "hits": count, "preview": preview})
        if not dry_run:
            path.write_text(new_text, encoding="utf-8")

    return json.dumps({"pattern": pattern, "replacement": replacement, "glob": glob_pat or "*",
                       "dry_run": dry_run, "applied": not dry_run,
                       "files_changed": len(changed), "hits": sum(c["hits"] for c in changed),
                       "files": changed}, ensure_ascii=False)


def _agents_template() -> str:
    path = Path(__file__).resolve().parent / "assets" / "AGENTS.template.md"
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return "# INK 写作工作区\n\n长篇续写先 `skill_view` 加载 `ink:story-long-write`。\n"


AGENTS_MARKER = "<!-- ink:agents v2 -->"

AGENTS_APPEND = """

<!-- ink:agents v2 -->
## 状态层约定（自动追加，原有内容不受影响）
动笔前按顺序读：`追踪/连续性.md` → `追踪/前情提要.md` → `追踪/文风.md` → `追踪/灵感.md` → 本章细纲。
`追踪/连续性.md` 里的「⚠ 既定事实」绝对不能违反，也不能省略。

写完一章必须结算（否则下一章会忘）：
1. 记账：`ink_workspace action="track" workspace="novel" book="<书名>" chapter=N kind="foreshadow|possession|promise|fact" text="..."`。
2. 收尾：`action="track" ... kind="foreshadow" id="F3" status="resolved"`。
3. 本章摘要：`action="summary" ... chapter=N title="章标题" text="..."`（150–250 字，只写发生了什么）。
4. 有灵感就记：`action="idea" ... text="..." kind="plot|scene|dialogue|twist" priority=1-5`。
"""


def _ensure_book_agents(base: Path, target: Path) -> None:
    """新书写第一笔时给书目录补 AGENTS.md；老版本按标记追加约定，不覆盖用户原文。"""
    try:
        rel = target.resolve().relative_to(base.resolve())
    except ValueError:
        return
    if not rel.parts:
        return
    book = base / rel.parts[0]
    if not book.is_dir() or book.name.startswith((".", "_")):
        return
    agents = book / "AGENTS.md"
    if not agents.exists():
        agents.write_text(_agents_template(), encoding="utf-8")
        return
    try:
        text = agents.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return
    if AGENTS_MARKER in text:
        return
    try:
        with agents.open("a", encoding="utf-8") as handle:
            handle.write(AGENTS_APPEND)
    except OSError:
        pass


_STATE_MODULE = None


def _state_module():
    """ink_state.py（纯标准库）按路径载入并缓存。"""
    global _STATE_MODULE
    if _STATE_MODULE is not None:
        return _STATE_MODULE
    import importlib.util

    path = Path(__file__).resolve().parent / "ink_state.py"
    spec = importlib.util.spec_from_file_location("ink_state_state", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _STATE_MODULE = module
    return module


def _book_from_args(base: Path, args: dict) -> Path:
    book = str(args.get("book") or "").strip()
    if not book:
        rel = str(args.get("path") or "").strip()
        if rel:
            book = rel.split("/")[0]
    if not book:
        raise ValueError("book is required, e.g. '示例书·长夜灯'")
    folder = _safe(base, book)
    if not folder.is_dir():
        raise ValueError(f"no such book: {book}")
    return folder


def _idea_action(base: Path, args: dict) -> str:
    state = _state_module()
    folder = _book_from_args(base, args)
    idea_id = str(args.get("id") or "").strip()
    if idea_id and args.get("status"):
        entry = state.set_idea_status(folder, idea_id, str(args["status"]),
                                      int(args.get("chapter") or 0))
    else:
        entry = state.add_idea(folder, str(args.get("text") or ""),
                               kind=str(args.get("kind") or "scene"),
                               priority=int(args.get("priority") or 3),
                               placed_chapter=int(args.get("placed_chapter") or 0),
                               note=str(args.get("note") or ""))
    state.write_projections(folder)
    return json.dumps({"ok": True, "idea": entry}, ensure_ascii=False)


def _track_or_summary(base: Path, action: str, args: dict) -> str:
    state = _state_module()
    folder = _book_from_args(base, args)
    chapter = int(args.get("chapter") or 0)
    if chapter <= 0:
        raise ValueError("chapter must be a positive integer")
    if action == "track":
        continuity = state.load_continuity(folder)
        if args.get("id") and args.get("status"):
            entry = state.set_status(continuity, str(args.get("kind") or ""), str(args["id"]),
                                     str(args["status"]), chapter)
        else:
            entry = state.add_item(continuity, str(args.get("kind") or ""), str(args.get("text") or ""),
                                   chapter, owner=args.get("owner"), item=args.get("item"),
                                   maker=args.get("maker"), to=args.get("to"), plan=args.get("plan"))
        state.save_continuity(folder, continuity)
    else:
        summaries = state.load_summaries(folder)
        entry = state.upsert_summary(summaries, chapter, str(args.get("title") or ""),
                                     str(args.get("text") or ""))
        state.save_summaries(folder, summaries)
    rendered = state.write_projections(folder)
    return json.dumps({"ok": True, "book": folder.name, "entry": entry, **rendered}, ensure_ascii=False)


def ink_workspace(args: dict, **kwargs) -> str:
    """Tool handler: list / read / write files in the workbench."""
    try:
        action = str(args.get("action") or "").strip()
        workspace = str(args.get("workspace") or "novel").strip()
        base = _base(workspace)

        if action in ("search", "replace"):
            return _search_or_replace(base, action, args)

        if action in ("track", "summary"):
            return _track_or_summary(base, action, args)

        if action == "idea":
            return _idea_action(base, args)

        if action == "list":
            try:
                for entry in base.iterdir():
                    if entry.is_dir():
                        _ensure_book_agents(base, entry)
            except OSError:
                pass
            return json.dumps({"workspace": workspace, "root": str(base),
                               "entries": _tree(base, base)}, ensure_ascii=False)

        rel = str(args.get("path") or "")
        target = _safe(base, rel)

        if action == "read":
            if not target.is_file():
                return json.dumps({"error": f"no such file: {rel}"}, ensure_ascii=False)
            return json.dumps({"workspace": workspace, "path": rel,
                               "content": target.read_text(encoding="utf-8", errors="replace")},
                              ensure_ascii=False)

        if action == "write":
            content = args.get("content")
            if not isinstance(content, str):
                return json.dumps({"error": "content must be a string"}, ensure_ascii=False)
            target.parent.mkdir(parents=True, exist_ok=True)
            archived = ""
            if "正文" in rel.replace("\\", "/").split("/")[:-1] and target.is_file():
                try:
                    archived = _state_module().archive_version(target)
                except Exception:  # noqa: BLE001 — 归档失败不挡保存
                    archived = ""
            target.write_text(content, encoding="utf-8")
            _ensure_book_agents(base, target)
            return json.dumps({"ok": True, "workspace": workspace, "path": rel, "archived": archived,
                               "bytes": target.stat().st_size}, ensure_ascii=False)

        return json.dumps({"error": f"unknown action {action!r}"}, ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001 — a tool must never raise
        return json.dumps({"error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False)


def _register_skills(ctx) -> int:
    """Bundle the four upstream skill packs as read-only ``ink:<name>`` skills."""
    count = 0
    for pack in PACKS:
        pack_dir = SKILLS_DIR / pack
        if not pack_dir.is_dir():
            continue
        for skill_md in sorted(pack_dir.rglob("SKILL.md")):
            name = skill_md.parent.name
            if name in ("references", "templates", "scripts"):
                continue
            try:
                ctx.register_skill(name, skill_md)
                count += 1
            except Exception as exc:  # noqa: BLE001
                logger.warning("ink: skill %s not registered: %s", name, exc)
    return count


def _command_handler(workspace: str):
    """Slash command: point the agent at the matching pack and the workspace."""

    def handler(raw_args: str = "", **kwargs) -> str:
        pack = "story"
        return (
            f"[ink] 工作区 {workspace} 已就绪。先用 skill_view 加载 ink:{pack} "
            f"（或该包里的具体技能）再动手；所有文稿用 ink_workspace 工具读写，"
            f"workspace='{workspace}'，这样桌面端写作台面板会实时显示。\n"
            f"用户要求：{raw_args or '（未给出，先问要做什么）'}"
        )

    return handler


# ── continuity hooks ───────────────────────────────────────────────────────
# The upstream plugin guards long-form books through native hooks: a book that
# has 大纲/ or 追踪/ gets its continuity state kept in 追踪/上下文.md, and every
# prose write is followed by a reminder to update it. Same idea here, expressed
# with Hermes' hook surface (pre_llm_call may inject, post_tool_call only
# observes — so the reminder is queued and delivered on the next turn).

_TRACKING_LIMIT = 6000
_TRACKING_TRIGGER = re.compile(
    r"第\s*\d+\s*章|大纲|正文|设定|伏笔|追踪|续写|写.{0,4}章|去\s*AI|审稿|拆书|改稿|润色"
)
_pending_tracking: dict[str, str] = {}


def _novel_root() -> Path:
    return _root() / "novel"


def _book_with_tracking() -> Path | None:
    """The most recently touched book that keeps a 追踪/上下文.md."""
    root = _novel_root()
    if not root.is_dir():
        return None
    books = [p for p in root.iterdir() if p.is_dir() and (p / "追踪" / "上下文.md").is_file()]
    if not books:
        return None
    return max(books, key=lambda p: (p / "追踪" / "上下文.md").stat().st_mtime)


def _continuity_context() -> str:
    book = _book_with_tracking()
    if book is None:
        return ""
    try:
        text = (book / "追踪" / "上下文.md").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    chapters = sorted((book / "正文").glob("*.md")) if (book / "正文").is_dir() else []
    tail = "、".join(chapter.stem for chapter in chapters[-3:]) or "（还没有正文）"
    return (
        f"[ink 连续性上下文] 当前书：{book.name}\n"
        f"最近章节：{tail}\n"
        "写新章或改旧章前先对齐这里的设定；写完正文后更新 追踪/上下文.md。\n\n"
        + text[:_TRACKING_LIMIT]
    )


def _pre_llm_call(session_id: str = "", user_message: str = "", **kwargs):
    """Inject the book's continuity context only when the turn is about writing."""
    parts: list[str] = []
    pending = _pending_tracking.pop(session_id, None)
    if pending:
        parts.append(
            f"[ink] 上一轮改动了 {pending}；请同步更新 追踪/上下文.md"
            "（当前剧情位置、尚未公开的信息、伏笔状态）。"
        )
    if pending or _TRACKING_TRIGGER.search(user_message or ""):
        context = _continuity_context()
        if context:
            parts.append(context)
    return {"context": "\n\n".join(parts)} if parts else None


def _note_board(book: str, text: str) -> None:
    """写完正文就往这本书的白板记一条：直接投一条 kind=edit 的 inbox 消息。

    自包含实现（只依赖 json/时间/文件系统），白板没装、或板名里没有书名就静默跳过——
    白板是可选扩展，任何问题都不该影响写作。
    """
    try:
        import os
        import time
        import uuid

        home = Path(os.environ.get("HERMES_HOME") or (Path.home() / "AppData" / "Local" / "hermes"))
        profile = (os.environ.get("HERMES_PROFILE") or "").strip()
        places = []
        if profile:
            places.append(home / "profiles" / profile / "plugin-data" / "whiteboard" / "boards")
        places.append(home / "plugin-data" / "whiteboard" / "boards")
        places.extend(sorted(home.glob("profiles/*/plugin-data/whiteboard/boards")))
        folder = next((p for p in places if p.is_dir()), None)
        if folder is None:
            return

        key = (book or "").strip().lower()
        pick = None
        for path in sorted(folder.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if not isinstance(raw, dict) or not raw.get("id"):
                continue
            if key and key in str(raw.get("name") or "").lower():
                pick = raw
                break
        if pick is None:
            return
        titles = [str(s.get("title") or "") for s in (pick.get("sections") or []) if isinstance(s, dict)]
        if not titles:
            return

        inbox = folder.parent / "inbox"
        inbox.mkdir(parents=True, exist_ok=True)
        entry = {
            "id": f"w{uuid.uuid4().hex[:12]}", "kind": "edit", "at": time.time(),
            "board": pick.get("id"), "notes": [{"section": titles[-1], "text": " ".join(text.split())[:280]}],
            "items": [], "links": [], "move": [], "remove": [], "name": None,
        }
        (inbox / f"{entry['id']}.json").write_text(json.dumps(entry, ensure_ascii=False), encoding="utf-8")
    except Exception:  # noqa: BLE001
        return


def _post_tool_call(tool_name: str = "", args=None, result=None, task_id: str = "", **kwargs):
    """Remember prose writes so the next turn can remind about the tracking files."""
    if tool_name != "ink_workspace" or not isinstance(args, dict):
        return None
    if str(args.get("action")) != "write":
        return None
    path = str(args.get("path") or "")
    if path.startswith("正文/"):
        _pending_tracking[task_id or ""] = path
        parts = path.replace("\\", "/").split("/")
        if len(parts) >= 2:
            _note_board(parts[0], f"已写 {parts[-1].rsplit('.', 1)[0]}")
    return None


def register(ctx):
    """Wire the four packs, the workspace tool, the slash commands and the hooks."""
    skills = _register_skills(ctx)
    ctx.register_tool(name="ink_workspace", toolset="ink_state",
                      schema=WORKSPACE_TOOL, handler=ink_workspace)
    ctx.register_hook("pre_llm_call", _pre_llm_call)
    ctx.register_hook("post_tool_call", _post_tool_call)
    ctx.register_command("story", _command_handler("novel"), description="打开小说工作区并加载 Oh Story 技能", args_hint="<要做什么>")
    logger.info("ink: %d bundled skills, 1 tool, 4 commands", skills)
