"""编辑器与智能体共同操作同一本书。"""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

CHAPTER = "月港/正文/第001章.md"
QUERY = {"book": "月港", "path": CHAPTER}


def test_poll_noop_and_conflicting_edit(desk, client, monkeypatch):
    created = client.put("/file", json={"path": CHAPTER, "content": "原稿"}).json()
    first = client.get("/file", params={"path": CHAPTER}).json()
    assert first["revision"] == created["revision"]
    assert first["stamp"] == created["stamp"]
    # 没改动时不读正文，也不回传正文。
    with monkeypatch.context() as patch:
        original = Path.open

        def check_open(path, *args, **kwargs):
            assert path.name != "第001章.md"
            return original(path, *args, **kwargs)

        patch.setattr(Path, "open", check_open)
        poll = client.get("/file", params={"path": CHAPTER, "if_stamp": first["stamp"]})
        assert poll.json() == {"unchanged": True, "stamp": first["stamp"]}

    same = desk.tool("write", path=CHAPTER, content=first["content"])
    assert not same["changed"] and not same["archived"]
    assert not (desk.book / "正文/.versions").exists()
    assert same["stamp"] == first["stamp"]

    second = desk.tool("write", path=CHAPTER, content="二稿", expected_revision=first["revision"])
    assert second["changed"] and second["archived"]
    assert first["revision"] != second["revision"]
    current = client.get("/file", params={"path": CHAPTER, "if_stamp": first["stamp"]}).json()
    assert current["content"] == "二稿"
    old = {"path": CHAPTER, "expected_revision": first["revision"], "content": "未保存的版本"}
    assert client.put("/file", json=old).status_code == 409
    assert "error" in desk.tool("write", **old)
    assert client.post("/delete", json=old).status_code == 409
    assert desk.tool("read", path=CHAPTER)["content"] == "二稿"
    # 断线重试相同内容视为成功，不多生成一个历史版本。
    old["content"] = "二稿"
    assert client.put("/file", json=old).json()["changed"] is False
    assert len(client.get("/versions", params=QUERY).json()["versions"]) == 1


def test_save_and_restore_with_same_second_and_special_names(desk, client, monkeypatch):
    path = "月港/正文/第[1]章.终.md"
    query = {"path": path, "book": "月港"}
    monkeypatch.setattr(desk.files.time, "strftime", lambda *a: "20260101-010101")
    for i in range(34):
        result = client.put("/file", json={"path": path, "content": f"版本 {i}\n"})
        assert result.status_code == 200
    versions = client.get("/versions", params=query).json()["versions"]
    assert len(versions) == 30
    archive = desk.book / "正文/.versions"
    assert (archive / versions[0]["name"]).read_text(encoding="utf-8") == "版本 32\n"
    assert (archive / versions[-1]["name"]).read_text(encoding="utf-8") == "版本 3\n"
    old = {**query, "name": versions[-1]["name"]}
    diff = client.get("/version-diff", params=old).json()
    assert diff["added"] == diff["removed"] == 1
    assert "-版本 3" in diff["diff"] and "+版本 33" in diff["diff"]
    assert client.post("/restore", json={**old, "expected_revision": "outdated"}).status_code == 409
    restored = client.post("/restore", json=old).json()
    assert restored["content"] == "版本 3\n" and restored["archived"]
    assert (desk.book / restored["archived"]).read_text(encoding="utf-8") == "版本 33\n"
    assert desk.tool("read", path=path)["revision"] == restored["revision"]


def test_similarly_named_files_do_not_share_history(desk, client):
    alt = CHAPTER.replace(".md", ".改.md")
    for path in (CHAPTER, alt):
        for text in ("一", "二"):
            assert desk.tool("write", path=path, content=text)["ok"]
    other = {**QUERY, "path": alt}
    version = client.get("/versions", params=other).json()["versions"][0]["name"]
    assert len(client.get("/versions", params=QUERY).json()["versions"]) == 1
    assert client.post("/restore", json={**QUERY, "name": version}).status_code == 404
    assert client.get("/version-diff", params={**QUERY, "name": version}).status_code == 404
    assert client.post("/delete", json={"path": CHAPTER}).status_code == 200
    assert client.get("/versions", params=other).json()["versions"][0]["name"] == version


def test_failed_disk_replace_preserves_original(desk, monkeypatch):
    assert desk.tool("write", path=CHAPTER, content="初稿")["ok"]
    original = os.replace

    def error_on_target(src, dest):
        if dest == desk.base / CHAPTER:
            raise OSError("测试写入失败")
        original(src, dest)

    monkeypatch.setattr(os, "replace", error_on_target)
    assert "error" in desk.tool("write", path=CHAPTER, content="新稿")
    assert desk.tool("read", path=CHAPTER)["content"] == "初稿"
    assert not list(desk.base.rglob("*.tmp"))
    assert not desk.files.versions(desk.base / CHAPTER)


def test_search_replace_preserves_history_scope_and_encoding(desk):
    p = desk.base / CHAPTER
    p.parent.mkdir(parents=True)
    raw = b"\xef\xbb\xbf" + "灯塔\r\n灯塔\r\n".encode()
    p.write_bytes(raw)
    desk.tool("write", path="别书/正文/第001章.md", content="灯塔")
    desk.tool("track", book="月港", kind="fact", chapter=1, text="灯塔")
    (desk.book / "AGENTS.md").write_text("灯塔", encoding="utf-8")
    version = p.parent / ".versions/第001章.20010101-010101.md"
    version.parent.mkdir()
    version.write_bytes(raw)
    bad = p.parent / "旧稿.txt"
    bad.write_bytes(b"\xff\xff")
    options = {"book": "月港", "pattern": "灯(塔)"}
    found = desk.tool("search", max_hits=2, **options)
    assert [m["line"] for m in found["matches"]] == [1, 2]
    assert not found["truncated"] and desk.tool("search", max_hits=1, **options)["truncated"]
    preview = desk.tool("replace", glob="正文/*.md", replacement=r"白\1", **options)
    assert preview["dry_run"] and preview["files_changed"] == 1 and preview["hits"] == 2
    assert p.read_bytes() == raw
    result = desk.tool("replace", dry_run=False, replacement=r"白\1", **options)
    assert result["files_changed"] == 1 and result["files"][0]["path"] == CHAPTER
    assert result["skipped"][0]["path"] == "月港/正文/旧稿.txt"
    assert bad.read_bytes() == b"\xff\xff"
    assert (desk.book / result["files"][0]["archived"]).read_bytes() == raw
    assert p.read_bytes() == b"\xef\xbb\xbf" + "白塔\r\n白塔\r\n".encode()
    assert version.read_bytes() == raw
    assert "灯塔" in (desk.book / "追踪/连续性.md").read_text(encoding="utf-8")
    assert "灯塔" in (desk.book / "追踪/连续性.json").read_text(encoding="utf-8")
    assert (desk.book / "AGENTS.md").read_text(encoding="utf-8") == "灯塔"
    assert desk.tool("read", path="别书/正文/第001章.md")["content"] == "灯塔"
    assert "error" in desk.tool("replace", pattern="(", replacement="x")
    assert "error" in desk.tool("replace", book="不存在", pattern="灯塔", replacement="x")


def test_stats_only_counts_visible_manuscripts_and_invalidates_cache(desk, client):
    desk.tool("write", path=CHAPTER, content="这是旧稿")
    desk.tool("write", path=CHAPTER, content="初版")
    desk.tool("summary", book="月港", chapter=1, text="灯塔")
    assert client.get("/stats").json() == {"files": 1, "chars": 2}
    assert client.get("/stats").json() == {"files": 1, "chars": 2}
    assert desk.files._cached_count.cache_info().hits > 0
    desk.tool("write", path=CHAPTER, content="再修一稿")
    assert client.get("/stats").json() == {"files": 1, "chars": 4}
    tree = client.get("/tree").json()
    raw = json.dumps(tree["entries"], ensure_ascii=False)
    assert "AGENTS.md" not in raw and ".versions" not in raw and ".ink.lock" not in raw
    assert "连续性.md" in raw and "连续性.json" not in raw
    assert "第001章.md" in raw


def test_duplicate_book_and_file_are_not_overwritten(desk, client):
    body = {"book": "月港"}
    result = client.post("/book", json=body)
    assert result.status_code == 200 and result.json()["path"] == "月港/大纲/总纲.md"
    original = {"path": result.json()["path"], "content": "故事开端"}
    assert client.put("/file", json=original).status_code == 200
    assert client.post("/book", json=body).status_code == 409
    assert client.put("/file", json={**original, "expected_revision": "", "content": "重置"}).status_code == 409
    assert client.put("/file", json={"path": original["path"]}).status_code == 400
    assert desk.tool("read", path=original["path"])["content"] == original["content"]
    assert client.post("/delete", json={"path": "月港/大纲"}).status_code == 400
    assert client.post("/book", json={"book": "一/二"}).status_code == 400
    assert client.post("/book", json={"book": "@reference"}).status_code == 400


@pytest.mark.parametrize("path", ["追踪/连续性.md", "追踪/连续性.json", "追踪/文风.md", "正文/.versions/第1章.md"])
def test_managed_files_are_readonly(desk, client, path):
    full = "月港/" + path
    body = {"path": full, "content": "示例"}
    assert client.put("/file", json=body).status_code == 400
    assert "error" in desk.tool("write", **body)
    assert client.post("/delete", json=body).status_code == 400


def test_two_writers_cannot_replace_the_same_revision(desk):
    first = desk.tool("write", path=CHAPTER, content="原文")

    def edit(i):
        return desk.tool("write", path=CHAPTER, content=f"新稿{i}", expected_revision=first["revision"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(edit, [1, 2]))
    assert sum(bool(r.get("ok")) for r in results) == 1
    assert "已改变" in next(r["error"] for r in results if "error" in r)
    assert len(desk.files.versions(desk.base / CHAPTER)) == 1


def test_replace_invalid_backref_leaves_all_files_untouched(desk):
    desk.tool("write", path="月港/正文/第001章.md", content="灯塔")
    desk.tool("write", path="月港/正文/第002章.md", content="灯塔")
    out = desk.tool("replace", book="月港", pattern="灯塔", replacement=r"\9", dry_run=False)
    assert "error" in out and "bad replacement" in out["error"]
    assert desk.tool("read", path="月港/正文/第001章.md")["content"] == "灯塔"
    assert desk.tool("read", path="月港/正文/第002章.md")["content"] == "灯塔"


def test_cross_book_path_rejected_instead_of_nested(desk):
    desk.tool("write", path="月港/正文/第001章.md", content="月")
    desk.tool("write", path="雪城/正文/第001章.md", content="雪")
    out = desk.tool("write", book="月港", path="雪城/正文/第001章.md", content="混")
    assert "error" in out and "雪城" in out["error"]
    assert not (desk.book / "雪城").exists()
    assert desk.tool("read", path="雪城/正文/第001章.md")["content"] == "雪"


def test_han_count_covers_cjk_unified_tail(desk):
    assert desk.files.han_count("测试\u9fff") == 3


def test_windows_extended_path_prefix_is_normalized(desk, monkeypatch):
    target = desk.book / "正文/第001章.md"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("雾", encoding="utf-8")
    real_resolve = Path.resolve

    def flaky_resolve(self, strict=False):
        resolved = real_resolve(self, strict=strict)
        if self == target:
            return Path("\\\\?\\" + str(resolved))
        return resolved

    if os.name == "nt":
        monkeypatch.setattr(Path, "resolve", flaky_resolve)
        assert desk.api._rel(desk.book, target) == "正文/第001章.md"
        assert desk.files.safe(desk.book, "正文/第001章.md") == real_resolve(target)
    else:
        assert desk.files.canonical(target) == real_resolve(target)
        assert desk.api._rel(desk.book, target) == "正文/第001章.md"
