"""连续性账本 + 章节摘要 + 上下文投影（写作台的状态层）。

设计取自两个开源项目的共同结论：**一章写完必须结算状态，否则长篇必崩**。
- 权威是 JSON（机器读写、可校验）：``追踪/连续性.json``、``追踪/章节摘要.json``
- 投影是 markdown（人读、agent 读）：``追踪/连续性.md``、``追踪/前情提要.md``
- agent 不手改 JSON，只通过 ``ink_state_workspace`` 的 ``track`` / ``summary`` 动作写

JSON 只做「追加 + 状态流转」，不做整体覆写；写盘用 tmp + os.replace。
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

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
ARCHIVE_DIR = ".versions"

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
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return factory()
    if not isinstance(data, dict):
        return factory()
    base = factory()
    for key, value in data.items():
        base[key] = value
    return base


def _write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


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
    match = re.search(r"\d+", str(value or ""))
    return int(match.group(0)) if match else 0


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
    allowed = {"foreshadow": FORESHADOW_STATUS, "possession": POSSESSION_STATUS, "promise": PROMISE_STATUS}[kind]
    if status not in allowed:
        raise ValueError(f"status must be one of {allowed}")
    for row in data.get(key, []):
        if str(row.get("id")) == item_id:
            row["status"] = status
            row["closed_chapter"] = chapter
            return row
    raise ValueError(f"no such {kind}: {item_id}")


def upsert_summary(data: dict[str, Any], chapter: int, title: str, text: str) -> dict[str, Any]:
    rows: list[dict[str, Any]] = data.setdefault("chapters", [])
    text = (text or "").strip()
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
        "> 动笔前读完；本章新增的伏笔/持有物/承诺/事实，写完用 `ink_state_workspace action=track` 记账。",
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
        *(r for r in data.get("foreshadows", []) if r.get("status") in ("resolved", "dropped")),
    ]
    if closed:
        lines.append("## 已收束（不用再管）")
        for row in closed:
            mark = "已回收" if row.get("status") == "resolved" else "已弃用"
            lines.append(f"- `{row.get('id')}` {mark}（第{_chapter_no(row.get('closed_chapter'))}章）· {row.get('text')}")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def _chapter_files(book: Path) -> list[Path]:
    """正文目录下的章节文件，按章号排序。"""
    root = book / "正文"
    if not root.is_dir():
        return []
    files = [p for p in root.glob("*.md") if p.is_file()]
    return sorted(files, key=lambda p: (_chapter_no(p.stem), p.name))


def render_recap_md(book: Path, data: dict[str, Any]) -> str:
    rows = sorted(data.get("chapters", []), key=lambda row: _chapter_no(row.get("chapter")))
    recent = rows[-RECAP_CHAPTERS:] if rows else []

    lines = ["# 前情提要", "", "> 自动生成。摘要给脉络，末尾原文给语气衔接。", ""]

    volume = latest_volume(_read_json(book / VOLUME_JSON, lambda: {"version": 1, "volumes": []}))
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

    files = _chapter_files(book)
    if files:
        last = files[-1]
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


def add_idea(book: Path, text: str, kind: str = "scene", priority: int = 3,
             placed_chapter: int = 0, note: str = "") -> dict[str, Any]:
    data = load_ideas(book)
    rows: list[dict[str, Any]] = data.setdefault("ideas", [])
    text = (text or "").strip()
    if not text:
        raise ValueError("idea text is empty")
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
    save_ideas(book, data)
    return entry


def set_idea_status(book: Path, idea_id: str, status: str, chapter: int = 0) -> dict[str, Any]:
    data = load_ideas(book)
    for row in data.get("ideas", []):
        if str(row.get("id")) == idea_id:
            row["status"] = status
            if status == "used":
                row["used_chapter"] = chapter or row.get("placed_chapter") or 0
            save_ideas(book, data)
            return row
    raise ValueError(f"no such idea: {idea_id}")


def ideas_for_chapter(data: dict[str, Any], chapter: int, limit: int = 8) -> list[dict[str, Any]]:
    """三级降级：本章指定 → 未安排的高优先 → 其余未用的。"""
    pending = [row for row in data.get("ideas", []) if row.get("status") == "pending"]
    planned = [row for row in pending if int(row.get("placed_chapter") or 0) == chapter]
    rest = [row for row in pending if int(row.get("placed_chapter") or 0) != chapter]
    rest.sort(key=lambda row: -int(row.get("priority") or 0))
    return (planned + rest)[:limit]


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


def pacing_problems(rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """四条纯规则：平淡谷 / 高潮过载 / 情绪单调 / 钩子缺失。"""
    problems: list[dict[str, str]] = []
    ordered = sorted(rows, key=lambda row: _chapter_no(row.get("chapter")))
    if len(ordered) < 3:
        return problems

    low = 0
    for row in ordered:
        low = low + 1 if int(row.get("tension") or 0) < 4 else 0
        if low == 3:
            problems.append({"kind": "平淡谷", "severity": "medium",
                             "text": f"第 {_chapter_no(row.get('chapter')) - 2}–{_chapter_no(row.get('chapter'))} 章张力连续低于 4"})
    high = 0
    for row in ordered:
        high = high + 1 if int(row.get("tension") or 0) >= 9 else 0
        if high == 2:
            problems.append({"kind": "高潮过载", "severity": "high",
                             "text": f"第 {_chapter_no(row.get('chapter')) - 1}–{_chapter_no(row.get('chapter'))} 章张力连续 ≥9，读者会疲劳"})
    same = 1
    for index in range(1, len(ordered)):
        same = same + 1 if ordered[index].get("mood") and ordered[index].get("mood") == ordered[index - 1].get("mood") else 1
        if same == 4:
            problems.append({"kind": "情绪单调", "severity": "low",
                             "text": f"连续 4 章情绪都是「{ordered[index].get('mood')}」"})
    flat = 0
    for row in ordered:
        flat = flat + 1 if row.get("cliffhanger") is False else 0
        if flat == 3:
            problems.append({"kind": "钩子缺失", "severity": "low",
                             "text": f"第 {_chapter_no(row.get('chapter')) - 2}–{_chapter_no(row.get('chapter'))} 章结尾都没有钩子"})
    return problems


def _bar(value: int, scale: int = 10) -> str:
    filled = max(0, min(scale, int(value)))
    return "█" * filled + "·" * (scale - filled)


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
            c=_chapter_no(row.get("chapter")), t=row.get("tension"), e=row.get("emotion"),
            i=row.get("info_density"), p=row.get("pace"), m=row.get("mood") or "",
            k="有" if row.get("cliffhanger") else "无"))
    lines.append("")
    lines.append("## 张力曲线")
    lines.append("```")
    for row in rows:
        lines.append(f"第{_chapter_no(row.get('chapter')):>3}章 {_bar(int(row.get('tension') or 0))} {row.get('tension')}")
    lines.append("```")

    problems = pacing_problems(rows)
    lines.append("")
    lines.append("## 问题")
    if problems:
        for row in problems:
            lines.append(f"- **{row['kind']}**（{row['severity']}）：{row['text']}")
    else:
        lines.append("- （规则没发现问题；少于 3 章时不做判定）")
    lines.append("")
    return "\n".join(lines)


REVIEW_KIND_LABEL = {
    "continuity": "连续性",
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
        if re.match(r"^第0*\d+章", raw_title):
            raw_title = ""
        title = f" {raw_title}" if raw_title else ""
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
            grouped.setdefault(str(item.get("kind") or "other"), []).append(item)
        for kind in ("continuity", "character", "style", "pacing", "other"):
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


def write_projections(book: Path) -> dict[str, Any]:
    """把两份 JSON 渲染成 markdown 投影，返回各自字数。"""
    continuity = load_continuity(book)
    summaries = load_summaries(book)
    cm = render_continuity_md(continuity)
    rm = render_recap_md(book, summaries)
    pm = render_pacing_md(_read_json(book / PACING_JSON, lambda: {"version": 1, "chapters": []}))
    rv = render_review_md(_read_json(book / REVIEW_JSON, lambda: {"version": 1, "chapters": []}))
    folder = book / "追踪"
    folder.mkdir(parents=True, exist_ok=True)
    (book / CONTINUITY_MD).write_text(cm, encoding="utf-8")
    (book / RECAP_MD).write_text(rm, encoding="utf-8")
    (book / PACING_MD).write_text(pm, encoding="utf-8")
    (book / REVIEW_MD).write_text(rv, encoding="utf-8")
    ideas_md = render_ideas_md(load_ideas(book))
    style_md = render_style_md(_read_json(book / STYLE_JSON, lambda: {"version": 1}))
    (book / IDEAS_MD).write_text(ideas_md, encoding="utf-8")
    (book / STYLE_MD).write_text(style_md, encoding="utf-8")
    return {"continuity_chars": len(cm), "recap_chars": len(rm),
            "pacing_chars": len(pm), "review_chars": len(rv),
            "ideas_chars": len(ideas_md), "style_chars": len(style_md)}


def hard_constraints(book: Path, limit_files: int = 8) -> list[dict[str, str]]:
    """从 设定/ 里抽「硬约束」行：以 ⚠ / 硬约束 / 不能 / 必须 开头的条目。

    这是 novel-ai-agent 的「约束与描述分离」：描述给人看，约束才是注入集。
    """
    root = book / "设定"
    if not root.is_dir():
        return []
    out: list[dict[str, str]] = []
    for path in sorted(root.glob("*.md"))[:limit_files]:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            stripped = line.strip().lstrip("-*0123456789.、) ").strip()
            if not stripped:
                continue
            if stripped.startswith(("⚠", "硬约束", "绝对不", "绝不能", "不能违反")):
                out.append({"file": path.name, "text": stripped})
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


def archive_version(path: Path, keep: int = 30) -> str:
    """覆盖前把旧内容归档到同级 .versions/，返回归档相对路径（没有旧内容则空串）。"""
    if not path.is_file():
        return ""
    try:
        old = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    if not old.strip():
        return ""
    folder = path.parent / ARCHIVE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    target = folder / f"{path.stem}.{stamp}.md"
    index = 1
    while target.exists():
        target = folder / f"{path.stem}.{stamp}-{index}.md"
        index += 1
    target.write_text(old, encoding="utf-8")

    versions = sorted(folder.glob(f"{path.stem}.*.md"))
    for stale in versions[:-keep]:
        try:
            stale.unlink()
        except OSError:
            pass
    return str(target.relative_to(path.parent.parent))
