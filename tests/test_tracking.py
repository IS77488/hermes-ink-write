"""跨入口的写作状态、章节分析与白板联动。所有模型返回都来自测试数据。"""

import json
from concurrent.futures import ThreadPoolExecutor

import pytest

PATH = "月港/正文/第001章.md"
BOOK = {"book": "月港"}


def test_track_summary_idea_and_projection_refresh(desk, client, monkeypatch):
    desk.tool("write", path=PATH, content="# 灯塔\n门开了。")
    fact = {**BOOK, "chapter": 1, "kind": "fact", "text": "岛上没有桥。"}
    assert client.post("/track", json=fact).json()["entry"]["id"] == "A1"
    hook = client.post("/track", json={**fact, "kind": "foreshadow", "text": "岸边的脚印。"}).json()
    assert hook["entry"]["id"] == "F1"
    end = {**BOOK, "chapter": 3, "kind": "foreshadow", "id": "F1", "status": "resolved"}
    assert desk.tool("track", **end)["entry"]["closed_chapter"] == 3
    assert desk.tool("track", **end)["ok"]  # 重试幂等
    assert client.post("/track", json={**end, "status": "dropped"}).status_code == 400
    assert client.post("/track", json={**fact, "id": "A1"}).status_code == 400
    assert client.post("/summary", json={**fact, "title": "初见"}).json()["entry"]["title"] == "初见"
    assert "error" in desk.tool("summary", **BOOK, chapter=1, text="   ")
    idea = desk.tool("idea", **BOOK, kind="twist", text="灯塔移动了", priority=4, note="预留")
    assert idea["idea"]["note"] == "预留"
    assert "error" in desk.tool("idea", **BOOK, id="I1", status="unknown")
    assert client.post("/idea", json={**BOOK, "action": "use", "id": "I1", "chapter": 2}).status_code == 200
    assert client.get("/ideas", params=BOOK).json()["ideas"][0]["used_chapter"] == 2
    writes = []
    real_write = desk.files.atomic_write

    def log(path, data):
        writes.append(path.name)
        real_write(path, data)

    monkeypatch.setattr(desk.files, "atomic_write", log)
    payload = client.get("/state", params=BOOK).json()
    assert "已回收" in payload["continuity_md"] and "ink_workspace" in payload["continuity_md"]
    assert "初见" in payload["recap_md"] and "门开了" in payload["recap_md"]
    assert payload["continuity_chars"] == len(payload["continuity_md"])
    assert len(list((desk.book / "追踪").glob("*.md"))) == 6
    assert not writes
    again = client.post("/track", json={**fact, "text": "涨潮时封港。"})
    assert again.status_code == 200
    assert writes == ["连续性.json", "连续性.md"]
    projection = client.get("/file", params={"path": "月港/追踪/连续性.md"}).json()
    assert projection["readonly"] and "涨潮" in projection["content"]


@pytest.mark.parametrize("broken", ["{", "[]", '{"facts": [42]}', '{"facts":false}'])
def test_corrupt_ledger_is_never_reset(desk, client, broken):
    folder = desk.book / "追踪"
    folder.mkdir(parents=True)
    path = folder / "连续性.json"
    path.write_text(broken, encoding="utf-8")
    args = {**BOOK, "chapter": 1, "kind": "fact", "text": "新的事实"}
    assert "error" in desk.tool("track", **args)
    assert client.post("/track", json=args).status_code == 400
    assert client.get("/state", params=BOOK).status_code == 400
    assert path.read_text(encoding="utf-8") == broken
    assert not list(folder.glob("*.md"))


def test_concurrent_agent_and_desktop_keep_all_facts(desk):
    desk.book.mkdir(parents=True)

    def save(index):
        args = {**BOOK, "kind": "fact", "text": f"线索{index}", "chapter": index}
        data = desk.api.track(args) if index % 2 else desk.tool("track", **args)
        return data["entry"]["id"]

    with ThreadPoolExecutor(max_workers=3) as pool:
        ids = list(pool.map(save, range(1, 13)))
    assert len(set(ids)) == 12
    assert len(desk.state.load_continuity(desk.book)["facts"]) == 12
    assert (desk.book / "追踪/连续性.md").read_text(encoding="utf-8").count("线索") == 12


def test_idea_recommendations_prioritize_unassigned(desk):
    rows = [{"id": i, "placed_chapter": chapter, "status": "pending", "priority": priority}
            for i, (chapter, priority) in enumerate([(7, 5), (0, 1), (4, 2), (4, 5), (0, 4)])]
    assert [r["id"] for r in desk.state.ideas_for_chapter({"ideas": rows}, 4)] == [3, 2, 4, 1, 0]


def test_pacing_requires_adjacent_chapters_and_honors_thresholds(desk):
    rows = [{"chapter": i, "tension": 9} for i in (2, 3)]
    assert [p["kind"] for p in desk.state.pacing_problems(rows)] == ["高潮过载"]
    rows = [{"chapter": i, "tension": 2, "mood": "忧郁", "cliffhanger": False} for i in (1, 2, 6, 7)]
    assert desk.state.pacing_problems(rows) == []
    for i, row in enumerate(rows, 1):
        row["chapter"] = i
    assert {p["kind"] for p in desk.state.pacing_problems(rows)} == {"平淡谷", "情绪单调", "钩子缺失"}


def test_analysis_roundtrip_and_malformed_reply(desk, client, monkeypatch):
    saved = desk.tool("write", path=PATH, content="潮水走向山顶。")
    request = {**BOOK, "chapter": 1, "path": PATH, "expected_revision": saved["revision"]}
    results = {
        desk.api.REVIEW_SYSTEM: {"observations": [
            {"kind": "outline", "severity": "high", "text": "细纲偏差", "evidence": "潮水走向山顶"},
            {"kind": "其它类型", "text": "补充建议"},
        ], "overall": "核对地点。"},
        desk.api.PACING_SYSTEM: {"tension": 6, "emotion": 3, "info_density": 9,
                                 "pace": "slow", "mood": "宁静", "cliffhanger": "false"},
        desk.api.STYLE_SYSTEM: {"summary": "短句", "fingerprint": ["留白"]},
        desk.api.VOLUME_SYSTEM: {"summary": "潮汐倒流", "turning_points": ["山顶"]},
    }
    monkeypatch.setattr(desk.api, "_llm_json", lambda system, *_: results[system])
    assert client.post("/review", json=request).json()["overall"] == "核对地点。"
    assert client.post("/pacing", json=request).json()["entry"]["cliffhanger"] is False
    assert client.post("/style", json=BOOK).json()["summary"] == "短句"
    assert client.post("/summary", json={**BOOK, "chapter": 1, "text": "潮水向上"}).status_code == 200
    assert client.post("/volume", json=BOOK).json()["volumes"] == 1
    folder = desk.book / "追踪"
    assert "潮汐倒流" in (folder / "前情提要.md").read_text(encoding="utf-8")
    report = (folder / "审校.md").read_text(encoding="utf-8")
    assert "细纲偏差" in report and "补充建议" in report
    old = client.get("/review", params=BOOK).json()
    assert old["review"]["chapters"][0]["revision"] == saved["revision"]
    assert old["pacing"]["chapters"][0]["tension"] == 6
    monkeypatch.setattr(desk.api, "_llm_json", lambda *_: {})
    for route in ("/review", "/pacing", "/style", "/volume"):
        assert client.post(route, json={**request, "from_chapter": 1}).status_code == 502
    assert client.get("/review", params=BOOK).json() == old
    assert client.get("/style", params=BOOK).json()["summary"] == "短句"
    assert client.get("/volume", params=BOOK).json()["volumes"][0]["summary"] == "潮汐倒流"


def test_analysis_rejects_stale_results_and_ambiguous_chapter(desk, client, monkeypatch):
    selected = "月港/正文/第二卷/第001章.md"
    desk.tool("write", path=PATH, content="这是第一卷")
    original = desk.tool("write", path=selected, content="这是第二卷")
    args = {**BOOK, "chapter": 1}
    assert client.post("/review", json=args).status_code == 409
    args["path"] = selected
    assert client.post("/review", json={**args, "expected_revision": "old"}).status_code == 409

    def modify_during_review(system, prompt, *args):
        assert "这是第二卷" in prompt and "这是第一卷" not in prompt
        desk.tool("write", path=selected, content="已经修订")
        return {"observations": [], "overall": "旧结果"}

    monkeypatch.setattr(desk.api, "_llm_json", modify_during_review)
    assert client.post("/review", json={**args, "expected_revision": original["revision"]}).status_code == 409
    assert not (desk.book / "追踪/审校.json").exists()


def test_session_cwd_routes_agent_and_board_progress(desk, client):
    folder = desk.home / "plugin-data/whiteboard/boards"
    folder.mkdir(parents=True)
    for i, name in enumerate(["月港 人物", "雪城", "月港 路线"]):
        data = {"id": str(i), "name": name, "updatedAt": f"2026-01-0{i + 1}T01:00:00Z",
                "sections": [{"title": "起点"}, {"title": "进度"}],
                "notes": [{"section": "起点", "text": name + "设定" + "界" * 1500}]}
        (folder / f"{i}.json").write_text(json.dumps(data), encoding="utf-8")
    (folder / "bad.json").write_text("{", encoding="utf-8")
    for book in ("月港", "雪城"):
        desk.tool("write", path=f"{book}/追踪/上下文.md", content=f"{book}的设定")
    args = {"action": "write", "path": r"正文\第001章.md", "content": "灯塔 123，亮。"}
    result = desk.plugin.ink_workspace(args, get_cwd=lambda: desk.book)
    assert json.loads(result)["path"] == PATH
    desk.plugin._post_tool_call("ink_workspace", args, result, session_id="s", task_id="t")
    assert desk.plugin._pre_llm_call(session_id="other", user_message="下一章") is None
    context = desk.plugin._pre_llm_call(session_id="s", task_id="next")["context"]
    assert "月港的设定" in context and "雪城" not in context and "月港 路线设定" in context
    assert "上一轮" in context and desk.plugin._pre_llm_call(session_id="s") is None
    assert "月港" in desk.plugin._pre_llm_call(user_message="写正文", get_cwd=lambda: desk.book)["context"]
    assert desk.plugin._pre_llm_call(user_message="写正文", get_cwd=lambda: desk.ref) is None
    assert client.get("/boards", params=BOOK).json()["matched"] == 2
    assert len(desk.state.boards.context(desk.api.whiteboards("月港"))) == 1400

    for failed in ({"ok": False}, {"ok": True, "changed": False}, {"ok": True, "workspace": "reference"}):
        desk.plugin._post_tool_call("ink_workspace", {**args, "path": PATH}, failed, session_id="s")
    notes = list((folder.parent / "inbox").glob("*.json"))
    assert len(notes) == 1
    note = json.loads(notes[0].read_text(encoding="utf-8"))
    assert note["board"] == "2" and note["notes"] == [{"section": "进度", "text": "已写 第001章 · 3 字"}]
    for _ in range(2):
        assert client.put("/file", json={"path": PATH, "content": "灯熄了。"}).status_code == 200
    notes = list((folder.parent / "inbox").glob("*.json"))
    assert len(notes) == 1
    note = json.loads(notes[0].read_text(encoding="utf-8"))
    assert note["board"] == "2" and note["notes"] == [{"section": "进度", "text": "已写 第001章 · 3 字"}]
    assert client.put("/file", json={"path": "月港/正文/第002章.md", "content": "天亮了。"}).status_code == 200
    assert len(list((folder.parent / "inbox").glob("*.json"))) == 2


def test_no_board_access_in_other_profiles(desk, client, monkeypatch):
    (desk.home / "profiles/另一个/plugin-data/whiteboard/boards").mkdir(parents=True)
    assert not client.get("/boards").json()["available"]
    monkeypatch.setenv("HERMES_PROFILE", "另一个")
    assert client.get("/boards").json()["available"]
    monkeypatch.setenv("HERMES_HOME", str(desk.home / "profiles/另一个"))
    assert client.get("/boards").json()["available"]


def test_reference_roundtrip_and_duplicate_import(desk, client):
    for title in ("第10章", "第9章", "第100章"):
        desk.tool("write", workspace="reference", path=f"星河/章节摘要/{title}.md", content="灯塔")
    assert not (desk.ref / "星河/AGENTS.md").exists()
    (desk.ref / "星河/AGENTS.md").write_text("# 说明", encoding="utf-8")
    (desk.ref / "星河/.versions").mkdir()
    (desk.ref / "星河/.versions/旧稿.md").write_text("旧稿", encoding="utf-8")
    entries = client.get("/reference/list").json()["books"][0]["entries"]
    assert [row["title"] for row in entries] == ["第9章", "第10章", "第100章"]
    assert entries[0]["chars"] == 2
    args = {"book": "星河", "path": entries[0]["path"]}
    assert client.get("/reference/file", params=args).json()["content"] == "灯塔"
    desk.book.mkdir(parents=True)
    body = {**args, "target_book": "月港"}
    imported = client.post("/reference/import", json=body).json()
    assert imported["path"] == "月港/参考/星河/章节摘要/第9章.md"
    assert client.post("/reference/import", json=body).json()["changed"] is False
    desk.tool("write", path=imported["path"], content="作者笔记")
    conflict = client.post("/reference/import", json=body)
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "项目里已有同名但内容不同的素材，已保留原文件"
    assert desk.tool("read", path=imported["path"])["content"] == "作者笔记"
    assert client.get("/reference/file", params=args).json()["content"] == "灯塔"
    assert list((desk.book / "参考").rglob("*.md")) == [desk.base / imported["path"]]
    assert client.post("/reference/import", json=args).status_code == 400


def test_corrupt_unrelated_table_does_not_block_track(desk):
    desk.tool("write", path=PATH, content="潮声。")
    folder = desk.book / "追踪"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "节奏.json").write_text("{broken", encoding="utf-8")
    result = desk.tool("track", **BOOK, chapter=1, kind="fact", text="灯塔常亮")
    assert result["ok"] is True
    assert "灯塔常亮" in (folder / "连续性.md").read_text(encoding="utf-8")
    assert (folder / "节奏.json").read_text(encoding="utf-8") == "{broken"


def test_continuity_md_includes_closed_possessions_and_promises(desk):
    desk.tool("write", path=PATH, content="雨夜。")
    p = desk.tool("track", **BOOK, chapter=1, kind="possession", owner="林", item="铜钥匙", text="铜钥匙")["entry"]["id"]
    m = desk.tool("track", **BOOK, chapter=1, kind="promise", maker="林", to="周", text="三日后还船")["entry"]["id"]
    desk.tool("track", **BOOK, chapter=2, kind="possession", id=p, status="lost", text="lost")
    desk.tool("track", **BOOK, chapter=3, kind="promise", id=m, status="fulfilled", text="done")
    md = (desk.book / "追踪/连续性.md").read_text(encoding="utf-8")
    assert "## 已收束（不用再管）" in md
    assert "已失去" in md and "铜钥匙" in md
    assert "已兑现" in md and "三日后还船" in md


def test_recap_keeps_earlier_volume_history(desk):
    desk.tool("summary", **BOOK, chapter=1, text="起航。")
    volumes = {"volumes": [
        {"from_chapter": 1, "to_chapter": 10, "summary": "第一卷摘要", "turning_points": ["出海", "失联"]},
        {"from_chapter": 11, "to_chapter": 20, "summary": "第二卷归港"},
    ]}
    recap = desk.state.render_recap_md(desk.book, desk.state.load_summaries(desk.book), volumes)
    assert "## 早期卷脉络" in recap
    assert "第1–10章：出海；失联" in recap
    assert "## 卷摘要（第11–20章）" in recap
    assert "第二卷归港" in recap


def test_pacing_groups_by_volume_and_reports_full_span(desk):
    rows = [
        {"chapter": i, "path": f"正文/第一卷/第{i:03d}章.md", "tension": 2, "mood": "压抑", "cliffhanger": False}
        for i in range(1, 6)
    ] + [
        {"chapter": 1, "path": "正文/第二卷/第001章.md", "tension": 9},
        {"chapter": 2, "path": "正文/第二卷/第002章.md", "tension": 9},
    ]
    problems = {p["kind"]: p["text"] for p in desk.state.pacing_problems(rows)}
    assert "第一卷 第 1–5 章张力连续低于 4" in problems["平淡谷"]
    assert "第一卷 第 1–5 章连续 5 章情绪都是「压抑」" in problems["情绪单调"]
    assert "第一卷 第 1–5 章结尾都没有钩子" in problems["钩子缺失"]
    assert "第二卷 第 1–2 章张力连续 ≥9" in problems["高潮过载"]


def test_pre_llm_call_injects_ledger_and_nested_constraints_without_notes(desk):
    desk.tool("write", path=PATH, content="潮水。")
    desk.tool("write", path="月港/设定/子目录/规则.md", content="- ⚠ 禁止使用火药武器\n普通描述")
    desk.tool("track", **BOOK, chapter=1, kind="fact", text="月港四季无雪")
    hook = desk.tool("track", **BOOK, chapter=1, kind="foreshadow", text="沉钟")["entry"]["id"]
    desk.tool("track", **BOOK, chapter=2, kind="foreshadow", id=hook, status="resolved")
    desk.tool("track", **BOOK, chapter=1, kind="foreshadow", text="白雾中的桅杆")
    assert not (desk.book / "追踪/上下文.md").exists()
    ctx = desk.plugin._pre_llm_call(user_message="续写正文", get_cwd=lambda: desk.book)["context"]
    assert "禁止使用火药武器" in ctx
    assert "子目录/规则.md" in ctx
    assert "月港四季无雪" in ctx
    assert "白雾中的桅杆" in ctx
    assert "沉钟" not in ctx


def test_whiteboard_note_dedupe_and_cooldown(desk, client):
    folder = desk.home / "plugin-data/whiteboard/boards"
    folder.mkdir(parents=True)
    data = {"id": "b1", "name": "月港 进度", "updatedAt": "2026-01-01T00:00:00Z",
            "sections": [{"title": "进度"}],
            "notes": [{"section": "进度", "text": "已写 第003章 · 10 字"}]}
    (folder / "b1.json").write_text(json.dumps(data), encoding="utf-8")
    # 精确重复的板内便签不会再次写入 inbox
    assert desk.state.boards.note(folder, "月港", "已写 第003章 · 10 字", dedupe_prefix="已写 第003章 ·") is False
    # 同章前缀的连续保存合并为 1 条最新便签
    assert desk.state.boards.note(folder, "月港", "已写 第001章 · 2 字", dedupe_prefix="已写 第001章 ·", cooldown=300) is True
    assert desk.state.boards.note(folder, "月港", "已写 第001章 · 5 字", dedupe_prefix="已写 第001章 ·", cooldown=300) is True
    inbox_files = list((folder.parent / "inbox").glob("*.json"))
    assert len(inbox_files) == 1
    assert json.loads(inbox_files[0].read_text(encoding="utf-8"))["notes"][0]["text"] == "已写 第001章 · 5 字"
    # inbox 被白板消费后，冷却期内同章不会再次刷屏
    inbox_files[0].unlink()
    assert desk.state.boards.note(folder, "月港", "已写 第001章 · 8 字", dedupe_prefix="已写 第001章 ·", cooldown=300) is False
    assert list((folder.parent / "inbox").glob("*.json")) == []
