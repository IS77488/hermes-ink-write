"""可选 Whiteboard 适配层。读板子快照，进度只写入 inbox。"""

from __future__ import annotations

import json
import os
import time
import uuid
from datetime import datetime
from pathlib import Path


def hermes_home() -> Path:
    if os.environ.get("HERMES_HOME"):
        return Path(os.environ["HERMES_HOME"]).expanduser()
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "hermes"
    return Path.home() / ".hermes"


def directory(home: Path) -> Path | None:
    profile = (os.environ.get("HERMES_PROFILE") or "").strip()
    if profile and profile != "default" and home.parts[-2:] != ("profiles", profile):
        home = home / "profiles" / profile
    folder = home / "plugin-data" / "whiteboard" / "boards"
    return folder if folder.is_dir() else None


def _updated(raw, fallback: float) -> float:
    if not raw:
        return fallback
    try:
        number = float(raw)
        return number / 1000 if number > 1e12 else number
    except (ValueError, TypeError, OverflowError):
        try:
            return datetime.fromisoformat(str(raw).replace("Z", "+00:00")).timestamp()
        except (ValueError, OSError, OverflowError):
            return fallback


def boards(folder: Path | None, book: str, limit: int = 20) -> list[dict]:
    key = book.strip().casefold()
    if not folder or not key:
        return []
    found = {}
    try:
        snapshots = list(folder.glob("*.json"))
    except OSError:
        return []
    for path in snapshots:
        try:
            raw = json.loads(path.read_text(encoding="utf-8-sig"))
            if not isinstance(raw, dict) or not raw.get("id"):
                continue
            name = str(raw.get("name") or "")
            if key not in name.casefold():
                continue
            updated = _updated(raw.get("updatedAt"), path.stat().st_mtime)
        except (OSError, ValueError):
            continue
        board_id = str(raw["id"])
        if board_id in found and found[board_id]["updated"] >= updated:
            continue
        notes = raw.get("notes")
        sections = raw.get("sections")
        if not isinstance(sections, list):
            continue
        titles = [str(s["title"]) for s in sections if isinstance(s, dict) and s.get("title")]
        by_section = {title: [] for title in titles}
        total = 0
        for note in notes if isinstance(notes, list) else []:
            if not isinstance(note, dict):
                continue
            total += 1
            bucket = by_section.get(str(note.get("section") or ""))
            if bucket is not None and len(bucket) < 8 and note.get("text"):
                bucket.append(str(note["text"]))
        found[board_id] = {
            "id": board_id, "name": name, "layout": raw.get("layout"), "match": True,
            "sections": len(titles), "notes": total, "updated": updated,
            "sections_detail": [{"title": title, "notes": by_section[title]} for title in titles],
        }
    return sorted(found.values(), key=lambda row: (-row["updated"], row["id"]))[:limit]


def context(items: list[dict], limit: int = 1400) -> str:
    chunks = []
    for board in items:
        lines = [f"【{board['name']}】"]
        for section in board["sections_detail"]:
            if section["notes"]:
                lines.append(f"- {section['title']}：" + "；".join(section["notes"]))
        if len(lines) > 1:
            chunks.append("\n".join(lines))
    return "\n\n".join(chunks)[:limit]


def note(folder: Path | None, book: str, text: str, section: str = "") -> bool:
    items = boards(folder, book, limit=1)
    if not items or not folder:
        return False
    board = items[0]
    titles = [s["title"] for s in board["sections_detail"]]
    where = section if section and section in titles else (titles[-1] if titles else "")
    body = " ".join(text.split())[:280]
    if not where or not body:
        return False
    inbox = folder.parent / "inbox"
    entry = {"id": f"w{uuid.uuid4().hex[:12]}", "kind": "edit", "at": time.time(),
             "board": board["id"], "notes": [{"section": where, "text": body}],
             "items": [], "links": [], "move": [], "remove": [], "name": None}
    tmp = inbox / f"{entry['id']}.tmp"
    try:
        inbox.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(entry, ensure_ascii=False), encoding="utf-8")
        tmp.replace(tmp.with_suffix(".json"))
        return True
    except OSError:
        return False
