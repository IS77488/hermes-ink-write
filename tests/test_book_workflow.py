"""测试从新书到续写的流程，兼容有自定义约定和分卷的目录。"""

from concurrent.futures import ThreadPoolExecutor

import pytest


def test_browse_does_not_modify_books_and_first_edit_is_idempotent(desk, client):
    legacy = desk.book / "AGENTS.md"
    desk.book.mkdir(parents=True)
    before = "作者的约定\r\n保持第一人称。\r\n".encode()
    legacy.write_bytes(before)
    empty = desk.base / "新书"
    empty.mkdir()
    assert client.get("/tree").status_code == 200
    assert desk.tool("list")["entries"]
    assert legacy.read_bytes() == before and not list(empty.iterdir())
    desk.tool("write", book="月港", path="大纲/总纲.md", content="主线")
    first = legacy.read_bytes()
    assert first.startswith(before)
    assert first.decode().count(desk.files.AGENTS_MARKER) == 1
    assert b"expected_revision" in first
    assert client.put("/file", json={"path": "月港/正文/第001章.md", "content": "第一稿"}).is_success
    assert legacy.read_bytes() == first
    assert not list(empty.iterdir())


def test_create_next_chapter_and_scope_list(desk, client):
    assert client.post("/chapter", json={"book": "月港"}).status_code == 404
    assert client.post("/book", json={"book": "月港"}).json()["ok"]
    assert client.post("/chapter", json={"book": "月港", "title": "·" * 121}).status_code == 400
    new = client.post("/chapter", json={"book": "月港", "title": "潮汐 / 返航\n后记"}).json()
    assert new["chapter"] == 1 and new["path"] == "月港/正文/第001章.md"
    assert desk.tool("read", book="月港", path=new["path"])["content"] == "# 第001章 潮汐 / 返航 后记\n\n"
    desk.tool("write", path="月港/正文/第2卷/第009章 旧港.md", content="海")
    desk.tool("write", path="雪城/正文/第100章.md", content="雪")
    assert client.post("/chapter", json={"book": "月港"}).json()["chapter"] == 10
    entries = desk.tool("list", book="月港")["entries"]
    assert {entry["path"] for entry in entries} == {"大纲", "正文"}
    assert desk.tool("read", book="月港", path="正文/第010章.md")["content"] == "# 第010章\n\n"


def test_concurrent_chapter_creation(desk):
    desk.book.mkdir(parents=True)

    def create(_):
        try:
            return desk.api.create_chapter({"book": "月港"})["path"]
        except desk.api.HTTPException as exc:
            assert exc.status_code == 409
            return ""

    with ThreadPoolExecutor(max_workers=2) as pool:
        paths = [path for path in pool.map(create, [1, 2]) if path]
    assert len(set(paths)) == len(paths) > 0
    assert len(list((desk.book / "正文").glob("*.md"))) == len(paths)
    assert not (desk.book / "正文/.versions").exists()


def test_replace_requires_scope_and_excludes_backups_and_references(desk):
    for path in ("草稿/初稿.md", "参考/星河/序.md", "正文/第001章.md", "大纲/总纲.md"):
        assert desk.tool("write", book="月港", path=path, content="月港")["ok"]
    assert desk.tool("write", path="雪城/正文/第001章.md", content="月港")["ok"]
    opts = {"pattern": "月港", "replacement": "渔港", "dry_run": False}
    assert "error" in desk.tool("replace", **opts)
    assert "error" in desk.tool("replace", glob="*/正文/*.md", **opts)
    assert desk.tool("replace", glob="月港/正文/*.md", **opts)["files_changed"] == 1
    assert desk.tool("replace", book="月港", glob="*.md", **opts)["files_changed"] == 1
    assert desk.tool("search", book="月港", pattern="月港")["hits"] == 2
    assert desk.tool("replace", book="月港", glob="参考/*.md", **opts)["files_changed"] == 1
    assert desk.tool("read", book="月港", path="草稿/初稿.md")["content"] == "月港"
    assert desk.tool("read", path="雪城/正文/第001章.md")["content"] == "月港"


def test_actual_utf8_size_includes_crlf_and_bom(desk, client, monkeypatch):
    path = "月港/正文/第001章.md"
    target = desk.base / path
    target.parent.mkdir(parents=True)
    original = b"\xef\xbb\xbf1\r\n"
    target.write_bytes(original)
    monkeypatch.setattr(desk.api, "MAX_FILE_BYTES", 8)
    save = client.put("/file", json={"path": path, "content": "1234\n"})
    assert save.status_code == 413
    assert target.read_bytes() == original
    assert not (target.parent / ".versions").exists()


@pytest.mark.parametrize("revision", [False, 0, []])
def test_expected_revision_rejects_nonstrings(desk, client, revision):
    path = "月港/正文/第001章.md"
    desk.tool("write", path=path, content="原稿")
    args = {"path": path, "content": "新稿", "expected_revision": revision}
    assert "error" in desk.tool("write", **args)
    assert client.put("/file", json=args).status_code == 400
    assert desk.tool("read", path=path)["content"] == "原稿"


def test_reviews_and_pacing_stay_with_each_volume(desk, client, monkeypatch):
    def result(system, prompt, *_):
        if system == desk.api.REVIEW_SYSTEM:
            return {"observations": [], "overall": "海风" if "第一卷" in prompt else "细雨"}
        return {"tension": 4, "emotion": 5, "info_density": 7, "cliffhanger": True}

    monkeypatch.setattr(desk.api, "_llm_json", result)
    for volume in ("第一卷", "第二卷", "第一卷"):
        path = f"月港/正文/{volume}/第001章 归来.md"
        desk.tool("write", path=path, content=volume)
        for url in ("/review", "/pacing"):
            assert client.post(url, json={"path": path, "book": "月港", "chapter": 1}).status_code == 200
    saved = client.get("/review", params={"book": "月港"}).json()
    for key in ("review", "pacing"):
        records = saved[key]["chapters"]
        assert len(records) == 2 and len({r["path"] for r in records}) == 2
    assert {r["overall"] for r in saved["review"]["chapters"]} == {"海风", "细雨"}
    text = (desk.book / "追踪/审校.md").read_text(encoding="utf-8")
    assert "第一卷" in text and "第二卷" in text and "归来" in text
