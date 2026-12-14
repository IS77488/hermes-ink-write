"""Backend for the INK page, mounted at ``/api/plugins/ink/``.

The page is a writing workbench: four workspaces under
``<Documents>/ink-workspaces/`` (novel), each a plain
directory of markdown. This module is the only thing that touches those files,
and it also proxies the chat pane to the local Hermes gateway so the page can
talk to the agent without holding any credentials itself.

Every path is resolved inside the workspace root; anything that escapes it is
rejected.
"""

from __future__ import annotations

import difflib
import json
import sqlite3
import os
import re
import shutil
import threading
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query

router = APIRouter()


def _load_state():
    """ink_state.py 在插件根目录；plugin_api 是按文件路径加载的，走显式载入。"""
    import importlib.util

    cached = globals().get("_OH_STATE")
    if cached is not None:
        return cached
    path = Path(__file__).resolve().parent.parent / "ink_state.py"
    spec = importlib.util.spec_from_file_location("ink_state_state", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    globals()["_OH_STATE"] = module
    return module

WORKSPACES = ("novel",)
TEXT_SUFFIXES = {".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".csv"}
# 内部状态文件：磁盘上在，但文件树里不显示（人读的是它们的 .md 投影）
INTERNAL_FILES = {
    "AGENTS.md",
    "追踪/连续性.json", "追踪/章节摘要.json", "追踪/审校.json", "追踪/节奏.json",
    "追踪/灵感.json", "追踪/文风.json", "追踪/卷摘要.json",
}
BROWSE_SUFFIXES = {".txt", ".md", ".markdown", ".epub"}
MAX_FILE_BYTES = 2 * 1024 * 1024


def _home() -> Path:
    return Path(os.environ.get("HERMES_HOME") or (Path.home() / "AppData" / "Local" / "hermes"))


def _root() -> Path:
    docs = Path.home() / "Documents"
    return docs / "ink-workspaces"


def _workspace(ws: str) -> Path:
    if ws not in WORKSPACES:
        raise HTTPException(status_code=400, detail=f"unknown workspace: {ws}")
    path = _root() / ws
    path.mkdir(parents=True, exist_ok=True)
    return path


def _safe(base: Path, rel: str) -> Path:
    rel = (rel or "").strip().lstrip("/\\")
    if not rel:
        raise HTTPException(status_code=400, detail="empty path")
    target = (base / rel).resolve()
    root = base.resolve()
    if root != target and root not in target.parents:
        raise HTTPException(status_code=400, detail="path escapes the workspace")
    return target


def _rel(base: Path, path: Path) -> str:
    return path.resolve().relative_to(base.resolve()).as_posix()


def _agents_template() -> str:
    """模板放 assets/AGENTS.template.md，后端和工具共用一份。"""
    path = Path(__file__).resolve().parent.parent / "assets" / "AGENTS.template.md"
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return "# INK 写作工作区\n\n长篇续写先 `skill_view` 加载 `ink:story-long-write`。\n"


def _book_of(path: Path, base: Path) -> Path | None:
    """`<book>/...` → the book dir; a bare top-level dir is itself."""
    try:
        rel = path.resolve().relative_to(base.resolve())
    except ValueError:
        return None
    if not rel.parts:
        return None
    book = base / rel.parts[0]
    return book if book.is_dir() else None


AGENTS_MARKER = "<!-- ink:agents v2 -->"

AGENTS_APPEND = """

<!-- ink:agents v2 -->
## 状态层约定（自动追加，原有内容不受影响）
动笔前按顺序读：`追踪/连续性.md` → `追踪/前情提要.md` → `追踪/文风.md` → `追踪/灵感.md` → 本章细纲。
`追踪/连续性.md` 里的「⚠ 既定事实」绝对不能违反，也不能省略。

写完一章必须结算（否则下一章会忘）：
1. 记账：`ink_state_workspace action="track" workspace="novel" book="<书名>" chapter=N kind="foreshadow|possession|promise|fact" text="..."`，
   伏笔可加 `plan="第X章回收"`，持有物加 `owner=`/`item=`，承诺加 `maker=`/`to=`。
2. 收尾：`action="track" ... kind="foreshadow" id="F3" status="resolved"`。
3. 本章摘要（150–250 字，只写发生了什么）：`ink_state_workspace action="summary" ... chapter=N title="章标题" text="..."`。
4. 有灵感就记：`action="idea" ... text="..." kind="plot|scene|dialogue|twist" priority=1-5`。

改 `正文/` 会自动归档旧版到 `正文/.versions/`；`追踪/*.json` 是内部状态，别手改，改 `追踪/*.md` 也没用（都是投影）。
"""


def _ensure_agents(book_dir: Path) -> None:
    """每本书自动带一份 AGENTS.md；老版本按标记追加状态层约定，不覆盖用户原文。"""
    try:
        if not book_dir.is_dir() or book_dir.name.startswith((".", "_")):
            return
        target = book_dir / "AGENTS.md"
        if not target.exists():
            target.write_text(_agents_template(), encoding="utf-8")
            return
        try:
            text = target.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return
        if AGENTS_MARKER in text:
            return
        with target.open("a", encoding="utf-8") as handle:
            handle.write(AGENTS_APPEND)
    except OSError:
        pass

@router.get("/tree")
def tree(ws: str = Query("novel")) -> dict:
    base = _workspace(ws)
    try:
        for entry in base.iterdir():
            if entry.is_dir():
                _ensure_agents(entry)
    except OSError:
        pass

    def walk(node: Path, depth: int = 0) -> list[dict[str, Any]]:
        if depth > 6:
            return []
        out: list[dict[str, Any]] = []
        try:
            entries = sorted(node.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))
        except OSError:
            return out
        for entry in entries:
            if entry.name.startswith("."):
                continue
            tail = "/".join(_rel(base, entry).split("/")[-2:])
            if tail in INTERNAL_FILES or entry.name in INTERNAL_FILES:
                continue
            if entry.is_dir():
                out.append({"name": entry.name, "path": _rel(base, entry), "dir": True, "children": walk(entry, depth + 1)})
            elif entry.suffix.lower() in TEXT_SUFFIXES:
                out.append({"name": entry.name, "path": _rel(base, entry), "dir": False,
                            "size": entry.stat().st_size})
        return out

    return {"workspace": ws, "root": str(base), "entries": walk(base)}


@router.get("/file")
def read_file(ws: str = Query("novel"), path: str = Query(...)) -> dict:
    base = _workspace(ws)
    target = _safe(base, path)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="no such file")
    if target.stat().st_size > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="file too large")
    return {"path": _rel(base, target), "content": target.read_text(encoding="utf-8", errors="replace"),
            "mtime": target.stat().st_mtime, "size": target.stat().st_size}


@router.put("/file")
def write_file(body: dict = Body(...)) -> dict:
    base = _workspace(str(body.get("ws") or "novel"))
    target = _safe(base, str(body.get("path") or ""))
    content = str(body.get("content") or "")
    target.parent.mkdir(parents=True, exist_ok=True)
    archived = ""
    rel_path = _rel(base, target) if target.exists() else str(body.get("path") or "")
    if "正文" in rel_path.replace("\\", "/").split("/")[:-1]:
        try:
            archived = _load_state().archive_version(target)
        except Exception:  # noqa: BLE001 — 归档失败不该挡住保存
            archived = ""
    target.write_text(content, encoding="utf-8")
    book = _book_of(target, base)
    if book is not None:
        _ensure_agents(book)
        if target.suffix == ".md" and "正文" in rel_path.replace("\\", "/").split("/")[:-1]:
            # 写完一章就把它记到这本书的白板上（白板没装时 board_note 直接返回 False）
            # 注意：3.11 的 f-string 表达式里不能出现反斜杠，所以先算好字数
            han = len(re.findall(r"[\u4e00-\u9fa5]", content))
            board_note(book.name, f"已写 {target.stem} · {han} 字")
    return {"ok": True, "path": _rel(base, target), "size": target.stat().st_size,
            "mtime": target.stat().st_mtime, "archived": archived,
            "chars": len(re.findall(r"[\u4e00-\u9fa5]", content))}


@router.post("/delete")
def delete_entry(body: dict = Body(...)) -> dict:
    """删除一个文件，或整本书目录。

    body: {ws, path?}  → 删文件（含它的历史版本）
    body: {ws, book}   → 删整本书目录（递归）
    """
    base = _workspace(str(body.get("ws") or "novel"))
    path = str(body.get("path") or "").strip()
    if path:
        target = _safe(base, path)
        if not target.exists():
            raise HTTPException(status_code=404, detail="文件不存在")
        rel = _rel(base, target)
        if target.is_dir():
            shutil.rmtree(target)
        else:
            versions = target.parent / ".versions"
            target.unlink()
            if versions.is_dir():
                for old in versions.glob(target.stem + ".*" + target.suffix):
                    try:
                        old.unlink()
                    except OSError:
                        pass
        return {"ok": True, "deleted": rel}

    book = str(body.get("book") or "").strip()
    if not book:
        raise HTTPException(status_code=400, detail="删文件给 path，删书给 book")
    target = _safe(base, book)
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="这本书不存在")
    shutil.rmtree(target)
    return {"ok": True, "deleted": book}


@router.get("/workbench.css")
def workbench_css() -> dict:
    """The upstream plugin.css, served to the pane (it is injected as a <style>)."""
    path = Path(__file__).resolve().parent.parent / "desktop" / "workbench.css"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="workbench.css missing")
    return {"css": path.read_text(encoding="utf-8")}


@router.get("/stats")
def stats(ws: str = Query("novel")) -> dict:
    base = _workspace(ws)
    files = 0
    chars = 0
    for p in base.rglob("*.md"):
        try:
            files += 1
            chars += len(re.findall(r"[\u4e00-\u9fa5]", p.read_text(encoding="utf-8", errors="replace")))
        except OSError:
            continue
    return {"files": files, "chars": chars}


# ── chat ────────────────────────────────────────────────────────────────────


def _book_dir(ws: str, book: str) -> Path:
    base = _workspace(ws)
    book = (book or "").strip()
    if not book:
        raise HTTPException(status_code=400, detail="book is required")
    target = _safe(base, book)
    if not target.is_dir():
        raise HTTPException(status_code=404, detail=f"no such book: {book}")
    return target


def _book_rel(folder: Path, path: str) -> str:
    """树里的路径带书名前缀（示例书·长夜灯/正文/x.md），这些路由要的是书内相对路径。"""
    rel = str(path or "").replace("\\", "/").lstrip("/")
    prefix = folder.name + "/"
    if rel.startswith(prefix):
        rel = rel[len(prefix):]
    return rel


@router.get("/state")
def read_state(ws: str = Query("novel"), book: str = Query(...)) -> dict:
    """连续性账本 + 章节摘要 + 两份 markdown 投影。"""
    state = _load_state()
    folder = _book_dir(ws, book)
    continuity = state.load_continuity(folder)
    summaries = state.load_summaries(folder)
    rendered = state.write_projections(folder)
    return {
        "book": folder.name,
        "continuity": continuity,
        "summaries": summaries,
        "continuity_md": (folder / state.CONTINUITY_MD).read_text(encoding="utf-8"),
        "recap_md": (folder / state.RECAP_MD).read_text(encoding="utf-8"),
        **rendered,
    }


@router.post("/track")
def track(body: dict = Body(...)) -> dict:
    """记一条账本：新增伏笔/持有物/承诺/事实，或把某条流转到终态。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    chapter = int(body.get("chapter") or 0)
    if chapter <= 0:
        raise HTTPException(status_code=400, detail="chapter must be a positive integer")
    continuity = state.load_continuity(folder)
    try:
        if body.get("id") and body.get("status"):
            entry = state.set_status(continuity, str(body.get("kind") or ""), str(body["id"]),
                                     str(body["status"]), chapter)
            action = "status"
        else:
            entry = state.add_item(continuity, str(body.get("kind") or ""), str(body.get("text") or ""),
                                   chapter, owner=body.get("owner"), item=body.get("item"),
                                   maker=body.get("maker"), to=body.get("to"), plan=body.get("plan"))
            action = "add"
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    state.save_continuity(folder, continuity)
    rendered = state.write_projections(folder)
    return {"ok": True, "action": action, "entry": entry, **rendered}


@router.post("/summary")
def write_summary(body: dict = Body(...)) -> dict:
    """记一章摘要（写完当章顺手记，下一章的前情提要靠它）。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    chapter = int(body.get("chapter") or 0)
    if chapter <= 0:
        raise HTTPException(status_code=400, detail="chapter must be a positive integer")
    text = str(body.get("text") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="text is empty")
    summaries = state.load_summaries(folder)
    entry = state.upsert_summary(summaries, chapter, str(body.get("title") or ""), text)
    state.save_summaries(folder, summaries)
    rendered = state.write_projections(folder)
    return {"ok": True, "entry": entry, **rendered}


@router.get("/context")
def context_preview(ws: str = Query("novel"), book: str = Query(...), path: str = Query("")) -> dict:
    """这一章会喂给模型什么：文件、字数、token 估算、保护层级。"""
    state = _load_state()
    folder = _book_dir(ws, book)
    return state.context_preview(folder, _book_rel(folder, path))


# ── 白板：把 Whiteboard 的板子接进写作台 ──────────────────────────────────────
# Whiteboard 是另一个桌面插件，板子的只读副本落在
# <hermes home>[/profiles/<profile>]/plugin-data/whiteboard/boards/*.json。
# 写作台只读这些副本：不改板子，列表 + 章节/便签摘要，点「打开白板」跳过去改。

def _whiteboard_dir() -> Path | None:
    home = _home()
    profile = (os.environ.get("HERMES_PROFILE") or "").strip()
    places: list[Path] = []
    if profile:
        places.append(home / "profiles" / profile / "plugin-data" / "whiteboard" / "boards")
    places.append(home / "plugin-data" / "whiteboard" / "boards")
    try:
        places.extend(sorted(home.glob("profiles/*/plugin-data/whiteboard/boards")))
    except OSError:
        pass
    for place in places:
        if place.is_dir():
            return place
    return None


def _board_digest(raw: dict) -> dict:
    notes = raw.get("notes") or []
    sections = raw.get("sections") or []
    bucket: dict[str, list[str]] = {}
    for note in notes:
        bucket.setdefault(str(note.get("section") or ""), []).append(str(note.get("text") or ""))
    return {
        "id": raw.get("id"),
        "name": raw.get("name") or "",
        "layout": raw.get("layout"),
        "sections": len(sections),
        "notes": len(notes),
        "updated": raw.get("updatedAt") or 0,
        "sections_detail": [
            {"title": s.get("title") or "", "notes": bucket.get(str(s.get("title") or ""), [])[:8]}
            for s in sections
        ],
    }


def whiteboards(book: str = "", limit: int = 20) -> list[dict]:
    """Board digests, the ones whose name mentions this book first."""
    folder = _whiteboard_dir()
    if not folder:
        return []
    key = (book or "").strip().lower()
    out: list[dict] = []
    seen: set[str] = set()
    for path in sorted(folder.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(raw, dict) or not raw.get("id") or str(raw.get("id")) in seen:
            continue
        seen.add(str(raw.get("id")))
        digest = _board_digest(raw)
        digest["match"] = bool(key) and key in digest["name"].lower()
        out.append(digest)
    out.sort(key=lambda b: (not b["match"], -int(b.get("updated") or 0)))
    return out[:limit]


def _board_context(boards: list[dict], limit: int = 1400) -> str:
    """The board digest as writing reference text, kept inside a character budget."""
    parts: list[str] = []
    used = 0
    for board in boards:
        chunk = [f"【{board.get('name')}】"]
        for section in board.get("sections_detail") or []:
            lines = section.get("notes") or []
            if lines:
                chunk.append(f"- {section.get('title')}: " + "；".join(lines))
        text = "\n".join(chunk)
        if used + len(text) > limit:
            break
        parts.append(text)
        used += len(text)
    return "\n\n".join(parts)


@router.get("/boards")
def boards_list(book: str = Query("")) -> dict:
    """这本书相关的白板（只读摘要），写作台右侧的「白板」面板用。"""
    items = whiteboards(book)
    # Whiteboard 是可选扩展：没装、或还没开「Chats can read my boards」，这里就是 available=false，
    # 写作台据此把「白板」按钮整个藏起来。
    return {"ok": True, "available": _whiteboard_dir() is not None, "boards": items,
            "matched": sum(1 for b in items if b.get("match"))}


def board_note(book: str, text: str, section: str = "") -> bool:
    """写完一章：给这本书的白板追加一条进度便签。

    走白板页面的 inbox（kind=edit），页面几秒内应用，不需要人点确认；没装白板就静默返回 False。
    """
    folder = _whiteboard_dir()
    if folder is None:
        return False
    matched = [b for b in whiteboards(book) if b.get("match")]
    if not matched:
        return False
    board = matched[0]
    titles = [str(s.get("title") or "") for s in board.get("sections_detail") or []]
    where = section if section in titles else (titles[-1] if titles else "")
    body = " ".join(str(text or "").split())[:280]
    if not where or not body:
        return False
    inbox = folder.parent / "inbox"
    try:
        inbox.mkdir(parents=True, exist_ok=True)
        entry = {"id": f"w{uuid.uuid4().hex[:12]}", "kind": "edit", "at": time.time(),
                 "board": board.get("id"), "notes": [{"section": where, "text": body}],
                 "items": [], "links": [], "move": [], "remove": [], "name": None}
        (inbox / f"{entry['id']}.json").write_text(json.dumps(entry, ensure_ascii=False), encoding="utf-8")
        return True
    except OSError:
        return False


def _dotenv() -> dict[str, str]:
    """~/.hermes/.env 的键值（key_env 指向的密钥可能只在这里，不在进程环境里）。"""
    cached = globals().get("_DOTENV_CACHE")
    if cached is not None:
        return cached
    values: dict[str, str] = {}
    try:
        text = (_home() / ".env").read_text(encoding="utf-8", errors="replace")
    except OSError:
        text = ""
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    globals()["_DOTENV_CACHE"] = values
    return values


def _provider_targets() -> list[dict[str, Any]]:
    """config.yaml 里能直连的 provider（有 base_url，且 key 能解析出来）。

    网关的 /v1/chat/completions 不认请求里的 model（实测总走默认），所以「辅助模型」
    只能绕开网关直连 provider。这里只列真的能连的，免得给出假选项。
    """
    cfg = _home() / "config.yaml"
    try:
        text = cfg.read_text(encoding="utf-8")
    except OSError:
        return []

    providers: dict[str, dict[str, Any]] = {}
    current: str | None = None
    in_block = False
    in_models = False
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        stripped = raw.strip()
        if indent == 0:
            in_block = stripped.startswith("providers:")
            current = None
            in_models = False
            continue
        if not in_block:
            continue
        if indent == 2 and stripped.endswith(":"):
            current = stripped[:-1]
            providers[current] = {"_models": []}
            in_models = False
            continue
        if not current or indent < 4:
            continue
        if stripped.startswith("models:"):
            # 每个 provider 自己声明的模型清单（inline `{}` 或缩进子块都认）
            in_models = True
            rest = stripped[len("models:"):].strip()
            if rest.startswith("{"):
                for part in rest.strip("{} ").split(","):
                    name = part.partition(":")[0].strip().strip('"').strip("'")
                    if name:
                        providers[current]["_models"].append(name)
            continue
        if in_models and indent >= 6:
            name = stripped.partition(":")[0].strip().strip('"').strip("'")
            if name:
                providers[current]["_models"].append(name)
            continue
        in_models = False
        if ":" in stripped:
            key, _, value = stripped.partition(":")
            value = value.strip().strip('"').strip("'")
            if key in ("base_url", "model", "key_env", "api_key", "name") and value:
                providers[current].setdefault(key, value)

    out: list[dict[str, Any]] = []
    for pid, conf in providers.items():
        base = conf.get("base_url")
        if not base:
            continue
        key = conf.get("api_key") or ""
        if not key and conf.get("key_env"):
            env_name = conf["key_env"]
            key = os.environ.get(env_name) or _dotenv().get(env_name, "")
        if not key:
            continue
        default_model = conf.get("model") or ""
        listed = [name for name in dict.fromkeys(conf.get("_models") or []) if name]
        models = ([default_model] if default_model else []) + [m for m in listed if m != default_model]
        out.append({
            "id": pid,
            "label": conf.get("name") or pid,
            "base_url": base,
            "model": default_model,
            "models": models,
            "_key": key,
        })
    return out


@router.get("/aux-models")
def aux_models() -> dict:
    """辅助模型候选：config.yaml 里可直连的 provider + 它们的默认模型。"""
    targets = _provider_targets()
    return {"providers": [{k: v for k, v in item.items() if k not in ("base_url", "_key")}
                          for item in targets]}


def _direct_chat(provider_id: str, model: str, system: str, user: str,
                 max_tokens: int) -> dict[str, Any]:
    target = next((item for item in _provider_targets() if item["id"] == provider_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail=f"provider {provider_id!r} 不可直连")
    key = target.get("_key") or ""
    if not key:
        raise HTTPException(status_code=404, detail=f"provider {provider_id!r} 没有可用 key")

    payload = json.dumps({
        "model": model or target["model"],
        "stream": False,
        "temperature": 0.2,
        "max_tokens": max_tokens,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }).encode("utf-8")
    req = urllib.request.Request(
        target["base_url"].rstrip("/") + "/chat/completions", data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=240) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    return _parse_json_block(text)


def _parse_json_block(text: str) -> dict[str, Any]:
    block = re.search(r"```(?:json)?\s*(.+?)```", text, re.S)
    raw = block.group(1) if block else text
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise HTTPException(status_code=502, detail=f"模型没有返回 JSON：{text[:160]}")
    try:
        return json.loads(raw[start:end + 1])
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=f"JSON 解析失败：{exc}") from exc


def _llm_json(system: str, user: str, max_tokens: int = 1400, model: str = "") -> dict[str, Any]:
    """一次网关调用，返回解析后的 JSON（容错剥代码块）。

    ``model`` 为空则用 config.yaml 的默认模型；指定的模型被网关拒绝时回退默认再试一次。
    """
    wanted = (model or "").strip()
    if "|" in wanted:
        provider_id, _, model_name = wanted.partition("|")
        try:
            return _direct_chat(provider_id, model_name, system, user, max_tokens)
        except Exception:  # noqa: BLE001 — 直连失败就回退网关默认，不让辅助功能挂掉
            pass
    base, key, default_model = _gateway()
    return _llm_json_once(base, key, default_model, system, user, max_tokens)


def _llm_json_once(base: str, key: str, model: str, system: str, user: str,
                   max_tokens: int) -> dict[str, Any]:
    payload = json.dumps({
        "model": model,
        "stream": False,
        "temperature": 0.2,
        "max_tokens": max_tokens,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{base}/v1/chat/completions", data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=240) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"gateway {exc.code}: {exc.read()[:200]!r}") from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"gateway unreachable: {exc}") from exc

    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    block = re.search(r"```(?:json)?\s*(.+?)```", text, re.S)
    raw = block.group(1) if block else text
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise HTTPException(status_code=502, detail=f"模型没有返回 JSON：{text[:160]}")
    try:
        return json.loads(raw[start:end + 1])
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=f"JSON 解析失败：{exc}") from exc


def _chapter_file(book: Path, chapter: int) -> Path:
    root = book / "正文"
    if not root.is_dir():
        raise HTTPException(status_code=404, detail="还没有 正文/ 目录")
    candidates = [p for p in root.glob("*.md") if p.is_file()]
    for path in candidates:
        if re.match(rf"^第0*{chapter}章", path.stem):
            return path
    for path in candidates:
        numbers = [int(n) for n in re.findall(r"\d+", path.stem)]
        if numbers and numbers[0] == chapter:
            return path
    raise HTTPException(status_code=404, detail=f"找不到第 {chapter} 章正文")


def _load_kb(book: Path, name: str) -> dict[str, Any]:
    path = book / "追踪" / name
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _save_kb(book: Path, name: str, data: dict[str, Any]) -> None:
    path = book / "追踪" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


REVIEW_SYSTEM = (
    "你是小说审稿人。只指出**有证据的具体问题**，不给章节打分、不判定通过或失败，不改写正文。"
    "输出严格 JSON，不要任何多余文字。"
)

REVIEW_SCHEMA = """{
  "observations": [
    {"kind": "continuity|outline|pacing|style|character",
     "severity": "high|medium|low",
     "text": "问题一句话说清",
     "evidence": "正文里的原句片段（10-30 字）"}
  ],
  "deviation": {"degree": "none|minor|major",
                "missing_beats": ["细纲要求但没写到的点"],
                "added_content": ["写了但细纲没要求的点"]},
  "overall": "两三句总评"
}"""


@router.post("/review")
def review(body: dict = Body(...)) -> dict:
    """定性审校：产出 observations（可追溯意见），不判通过/失败。"""
    ws = str(body.get("ws") or "novel")
    folder = _book_dir(ws, str(body.get("book") or ""))
    chapter = int(body.get("chapter") or 0)
    if chapter <= 0:
        raise HTTPException(status_code=400, detail="chapter must be a positive integer")
    target = _chapter_file(folder, chapter)
    text = target.read_text(encoding="utf-8", errors="replace")[:20000]

    continuity = folder / _load_state().CONTINUITY_MD
    outline = folder / "大纲" / f"第{chapter:03d}章细纲.md"
    recap = folder / _load_state().RECAP_MD
    parts = [f"【第{chapter}章正文】\n{text}"]
    if continuity.is_file():
        parts.append("【连续性账本】\n" + continuity.read_text(encoding="utf-8")[:4000])
    if outline.is_file():
        parts.append("【本章细纲】\n" + outline.read_text(encoding="utf-8")[:4000])
    if recap.is_file():
        parts.append("【前情提要】\n" + recap.read_text(encoding="utf-8")[:3000])

    prompt = "\n\n".join(parts) + "\n\n请按下面的 schema 输出审校结果：\n" + REVIEW_SCHEMA
    result = _llm_json(REVIEW_SYSTEM, prompt, 1600, str(body.get("model") or ""))

    observations = result.get("observations") if isinstance(result.get("observations"), list) else []
    clean = []
    for row in observations[:40]:
        if not isinstance(row, dict):
            continue
        clean.append({
            "kind": str(row.get("kind") or "other"),
            "severity": str(row.get("severity") or "low"),
            "text": str(row.get("text") or "").strip(),
            "evidence": str(row.get("evidence") or "").strip(),
        })
    deviation = result.get("deviation") if isinstance(result.get("deviation"), dict) else {}

    store = _load_kb(folder, "审校.json") or {"version": 1, "chapters": []}
    rows = store.setdefault("chapters", [])
    entry = {
        "chapter": chapter,
        "title": target.stem,
        "observations": clean,
        "deviation": {
            "degree": str(deviation.get("degree") or "none"),
            "missing_beats": [str(x) for x in (deviation.get("missing_beats") or [])][:20],
            "added_content": [str(x) for x in (deviation.get("added_content") or [])][:20],
        },
        "overall": str(result.get("overall") or ""),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    for index, row in enumerate(rows):
        if int(row.get("chapter") or 0) == chapter:
            rows[index] = entry
            break
    else:
        rows.append(entry)
    rows.sort(key=lambda row: int(row.get("chapter") or 0))
    _save_kb(folder, "审校.json", store)
    _load_state().write_projections(folder)
    return {"ok": True, "chapter": chapter, **entry}


PACING_SYSTEM = "你是网文节奏分析员。按 1-10 给分，只输出严格 JSON。"
PACING_SCHEMA = """{
  "tension": 1,
  "emotion": 1,
  "info_density": 1,
  "pace": "fast|medium|slow",
  "mood": "一个词",
  "cliffhanger": true,
  "notes": "一两句"
}"""


def _pacing_problems(rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """规则检测只有一份实现，放在 ink_state 里，工具与 API 共用。"""
    return _load_state().pacing_problems(rows)


@router.post("/pacing")
def pacing(body: dict = Body(...)) -> dict:
    """节奏打分（一次 LLM）+ 四条规则检测，存 追踪/节奏.json。"""
    ws = str(body.get("ws") or "novel")
    folder = _book_dir(ws, str(body.get("book") or ""))
    chapter = int(body.get("chapter") or 0)
    if chapter <= 0:
        raise HTTPException(status_code=400, detail="chapter must be a positive integer")
    target = _chapter_file(folder, chapter)
    text = target.read_text(encoding="utf-8", errors="replace")[:20000]

    result = _llm_json(
        PACING_SYSTEM,
        f"【第{chapter}章正文】\n{text}\n\n按 schema 输出：\n{PACING_SCHEMA}",
        600,
        str(body.get("model") or ""),
    )

    def score(key: str) -> int:
        try:
            return max(1, min(10, int(result.get(key) or 0)))
        except (TypeError, ValueError):
            return 5

    store = _load_kb(folder, "节奏.json") or {"version": 1, "chapters": []}
    rows = store.setdefault("chapters", [])
    entry = {
        "chapter": chapter,
        "tension": score("tension"),
        "emotion": score("emotion"),
        "info_density": score("info_density"),
        "pace": str(result.get("pace") or "medium"),
        "mood": str(result.get("mood") or ""),
        "cliffhanger": bool(result.get("cliffhanger")),
        "notes": str(result.get("notes") or ""),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    for index, row in enumerate(rows):
        if int(row.get("chapter") or 0) == chapter:
            rows[index] = entry
            break
    else:
        rows.append(entry)
    rows.sort(key=lambda row: int(row.get("chapter") or 0))
    _save_kb(folder, "节奏.json", store)
    _load_state().write_projections(folder)
    return {"ok": True, "entry": entry, "problems": _pacing_problems(rows),
            "curve": [{"chapter": int(r.get("chapter") or 0), "tension": int(r.get("tension") or 0)} for r in rows]}


@router.get("/review")
def read_review(ws: str = Query("novel"), book: str = Query(...)) -> dict:
    """已存下的审校与节奏（不重新调模型）。"""
    folder = _book_dir(ws, book)
    pacing_store = _load_kb(folder, "节奏.json")
    rows = pacing_store.get("chapters") if isinstance(pacing_store.get("chapters"), list) else []
    return {"review": _load_kb(folder, "审校.json"), "pacing": pacing_store,
            "problems": _pacing_problems(rows)}


@router.get("/versions")
def list_versions(ws: str = Query("novel"), book: str = Query(...), path: str = Query(...)) -> dict:
    """某个文件的历史版本（正文改动时自动归档的那些）。"""
    folder = _book_dir(ws, book)
    target = _safe(folder, _book_rel(folder, path))
    vdir = target.parent / ".versions"
    rows: list[dict[str, Any]] = []
    if vdir.is_dir():
        for item in vdir.glob(f"{target.stem}.*.md"):
            try:
                text = item.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            rows.append({
                "name": item.name,
                "ts": item.stat().st_mtime,
                "bytes": item.stat().st_size,
                "chars": len(re.findall(r"[\u4e00-\u9fa5]", text)),
            })
    rows.sort(key=lambda row: row["ts"], reverse=True)
    return {"path": path, "versions": rows[:60]}


@router.get("/version-diff")
def version_diff(ws: str = Query("novel"), book: str = Query(...),
                 path: str = Query(...), name: str = Query(...)) -> dict:
    """当前版本 vs 历史版本的行级 diff（unified，最多 400 行）。"""
    folder = _book_dir(ws, book)
    target = _safe(folder, _book_rel(folder, path))
    vdir = target.parent / ".versions"
    old_file = _safe(vdir, Path(name).name)
    if not old_file.is_file():
        raise HTTPException(status_code=404, detail="no such version")
    old = old_file.read_text(encoding="utf-8", errors="replace").splitlines()
    try:
        new = target.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        new = []
    diff = list(difflib.unified_diff(old, new, fromfile=Path(name).name, tofile=path, lineterm="", n=3))
    added = sum(1 for line in diff if line.startswith("+") and not line.startswith("+++"))
    removed = sum(1 for line in diff if line.startswith("-") and not line.startswith("---"))
    return {"diff": "\n".join(diff[:400]), "added": added, "removed": removed,
            "truncated": len(diff) > 400}


@router.post("/restore")
def restore_version(body: dict = Body(...)) -> dict:
    """回滚到某个历史版本（当前版本先归档，保证可反悔）。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    target = _safe(folder, _book_rel(folder, str(body.get("path") or "")))
    vdir = target.parent / ".versions"
    old_file = _safe(vdir, Path(str(body.get("name") or "")).name)
    if not old_file.is_file():
        raise HTTPException(status_code=404, detail="no such version")
    text = old_file.read_text(encoding="utf-8", errors="replace")
    archived = ""
    if target.is_file():
        archived = state.archive_version(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8")
    return {"ok": True, "path": str(body.get("path")), "archived": archived,
            "chars": len(re.findall(r"[\u4e00-\u9fa5]", text))}


@router.get("/usage")
def usage(session: str = Query(...)) -> dict:
    """这本书的会话花了多少 token / 多少钱（读 Hermes 自己的 session_model_usage）。"""
    db = _home() / "state.db"
    if not db.is_file():
        raise HTTPException(status_code=404, detail="state.db missing")
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        rows = list(con.execute(
            "select model, billing_provider, sum(api_call_count) calls, sum(input_tokens) input_tokens,"
            " sum(output_tokens) output_tokens, sum(cache_read_tokens) cache_read_tokens,"
            " sum(estimated_cost_usd) cost from session_model_usage where session_id=? group by model, billing_provider",
            (session,),
        ))
        con.close()
    except sqlite3.Error as exc:
        raise HTTPException(status_code=502, detail=f"读 usage 失败：{exc}") from exc

    models = [{
        "model": str(row["model"] or ""),
        "provider": str(row["billing_provider"] or ""),
        "calls": int(row["calls"] or 0),
        "input_tokens": int(row["input_tokens"] or 0),
        "output_tokens": int(row["output_tokens"] or 0),
        "cache_read_tokens": int(row["cache_read_tokens"] or 0),
        "cost": round(float(row["cost"] or 0), 4),
    } for row in rows]
    models.sort(key=lambda item: item["cost"], reverse=True)
    return {
        "session": session,
        "models": models,
        "calls": sum(item["calls"] for item in models),
        "input_tokens": sum(item["input_tokens"] for item in models),
        "output_tokens": sum(item["output_tokens"] for item in models),
        "cache_read_tokens": sum(item["cache_read_tokens"] for item in models),
        "cost": round(sum(item["cost"] for item in models), 4),
    }


VOLUME_SYSTEM = "你是小说编辑。把若干章摘要压成一份卷摘要，只输出 JSON。"
VOLUME_SCHEMA = '{"summary": "300-500 字的卷摘要：主线推进、人物变化、已回收/仍悬着的伏笔", "turning_points": ["关键转折"]}'


@router.get("/volume")
def read_volume(ws: str = Query("novel"), book: str = Query(...)) -> dict:
    folder = _book_dir(ws, book)
    return _load_kb(folder, "卷摘要.json") or {"version": 1, "volumes": []}


@router.get("/style")
def read_style(ws: str = Query("novel"), book: str = Query(...)) -> dict:
    folder = _book_dir(ws, book)
    return _load_kb(folder, "文风.json") or {"version": 1}


@router.post("/volume")
def make_volume(body: dict = Body(...)) -> dict:
    """把一段章节摘要压成卷摘要（默认每 10 章一卷，续在已有卷后面）。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    summaries = state.load_summaries(folder)
    rows = sorted(summaries.get("chapters", []), key=lambda row: int(row.get("chapter") or 0))
    if not rows:
        raise HTTPException(status_code=400, detail="还没有章节摘要，先写几章并记账")

    store = _load_kb(folder, "卷摘要.json") or {"version": 1, "volumes": []}
    volumes = store.setdefault("volumes", [])
    covered = max([int(v.get("to_chapter") or 0) for v in volumes] + [0])

    size = int(body.get("size") or 10)
    start = int(body.get("from_chapter") or 0) or (covered + 1)
    end = int(body.get("to_chapter") or 0) or (start + size - 1)
    chunk = [row for row in rows if start <= int(row.get("chapter") or 0) <= end]
    if not chunk:
        raise HTTPException(status_code=400, detail=f"第 {start}–{end} 章没有摘要")

    text = "\n\n".join(
        f"第{int(row['chapter'])}章 {row.get('title') or ''}\n{row.get('summary') or ''}" for row in chunk)
    result = _llm_json(VOLUME_SYSTEM, text + "\n\n按 schema 输出：\n" + VOLUME_SCHEMA, 1200,
                       str(body.get("model") or ""))
    entry = {
        "from_chapter": min(int(row["chapter"]) for row in chunk),
        "to_chapter": max(int(row["chapter"]) for row in chunk),
        "summary": str(result.get("summary") or "").strip(),
        "turning_points": [str(x) for x in (result.get("turning_points") or [])][:12],
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    volumes = [v for v in volumes if int(v.get("from_chapter") or 0) != entry["from_chapter"]]
    volumes.append(entry)
    volumes.sort(key=lambda v: int(v.get("from_chapter") or 0))
    store["volumes"] = volumes
    _save_kb(folder, "卷摘要.json", store)
    state.write_projections(folder)
    return {"ok": True, "volume": entry, "volumes": len(volumes)}


@router.get("/ideas")
def list_ideas(ws: str = Query("novel"), book: str = Query(...), chapter: int = Query(0)) -> dict:
    folder = _book_dir(ws, book)
    state = _load_state()
    data = state.load_ideas(folder)
    return {"ideas": data.get("ideas", []),
            "suggested": state.ideas_for_chapter(data, chapter) if chapter else []}


@router.post("/idea")
def idea_action(body: dict = Body(...)) -> dict:
    """灵感：add（记一条）/ use（标记已用）/ drop（弃用）。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    action = str(body.get("action") or "add")
    try:
        if action == "add":
            entry = state.add_idea(folder, str(body.get("text") or ""),
                                   kind=str(body.get("kind") or "scene"),
                                   priority=int(body.get("priority") or 3),
                                   placed_chapter=int(body.get("placed_chapter") or 0),
                                   note=str(body.get("note") or ""))
        elif action in ("use", "drop"):
            entry = state.set_idea_status(folder, str(body.get("id") or ""),
                                          "used" if action == "use" else "dropped",
                                          int(body.get("chapter") or 0))
        else:
            raise HTTPException(status_code=400, detail=f"unknown action {action!r}")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    state.write_projections(folder)
    return {"ok": True, "idea": entry}


STYLE_SYSTEM = "你是文体分析师。只输出 JSON。"
STYLE_SCHEMA = ('{"summary": "一句话概括文风", "fingerprint": ["句式/用词/修辞/节奏/视角各一条"], '
                '"character_voices": {"角色名": "口头禅/语气/说话结构"}}')


@router.post("/style")
def extract_style(body: dict = Body(...)) -> dict:
    """从已完稿章节取样本（每章头尾各一段，避免只看开头）提炼文风指纹。"""
    state = _load_state()
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    files = state._chapter_files(folder)[-12:]
    if not files:
        raise HTTPException(status_code=400, detail="还没有正文可取样")

    budget = int(body.get("chars") or 6000)
    per = max(300, budget // max(1, len(files)))
    samples: list[str] = []
    used: list[str] = []
    for path in files:
        try:
            text = path.read_text(encoding="utf-8", errors="replace").strip()
        except OSError:
            continue
        if not text:
            continue
        head = text[:per // 2]
        tail = text[-(per // 2):] if len(text) > per else ""
        samples.append(f"【{path.stem}】\n{head}\n…\n{tail}")
        used.append(path.stem)
    if not samples:
        raise HTTPException(status_code=400, detail="正文都是空的")

    result = _llm_json(STYLE_SYSTEM, "\n\n".join(samples) + "\n\n按 schema 输出：\n" + STYLE_SCHEMA, 1000,
                       str(body.get("model") or ""))
    voices = result.get("character_voices")
    data = {
        "version": 1,
        "summary": str(result.get("summary") or "").strip(),
        "fingerprint": [str(x) for x in (result.get("fingerprint") or [])][:8],
        "character_voices": {str(k): str(v) for k, v in (voices or {}).items()} if isinstance(voices, dict) else {},
        "samples": used,
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    _save_kb(folder, "文风.json", data)
    state.write_projections(folder)
    return {"ok": True, **data}


def _gateway() -> tuple[str, str, str]:
    """(base_url, key, model) from the running Hermes config.

    yaml is optional here (the tool interpreter does not always ship it), so the
    api_server block is also read with a small line scan — without a key every
    call comes back 401.
    """
    cfg_path = _home() / "config.yaml"
    base = "http://127.0.0.1:8642"
    key = ""
    model = "deepseek-v4.1-flash"
    text = ""
    try:
        text = cfg_path.read_text(encoding="utf-8")
    except OSError:
        text = ""

    if text:
        try:
            import yaml  # type: ignore

            cfg = yaml.safe_load(text) or {}
            extra = ((cfg.get("platforms") or {}).get("api_server") or {}).get("extra") or {}
            host = extra.get("host") or "127.0.0.1"
            port = extra.get("port") or 8642
            base = f"http://{host}:{port}"
            key = str(extra.get("key") or "")
            name = (cfg.get("model") or {}).get("name")
            if isinstance(name, str) and name:
                model = name
        except Exception:
            pass

        if not key:
            # Fallback: find `api_server:` then the first `key:`/`port:` inside it.
            lines = text.splitlines()
            inside = False
            indent = 0
            for line in lines:
                stripped = line.strip()
                if not inside and stripped.startswith("api_server:"):
                    inside = True
                    indent = len(line) - len(line.lstrip())
                    continue
                if inside:
                    current = len(line) - len(line.lstrip())
                    if stripped and current <= indent:
                        break
                    if stripped.startswith("key:") and not key:
                        key = stripped.split("key:", 1)[1].strip().strip('"').strip("'")
                    elif stripped.startswith("port:") and "8642" in base:
                        port_text = stripped.split("port:", 1)[1].strip().strip('"').strip("'")
                        if port_text.isdigit():
                            base = f"http://127.0.0.1:{port_text}"
            if not model:
                for line in lines:
                    if line.strip().startswith("name:") and "model" not in line:
                        continue

    return base, key, model


@router.post("/chat")
def chat(body: dict = Body(...)) -> dict:
    prompt = str(body.get("prompt") or "").strip()
    if not prompt:
        raise HTTPException(status_code=400, detail="empty prompt")

    ws = str(body.get("ws") or "novel")
    path = str(body.get("path") or "")
    book_ref = str(body.get("book") or "") or (path.replace("\\", "/").split("/")[0] if path else "")
    context = ""
    if path:
        try:
            base = _workspace(ws)
            target = _safe(base, path)
            if target.is_file():
                context = target.read_text(encoding="utf-8", errors="replace")[:8000]
        except HTTPException:
            context = ""

    system = (
        "你是 INK 写作台里的写作助手。工作区是本地 markdown 项目，"
        "你的回答会直接显示在写作台右侧。要改文件时，用 ```file:相对路径 代码块 给出完整新内容，"
        "写作台会把它展示成可一键应用的改动。保持简洁，不要客套。"
    )
    if context:
        system += f"\n\n当前打开的文件（{path}）：\n```\n{context}\n```"
    board_text = _board_context([b for b in whiteboards(book_ref) if b.get("match")])
    if board_text:
        system += "\n\n写作参考（来自白板：人物关系、卷结构、伏笔，以它为准）：\n" + board_text

    base, key, model = _gateway()
    payload = json.dumps({
        "model": model,
        "stream": False,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
    }).encode("utf-8")

    req = urllib.request.Request(
        f"{base}/v1/chat/completions",
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    started = time.time()
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=300) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"gateway {exc.code}: {exc.read()[:300]!r}")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"gateway unreachable: {exc}")

    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    return {"reply": text, "model": data.get("model") or model, "elapsed": round(time.time() - started, 1)}


# ── 参考小说库：拆解出来的素材 ──────────────────────────────────────────────
# 一本书拆成五类素材，落在 <Documents>/ink-workspaces/_reference/<书名>/：
#   章节摘要/第NNN章.md、全书概要.md、角色档案.md、世界观.md、金手指.md
# 写作时可以把条目附加到对话，或导入项目成为可检索文件。

REFERENCE_KINDS = ("章节摘要", "卷摘要", "全书概要", "角色档案", "世界观", "金手指")
_JOBS: dict[str, dict] = {}
_JOBS_LOCK = threading.Lock()


def _browse_places() -> list[dict[str, str]]:
    """弹窗顶部的快捷位置：常用目录 + 各盘符。"""
    home = Path.home()
    places: list[dict[str, str]] = []
    for name, path in (
        ("桌面", home / "Desktop"),
        ("文档", home / "Documents"),
        ("下载", home / "Downloads"),
        ("素材库", _root() / "_reference"),
        ("主目录", home),
    ):
        try:
            if path.is_dir():
                places.append({"name": name, "path": str(path)})
        except OSError:
            continue
    if os.name == "nt":
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            drive = Path(f"{letter}:\\")
            try:
                if drive.exists():
                    places.append({"name": f"{letter}:", "path": str(drive)})
            except OSError:
                continue
    else:
        places.append({"name": "/", "path": "/"})
    return places


@router.get("/browse")
def browse(path: str = Query("")) -> dict[str, Any]:
    """目录浏览：素材库挑原文用，只列目录和 txt/md/epub。

    整台机器都能走（含其他盘符）；path 为空或不可读时退回「文档」。
    """
    home = Path.home()
    start = home / "Documents"
    if not start.is_dir():
        start = home
    target = start
    if path:
        try:
            candidate = Path(path).expanduser()
            if not candidate.is_absolute():
                candidate = start / candidate
            candidate = candidate.resolve()
            if candidate.is_dir():
                target = candidate
        except (OSError, RuntimeError, ValueError):
            target = start

    dirs: list[dict[str, str]] = []
    files: list[dict[str, Any]] = []
    try:
        entries = sorted(target.iterdir(), key=lambda item: (not item.is_dir(), item.name.lower()))
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"读不到这个目录：{exc}")

    for entry in entries:
        if entry.name.startswith((".", "$", "~")):
            continue
        try:
            if entry.is_dir():
                dirs.append({"name": entry.name, "path": str(entry)})
            elif entry.suffix.lower() in BROWSE_SUFFIXES and entry.is_file():
                files.append({"name": entry.name, "path": str(entry), "size": entry.stat().st_size})
        except OSError:
            continue

    parent = ""
    try:
        up = target.parent
        if up != target:
            parent = str(up)
    except (OSError, RuntimeError):
        parent = ""
    return {"path": str(target), "parent": parent, "places": _browse_places(),
            "dirs": dirs[:300], "files": files[:300]}


def _ref_root() -> Path:
    root = _root() / "_reference"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _ref_kind(rel: str) -> str:
    """六类素材：目录名优先，其次是文件名（全书概要.md 这类平铺文件）。"""
    head = rel.split("/")[0]
    if head in REFERENCE_KINDS:
        return head
    stem = Path(rel).stem
    for kind in REFERENCE_KINDS:
        if stem == kind or stem.startswith(kind):
            return kind
    return "其他"


_CN_DIGITS = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
              "六": 6, "七": 7, "八": 8, "九": 9}


def _cn_number(text: str) -> int:
    """「十五」→ 15，「二十三」→ 23；不是数字返回 -1。"""
    if not text:
        return -1
    text = text.strip()
    if text.isdigit():
        return int(text)
    total, section = 0, 0
    for ch in text:
        if ch in _CN_DIGITS:
            section = _CN_DIGITS[ch]
        elif ch == "十":
            section = (section or 1) * 10
            total += section
            section = 0
        elif ch == "百":
            section = (section or 1) * 100
            total += section
            section = 0
        else:
            return -1
    return total + section


def _ref_order(rel: str) -> tuple[int, int, str]:
    """排序键：先按素材类型，再按里面的编号（第 9 章排在 第 10 章 前），最后按路径。

    「第X卷」「第N章」里的中文数字必须按数值比，按字符串比会排成 一、七、三、九…
    """
    kind = _ref_kind(rel)
    try:
        rank = REFERENCE_KINDS.index(kind)
    except ValueError:
        rank = len(REFERENCE_KINDS)
    stem = Path(rel).stem
    num = -1
    digit = re.search(r"(\d+)", stem)
    if digit:
        num = int(digit.group(1))
    else:
        cn = re.search(r"第([零一二三四五六七八九十百]+)[卷章]", stem)
        if cn:
            num = _cn_number(cn.group(1))
    return (rank, num, rel)


@router.get("/reference/list")
def reference_list() -> dict:
    root = _ref_root()
    books = []
    for book_dir in sorted([d for d in root.iterdir() if d.is_dir()], key=lambda d: d.name):
        entries = []
        for path in sorted(book_dir.rglob("*.md"), key=lambda p: _ref_order(
                p.relative_to(book_dir).as_posix())):
            if path.name in INTERNAL_FILES:
                continue
            rel = path.relative_to(book_dir).as_posix()
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            entries.append({
                "kind": _ref_kind(rel),
                "path": rel,
                "title": path.stem,
                "chars": len(re.findall(r"[\u4e00-\u9fa5]", text)),
                "mtime": path.stat().st_mtime,
            })
        books.append({"book": book_dir.name, "entries": entries})
    return {"root": str(root), "kinds": list(REFERENCE_KINDS), "books": books}


@router.get("/reference/file")
def reference_file(book: str = Query(...), path: str = Query(...)) -> dict:
    base = _ref_root() / book
    if not base.is_dir():
        raise HTTPException(status_code=404, detail="no such reference book")
    target = _safe(base, path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="no such entry")
    return {"book": book, "path": path,
            "content": target.read_text(encoding="utf-8", errors="replace")}


@router.post("/reference/import")
def reference_import(body: dict = Body(...)) -> dict:
    """把一条参考素材复制进项目，成为可检索的普通文件。"""
    book = str(body.get("book") or "")
    rel = str(body.get("path") or "")
    workspace = str(body.get("workspace") or "novel")
    target_book = str(body.get("target_book") or book)
    if not book or not rel:
        raise HTTPException(status_code=400, detail="book and path are required")
    src = _safe(_ref_root() / book, rel)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="no such entry")
    dest = _base(workspace) / target_book / "参考" / book / Path(rel).name
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)
    return {"ok": True, "path": str(dest)}
