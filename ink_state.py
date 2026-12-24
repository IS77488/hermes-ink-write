"""连续性账本 + 章节摘要 + 上下文投影（写作台的状态层）。

设计取自两个开源项目的共同结论：**一章写完必须结算状态，否则长篇必崩**。
- 权威是 JSON（机器读写、可校验）：``追踪/连续性.json``、``追踪/章节摘要.json``
- 投影是 markdown（人读、agent 读）：``追踪/连续性.md``、``追踪/前情提要.md``
- agent 不手改 JSON，只通过 ``ink_workspace`` 的 ``track`` / ``summary`` 动作写

JSON 只做「追加 + 状态流转」，不做整体覆写；写盘用 tmp + os.replace。
"""

from __future__ import annotations

import importlib.util
import json
import logging
import re
import sys
import time
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def _sibling(name: str):
    """Hermes 按路径载入插件与面板，不能假定根目录在 sys.path 中。"""
    target = Path(__file__).with_name(name + ".py").resolve()
    cached = sys.modules.get(name)
    if cached is not None:
        cached_file = getattr(cached, "__file__", None)
        if cached_file and Path(cached_file).resolve() == target:
            return cached
    spec = importlib.util.spec_from_file_location(name, target)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


files = _sibling("ink_files")
boards = _sibling("ink_boards")
archive_version = files.archive_version

CONTINUITY_JSON = "追踪/连续性.json"
SUMMARIES_JSON = "追踪/章节摘要.json"
CONTINUITY_MD = "追踪/连续性.md"
RECAP_MD = "追踪/前情提要.md"
PACING_MD = "追踪/节奏.md"
REVIEW_MD = "追踪/审校.md"
PACING_JSON = "追踪/节奏.json"
IDEAS_JSON = "追踪/灵感.json"
IDEAS_MD = "追踪/灵感.md"
STYLE_JSON = "追踪/文风.json"
STYLE_MD = "追踪/文风.md"
VOLUME_JSON = "追踪/卷摘要.json"
REVIEW_JSON = "追踪/审校.json"
ARCHIVE_DIR = files.ARCHIVE_DIR

KINDS = ("foreshadow", "possession", "promise", "fact")
FORESHADOW_STATUS = ("planted", "resolved", "dropped")
POSSESSION_STATUS = ("held", "lost")
PROMISE_STATUS = ("open", "fulfilled", "broken")

RECAP_CHAPTERS = 3
RECAP_TAIL_CHARS = 600


def _empty_continuity() -> dict[str, Any]:
    return {"version": 1, "foreshadows": [], "possessions": [], "promises": [], "facts": []}


def _empty_summaries() -> dict[str, Any]:
    return {"version": 1, "chapters": []}


def _read_json(path: Path, factory) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return factory()
    except (OSError, ValueError) as exc:
        raise ValueError(f"无法读取追踪文件 {path.name}，请检查原文件，已停止更新") from exc
    base = factory()
    if not isinstance(data, dict) or any(
        isinstance(default, list) and (not isinstance(data[key], list)
                                       or any(not isinstance(row, dict) for row in data[key]))
        for key, default in base.items() if key in data
    ):
        raise ValueError(f"追踪文件 {path.name} 格式不正确，已停止更新")
    return {**base, **data}


def _write_json(path: Path, data: dict[str, Any]) -> None:
    files.write_if_changed(path, json.dumps(data, ensure_ascii=False, indent=2))


def load_continuity(book: Path) -> dict[str, Any]:
    return _read_json(book / CONTINUITY_JSON, _empty_continuity)


def load_summaries(book: Path) -> dict[str, Any]:
    return _read_json(book / SUMMARIES_JSON, _empty_summaries)


def save_continuity(book: Path, data: dict[str, Any]) -> None:
    _write_json(book / CONTINUITY_JSON, data)


def save_summaries(book: Path, data: dict[str, Any]) -> None:
    _write_json(book / SUMMARIES_JSON, data)


def estimate_tokens(text: str) -> int:
    """CJK 一字一 token，其余四字符一 token —— 与 inkos 的估算口径一致。"""
    cjk = len(re.findall(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]", text))
    rest = max(0, len(text) - cjk)
    return cjk + (rest + 3) // 4


def _chapter_no(value: Any) -> int:
    if isinstance(value, int):
        return value
    text = str(value or "")
    chapter = re.search(r"第\s*(\d+)\s*章", text)
    if chapter:
        return int(chapter[1])
    match = re.search(r"\d+", text)
    return int(match[0]) if match else 0


def next_id(items: list[dict[str, Any]], prefix: str) -> str:
    used = {str(item.get("id")) for item in items}
    index = len(items) + 1
    while f"{prefix}{index}" in used:
        index += 1
    return f"{prefix}{index}"


def add_item(data: dict[str, Any], kind: str, text: str, chapter: int, **extra: Any) -> dict[str, Any]:
    """追加一条账本条目，返回新条目。"""
    if kind not in KINDS:
        raise ValueError(f"unknown kind {kind!r}")
    text = (text or "").strip()
    if not text:
        raise ValueError("text is empty")
    table = {
        "foreshadow": ("foreshadows", "F", "planted"),
        "possession": ("possessions", "P", "held"),
        "promise": ("promises", "M", "open"),
        "fact": ("facts", "A", None),
    }[kind]
    key, prefix, status = table
    rows: list[dict[str, Any]] = data.setdefault(key, [])
    entry: dict[str, Any] = {
        "id": next_id(rows, prefix),
        "chapter": chapter,
        "text": text,
        "created": time.strftime("%Y-%m-%d %H:%M"),
    }
    if status:
        entry["status"] = status
    for field in ("owner", "item", "maker", "to", "plan"):
        value = str(extra.get(field) or "").strip()
        if value:
            entry[field] = value
    rows.append(entry)
    return entry


def set_status(data: dict[str, Any], kind: str, item_id: str, status: str, chapter: int) -> dict[str, Any]:
    """把某条流转到终态（回收 / 失去 / 兑现）。"""
    key = {"foreshadow": "foreshadows", "possession": "possessions", "promise": "promises"}.get(kind)
    if key is None:
        raise ValueError(f"{kind} has no status")
    states = {"foreshadow": FORESHADOW_STATUS, "possession": POSSESSION_STATUS, "promise": PROMISE_STATUS}[kind]
    allowed = states[1:]
    if status not in allowed:
        raise ValueError(f"status must be one of {allowed}")
    for row in data.get(key, []):
        if str(row.get("id")) == item_id:
            if chapter < _chapter_no(row.get("chapter")):
                raise ValueError("收束章节不能早于创建章节")
            if row.get("status") in allowed:
                if row["status"] == status and _chapter_no(row.get("closed_chapter")) == chapter:
                    return row
                raise ValueError(f"{item_id} 已收束，不能重复变更")
            row["status"] = status
            row["closed_chapter"] = chapter
            return row
    raise ValueError(f"no such {kind}: {item_id}")


def upsert_summary(data: dict[str, Any], chapter: int, title: str, text: str) -> dict[str, Any]:
    rows: list[dict[str, Any]] = data.setdefault("chapters", [])
    text = (text or "").strip()
    if not text:
        raise ValueError("章节摘要不能为空")
    entry = {
        "chapter": chapter,
        "title": (title or "").strip(),
        "summary": text,
        "chars": len(re.findall(r"[\u4e00-\u9fff]", text)),
        "updated": time.strftime("%Y-%m-%d %H:%M"),
    }
    for index, row in enumerate(rows):
        if _chapter_no(row.get("chapter")) == chapter:
            rows[index] = entry
            break
    else:
        rows.append(entry)
    rows.sort(key=lambda row: _chapter_no(row.get("chapter")))
    return entry


# ── 投影 ────────────────────────────────────────────────────────────────────


def render_continuity_md(data: dict[str, Any]) -> str:
    lines = [
        "# 连续性账本",
        "",
        "> 由 `追踪/连续性.json` 自动生成，别手改这个文件。",
        "> 动笔前读完；本章新增的伏笔/持有物/承诺/事实，写完用 `ink_workspace action=track` 记账。",
        "",
    ]

    facts = [row for row in data.get("facts", []) if str(row.get("text") or "").strip()]
    lines.append("## ⚠ 既定事实（绝对不能违反）")
    if facts:
        for row in sorted(facts, key=lambda item: _chapter_no(item.get("chapter"))):
            lines.append(f"- 第{_chapter_no(row.get('chapter'))}章 · {row.get('text')}")
    else:
        lines.append("- （还没有记下任何事实）")
    lines.append("")

    open_hooks = [r for r in data.get("foreshadows", []) if r.get("status") == "planted"]
    lines.append("## 未回收伏笔（写作时记得推进或回收）")
    if open_hooks:
        for row in sorted(open_hooks, key=lambda item: _chapter_no(item.get("chapter"))):
            plan = f" → {row['plan']}" if row.get("plan") else ""
            lines.append(f"- `{row.get('id')}` 第{_chapter_no(row.get('chapter'))}章 · {row.get('text')}{plan}")
    else:
        lines.append("- （无）")
    lines.append("")

    held = [r for r in data.get("possessions", []) if r.get("status") == "held"]
    lines.append("## 未失去的持有物")
    if held:
        for row in held:
            owner = f"{row.get('owner')} · " if row.get("owner") else ""
            item = row.get("item") or row.get("text")
            lines.append(f"- `{row.get('id')}` {owner}{item}（第{_chapter_no(row.get('chapter'))}章起）")
    else:
        lines.append("- （无）")
    lines.append("")

    open_promises = [r for r in data.get("promises", []) if r.get("status") == "open"]
    lines.append("## 未兑现的承诺")
    if open_promises:
        for row in open_promises:
            who = ""
            if row.get("maker") or row.get("to"):
                who = f"{row.get('maker') or '?'} → {row.get('to') or '?'}："
            lines.append(f"- `{row.get('id')}` 第{_chapter_no(row.get('chapter'))}章 · {who}{row.get('text')}")
    else:
        lines.append("- （无）")
    lines.append("")

    closed = [
        *((r, "已回收" if r.get("status") == "resolved" else "已弃用", r.get("text"))
          for r in data.get("foreshadows", []) if r.get("status") in ("resolved", "dropped")),
        *((r, "已失去", r.get("item") or r.get("text"))
          for r in data.get("possessions", []) if r.get("status") == "lost"),
        *((r, "已兑现" if r.get("status") == "fulfilled" else "已违背", r.get("text"))
          for r in data.get("promises", []) if r.get("status") in ("fulfilled", "broken")),
    ]
    if closed:
        lines.append("## 已收束（不用再管）")
        for row, mark, label in closed:
            lines.append(f"- `{row.get('id')}` {mark}（第{_chapter_no(row.get('closed_chapter'))}章）· {label}")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def _chapter_files(book: Path) -> list[Path]:
    """正文目录下的章节文件，按章号排序。"""
    root = book / "正文"
    if not root.is_dir():
        return []
    chapters = [p for p, _ in files.iter_text_files(root)
                if p.suffix.lower() == ".md" and not re.search(r"\.草稿-\d+$", p.stem)]
    return sorted(chapters, key=lambda p: (_chapter_no(p.stem), p.as_posix()))


def render_recap_md(book: Path, data: dict[str, Any], volumes: dict | None = None,
                    *, before: int | None = None) -> str:
    """审校旧章时只看该章之前的材料。全书投影则继续展示最新进度。"""
    rows = sorted(data.get("chapters", []), key=lambda row: _chapter_no(row.get("chapter")))
    if before is not None:
        rows = [row for row in rows if _chapter_no(row.get("chapter")) < before]
    recent = rows[-RECAP_CHAPTERS:] if rows else []

    lines = ["# 前情提要", "", "> 自动生成。摘要给脉络，末尾原文给语气衔接。", ""]

    if volumes is None:
        volumes = _read_json(book / VOLUME_JSON, _FACTORIES[VOLUME_JSON])
    volume_rows = volumes.get("volumes") if isinstance(volumes.get("volumes"), list) else []
    if before is not None:
        volume_rows = [v for v in volume_rows if _chapter_no(v.get("to_chapter")) < before]
    volume_rows = sorted(volume_rows, key=lambda v: (_chapter_no(v.get("from_chapter")), _chapter_no(v.get("to_chapter"))))
    if len(volume_rows) > 1:
        lines.append("## 早期卷脉络")
        for earlier in volume_rows[:-1]:
            span = f"第{earlier.get('from_chapter')}–{earlier.get('to_chapter')}章"
            points = [str(p).strip() for p in (earlier.get("turning_points") or []) if str(p).strip()]
            brief = "；".join(points) if points else str(earlier.get("summary") or "").strip()[:120]
            lines.append(f"- {span}：{brief or '（无摘要）'}")
        lines.append("")
    volume = volume_rows[-1] if volume_rows else None
    if volume:
        span = f"第{volume.get('from_chapter')}–{volume.get('to_chapter')}章"
        lines.append(f"## 卷摘要（{span}）")
        lines.append(str(volume.get("summary") or "").strip())
        lines.append("")

    lines.append(f"## 最近 {RECAP_CHAPTERS} 章摘要")
    if recent:
        for row in recent:
            title = f" {row['title']}" if row.get("title") else ""
            lines.append(f"### 第{_chapter_no(row.get('chapter'))}章{title}")
            lines.append(str(row.get("summary") or "").strip() or "（空）")
            lines.append("")
    else:
        lines.append("- （还没有章节摘要）")
        lines.append("")

    chapters = _chapter_files(book)
    if before is not None:
        chapters = [p for p in chapters if 0 < _chapter_no(p.stem) < before]
    if chapters:
        last = chapters[-1]
        try:
            text = last.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
        tail = text.strip()[-RECAP_TAIL_CHARS:]
        lines.append(f"## 上一章结尾原文（{last.stem}，末 {RECAP_TAIL_CHARS} 字）")
        lines.append("")
        lines.append(tail if tail else "（空）")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _empty_ideas() -> dict[str, Any]:
    return {"version": 1, "ideas": []}


def load_ideas(book: Path) -> dict[str, Any]:
    return _read_json(book / IDEAS_JSON, _empty_ideas)


def save_ideas(book: Path, data: dict[str, Any]) -> None:
    _write_json(book / IDEAS_JSON, data)


def add_idea(data: dict[str, Any], text: str, kind: str = "scene", priority: int = 3,
             placed_chapter: int = 0, note: str = "") -> dict[str, Any]:
    rows: list[dict[str, Any]] = data.setdefault("ideas", [])
    text = (text or "").strip()
    if not text:
        raise ValueError("idea text is empty")
    if kind not in ("scene", "dialogue", "plot", "twist"):
        raise ValueError("灵感类型需为 scene、dialogue、plot 或 twist")
    if placed_chapter < 0:
        raise ValueError("灵感章节不能是负数")
    entry = {
        "id": next_id(rows, "I"),
        "text": text,
        "kind": kind or "scene",
        "priority": max(1, min(5, int(priority or 3))),
        "placed_chapter": int(placed_chapter or 0),
        "status": "pending",
        "note": note or "",
        "created": time.strftime("%Y-%m-%d %H:%M"),
    }
    rows.append(entry)
    return entry


def set_idea_status(data: dict[str, Any], idea_id: str, status: str, chapter: int = 0) -> dict[str, Any]:
    if status not in ("used", "dropped"):
        raise ValueError("灵感状态必须是 used 或 dropped")
    if chapter < 0:
        raise ValueError("灵感章节不能是负数")
    for row in data.get("ideas", []):
        if str(row.get("id")) == idea_id:
            if row.get("status") in ("used", "dropped"):
                if row["status"] == status:
                    return row
                raise ValueError(f"{idea_id} 已处理，请核对灵感记录")
            row["status"] = status
            if status == "used":
                row["used_chapter"] = chapter or row.get("placed_chapter") or 0
            return row
    raise ValueError(f"no such idea: {idea_id}")


def ideas_for_chapter(data: dict[str, Any], chapter: int, limit: int = 8) -> list[dict[str, Any]]:
    """三级降级：本章指定 → 未安排的高优先 → 其余未用的。"""
    pending = (row for row in data.get("ideas", []) if row.get("status") == "pending")

    def rank(row):
        placed = int(row.get("placed_chapter") or 0)
        group = 0 if placed == chapter else (1 if not placed else 2)
        return group, -int(row.get("priority") or 0)

    return sorted(pending, key=rank)[:limit]


def render_ideas_md(data: dict[str, Any]) -> str:
    rows = data.get("ideas", [])
    lines = ["# 灵感库", "", "> 自动生成。写作时按本章人物和优先级挑最多 8 条注入。", ""]
    if not rows:
        lines.append("（还没有灵感）")
        return "\n".join(lines) + "\n"
    for row in sorted(rows, key=lambda r: (r.get("status") != "pending", -int(r.get("priority") or 0))):
        mark = {"pending": "○", "used": "✔", "dropped": "×"}.get(str(row.get("status")), "○")
        place = f" → 第{_chapter_no(row.get('placed_chapter'))}章" if row.get("placed_chapter") else ""
        lines.append(f"- {mark} `{row.get('id')}` P{row.get('priority')} [{row.get('kind')}] {row.get('text')}{place}")
    lines.append("")
    return "\n".join(lines)


def render_style_md(data: dict[str, Any]) -> str:
    lines = ["# 文风指纹", "", "> 自动生成。写新章前读一遍，保持句式和语气一致。", ""]
    summary = str(data.get("summary") or "").strip()
    if not summary and not data.get("fingerprint"):
        lines.append("（还没有提取过；点写作台的「文风」按钮，从已完稿章节里提炼）")
        return "\n".join(lines) + "\n"
    if summary:
        lines.append("## 一句话")
        lines.append(summary)
        lines.append("")
    points = data.get("fingerprint") or []
    if points:
        lines.append("## 特征")
        for point in points:
            lines.append(f"- {point}")
        lines.append("")
    voices = data.get("character_voices") or {}
    if voices:
        lines.append("## 人物语言")
        for name, voice in voices.items():
            lines.append(f"- **{name}**：{voice}")
        lines.append("")
    if data.get("updated"):
        lines.append(f"_更新于 {data['updated']}_")
    return "\n".join(lines)


def latest_volume(data: dict[str, Any]) -> dict[str, Any] | None:
    rows = data.get("volumes") if isinstance(data.get("volumes"), list) else []
    return rows[-1] if rows else None


def _flush_pacing_streak(problems: list[dict[str, str]], vol: str, kind: str,
                         start: int, end: int, count: int, mood: str = "") -> None:
    prefix = f"{vol} " if vol else ""
    if kind == "low" and count >= 3:
        problems.append({"kind": "平淡谷", "severity": "medium",
                         "text": f"{prefix}第 {start}–{end} 章张力连续低于 4"})
    elif kind == "high" and count >= 2:
        problems.append({"kind": "高潮过载", "severity": "high",
                         "text": f"{prefix}第 {start}–{end} 章张力连续 ≥9，读者会疲劳"})
    elif kind == "same" and count >= 4:
        problems.append({"kind": "情绪单调", "severity": "low",
                         "text": f"{prefix}第 {start}–{end} 章连续 {count} 章情绪都是「{mood}」"})
    elif kind == "flat" and count >= 3:
        problems.append({"kind": "钩子缺失", "severity": "low",
                         "text": f"{prefix}第 {start}–{end} 章结尾都没有钩子"})


def pacing_problems(rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """按卷分组检测连续章号告警，在每段连续区间结束时输出完整起止范围。"""
    problems: list[dict[str, str]] = []
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        groups.setdefault(_volume_label(row), []).append(row)

    for vol, vol_rows in groups.items():
        low_start = low_count = 0
        high_start = high_count = 0
        same_start = same_count = 0
        same_mood = ""
        flat_start = flat_count = 0
        last_chapter = 0

        def flush_all(end: int) -> None:
            _flush_pacing_streak(problems, vol, "low", low_start, end, low_count)
            _flush_pacing_streak(problems, vol, "high", high_start, end, high_count)
            _flush_pacing_streak(problems, vol, "same", same_start, end, same_count, same_mood)
            _flush_pacing_streak(problems, vol, "flat", flat_start, end, flat_count)

        for row in sorted(vol_rows, key=lambda item: _chapter_no(item.get("chapter"))):
            chapter = _chapter_no(row.get("chapter"))
            if last_chapter and chapter != last_chapter + 1:
                flush_all(last_chapter)
                low_count = high_count = same_count = flat_count = 0
                same_mood = ""
            tension = int(row.get("tension") or 0)
            mood = str(row.get("mood") or "")
            if 0 < tension < 4:
                if low_count == 0:
                    low_start = chapter
                low_count += 1
            else:
                _flush_pacing_streak(problems, vol, "low", low_start, last_chapter, low_count)
                low_count = 0

            if tension >= 9:
                if high_count == 0:
                    high_start = chapter
                high_count += 1
            else:
                _flush_pacing_streak(problems, vol, "high", high_start, last_chapter, high_count)
                high_count = 0

            if mood:
                if mood == same_mood:
                    same_count += 1
                else:
                    _flush_pacing_streak(problems, vol, "same", same_start, last_chapter, same_count, same_mood)
                    same_mood = mood
                    same_start = chapter
                    same_count = 1
            else:
                _flush_pacing_streak(problems, vol, "same", same_start, last_chapter, same_count, same_mood)
                same_mood = ""
                same_count = 0

            if row.get("cliffhanger") is False:
                if flat_count == 0:
                    flat_start = chapter
                flat_count += 1
            else:
                _flush_pacing_streak(problems, vol, "flat", flat_start, last_chapter, flat_count)
                flat_count = 0

            last_chapter = chapter

        if last_chapter:
            flush_all(last_chapter)
    return problems


def _bar(value: int, scale: int = 10) -> str:
    filled = max(0, min(scale, int(value)))
    return "█" * filled + "·" * (scale - filled)


def _volume_label(row: dict) -> str:
    parts = str(row.get("path") or "").split("/")
    return "/".join(parts[1:-1]) if parts[0] == "正文" else ""


def render_pacing_md(data: dict[str, Any]) -> str:
    rows = sorted(data.get("chapters", []), key=lambda row: _chapter_no(row.get("chapter")))
    lines = ["# 节奏体检", "", "> 自动生成，别手改。点写作台的「节奏」按钮重新打分。", ""]
    if not rows:
        lines.append("（还没有节奏数据）")
        return "\n".join(lines) + "\n"

    lines += ["| 章 | 张力 | 情绪 | 信息 | 节奏 | 氛围 | 钩子 |",
              "| --- | --- | --- | --- | --- | --- | --- |"]
    for row in rows:
        lines.append("| {c} | {t} | {e} | {i} | {p} | {m} | {k} |".format(
            c=f"{_volume_label(row)} {_chapter_no(row.get('chapter'))}".strip(),
            t=row.get("tension"), e=row.get("emotion"),
            i=row.get("info_density"), p=row.get("pace"), m=row.get("mood") or "",
            k="有" if row.get("cliffhanger") else "无"))
    lines.append("")
    lines.append("## 张力曲线")
    lines.append("```")
    for row in rows:
        vol = _volume_label(row)
        prefix = f"{vol} " if vol else ""
        lines.append(f"{prefix}第{_chapter_no(row.get('chapter')):>3}章 {_bar(int(row.get('tension') or 0))} {row.get('tension')}")
    lines.append("```")

    problems = pacing_problems(rows)
    lines.append("")
    lines.append("## 问题")
    if problems:
        for row in problems:
            lines.append(f"- **{row['kind']}**（{row['severity']}）：{row['text']}")
    else:
        lines.append("- （已评分的连续章节暂未触发告警）")
    lines.append("")
    return "\n".join(lines)


REVIEW_KIND_LABEL = {
    "continuity": "连续性",
    "outline": "细纲",
    "character": "人物",
    "style": "文风",
    "pacing": "节奏",
    "other": "其他",
}
REVIEW_SEV_LABEL = {"high": "高", "medium": "中", "low": "低"}
REVIEW_DEGREE_LABEL = {"none": "无", "minor": "轻微", "major": "明显"}


def render_review_md(data: dict[str, Any]) -> str:
    rows = sorted(data.get("chapters", []), key=lambda row: _chapter_no(row.get("chapter")))
    lines = ["# 审校意见", "", "> 自动生成。只记问题，不给通过/失败；改稿由你决定。", ""]
    if not rows:
        lines.append("（还没有审校记录）")
        return "\n".join(lines) + "\n"

    for row in rows:
        raw_title = str(row.get("title") or "")
        raw_title = re.sub(r"^第0*\d+章", "", raw_title).strip()
        title = "".join(f" · {value}" for value in (_volume_label(row), raw_title) if value)
        deviation = row.get("deviation") or {}
        missing = deviation.get("missing_beats") or []
        added = deviation.get("added_content") or []
        lines.append(f"## 第{_chapter_no(row.get('chapter'))}章{title}")

        summary = [f"偏离 {REVIEW_DEGREE_LABEL.get(deviation.get('degree'), deviation.get('degree') or '无')}"]
        if missing:
            summary.append(f"漏写 {len(missing)}")
        if added:
            summary.append(f"多写 {len(added)}")
        observations = row.get("observations") or []
        if observations:
            summary.append(f"问题 {len(observations)}")
        lines.append("· " + " · ".join(summary))
        lines.append("")

        # 按 kind 分组，组内保持原顺序
        grouped: dict[str, list[dict[str, Any]]] = {}
        for item in observations:
            kind = str(item.get("kind") or "other")
            grouped.setdefault(kind if kind in REVIEW_KIND_LABEL else "other", []).append(item)
        for kind in REVIEW_KIND_LABEL:
            items = grouped.get(kind) or []
            if not items:
                continue
            lines.append(f"### {REVIEW_KIND_LABEL.get(kind, kind)}（{len(items)}）")
            for item in items:
                sev = REVIEW_SEV_LABEL.get(str(item.get("severity")), str(item.get("severity") or ""))
                lines.append(f"- **{sev}** {item.get('text')}")
                if item.get("evidence"):
                    evidence = str(item.get("evidence")).strip()
                    if not evidence.startswith(("「", "『", "\"", "“")):
                        evidence = f"「{evidence}」"
                    lines.append(f"  > {evidence}")
            lines.append("")

        if missing or added:
            lines.append("### 细纲偏差")
            for beat in missing:
                lines.append(f"- 漏写：{beat}")
            for extra in added:
                lines.append(f"- 多写：{extra}")
            lines.append("")

        if row.get("overall"):
            lines.append(f"> {row['overall']}")
            lines.append("")
    return "\n".join(lines)


_FACTORIES = {
    CONTINUITY_JSON: _empty_continuity,
    SUMMARIES_JSON: _empty_summaries,
    PACING_JSON: _empty_summaries,
    REVIEW_JSON: _empty_summaries,
    VOLUME_JSON: lambda: {"version": 1, "volumes": []},
    IDEAS_JSON: _empty_ideas,
    STYLE_JSON: lambda: {"version": 1},
}


def _render(book: Path, data: dict, *, skip_existing_recap: bool = False) -> dict:
    docs: dict[str, tuple[str, str]] = {}
    if CONTINUITY_JSON in data:
        docs["continuity"] = (CONTINUITY_MD, render_continuity_md(data[CONTINUITY_JSON]))
    if SUMMARIES_JSON in data and VOLUME_JSON in data:
        recap_path = book / RECAP_MD
        if skip_existing_recap and recap_path.is_file():
            try:
                docs["recap"] = (RECAP_MD, recap_path.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                docs["recap"] = (RECAP_MD, render_recap_md(book, data[SUMMARIES_JSON], data[VOLUME_JSON]))
        else:
            docs["recap"] = (RECAP_MD, render_recap_md(book, data[SUMMARIES_JSON], data[VOLUME_JSON]))
    if PACING_JSON in data:
        docs["pacing"] = (PACING_MD, render_pacing_md(data[PACING_JSON]))
    if REVIEW_JSON in data:
        docs["review"] = (REVIEW_MD, render_review_md(data[REVIEW_JSON]))
    if IDEAS_JSON in data:
        docs["ideas"] = (IDEAS_MD, render_ideas_md(data[IDEAS_JSON]))
    if STYLE_JSON in data:
        docs["style"] = (STYLE_MD, render_style_md(data[STYLE_JSON]))
    return docs


def _update(book: Path, key: str = "", change=None, *, validate=None) -> tuple:
    """同本书的工具和 API 共享写锁。目标表严格校验，无关表损坏时只记告警不拖垮本次写入。"""
    if not key:
        required = set(_FACTORIES)
    else:
        required = {key}
        if key in (SUMMARIES_JSON, VOLUME_JSON) or validate is not None:
            required.update((SUMMARIES_JSON, VOLUME_JSON))
    with files.writing(book / "追踪"):
        data: dict[str, Any] = {}
        for table_key, factory in _FACTORIES.items():
            if table_key in required:
                data[table_key] = _read_json(book / table_key, factory)
            else:
                try:
                    data[table_key] = _read_json(book / table_key, factory)
                except ValueError as exc:
                    logger.warning("ink: skipping corrupt unrelated table %s: %s", table_key, exc)
        if validate:
            validate(data)
        result = change(data[key]) if change else None
        skip_recap = bool(key) and key not in (SUMMARIES_JSON, VOLUME_JSON)
        docs = _render(book, data, skip_existing_recap=skip_recap)
        if key:
            _write_json(book / key, data[key])
        for name, (rel, text) in docs.items():
            if name == "recap" and skip_recap and (book / rel).is_file():
                continue
            files.write_if_changed(book / rel, text)
        sizes = {f"{name}_chars": len(text) for name, (_, text) in docs.items()}
        return result, sizes, data, docs


def write_projections(book: Path) -> dict[str, Any]:
    return _update(book)[1]


def read_state(book: Path) -> dict[str, Any]:
    data = {k: _read_json(book / k, factory) for k, factory in _FACTORIES.items()}
    docs = _render(book, data)
    sizes = {f"{name}_chars": len(text) for name, (_, text) in docs.items()}
    return {"book": book.name, "continuity": data[CONTINUITY_JSON], "summaries": data[SUMMARIES_JSON],
            "continuity_md": docs["continuity"][1], "recap_md": docs["recap"][1], **sizes}


def record(book: Path, action: str, args: dict) -> dict[str, Any]:
    """统一工具与桌面 API 的校验、状态流转和返回值。"""
    chapter = int(args.get("chapter") or 0)
    text = str(args.get("text") or "")
    item_id = str(args.get("id") or "").strip()
    status = str(args.get("status") or "").strip()
    kind = str(args.get("kind") or "").strip()
    if action in ("track", "summary") and chapter <= 0:
        raise ValueError("chapter must be a positive integer")
    if action != "summary" and bool(item_id) != bool(status):
        raise ValueError("更新状态需要同时提供 id 和 status")

    def change(data):
        if action == "summary":
            return upsert_summary(data, chapter, str(args.get("title") or ""), text)
        if action == "idea":
            if item_id:
                return set_idea_status(data, item_id, status, chapter)
            return add_idea(data, text, kind or "scene", int(args.get("priority") or 3),
                            int(args.get("placed_chapter") or 0), str(args.get("note") or ""))
        if item_id:
            return set_status(data, kind, item_id, status, chapter)
        return add_item(data, kind, text, chapter, **{
            key: args.get(key) for key in ("owner", "item", "maker", "to", "plan")
        })

    key = {"track": CONTINUITY_JSON, "summary": SUMMARIES_JSON, "idea": IDEAS_JSON}[action]
    entry, sizes, _, _ = _update(book, key, change)
    if action == "idea":
        return {"ok": True, "idea": entry}
    out = {"ok": True, "book": book.name, "entry": entry, **sizes}
    if action == "track":
        out["action"] = "status" if item_id else "add"
    return out


def record_analysis(book: Path, key: str, entry: dict, *, validate=None) -> list:
    """模型调用完成后再取锁、重新读表，防止较慢的请求抹掉其他章节。"""
    def change(data):
        if key == STYLE_JSON:
            data.update(entry)
            return []
        field, number = ("volumes", "from_chapter") if key == VOLUME_JSON else ("chapters", "chapter")

        def matches(row):
            if _chapter_no(row.get(number)) != entry[number]:
                return False
            # 兼容没有 path 的旧记录。不同卷同号章节有自己的原文、意见和节奏记录。
            return not row.get("path") or row["path"] == entry.get("path")

        rows = [r for r in data[field] if not matches(r)]
        rows.append(entry)
        data[field] = sorted(rows, key=lambda r: (_chapter_no(r.get(number)), str(r.get("path", ""))))
        return data[field]

    return _update(book, key, change, validate=validate)[0]


def hard_constraints(book: Path, limit_files: int = 24) -> list[dict[str, str]]:
    """从 设定/（含子目录）里抽「硬约束」行：以 ⚠ / 硬约束 / 不能 / 必须 开头的条目。

    这是 novel-ai-agent 的「约束与描述分离」：描述给人看，约束才是注入集。
    """
    root = book / "设定"
    if not root.is_dir():
        return []
    md_files = sorted(
        (path for path, _ in files.iter_text_files(root) if path.suffix.lower() == ".md"),
        key=lambda p: p.relative_to(root).as_posix(),
    )
    out: list[dict[str, str]] = []
    for path in md_files[:limit_files]:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        label = path.relative_to(root).as_posix()
        for line in text.splitlines():
            stripped = line.strip().lstrip("-*0123456789.、) ").strip()
            if not stripped:
                continue
            if stripped.startswith(("⚠", "硬约束", "绝对不", "绝不能", "不能违反")):
                out.append({"file": label, "text": stripped})
    return out


def context_preview(book: Path, current: str = "") -> dict[str, Any]:
    """这一章会喂给模型什么：按保护层级列出文件与 token 估算。"""
    items: list[dict[str, Any]] = []

    def add(path: Path, label: str, protection: str) -> None:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return
        if not text.strip():
            return
        items.append({
            "path": label,
            "chars": len(text),
            "tokens": estimate_tokens(text),
            "protection": protection,
        })

    add(book / "AGENTS.md", "AGENTS.md", "protected")
    add(book / CONTINUITY_MD, CONTINUITY_MD, "protected")
    add(book / RECAP_MD, RECAP_MD, "compressible")
    add(book / STYLE_MD, STYLE_MD, "protected")
    add(book / IDEAS_MD, IDEAS_MD, "compressible")
    if current:
        add(book / current, current, "compressible")

    protected_tokens = sum(item["tokens"] for item in items if item["protection"] == "protected")
    total = sum(item["tokens"] for item in items)
    constraints = hard_constraints(book)
    return {
        "book": book.name,
        "items": items,
        "constraints": constraints,
        "protected_tokens": protected_tokens,
        "total_tokens": total,
    }
