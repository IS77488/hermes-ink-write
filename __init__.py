"""Ink 长篇小说写作台。桌面插件与智能体共同读写同一份工作区。"""

from __future__ import annotations

import fnmatch
import json
import logging
import re
import sys
from functools import cache, partial
from itertools import zip_longest
from pathlib import Path

logger = logging.getLogger(__name__)

PLUGIN_DIR = Path(__file__).parent
SKILLS_DIR = PLUGIN_DIR / "skills"
WORKSPACES = ("novel", "reference")

PACKS = {
    "ink": "小说",
}

WORKSPACE_TOOL = {
    "name": "ink_workspace",
    "description": (
        "Read and write the INK writing workbench. The workbench page in Hermes Desktop "
        "shows the same files, so anything written here appears there immediately. "
        "action='list' returns the file tree (book-relative paths when book is supplied); "
        "action='read' returns one file; action='write' replaces a file's full content "
        "(creates it when missing). Read first, then pass expected_revision from read when editing. "
        "For WHOLE-BOOK work set book to the folder name and use action='search' (regex, returns path:line) "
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
            "path": {"type": "string", "description": "Workspace-relative path, e.g. '书名/正文/第001章.md'. With book, '正文/第001章.md' also works."},
            "content": {"type": "string", "description": "Full new content, required for action='write'"},
            "expected_revision": {"type": "string", "description": "For write: revision returned by read, or empty string for create only"},
            "pattern": {"type": "string", "description": "Python regex, required for 'search' and 'replace'"},
            "replacement": {"type": "string", "description": "Replacement text for 'replace' (backrefs \\1, \\2 supported)"},
            "glob": {"type": "string", "description": "e.g. '正文/*.md'. For novel replacements, 草稿/ and 参考/ require explicit folder names."},
            "dry_run": {"type": "boolean", "description": "For 'replace': true (default) previews, false writes"},
            "max_hits": {"type": "integer", "description": "Cap on returned matches (default 200)"},
            "book": {"type": "string", "description": "Book folder. Required for track/summary/idea. Scopes search and replace to one book."},
            "kind": {"type": "string", "enum": ["foreshadow", "possession", "promise", "fact", "plot", "scene", "dialogue", "twist"],
                     "description": "track: foreshadow|possession|promise|fact; idea: plot|scene|dialogue|twist"},
            "title": {"type": "string", "description": "Chapter title for summary"},
            "note": {"type": "string", "description": "Optional note for idea"},
            "chapter": {"type": "integer", "description": "Chapter number for 'track'/'summary'"},
            "text": {"type": "string", "description": "Ledger entry text ('track') or chapter summary ('summary')"},
            "id": {"type": "string", "description": "Existing ledger id (e.g. 'F3') when closing it"},
            "status": {"type": "string",
                       "description": "For 'track' with an id: resolved|dropped (foreshadow), lost (possession), fulfilled|broken (promise); idea: used|dropped"},
            "owner": {"type": "string", "description": "possession owner"},
            "item": {"type": "string", "description": "possession item"},
            "maker": {"type": "string", "description": "promise maker"},
            "to": {"type": "string", "description": "promise receiver"},
            "plan": {"type": "string", "description": "foreshadow payoff plan, e.g. '第5-6章回收'"},
            "priority": {"type": "integer", "description": "Idea priority 1-5 (action='idea')"},
            "placed_chapter": {"type": "integer", "description": "Chapter this idea is meant for (action='idea')"},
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
    base = _state_module().files.canonical(_root() / ("_reference" if workspace == "reference" else workspace))
    base.mkdir(parents=True, exist_ok=True)
    return base


def _safe(base: Path, rel: str) -> Path:
    return _state_module().files.safe(base, rel)


def _iter_text_files(base: Path, glob_pat: str = "", book: str = "", *, replacing=False):
    """遍历正在使用的稿件。书内 glob 和带书名前缀的旧写法都可用。"""
    files = _state_module().files
    root = _book_from_args(base, {"book": book}) if book else base
    for path, _ in files.iter_text_files(root):
        rel = path.relative_to(base).as_posix()
        if files.is_managed(rel):
            continue
        if replacing and base.name == "novel":
            parts = rel.split("/")
            if len(parts) > 2 and parts[1] in {"草稿", "参考"} and parts[1] not in glob_pat.split("/")[:-1]:
                continue
        if glob_pat and not any(fnmatch.fnmatch(candidate, glob_pat) for candidate in
                                (rel, path.relative_to(root).as_posix(), path.name)):
            continue
        yield path, rel


def _search_or_replace(base: Path, action: str, args: dict) -> str:
    files = _state_module().files
    pattern = str(args.get("pattern") or "")
    if not pattern:
        raise ValueError("pattern is required")
    try:
        rx = re.compile(pattern, re.MULTILINE)
    except re.error as exc:
        raise ValueError(f"bad regex: {exc}") from exc

    glob_pat = str(args.get("glob") or "").replace("\\", "/")
    book = str(args.get("book") or "").strip()
    max_hits = max(1, int(args.get("max_hits") or 200))
    if action == "replace" and base.name == "novel" and not book:
        # 兼容旧工具使用完整「书名/正文/*.md」的请求，不能从通配符猜测书目。
        parent, sep, _ = glob_pat.partition("/")
        if sep and not any(ch in parent for ch in "*?[") and (base / parent).is_dir():
            book = files.book_name(parent)
        else:
            raise ValueError("批量替换请指定 book 或带明确书名的 glob，例如 月港/正文/*.md")
    candidates = _iter_text_files(base, glob_pat, book, replacing=action == "replace")
    meta = {"pattern": pattern, "glob": glob_pat or "*", "book": book}
    if action == "search":
        matches: list[dict] = []
        for path, rel in candidates:
            try:
                text = path.read_text(encoding="utf-8-sig", errors="replace")
            except OSError:
                continue
            line_no, cursor = 1, 0
            for found in rx.finditer(text):
                if len(matches) == max_hits:
                    return json.dumps({**meta, "hits": max_hits, "truncated": True,
                                       "matches": matches}, ensure_ascii=False)
                line_no += text.count("\n", cursor, found.start())
                cursor = found.start()
                start = text.rfind("\n", 0, cursor) + 1
                end = text.find("\n", found.end())
                snippet = text[start: end if end != -1 else len(text)]
                matches.append({"path": rel, "line": line_no, "text": snippet.strip()[:200]})
        return json.dumps({**meta, "hits": len(matches), "truncated": False,
                           "matches": matches}, ensure_ascii=False)

    replacement = args.get("replacement")
    if not isinstance(replacement, str):
        raise ValueError("replacement must be a string")
    dry_run = args.get("dry_run", True) is not False
    planned, changed, skipped = [], [], []
    # Pass 1: read and validate every regex replacement before touching disk.
    for path, rel in candidates:
        try:
            raw = path.read_bytes()
            text = files.decode(raw)
        except (OSError, UnicodeError) as exc:
            skipped.append({"path": rel, "reason": str(exc)})
            continue
        try:
            new_text, count = rx.subn(replacement, text)
        except re.error as exc:
            raise ValueError(f"bad replacement: {exc}") from exc
        if count == 0 or new_text == text:
            continue
        preview = []
        for before, after in zip_longest(text.splitlines(), new_text.splitlines(), fillvalue=""):
            if before != after:
                preview.append({"before": before[:160], "after": after[:160]})
                if len(preview) >= 3:
                    break
        planned.append((path, rel, raw, new_text, count, preview))
    # Pass 2: apply writes only after all candidates validated cleanly.
    for path, rel, raw, new_text, count, preview in planned:
        row = {"path": rel, "hits": count, "preview": preview}
        if not dry_run:
            try:
                saved = files.save_text(path, new_text, archive=files.is_prose(rel),
                                        expected=files.revision(raw))
            except (OSError, ValueError) as exc:
                skipped.append({"path": rel, "reason": str(exc)})
                continue
            row["archived"] = saved["archived"]
        changed.append(row)
    return json.dumps({**meta, "replacement": replacement, "dry_run": dry_run, "applied": not dry_run,
                       "files_changed": len(changed), "hits": sum(c["hits"] for c in changed),
                       "files": changed, "skipped": skipped}, ensure_ascii=False)


@cache
def _state_module():
    """按文件路径加载，兼容 Hermes 的独立插件加载器，并按路径复用模块实例。"""
    import importlib.util

    path = (Path(__file__).resolve().parent / "ink_state.py").resolve()
    cached = sys.modules.get("ink_state")
    if cached is not None:
        cached_file = getattr(cached, "__file__", None)
        if cached_file and Path(cached_file).resolve() == path:
            return cached
    spec = importlib.util.spec_from_file_location("ink_state", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["ink_state"] = module
    spec.loader.exec_module(module)
    return module


def _book_from_args(base: Path, args: dict) -> Path:
    book = str(args.get("book") or "").strip()
    if not book:
        rel = str(args.get("path") or "").strip()
        if rel:
            book = rel.split("/")[0]
    if not book:
        raise ValueError("book is required, e.g. '示例书·长夜灯'")
    folder = _safe(base, _state_module().files.book_name(book))
    if not folder.is_dir():
        raise ValueError(f"no such book: {book}")
    return folder


def _session_book(get_cwd) -> str:
    """只从宿主当前会话选择书目，避免把最近修改的另一本书带进本轮。"""
    if not callable(get_cwd):
        return ""
    try:
        cwd = get_cwd()
        if cwd:
            files = _state_module().files
            rel = files.canonical(Path(cwd)).relative_to(files.canonical(_novel_root()))
            if rel.parts and not rel.parts[0].startswith("."):
                return rel.parts[0]
    except Exception:  # 宿主旧版或当前没有活动会话
        pass
    return ""


def ink_workspace(args: dict, *, get_cwd=None, **kwargs) -> str:
    """Tool handler. All outcomes, including errors, are JSON strings."""
    try:
        action = str(args.get("action") or "").strip()
        workspace = str(args.get("workspace") or "novel").strip()
        base = _base(workspace)
        state = _state_module()
        files = state.files
        active = _session_book(get_cwd) if workspace == "novel" else ""
        if active and action != "list" and not args.get("book"):
            args = {**args, "book": active}
        if action in ("search", "replace"):
            return _search_or_replace(base, action, args)

        if action in ("track", "summary", "idea"):
            folder = _book_from_args(base, args)
            return json.dumps(state.record(folder, action, args), ensure_ascii=False)

        if action == "list":
            book = str(args.get("book") or "").strip()
            if book:
                folder = _book_from_args(base, args)
                entries = files.tree(folder)
                base = folder
            else:
                entries = files.tree(base)
            return json.dumps({"workspace": workspace, "root": str(base),
                               "entries": entries}, ensure_ascii=False)

        rel = str(args.get("path") or "").strip().replace("\\", "/").lstrip("/")
        if args.get("book") and rel:
            book = files.book_name(args["book"])
            head, sep, _ = rel.partition("/")
            if head != book:
                if sep and (base / head).is_dir():
                    raise ValueError(f"路径属于其他书目「{head}」，与当前书目「{book}」不一致")
                rel = f"{book}/{rel}"
        target = _safe(base, rel)
        if args.get("book") and rel and _safe(base, book) not in target.parents:
            raise ValueError("路径与所选书目不一致")
        rel = target.relative_to(base).as_posix()
        if action == "read":
            if not target.is_file():
                raise ValueError(f"no such file: {rel}")
            data = target.read_bytes()
            return json.dumps({"workspace": workspace, "path": rel, "revision": files.revision(data),
                               "content": files.decode(data)}, ensure_ascii=False)

        if action == "write":
            content = args.get("content")
            if not isinstance(content, str):
                raise ValueError("content must be a string")
            if files.is_managed(rel) or files.ARCHIVE_DIR in rel.split("/"):
                raise ValueError("追踪表、自动生成的投影和历史版本只读，请用 track、summary、idea 或对应面板更新")
            result = files.save_text(target, content, archive=files.is_prose(rel),
                                     expected=args.get("expected_revision"))
            if workspace == "novel" and result["changed"]:
                files.ensure_agents(base, target)
            return json.dumps({"ok": True, "workspace": workspace, "path": rel, **result,
                               "bytes": result["size"], "chars": files.han_count(content)}, ensure_ascii=False)

        return json.dumps({"error": f"unknown action {action!r}"}, ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001 — a tool must never raise
        return json.dumps({"error": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False)


def _register_skills(ctx) -> int:
    """Bundle registered skill packs as read-only ``ink:<name>`` skills."""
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


def _continuity_context(book: Path) -> str:
    state = _state_module()
    sections: list[str] = []

    notes_file = book / "追踪" / "上下文.md"
    try:
        with notes_file.open(encoding="utf-8-sig", errors="replace") as handle:
            notes = handle.read(3000).strip()
        if notes:
            sections.append(notes)
    except OSError:
        pass

    try:
        constraints = state.hard_constraints(book)
    except OSError:
        constraints = []
    if constraints:
        lines = ["### 硬约束（来自 设定/）"]
        for row in constraints[:20]:
            lines.append(f"- {row['text']}（{row['file']}）")
        sections.append("\n".join(lines))

    ledger_path = book / state.CONTINUITY_JSON
    if ledger_path.is_file():
        try:
            ledger = state.load_continuity(book)
        except ValueError:
            ledger = None
        if ledger:
            ledger_lines: list[str] = []
            facts = [r for r in ledger.get("facts", []) if str(r.get("text") or "").strip()]
            if facts:
                ledger_lines.append("### 既定事实")
                for row in sorted(facts, key=lambda item: state._chapter_no(item.get("chapter"))):
                    ledger_lines.append(f"- 第{state._chapter_no(row.get('chapter'))}章 · {row.get('text')}")
            hooks = [r for r in ledger.get("foreshadows", []) if r.get("status") == "planted"]
            if hooks:
                ledger_lines.append("### 未回收伏笔")
                for row in sorted(hooks, key=lambda item: state._chapter_no(item.get("chapter"))):
                    plan = f" → {row['plan']}" if row.get("plan") else ""
                    ledger_lines.append(f"- `{row.get('id')}` 第{state._chapter_no(row.get('chapter'))}章 · {row.get('text')}{plan}")
            held = [r for r in ledger.get("possessions", []) if r.get("status") == "held"]
            if held:
                ledger_lines.append("### 未失去的持有物")
                for row in held:
                    owner = f"{row.get('owner')} · " if row.get("owner") else ""
                    ledger_lines.append(f"- `{row.get('id')}` {owner}{row.get('item') or row.get('text')}")
            promises = [r for r in ledger.get("promises", []) if r.get("status") == "open"]
            if promises:
                ledger_lines.append("### 未兑现的承诺")
                for row in promises:
                    who = f"{row.get('maker') or '?'} → {row.get('to') or '?'}：" if (row.get("maker") or row.get("to")) else ""
                    ledger_lines.append(f"- `{row.get('id')}` {who}{row.get('text')}")
            if ledger_lines:
                sections.append("\n".join(ledger_lines))

    if not sections:
        return ""
    chapters = state._chapter_files(book)
    tail = "、".join(chapter.stem for chapter in chapters[-3:]) or "（还没有正文）"
    header = f"[ink 连续性上下文] 当前书：{book.name}\n最近章节：{tail}\n\n"
    body = "\n\n".join(sections)
    return (header + body)[:_TRACKING_LIMIT]


def _pre_llm_call(session_id: str = "", user_message: str = "", task_id: str = "", *, get_cwd=None, **kwargs):
    """只给写作会话注入它的书。没有可靠的书名时不猜，素材库也不会混入其他书的上下文。"""
    session = session_id or task_id
    pending = _pending_tracking.pop(session, None) if session else None
    active = _session_book(get_cwd)
    if pending and active and pending.partition("/")[0] != active:
        pending = None
    book_name = active or (pending.partition("/")[0] if pending else "")
    if not book_name:
        return None
    book = _novel_root() / book_name
    parts = [f"[ink 写作台] 当前书：{book_name}。用 ink_workspace 读写，路径以「{book_name}/」开头。"]
    if pending:
        parts.append(f"上一轮改动了 {pending}，请核对连续性账本和章节摘要。")
    if pending or _TRACKING_TRIGGER.search(str(user_message or "")):
        context = _continuity_context(book)
        if context:
            parts.append(context)
    boards = _state_module().boards
    try:
        notes = boards.context(boards.boards(boards.directory(boards.hermes_home()), book_name))
        if notes:
            parts.append("写作参考（来自白板的设定和便签）\n" + notes)
    except Exception:
        logger.debug("ink: whiteboard unavailable", exc_info=True)
    return {"context": "\n\n".join(parts)}


def _note_board(book: str, text: str, *, dedupe_prefix: str = "", cooldown: float = 0.0) -> None:
    boards = _state_module().boards
    try:
        boards.note(boards.directory(boards.hermes_home()), book, text,
                    dedupe_prefix=dedupe_prefix, cooldown=cooldown)
    except Exception:
        logger.debug("ink: whiteboard unavailable", exc_info=True)


def _post_tool_call(tool_name: str = "", args=None, result=None, task_id: str = "",
                    session_id: str = "", **kwargs):
    """使用写入结果里的规范路径。失败、未变动、素材写入都不生成进度。"""
    if tool_name != "ink_workspace" or not isinstance(args, dict) or args.get("action") != "write":
        return
    try:
        saved = json.loads(result) if isinstance(result, str) else result
    except ValueError:
        return
    if not isinstance(saved, dict) or not saved.get("ok") or not saved.get("changed", True):
        return
    if (saved.get("workspace") or args.get("workspace") or "novel") != "novel":
        return
    path = str(saved.get("path") or args.get("path") or "").replace("\\", "/")
    parts = path.split("/")
    if len(parts) < 3 or parts[1] != "正文" or not path.lower().endswith(".md"):
        return
    session = session_id or task_id
    if session:
        if len(_pending_tracking) >= 256:
            _pending_tracking.pop(next(iter(_pending_tracking)), None)
        _pending_tracking[session] = path
    chars = saved.get("chars")
    if chars is None:
        chars = _state_module().files.han_count(str(args.get("content") or ""))
    stem = Path(path).stem
    _note_board(parts[0], f"已写 {stem} · {chars} 字", dedupe_prefix=f"已写 {stem} ·")


def register(ctx):
    """注册小说技能、工作区工具和写作钩子。"""
    skills = _register_skills(ctx)
    get_cwd = getattr(ctx, "session_cwd", None)
    ctx.register_tool(name="ink_workspace", toolset="ink_state", schema=WORKSPACE_TOOL,
                      handler=partial(ink_workspace, get_cwd=get_cwd))
    ctx.register_hook("pre_llm_call", partial(_pre_llm_call, get_cwd=get_cwd))
    ctx.register_hook("post_tool_call", _post_tool_call)
    ctx.register_command("story", _command_handler("novel"), description="打开小说工作区并加载 Ink 写作技能", args_hint="<要做什么>")
    logger.info("ink: %d bundled skills, 1 tool, 1 command", skills)
