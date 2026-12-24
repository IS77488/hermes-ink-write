"""Ink 的文件读写约定。工具和桌面 API 共用，只有标准库依赖。"""

from __future__ import annotations

import errno
import hashlib
import os
import re
import stat
import tempfile
import time
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from typing import Iterator

ARCHIVE_DIR = ".versions"
TEXT_SUFFIXES = {".md", ".txt", ".json", ".yaml", ".yml", ".toml", ".csv"}
INTERNAL_FILES = {
    "AGENTS.md",
    "追踪/连续性.json", "追踪/章节摘要.json", "追踪/审校.json", "追踪/节奏.json",
    "追踪/灵感.json", "追踪/文风.json", "追踪/卷摘要.json",
}
PROJECTIONS = {
    "追踪/连续性.md", "追踪/前情提要.md", "追踪/审校.md",
    "追踪/节奏.md", "追踪/灵感.md", "追踪/文风.md",
}
_HAN = re.compile(r"[\u4e00-\u9fff]")
_VERSION_SUFFIX = re.compile(r"(\d{8}-\d{6})(?:-(\d+))?")
_UTF8_BOM = b"\xef\xbb\xbf"


class SizeLimitError(ValueError):
    """文本实际写盘大小超过编辑器限制。"""


class ConflictError(ValueError):
    """磁盘上的内容已经变了。保留双方内容，交给调用端处理。"""


def han_count(text: str) -> int:
    return len(_HAN.findall(text))


def book_name(value: str) -> str:
    name = str(value or "").strip()
    if not name or name.startswith(".") or "/" in name or "\\" in name or Path(name).drive:
        raise ValueError("书名必须是单个目录名，不能以点开头或包含路径分隔符")
    return name


def canonical(path: Path) -> Path:
    """规范化路径；Windows 并发解析偶发保留 \\\\?\\ 前缀时统一剥离，避免 relative_to 失配。"""
    resolved = path.resolve()
    if os.name == "nt":
        text = str(resolved)
        if text.startswith("\\\\?\\UNC\\"):
            return Path("\\\\" + text[8:])
        if text.startswith("\\\\?\\"):
            return Path(text[4:])
    return resolved


def safe(base: Path, rel: str) -> Path:
    rel = str(rel or "").strip().replace("\\", "/").lstrip("/")
    if not rel:
        raise ValueError("path is required")
    root = canonical(base)
    target = canonical(root / rel)
    if root not in target.parents:
        raise ValueError("path escapes the workspace or names the workspace itself")
    return target


def is_managed(rel: str) -> bool:
    tail = "/".join(rel.replace("\\", "/").split("/")[-2:])
    return tail in PROJECTIONS or (tail.startswith("追踪/") and tail in INTERNAL_FILES)


def is_prose(rel: str) -> bool:
    parts = rel.replace("\\", "/").split("/")
    return len(parts) > 1 and (parts[0] == "正文" or parts[1] == "正文") and ARCHIVE_DIR not in parts


def visible_entries(folder: Path, *, prefix: str = "") -> Iterator[tuple[Path, os.stat_result]]:
    """一次遍历取得文件类型、大小和时间。跳过隐藏目录和链接，不进入历史版本。"""
    try:
        with os.scandir(folder) as entries:
            for entry in entries:
                if not entry.name.startswith(prefix) or entry.name.startswith(".") or entry.name == "AGENTS.md":
                    continue
                if folder.name == "追踪" and f"追踪/{entry.name}" in INTERNAL_FILES:
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue  # 列表刷新途中被移走的文件
                if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                    continue
                if stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode):
                    yield folder / entry.name, info
    except OSError:
        return


def iter_text_files(folder: Path) -> Iterator[tuple[Path, os.stat_result]]:
    for path, info in visible_entries(folder):
        if stat.S_ISDIR(info.st_mode):
            yield from iter_text_files(path)
        elif path.suffix.lower() in TEXT_SUFFIXES:
            yield path, info


def tree(base: Path, *, include_size: bool = False, depth: int = 6) -> list[dict]:
    def walk(folder: Path, prefix: str, remaining: int) -> list[dict]:
        rows = []
        for path, info in visible_entries(folder):
            rel = prefix + path.name
            if stat.S_ISDIR(info.st_mode):
                children = walk(path, rel + "/", remaining - 1) if remaining else []
                rows.append({"name": path.name, "path": rel, "dir": True, "children": children})
            elif path.suffix.lower() in TEXT_SUFFIXES:
                row = {"name": path.name, "path": rel, "dir": False}
                if include_size:
                    row["size"] = info.st_size
                rows.append(row)
        rows.sort(key=lambda row: (not row["dir"], row["name"].casefold()))
        return rows

    return walk(base, "", depth)


def stamp(info: os.stat_result) -> str:
    """轮询专用。保存时另外比对内容摘要，不依赖文件系统时间精度。"""
    return f"{info.st_mtime_ns:x}-{info.st_size:x}-{info.st_ino:x}"


@lru_cache(maxsize=8192)
def _cached_count(path: Path, file_stamp: str) -> int:
    return han_count(path.read_text(encoding="utf-8", errors="replace"))


def count_file(path: Path, info: os.stat_result) -> int:
    return _cached_count(path, stamp(info))


def revision(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def decode(data: bytes) -> str:
    return data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


def encode(text: str, previous: bytes = b"") -> bytes:
    """桌面编辑器使用 LF。保留已有文件的 BOM 和换行风格。"""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if b"\r\n" in previous:
        text = text.replace("\n", "\r\n")
    prefix = _UTF8_BOM if previous.startswith(_UTF8_BOM) and not text.startswith("\ufeff") else b""
    return prefix + text.encode("utf-8")


@contextmanager
def writing(folder: Path):
    """同目录写入串行化。跨进程、随句柄释放，避免插件与网关同时读改写导致丢稿。

    锁文件保留在原处，删除再重建会让排队中的进程锁住不同的文件。
    不要在锁内发起模型请求。
    """
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / ".ink.lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            # LK_LOCK 竞争时整秒重试，短暂的同时保存也会卡顿。仅在竞争时退避，保留超时。
            deadline = time.monotonic() + 10
            delay = 0.005
            while True:
                try:
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as exc:
                    if exc.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
                        raise
                    if time.monotonic() >= deadline:
                        raise TimeoutError("写入繁忙，请稍后重试") from exc
                    time.sleep(delay)
                    delay = min(delay * 2, 0.1)
        else:
            import fcntl
            deadline = time.monotonic() + 10
            delay = 0.005
            while True:
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError as exc:
                    if exc.errno not in (errno.EACCES, errno.EAGAIN):
                        raise
                    if time.monotonic() >= deadline:
                        raise TimeoutError("写入繁忙，请稍后重试") from exc
                    time.sleep(delay)
                    delay = min(delay * 2, 0.1)
        try:
            yield
        finally:
            if os.name == "nt":
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def atomic_write(path: Path, data: bytes) -> None:
    """先写同目录唯一临时文件，再原子替换。失败则原文件不动。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".ink-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        if os.name != "nt" and path.exists():
            os.chmod(name, stat.S_IMODE(path.stat().st_mode))
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def write_if_changed(path: Path, text: str) -> bool:
    try:
        previous = path.read_bytes()
    except FileNotFoundError:
        previous = None
    data = encode(text, previous or b"")
    if data == previous:
        return False
    atomic_write(path, data)
    return True


AGENTS_MARKER = "<!-- ink:agents v2 -->"


def ensure_agents(base: Path, target: Path) -> None:
    """只在写入当前书时补充约定。打开目录不写文件，说明不可写也不影响已经保存的稿件。"""
    try:
        rel = canonical(target).relative_to(canonical(base))
        if len(rel.parts) < 2 or rel.parts[0].startswith((".", "_")):
            return
        book = base / rel.parts[0]
        agents = book / "AGENTS.md"
        if agents == target or agents.is_symlink():
            return
        with writing(book):
            try:
                old = agents.read_bytes()
            except FileNotFoundError:
                old = b""
            if AGENTS_MARKER.encode() in old:
                return
            template = Path(__file__).with_name("assets") / "AGENTS.template.md"
            text = template.read_text(encoding="utf-8")
            if old:
                # 只追加与状态及保存有关的约定，原有自定义指令与换行逐字节保留。
                tail = text.partition("## 动笔前")[2].partition("## 设定文件")[0]
                text = f"\n\n{AGENTS_MARKER}\n## 动笔前{tail.rstrip()}\n"
            atomic_write(agents, old + encode(text, old))
    except (OSError, ValueError):
        return


def versions(path: Path) -> list[Path]:
    """精确匹配文件名，避免第1章与第1章.修订、方括号文件名共享版本。"""
    folder = path.parent / ARCHIVE_DIR
    if not folder.is_dir():
        return []
    prefix = path.stem + "."
    suffix = path.suffix or ".md"
    found = []
    for item, info in visible_entries(folder, prefix=prefix):
        if not stat.S_ISREG(info.st_mode) or item.suffix != suffix:
            continue
        match = _VERSION_SUFFIX.fullmatch(item.stem[len(prefix):])
        if match:
            found.append((info.st_mtime_ns, match[1], int(match[2] or 0), item))
    return [row[-1] for row in sorted(found, reverse=True)]


def _create_archive(path: Path, previous: bytes) -> tuple[Path, list[Path]]:
    """调用方已持有写锁。保留原始字节，包括行尾和 BOM。"""
    folder = path.parent / ARCHIVE_DIR
    folder.mkdir(parents=True, exist_ok=True)
    when = time.strftime("%Y%m%d-%H%M%S")
    suffix = path.suffix or ".md"
    previous_versions = versions(path)
    # 同一秒内连续保存时，不能复用已被清理的序号（旧面板可能仍引用那个文件名）。
    prefix = path.stem + "." + when
    same_second = [item.stem[len(prefix):].lstrip("-") for item in previous_versions
                   if item.stem.startswith(prefix)]
    next_suffix = "-" + str(max(int(i or 0) for i in same_second) + 1) if same_second else ""
    target = folder / f"{prefix}{next_suffix}{suffix}"
    if target.exists():
        raise ConflictError("历史版本文件名冲突，请稍后重试")
    atomic_write(target, previous)
    return target, previous_versions


def _prune_versions(previous_versions: list[Path], keep: int) -> None:
    for stale in previous_versions[max(0, keep):]:
        try:
            stale.unlink()
        except OSError:
            pass


def _archive_name(path: Path, target: Path) -> str:
    root = next((p.parent for p in path.parents if p.name == "正文"), path.parent.parent)
    return str(target.relative_to(root))


def archive_version(path: Path, keep: int = 30, *, previous: bytes | None = None) -> str:
    """兼容旧调用。保存新稿使用 save_text，确认写入成功后才轮换历史。"""
    with writing(path.parent):
        if previous is None:
            if not path.is_file():
                return ""
            previous = path.read_bytes()
        if not previous:
            return ""
        target, old = _create_archive(path, previous)
        _prune_versions(old, keep - 1)
        return _archive_name(path, target)


def save_text(path: Path, text: str, *, archive: bool, expected: str | None = None,
              max_bytes: int | None = None) -> dict:
    """expected 缺省兼容旧客户端，空串表示只允许新建，否则需匹配读到的 revision。"""
    if expected is not None and not isinstance(expected, str):
        raise ValueError("expected_revision 必须是读取返回的字符串，或用于新建的空字符串")
    with writing(path.parent):
        try:
            previous = path.read_bytes()
        except FileNotFoundError:
            previous = None
        if expected == "" and previous is not None:
            raise ConflictError("同名文件已存在，请换一个名字")
        data = encode(text, previous or b"")
        same = previous is not None and decode(previous) == decode(data)
        if max_bytes is not None and len(previous if same else data) > max_bytes:
            raise SizeLimitError("文件大于 2 MiB，请先拆分再保存")
        if not same and expected not in (None, "") and (previous is None or revision(previous) != expected):
            raise ConflictError("磁盘版本已改变，草稿仍保留，请先核对两个版本")
        archived = ""
        if not same:
            if archive and previous:
                target, old = _create_archive(path, previous)
                archived = _archive_name(path, target)
                try:
                    atomic_write(path, data)
                except OSError:
                    _prune_versions([target], 0)
                    raise
                _prune_versions(old, 29)
            else:
                atomic_write(path, data)
        info = path.stat()
        return {"changed": not same, "archived": archived, "size": info.st_size,
                "mtime": info.st_mtime, "stamp": stamp(info),
                "revision": revision(previous if same else data)}
