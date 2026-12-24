"""Ink 桌面写作台的 FastAPI 路由，挂载于 /api/plugins/ink/。"""

from __future__ import annotations

import contextlib
import difflib
import json
import sqlite3
import os
import re
import shutil
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query

router = APIRouter()


def _load_state():
    """ink_state.py 在插件根目录；plugin_api 是按文件路径加载的，按路径复用模块实例。"""
    import importlib.util

    path = (Path(__file__).resolve().parent.parent / "ink_state.py").resolve()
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


state = _load_state()
files = state.files
WORKSPACES = ("novel",)
BROWSE_SUFFIXES = {".txt", ".md", ".markdown", ".epub"}
MAX_FILE_BYTES = 2 * 1024 * 1024


def _home() -> Path:
    return state.boards.hermes_home()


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
    try:
        return files.safe(base, rel)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _book_name(value: str) -> str:
    try:
        return files.book_name(value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _editable(base: Path, path: str) -> Path:
    target = _safe(base, path)
    rel = _rel(base, target)
    if files.is_managed(rel) or files.ARCHIVE_DIR in rel.split("/"):
        raise HTTPException(status_code=400, detail="追踪表、自动生成的投影和历史版本只读")
    if target.is_dir():
        raise HTTPException(status_code=400, detail="请选择文件")
    return target


def _rel(base: Path, path: Path) -> str:
    return files.canonical(path).relative_to(files.canonical(base)).as_posix()


def _book_of(path: Path, base: Path) -> Path | None:
    """`<book>/...` → the book dir; a bare top-level dir is itself."""
    try:
        rel = files.canonical(path).relative_to(files.canonical(base))
    except ValueError:
        return None
    if not rel.parts:
        return None
    book = base / rel.parts[0]
    return book if book.is_dir() else None


@router.get("/tree")
def tree(ws: str = Query("novel")) -> dict:
    base = _workspace(ws)
    entries = files.tree(base, include_size=True)
    return {"workspace": ws, "root": str(base), "entries": entries}


@router.get("/file")
def read_file(ws: str = Query("novel"), path: str = Query(...), if_stamp: str = "") -> dict:
    """轮询时只查文件元数据。首次读取和外部变更时，内容、版本号来自同一个句柄。"""
    base = _workspace(ws)
    target = _safe(base, path)
    try:
        info = target.stat()
        if not stat.S_ISREG(info.st_mode):
            raise FileNotFoundError()
        if if_stamp and files.stamp(info) == if_stamp:
            return {"unchanged": True, "stamp": if_stamp}
        with target.open("rb") as handle:
            info = os.fstat(handle.fileno())
            data = handle.read(MAX_FILE_BYTES + 1)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="文件已移走或删除") from None
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="文件大于 2 MiB，请拆分后打开")
    try:
        content = files.decode(data)
    except UnicodeError:
        raise HTTPException(status_code=400, detail="无法按 UTF-8 读取，请转换编码后再打开") from None
    rel = _rel(base, target)
    return {"path": rel, "content": content, "mtime": info.st_mtime, "size": len(data),
            "stamp": files.stamp(info), "revision": files.revision(data), "readonly": files.is_managed(rel)}


def _save(target: Path, content: str, *, archive: bool, expected=None) -> dict:
    if not isinstance(content, str):
        raise HTTPException(status_code=400, detail="请提供文本内容")
    try:
        return files.save_text(target, content, archive=archive, expected=expected, max_bytes=MAX_FILE_BYTES)
    except files.SizeLimitError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except files.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except UnicodeError:
        raise HTTPException(status_code=400, detail="原文件的编码不是 UTF-8，已取消保存") from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"保存失败，请刷新后核对磁盘内容。{exc}") from exc


@router.put("/file")
def write_file(body: dict = Body(...)) -> dict:
    base = _workspace(str(body.get("ws") or "novel"))
    path = str(body.get("path") or "")
    target = _editable(base, path)
    rel = _rel(base, target)
    content = body.get("content")
    prose = files.is_prose(rel)
    result = _save(target, content, archive=prose, expected=body.get("expected_revision"))
    count = files.han_count(content)
    book = _book_of(target, base)
    if book is not None and result["changed"]:
        files.ensure_agents(base, target)
        if target.suffix.lower() == ".md" and prose and not re.search(r"\.草稿-\d+$", target.stem):
            board_note(book.name, f"已写 {target.stem} · {count} 字",
                       dedupe_prefix=f"已写 {target.stem} ·", cooldown=300)
    return {"ok": True, "path": rel, "chars": count, **result}


@router.post("/book")
def create_book(body: dict = Body(...)) -> dict:
    """独占建目录，防止同名新书覆盖既有总纲。"""
    base = _workspace(str(body.get("ws") or "novel"))
    name = _book_name(body.get("book"))
    if name == "@reference":
        raise HTTPException(status_code=400, detail="该名称由素材库使用，请换一个名字")
    folder = _safe(base, name)
    try:
        folder.mkdir()
    except FileExistsError:
        raise HTTPException(status_code=409, detail="已有同名书目，请换一个书名")
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"无法创建书目，请检查书名。{exc}") from exc
    rel = f"{name}/大纲/总纲.md"
    result = write_file({"ws": base.name, "path": rel, "expected_revision": "",
                         "content": f"# {name} 总纲\n\n- 一句话主线：\n- 主要矛盾：\n"})
    return {"book": name, **result}


@router.post("/chapter")
def create_chapter(body: dict = Body(...)) -> dict:
    """按全书最大章号续号。标题只进入 Markdown，文件名与章节号保持稳定。"""
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    title = " ".join(str(body.get("title") or "").split())
    if len(title) > 120:
        raise HTTPException(status_code=400, detail="章节标题最多 120 字")
    chapters = state._chapter_files(folder)
    number = max((state._chapter_no(p.stem) for p in chapters), default=0) + 1
    stem = f"第{number:03d}章"
    target = _editable(folder, f"正文/{stem}.md")
    content = f"# {stem}{' ' + title if title else ''}\n\n"
    # 并发创建同一章时保持先到的文件，另一个请求得到 409。空白章节不计作白板进度。
    saved = _save(target, content, archive=False, expected="")
    files.ensure_agents(folder.parent, target)
    return {"ok": True, "path": _rel(folder.parent, target), "chapter": number, **saved}


@router.post("/delete")
def delete_entry(body: dict = Body(...)) -> dict:
    """删除一个文件，或整本书目录。

    body: {ws, path?}  → 删文件（含它的历史版本）
    body: {ws, book}   → 删整本书目录（递归）
    """
    base = _workspace(str(body.get("ws") or "novel"))
    path = str(body.get("path") or "").strip()
    if path:
        target = _editable(base, path)
        if not target.is_file():
            raise HTTPException(status_code=404, detail="文件不存在")
        rel = _rel(base, target)
        with files.writing(target.parent):
            try:
                if body.get("expected_revision") and files.revision(target.read_bytes()) != body["expected_revision"]:
                    raise HTTPException(status_code=409, detail="文件已被其他程序修改，取消删除")
                target.unlink()
            except FileNotFoundError:
                raise HTTPException(status_code=404, detail="文件不存在") from None
            for old in files.versions(target):
                try:
                    old.unlink()
                except OSError:
                    pass
        return {"ok": True, "deleted": rel}

    book = str(body.get("book") or "").strip()
    if not book:
        raise HTTPException(status_code=400, detail="删文件给 path，删书给 book")
    target = _safe(base, _book_name(book))
    if not target.is_dir():
        raise HTTPException(status_code=404, detail="这本书不存在")
    try:
        shutil.rmtree(target)
    except PermissionError as exc:
        raise HTTPException(status_code=409, detail="书目正被其他进程占用，请稍后重试") from exc
    return {"ok": True, "deleted": book}


@router.get("/workbench.css", deprecated=True)
def workbench_css() -> dict:
    """The upstream plugin.css, served to the pane (it is injected as a <style>)."""
    path = Path(__file__).resolve().parent.parent / "desktop" / "workbench.css"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="workbench.css missing")
    return {"css": path.read_text(encoding="utf-8")}


@router.get("/stats")
def stats(ws: str = Query("novel")) -> dict:
    base = _workspace(ws)
    total, chars = 0, 0
    for path, info in files.iter_text_files(base):
        if path.suffix.lower() != ".md" or files.is_managed(path.relative_to(base).as_posix()):
            continue
        try:
            chars += files.count_file(path, info)
            total += 1
        except OSError:
            continue
    return {"files": total, "chars": chars}


def _book_dir(ws: str, book: str) -> Path:
    base = _workspace(ws)
    book = (book or "").strip()
    if not book:
        raise HTTPException(status_code=400, detail="book is required")
    target = _safe(base, _book_name(book))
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


def _state_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/state")
def read_state(ws: str = Query("novel"), book: str = Query(...)) -> dict:
    return _state_call(state.read_state, _book_dir(ws, book))


def _record(action: str, body: dict) -> dict:
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    return _state_call(state.record, folder, action, body)


@router.post("/track")
def track(body: dict = Body(...)) -> dict:
    return _record("track", body)


@router.post("/summary")
def write_summary(body: dict = Body(...)) -> dict:
    return _record("summary", body)


@router.get("/context")
def context_preview(ws: str = Query("novel"), book: str = Query(...), path: str = Query("")) -> dict:
    """这一章会喂给模型什么：文件、字数、token 估算、保护层级。"""
    folder = _book_dir(ws, book)
    current = _rel(folder, _safe(folder, _book_rel(folder, path))) if path else ""
    return state.context_preview(folder, current)


# ── 白板：把 Whiteboard 的板子接进写作台 ──────────────────────────────────────
# Whiteboard 是另一个桌面插件，板子的只读副本落在
# <hermes home>[/profiles/<profile>]/plugin-data/whiteboard/boards/*.json。
# 写作台只读这些副本：不改板子，列表 + 章节/便签摘要，点「打开白板」跳过去改。

def _whiteboard_dir() -> Path | None:
    return state.boards.directory(_home())


def whiteboards(book: str = "", limit: int = 20) -> list[dict]:
    return state.boards.boards(_whiteboard_dir(), book, limit)


@router.get("/boards")
def boards_list(book: str = Query("")) -> dict:
    items = whiteboards(book)
    return {"ok": True, "available": _whiteboard_dir() is not None, "boards": items, "matched": len(items)}


def board_note(book: str, text: str, section: str = "", *,
               dedupe_prefix: str = "", cooldown: float = 0.0) -> bool:
    try:
        return state.boards.note(_whiteboard_dir(), book, text, section,
                                 dedupe_prefix=dedupe_prefix, cooldown=cooldown)
    except Exception:  # 白板异常不能让已经保存的正文显示为失败
        return False


_DOTENV_CACHE: dict[str, str] | None = None
_DOTENV_META: tuple[str, int, int] | None = None


def _dotenv() -> dict[str, str]:
    """~/.hermes/.env 的键值（key_env 指向的密钥可能只在这里，不在进程环境里），按文件指纹自动刷新。"""
    env_path = _home() / ".env"
    try:
        info = env_path.stat()
        meta = (str(env_path), info.st_mtime_ns, info.st_size)
    except OSError:
        meta = (str(env_path), -1, -1)
    cached = globals().get("_DOTENV_CACHE")
    if cached is not None and globals().get("_DOTENV_META") == meta:
        return cached
    values: dict[str, str] = {}
    if meta[1] >= 0:
        try:
            text = env_path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            values[key.strip()] = value.strip().strip('"').strip("'")
    globals()["_DOTENV_CACHE"] = values
    globals()["_DOTENV_META"] = meta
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

    try:
        import yaml
    except ImportError:
        return []  # 无 PyYAML 的精简环境仍可使用网关默认模型
    try:
        config = yaml.safe_load(text)
    except yaml.YAMLError:
        return []
    providers = config.get("providers") if isinstance(config, dict) else None
    if not isinstance(providers, dict):
        return []

    out: list[dict[str, Any]] = []
    for pid, conf in providers.items():
        if not isinstance(pid, str) or not isinstance(conf, dict):
            continue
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
        raw_models = conf.get("models")
        candidates = raw_models if isinstance(raw_models, (list, dict)) else []
        listed = [item.get("id") or item.get("name") if isinstance(item, dict) else item
                  for item in candidates]
        models = list(dict.fromkeys(name for name in [default_model, *listed] if isinstance(name, str) and name))
        if not models:
            continue
        default_model = models[0]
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


def _is_loopback(url: str) -> bool:
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    return host in ("localhost", "::1") or host.startswith("127.")


def _opener_for(url: str):
    if _is_loopback(url):
        return urllib.request.build_opener(urllib.request.ProxyHandler({}))
    return urllib.request.build_opener()


def _sanitize_error(text: str, secret: str = "") -> str:
    cleaned = " ".join(str(text or "").split())
    if secret:
        cleaned = cleaned.replace(secret, "***")
    cleaned = re.sub(r"(?i)bearer\s+\S+", "Bearer ***", cleaned)
    return cleaned[:200]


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
    url = target["base_url"].rstrip("/") + "/chat/completions"
    req = urllib.request.Request(
        url, data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    opener = _opener_for(url)
    try:
        with opener.open(req, timeout=240) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body_bytes = b""
        try:
            body_bytes = exc.read(200)
        except Exception:
            pass
        snippet = _sanitize_error(body_bytes.decode("utf-8", errors="replace"), key)
        detail = f"所选辅助模型（{provider_id}）返回 HTTP {exc.code}"
        if snippet:
            detail += f"：{snippet}"
        raise HTTPException(status_code=502, detail=f"{detail}。请检查模型配置，或手动选择默认模型重试。") from exc
    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    return _parse_json_block(text)


def _parse_json_block(text: str) -> dict[str, Any]:
    if not isinstance(text, str):
        raise HTTPException(status_code=502, detail="模型回复中没有可解析的文本")
    block = re.search(r"```(?:json)?\s*(.+?)```", text, re.S | re.I)
    raw = block.group(1) if block else text
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise HTTPException(status_code=502, detail="模型没有返回 JSON，请更换模型或重试")
    try:
        return json.loads(raw[start:end + 1])
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=f"JSON 解析失败：{exc}") from exc


def _llm_json(system: str, user: str, max_tokens: int = 1400, model: str = "") -> dict[str, Any]:
    """按用户选中的服务调用一次。失败时保留原结果，不把书稿自动发给别的模型。"""
    wanted = (model or "").strip()
    if "|" in wanted:
        provider_id, _, model_name = wanted.partition("|")
        try:
            return _direct_chat(provider_id, model_name, system, user, max_tokens)
        except HTTPException:
            raise
        except Exception as exc:
            reason = _sanitize_error(f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__)
            raise HTTPException(
                status_code=502,
                detail=f"所选辅助模型调用失败（{reason}）。请检查模型配置，或手动选择默认模型重试。",
            ) from exc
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
    url = f"{base}/v1/chat/completions"
    req = urllib.request.Request(
        url, data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    opener = _opener_for(url)
    try:
        with opener.open(req, timeout=240) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"gateway {exc.code}: {exc.read()[:200]!r}") from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"gateway unreachable: {exc}") from exc

    text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
    return _parse_json_block(text)


def _chapter_file(book: Path, chapter: int, selected: str = "") -> Path:
    """优先处理编辑器当前打开的文件，拒绝把其他卷同号的章节拿来审校。"""
    if selected:
        target = _safe(book, _book_rel(book, selected))
        if (not _rel(book, target).startswith("正文/") or target.suffix.lower() != ".md"
                or state._chapter_no(target.stem) != chapter or not target.is_file()):
            raise HTTPException(status_code=400, detail="当前文件与章节号不匹配")
        return target
    candidates = [p for p in state._chapter_files(book) if state._chapter_no(p.stem) == chapter]
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        raise HTTPException(status_code=409, detail="有多篇同号正文，请指定文件路径")
    raise HTTPException(status_code=404, detail=f"找不到第 {chapter} 章正文")


def _model_text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _model_list(value: Any, limit: int) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item.strip() for item in value if isinstance(item, str) and item.strip()][:limit]


ANALYSIS_CHUNK_CHARS = 20000
MAX_ANALYSIS_CHUNKS = 5


def _split_chunks(text: str, limit: int = ANALYSIS_CHUNK_CHARS,
                  max_chunks: int = MAX_ANALYSIS_CHUNKS) -> tuple[list[str], bool]:
    """超长章按段落边界切分为多段；超过 max_chunks 段时截断并标记 truncated=True。"""
    if len(text) <= limit:
        return [text], False
    chunks: list[str] = []
    pos = 0
    total = len(text)
    while pos < total and len(chunks) < max_chunks:
        end = min(total, pos + limit)
        if end < total:
            split = text.rfind("\n\n", pos, end)
            if split <= pos:
                split = text.rfind("\n", pos, end)
            if split > pos:
                end = split
        piece = text[pos:end].strip()
        if piece:
            chunks.append(piece)
        pos = end
        while pos < total and text[pos] in "\r\n":
            pos += 1
    truncated = pos < total
    return (chunks or [text[:limit]]), truncated


def _analysis_source(folder: Path, body: dict) -> tuple[int, Path, str, list[str], bool]:
    try:
        chapter = int(body.get("chapter") or 0)
    except (TypeError, ValueError):
        chapter = 0
    if chapter <= 0:
        raise HTTPException(status_code=400, detail="chapter must be a positive integer")
    target = _chapter_file(folder, chapter, str(body.get("path") or ""))
    try:
        raw = target.read_bytes()
        text = files.decode(raw)
    except UnicodeError:
        raise HTTPException(status_code=400, detail="本章需要 UTF-8 编码才能分析") from None
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="文件已移走或删除") from None
    if not text.strip():
        raise HTTPException(status_code=400, detail="本章还没有内容")
    rev = files.revision(raw)
    if body.get("expected_revision") and body["expected_revision"] != rev:
        raise HTTPException(status_code=409, detail="正文已经修改，请先重新打开本章")
    chunks, truncated = _split_chunks(text)
    return chapter, target, rev, chunks, truncated


def _outline_file(folder: Path, chapter: int, target: Path) -> Path | None:
    outline_root = folder / "大纲"
    if not outline_root.is_dir():
        return None
    rel_parts = _rel(folder, target).split("/")
    vol_parts = rel_parts[1:-1] if len(rel_parts) > 2 and rel_parts[0] == "正文" else []
    exact_candidates: list[Path] = []
    if vol_parts:
        exact_candidates.append(outline_root.joinpath(*vol_parts, f"第{chapter:03d}章细纲.md"))
    exact_candidates.append(outline_root / f"第{chapter:03d}章细纲.md")
    for candidate in exact_candidates:
        if candidate.is_file():
            return candidate
    vol_prefix = "/".join(vol_parts)
    matches: list[tuple[int, int, str, Path]] = []
    for path, _ in files.iter_text_files(outline_root):
        if path.suffix.lower() != ".md" or state._chapter_no(path.stem) != chapter:
            continue
        rel = path.relative_to(outline_root).as_posix()
        same_vol = 0 if (vol_prefix and rel.startswith(vol_prefix + "/")) else 1
        has_label = 0 if "细纲" in path.stem else 1
        matches.append((same_vol, has_label, rel, path))
    matches.sort()
    return matches[0][3] if matches else None


def _review_continuity_text(folder: Path, limit: int = 4000) -> str:
    ledger_path = folder / state.CONTINUITY_JSON
    if ledger_path.is_file():
        try:
            ledger = state.load_continuity(folder)
        except ValueError:
            ledger = None
        if ledger:
            lines: list[str] = []
            try:
                constraints = state.hard_constraints(folder)
            except OSError:
                constraints = []
            if constraints:
                lines.append("## 硬约束（设定/）")
                for row in constraints:
                    lines.append(f"- {row['text']}（{row['file']}）")
            facts = [r for r in ledger.get("facts", []) if str(r.get("text") or "").strip()]
            if facts:
                lines.append("## 既定事实")
                for row in sorted(facts, key=lambda item: state._chapter_no(item.get("chapter"))):
                    lines.append(f"- 第{state._chapter_no(row.get('chapter'))}章 · {row.get('text')}")
            hooks = [r for r in ledger.get("foreshadows", []) if r.get("status") == "planted"]
            if hooks:
                lines.append("## 未回收伏笔")
                for row in sorted(hooks, key=lambda item: state._chapter_no(item.get("chapter"))):
                    plan = f" → {row['plan']}" if row.get("plan") else ""
                    lines.append(f"- `{row.get('id')}` 第{state._chapter_no(row.get('chapter'))}章 · {row.get('text')}{plan}")
            held = [r for r in ledger.get("possessions", []) if r.get("status") == "held"]
            if held:
                lines.append("## 未失去的持有物")
                for row in held:
                    owner = f"{row.get('owner')} · " if row.get("owner") else ""
                    lines.append(f"- `{row.get('id')}` {owner}{row.get('item') or row.get('text')}")
            promises = [r for r in ledger.get("promises", []) if r.get("status") == "open"]
            if promises:
                lines.append("## 未兑现的承诺")
                for row in promises:
                    who = f"{row.get('maker') or '?'} → {row.get('to') or '?'}：" if (row.get("maker") or row.get("to")) else ""
                    lines.append(f"- `{row.get('id')}` {who}{row.get('text')}")
            return "\n".join(lines)[:limit]
    continuity = folder / state.CONTINUITY_MD
    if continuity.is_file():
        return continuity.read_text(encoding="utf-8", errors="replace")[:limit]
    return ""


def _save_analysis(folder: Path, key: str, entry: dict, target: Path, revision: str) -> list:
    with files.writing(target.parent):
        if not target.is_file() or files.revision(target.read_bytes()) != revision:
            raise HTTPException(status_code=409, detail="分析期间正文已修改，已保留上次记录，请重新分析")
        entry["path"] = _rel(folder, target)
        entry["revision"] = revision
        return _state_call(state.record_analysis, folder, key, entry)


def _load_kb(book: Path, name: str) -> dict[str, Any]:
    key = f"追踪/{name}"
    return _state_call(state._read_json, book / key, state._FACTORIES[key])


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
    chapter, target, revision, chunks, truncated = _analysis_source(folder, body)

    continuity_text = _review_continuity_text(folder, 4000)
    outline = _outline_file(folder, chapter, target)
    context_parts: list[str] = []
    if continuity_text:
        context_parts.append("【连续性账本】\n" + continuity_text)
    if outline is not None:
        context_parts.append("【本章细纲】\n" + outline.read_text(encoding="utf-8", errors="replace")[:4000])
    if chapter > 1:
        recap = _state_call(state.render_recap_md, folder, _state_call(state.load_summaries, folder),
                            before=chapter)
        context_parts.append("【前情提要】\n" + recap[:3000])

    model = str(body.get("model") or "")
    degree_rank = {"none": 0, "minor": 1, "major": 2}
    seen_obs: set[tuple[str, str, str]] = set()
    clean: list[dict[str, str]] = []
    best_degree = "none"
    missing_beats: list[str] = []
    added_content: list[str] = []
    overalls: list[str] = []

    for idx, chunk in enumerate(chunks, 1):
        head = (f"【第{chapter}章正文】\n{chunk}" if len(chunks) == 1
                else f"【第{chapter}章正文（第 {idx}/{len(chunks)} 段）】\n{chunk}")
        prompt = "\n\n".join([head, *context_parts]) + "\n\n请按下面的 schema 输出审校结果：\n" + REVIEW_SCHEMA
        result = _llm_json(REVIEW_SYSTEM, prompt, 1600, model)

        observations = result.get("observations")
        if not isinstance(observations, list):
            raise HTTPException(status_code=502, detail="模型未返回有效的审校意见，已保留已有记录")
        chunk_clean: list[dict[str, str]] = []
        for row in observations[:40]:
            if not isinstance(row, dict) or not _model_text(row.get("text")):
                continue
            item = {
                "kind": str(row.get("kind") or "other"),
                "severity": str(row.get("severity") or "low"),
                "text": str(row.get("text") or "").strip(),
                "evidence": str(row.get("evidence") or "").strip(),
            }
            chunk_clean.append(item)
            key = (item["kind"], item["text"], item["evidence"])
            if key not in seen_obs and len(clean) < 40:
                seen_obs.add(key)
                clean.append(item)
        if observations and not chunk_clean:
            raise HTTPException(status_code=502, detail="审校意见缺少问题描述，已保留已有记录")
        deviation = result.get("deviation") if isinstance(result.get("deviation"), dict) else {}
        deg = str(deviation.get("degree") or "none")
        if degree_rank.get(deg, 0) > degree_rank.get(best_degree, 0):
            best_degree = deg
        for beat in _model_list(deviation.get("missing_beats"), 20):
            if beat not in missing_beats and len(missing_beats) < 20:
                missing_beats.append(beat)
        for extra in _model_list(deviation.get("added_content"), 20):
            if extra not in added_content and len(added_content) < 20:
                added_content.append(extra)
        overall_text = _model_text(result.get("overall"))
        if overall_text:
            overalls.append(overall_text)

    entry = {
        "chapter": chapter,
        "title": target.stem,
        "observations": clean,
        "deviation": {
            "degree": best_degree,
            "missing_beats": missing_beats,
            "added_content": added_content,
        },
        "overall": " / ".join(overalls),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    if len(chunks) > 1:
        entry["chunks"] = len(chunks)
    if truncated:
        entry["truncated"] = True
    _save_analysis(folder, state.REVIEW_JSON, entry, target, revision)
    return {"ok": True, **entry, "chunks": len(chunks), "truncated": truncated}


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
    return state.pacing_problems(rows)


@router.post("/pacing")
def pacing(body: dict = Body(...)) -> dict:
    """节奏打分（一次 LLM）+ 四条规则检测，存 追踪/节奏.json。"""
    ws = str(body.get("ws") or "novel")
    folder = _book_dir(ws, str(body.get("book") or ""))
    chapter, target, revision, chunks, truncated = _analysis_source(folder, body)
    model = str(body.get("model") or "")

    def score(result: dict[str, Any], key: str) -> int:
        try:
            raw = result[key]
            if isinstance(raw, bool) or (isinstance(raw, float) and not raw.is_integer()):
                raise ValueError()
            value = int(raw)
            if not 1 <= value <= 10:
                raise ValueError()
            return value
        except (KeyError, TypeError, ValueError):
            raise HTTPException(status_code=502, detail="节奏分数不完整或超出 1–10，已保留已有记录") from None

    chunk_results: list[dict[str, Any]] = []
    for idx, chunk in enumerate(chunks, 1):
        head = (f"【第{chapter}章正文】\n{chunk}" if len(chunks) == 1
                else f"【第{chapter}章正文（第 {idx}/{len(chunks)} 段）】\n{chunk}")
        result = _llm_json(
            PACING_SYSTEM,
            f"{head}\n\n按 schema 输出：\n{PACING_SCHEMA}",
            600,
            model,
        )
        hook = result.get("cliffhanger")
        if isinstance(hook, str):
            hook = {"true": True, "false": False}.get(hook.strip().lower())
        if not isinstance(hook, bool):
            raise HTTPException(status_code=502, detail="节奏分析缺少有效的钩子判断，已保留已有记录")
        chunk_results.append({
            "tension": score(result, "tension"),
            "emotion": score(result, "emotion"),
            "info_density": score(result, "info_density"),
            "pace": str(result.get("pace") or "medium"),
            "mood": str(result.get("mood") or "").strip(),
            "cliffhanger": hook,
            "notes": _model_text(result.get("notes")),
        })

    def avg_score(key: str) -> int:
        avg = round(sum(item[key] for item in chunk_results) / len(chunk_results))
        return max(1, min(10, avg))

    pace_counts: dict[str, int] = {}
    for item in chunk_results:
        pace_counts[item["pace"]] = pace_counts.get(item["pace"], 0) + 1
    best_pace = max(reversed(chunk_results), key=lambda item: pace_counts[item["pace"]])["pace"]
    last_mood = next((item["mood"] for item in reversed(chunk_results) if item["mood"]), "")
    notes = " / ".join(item["notes"] for item in chunk_results if item["notes"])

    entry = {
        "chapter": chapter,
        "tension": avg_score("tension"),
        "emotion": avg_score("emotion"),
        "info_density": avg_score("info_density"),
        "pace": best_pace,
        "mood": last_mood,
        "cliffhanger": chunk_results[-1]["cliffhanger"],
        "notes": notes,
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    if len(chunks) > 1:
        entry["chunks"] = len(chunks)
    if truncated:
        entry["truncated"] = True
    rows = _save_analysis(folder, state.PACING_JSON, entry, target, revision)
    return {"ok": True, "entry": entry, "chunks": len(chunks), "truncated": truncated,
            "problems": _pacing_problems(rows),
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
    folder = _book_dir(ws, book)
    target = _safe(folder, _book_rel(folder, path))
    rows = []
    for item in files.versions(target)[:60]:
        try:
            info = item.stat()
            rows.append({"name": item.name, "ts": info.st_mtime, "bytes": info.st_size,
                         "chars": files.count_file(item, info)})
        except OSError:
            continue
    return {"path": path, "versions": rows}


def _version_text(target: Path, name: str) -> str:
    for item in files.versions(target):
        if item.name == name:
            return files.decode(item.read_bytes())
    raise HTTPException(status_code=404, detail="该文件没有这个历史版本")


@router.get("/version-diff")
def version_diff(ws: str = Query("novel"), book: str = Query(...),
                 path: str = Query(...), name: str = Query(...)) -> dict:
    folder = _book_dir(ws, book)
    target = _safe(folder, _book_rel(folder, path))
    old = _version_text(target, name).splitlines()
    new = files.decode(target.read_bytes()).splitlines() if target.is_file() else []
    diff, added, removed, count = [], 0, 0, 0
    for count, line in enumerate(difflib.unified_diff(old, new, fromfile=name, tofile=path, lineterm=""), 1):
        if count > 2:
            added += line.startswith("+")
            removed += line.startswith("-")
        if count <= 400:
            diff.append(line)
    return {"diff": "\n".join(diff), "added": added, "removed": removed, "truncated": count > 400}


@router.post("/restore")
def restore_version(body: dict = Body(...)) -> dict:
    """恢复时与普通保存使用相同的版本校验和归档逻辑。"""
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    path = str(body.get("path") or "")
    target = _editable(folder, _book_rel(folder, path))
    text = _version_text(target, str(body.get("name") or ""))
    saved = _save(target, text, archive=True, expected=body.get("expected_revision"))
    return {"ok": True, "path": path, "content": text, "chars": files.han_count(text), **saved}


@router.get("/usage")
def usage(session: str = Query(...)) -> dict:
    """这本书的会话花了多少 token / 多少钱（读 Hermes 自己的 session_model_usage）。"""
    db = _home() / "state.db"
    if not db.is_file():
        raise HTTPException(status_code=404, detail="state.db missing")
    try:
        with contextlib.closing(sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=3)) as con:
            con.row_factory = sqlite3.Row
            rows = list(con.execute(
                "select model, billing_provider, sum(api_call_count) calls, sum(input_tokens) input_tokens,"
                " sum(output_tokens) output_tokens, sum(cache_read_tokens) cache_read_tokens,"
                " sum(estimated_cost_usd) cost from session_model_usage where session_id=? group by model, billing_provider",
                (session,),
            ))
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
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    summaries = _state_call(state.load_summaries, folder)
    rows = sorted(summaries.get("chapters", []), key=lambda row: int(row.get("chapter") or 0))
    if not rows:
        raise HTTPException(status_code=400, detail="还没有章节摘要，先写几章并记账")

    store = _load_kb(folder, "卷摘要.json") or {"version": 1, "volumes": []}
    volumes = store.setdefault("volumes", [])
    covered = max([int(v.get("to_chapter") or 0) for v in volumes] + [0])

    try:
        size = int(body.get("size") or 10)
        start = int(body.get("from_chapter") or 0) or (covered + 1)
        end = int(body.get("to_chapter") or 0) or (start + size - 1)
        if size < 1 or start < 1 or end < start:
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="请检查卷的起止章号与章节数") from None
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
        "summary": _model_text(result.get("summary")),
        "turning_points": _model_list(result.get("turning_points"), 12),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    if not entry["summary"]:
        raise HTTPException(status_code=502, detail="模型没有返回卷摘要，已保留已有记录")
    def verify_summaries(data):
        current = [row for row in data[state.SUMMARIES_JSON]["chapters"]
                   if start <= int(row.get("chapter") or 0) <= end]
        if sorted(current, key=lambda row: int(row["chapter"])) != chunk:
            raise HTTPException(status_code=409, detail="生成期间章节摘要已更新，请重新生成卷摘要")

    volumes = _state_call(state.record_analysis, folder, state.VOLUME_JSON, entry, validate=verify_summaries)
    return {"ok": True, "volume": entry, "volumes": len(volumes)}


@router.get("/ideas")
def list_ideas(ws: str = Query("novel"), book: str = Query(...), chapter: int = Query(0)) -> dict:
    folder = _book_dir(ws, book)
    data = _state_call(state.load_ideas, folder)
    return {"ideas": data.get("ideas", []),
            "suggested": state.ideas_for_chapter(data, chapter) if chapter else []}


@router.post("/idea")
def idea_action(body: dict = Body(...)) -> dict:
    action = str(body.get("action") or "add")
    if action == "add":
        return _record("idea", body)
    if action in ("use", "drop"):
        return _record("idea", {**body, "status": "used" if action == "use" else "dropped"})
    raise HTTPException(status_code=400, detail=f"unknown action {action!r}")


STYLE_SYSTEM = "你是文体分析师。只输出 JSON。"
STYLE_SCHEMA = ('{"summary": "一句话概括文风", "fingerprint": ["句式/用词/修辞/节奏/视角各一条"], '
                '"character_voices": {"角色名": "口头禅/语气/说话结构"}}')


@router.post("/style")
def extract_style(body: dict = Body(...)) -> dict:
    """从已完稿章节取样本（每章头尾各一段，避免只看开头）提炼文风指纹。"""
    folder = _book_dir(str(body.get("ws") or "novel"), str(body.get("book") or ""))
    chapters = state._chapter_files(folder)[-12:]
    if not chapters:
        raise HTTPException(status_code=400, detail="还没有正文可取样")

    try:
        budget = int(body.get("chars") or 6000)
        if budget < 1:
            raise ValueError()
    except (ValueError, TypeError):
        raise HTTPException(status_code=400, detail="取样字数必须是正整数") from None
    per = max(300, budget // len(chapters))
    samples: list[str] = []
    used: list[str] = []
    revisions = {}
    for path in chapters:
        try:
            raw = path.read_bytes()
            text = files.decode(raw).strip()
            revisions[path] = files.revision(raw)
        except (UnicodeError, OSError):
            continue
        if not text:
            continue
        sample = text if len(text) <= per else text[:per // 2] + "\n…\n" + text[-(per // 2):]
        samples.append(f"【{path.stem}】\n{sample}")
        used.append(path.stem)
    if not samples:
        raise HTTPException(status_code=400, detail="正文都是空的")

    result = _llm_json(STYLE_SYSTEM, "\n\n".join(samples) + "\n\n按 schema 输出：\n" + STYLE_SCHEMA, 1000,
                       str(body.get("model") or ""))
    voices = result.get("character_voices")
    data = {
        "version": 1,
        "summary": _model_text(result.get("summary")),
        "fingerprint": _model_list(result.get("fingerprint"), 8),
        "character_voices": {str(k): str(v) for k, v in (voices or {}).items()} if isinstance(voices, dict) else {},
        "samples": used,
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    if not data["summary"] and not data["fingerprint"]:
        raise HTTPException(status_code=502, detail="模型没有返回文风信息，已保留已有记录")
    def verify_chapters(_):
        try:
            if (chapters == state._chapter_files(folder)[-12:]
                    and all(files.revision(p.read_bytes()) == rev for p, rev in revisions.items())):
                return
        except OSError:
            pass
        raise HTTPException(status_code=409, detail="提取期间样稿发生变化，请重新提取文风")

    _state_call(state.record_analysis, folder, state.STYLE_JSON, data, validate=verify_chapters)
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
    model = "hermes-agent"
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
            configured = cfg.get("model") or {}
            name = (configured.get("default") or configured.get("name")) if isinstance(configured, dict) else configured
            if isinstance(name, str) and name:
                model = name
        except Exception:
            pass  # PyYAML 可选，保留旧版纯文本配置的兼容逻辑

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

    return base, key, model


@router.post("/chat", deprecated=True)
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
    board_text = state.boards.context(whiteboards(book_ref))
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

    url = f"{base}/v1/chat/completions"
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    started = time.time()
    try:
        opener = _opener_for(url)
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
        drives: list[str] = []
        if hasattr(os, "listdrives"):
            try:
                drives = list(os.listdrives())
            except OSError:
                drives = []
        if not drives:
            try:
                import ctypes
                mask = ctypes.windll.kernel32.GetLogicalDrives()
                drives = [f"{chr(65 + i)}:\\" for i in range(26) if mask & (1 << i)]
            except Exception:
                drives = [f"{letter}:\\" for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ" if Path(f"{letter}:\\").exists()]
        for drive in drives:
            label = drive.rstrip("\\")
            places.append({"name": label, "path": drive})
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
    folders = sorted(path for path, info in files.visible_entries(root) if stat.S_ISDIR(info.st_mode))
    for folder in folders:
        entries = []
        for path, info in files.iter_text_files(folder):
            if path.suffix.lower() != ".md":
                continue
            rel = path.relative_to(folder).as_posix()
            try:
                count = files.count_file(path, info)
            except OSError:
                continue
            entries.append({"kind": _ref_kind(rel), "path": rel, "title": path.stem,
                            "chars": count, "mtime": info.st_mtime})
        entries.sort(key=lambda entry: _ref_order(entry["path"]))
        books.append({"book": folder.name, "entries": entries})
    return {"root": str(root), "kinds": list(REFERENCE_KINDS), "books": books}


def _reference_path(book: str, path: str) -> tuple[Path, str]:
    base = _safe(_ref_root(), _book_name(book))
    target = _safe(base, path)
    rel = _rel(base, target)
    if not target.is_file() or target.suffix.lower() != ".md" or target.name == "AGENTS.md":
        raise HTTPException(status_code=404, detail="找不到该素材")
    return target, rel


@router.get("/reference/file")
def reference_file(book: str = Query(...), path: str = Query(...)) -> dict:
    target, rel = _reference_path(book, path)
    return {"book": book, "path": rel, "content": target.read_text(encoding="utf-8-sig", errors="replace")}


@router.post("/reference/import")
def reference_import(body: dict = Body(...)) -> dict:
    """保留分类子目录。重复导入同一内容不改动文件，不覆盖已在项目中编辑的副本。"""
    book = _book_name(body.get("book"))
    src, rel = _reference_path(book, str(body.get("path") or ""))
    workspace = str(body.get("workspace") or "novel")
    folder = _book_dir(workspace, _book_name(body.get("target_book")))
    dest = _safe(folder, f"参考/{book}/{rel}")
    data = src.read_bytes()
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="单条素材大于 2 MiB，请拆分后导入")
    with files.writing(dest.parent):
        existed = dest.is_file()
        if existed and dest.read_bytes() != data:
            raise HTTPException(status_code=409, detail="项目里已有同名但内容不同的素材，已保留原文件")
        if not existed:
            files.atomic_write(dest, data)
    return {"ok": True, "path": _rel(_workspace(workspace), dest), "changed": not existed}
