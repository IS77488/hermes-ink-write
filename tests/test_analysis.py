"""使用本地样例验证模型输入、输出及失败行为。"""

import pytest


def test_early_chapter_review_avoids_spoilers(desk, client, monkeypatch):
    for i in range(1, 5):
        path = f"雾城/正文/第{i:03d}章.md"
        desk.tool("write", path=path, content=f"内容{i}")
        desk.tool("summary", book="雾城", chapter=i, text=f"摘要{i}")

    def mock(system, prompt, *_):
        assert "内容2" in prompt and "内容1" in prompt and "摘要1" in prompt
        assert "内容4" not in prompt and "摘要2" not in prompt and "摘要3" not in prompt
        return {"observations": [], "overall": "OK"}

    monkeypatch.setattr(desk.api, "_llm_json", mock)
    result = client.post("/review", json={"book": "雾城", "chapter": 2})
    assert result.status_code == 200
    assert "内容4" in (desk.base / "雾城/追踪/前情提要.md").read_text(encoding="utf-8")


def test_aux_selected_model_does_not_retry_on_another_service(desk, monkeypatch):
    api = desk.api
    calls = []

    def offline(provider, model, *_):
        calls.append((provider, model))
        raise TimeoutError()

    monkeypatch.setattr(api, "_direct_chat", offline)
    with pytest.raises(api.HTTPException) as error:
        desk.call_model("系统", "样本", model="demo|fiction")
    assert error.value.status_code == 502
    assert calls == [("demo", "fiction")]


def test_parse_model_names_with_nested_metadata(desk, client):
    desk.home.mkdir()
    cfg = desk.home / "config.yaml"
    cfg.write_text("""
providers:
  example:
    base_url: https://example.invalid
    api_key: local-placeholder
    models:
      "model:one":
        context_length: 4096
      model-two: {}
  alt:
    base_url: https://example.invalid
    api_key: local-placeholder
    models: [test, test, {id: another}]
""", encoding="utf-8")
    providers = client.get("/aux-models").json()["providers"]
    assert [p["models"] for p in providers] == [["model:one", "model-two"], ["test", "another"]]
    assert [p["model"] for p in providers] == ["model:one", "test"]
    cfg.write_text("providers: [\n", encoding="utf-8")
    assert client.get("/aux-models").json()["providers"] == []


def test_json_reply_with_code_fence(desk):
    assert desk.api._parse_json_block('前言\n```JSON\n{"summary":"潮"}\n```') == {"summary": "潮"}
    assert desk.api._parse_json_block("{}") == {}
    for invalid in (None, "plain text", "{无效}"):
        with pytest.raises(desk.api.HTTPException) as error:
            desk.api._parse_json_block(invalid)
        assert error.value.status_code == 502


def test_slow_analysis_does_not_replace_style_or_volume_with_stale_input(desk, client, monkeypatch):
    path = "月港/正文/第001章.md"
    desk.tool("write", path=path, content="初版")
    desk.tool("summary", book="月港", chapter=1, text="初版摘要")

    def modify(system, *_):
        if system == desk.api.VOLUME_SYSTEM:
            desk.tool("summary", book="月港", chapter=1, text="新版摘要")
        else:
            desk.tool("write", path=path, content="修订稿")
        return {"summary": "较慢的旧版回复"}

    monkeypatch.setattr(desk.api, "_llm_json", modify)
    assert client.post("/volume", json={"book": "月港"}).status_code == 409
    assert client.post("/style", json={"book": "月港"}).status_code == 409
    assert not (desk.book / desk.state.VOLUME_JSON).exists()
    assert not (desk.book / desk.state.STYLE_JSON).exists()


@pytest.mark.parametrize(("route", "reply"), [
    ("/review", {"observations": [None, {}, {"text": "   "}]}),
    ("/pacing", {"tension": True, "emotion": 1, "info_density": 1, "cliffhanger": True}),
    ("/style", {"summary": [], "fingerprint": "错误格式"}),
    ("/volume", {"summary": {"text": "嵌套字段"}}),
])
def test_invalid_model_fields_keep_existing_records(desk, client, monkeypatch, route, reply):
    desk.tool("write", path="月港/正文/第001章.md", content="示例正文")
    desk.tool("summary", book="月港", chapter=1, text="章节摘要")
    before = {p.name: p.read_bytes() for p in (desk.book / "追踪").glob("*.*")}
    monkeypatch.setattr(desk.api, "_llm_json", lambda *_: reply)
    assert client.post(route, json={"book": "月港", "chapter": 1}).status_code == 502
    assert before == {p.name: p.read_bytes() for p in (desk.book / "追踪").glob("*.*")}


def test_proxy_selection_for_loopback_and_external(desk, monkeypatch):
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:8888")
    assert desk.api._is_loopback("http://127.0.0.1:8642/v1/chat/completions") is True
    assert desk.api._is_loopback("http://localhost:11434/v1") is True
    assert desk.api._is_loopback("http://[::1]:8000/v1") is True
    assert desk.api._is_loopback("https://api.openai.com/v1/chat/completions") is False
    loopback_opener = desk.api._opener_for("http://127.0.0.1:8642/v1")
    external_opener = desk.api._opener_for("https://api.openai.com/v1")
    assert not any(h.__class__.__name__ == "ProxyHandler" and h.proxies for h in loopback_opener.handlers)
    assert any(h.__class__.__name__ == "ProxyHandler" and h.proxies.get("https") for h in external_opener.handlers)


def test_direct_chat_surfaces_sanitized_http_error(desk, monkeypatch):
    import io
    import urllib.error

    desk.home.mkdir(parents=True, exist_ok=True)
    secret = "sk-very-secret-test-token-123"
    (desk.home / "config.yaml").write_text(f"""
providers:
  demo:
    base_url: https://example.invalid/v1
    api_key: {secret}
    model: test-model
""", encoding="utf-8")

    class FailingOpener:
        def open(self, req, timeout=240):
            raise urllib.error.HTTPError(
                req.full_url, 401, "Unauthorized", {},
                io.BytesIO(f"bad key {secret} with Bearer abcdef".encode("utf-8")),
            )

    monkeypatch.setattr(desk.api, "_opener_for", lambda _url: FailingOpener())
    with pytest.raises(desk.api.HTTPException) as exc:
        desk.call_model("sys", "usr", model="demo|test-model")
    assert exc.value.status_code == 502
    assert "401" in exc.value.detail
    assert secret not in exc.value.detail
    assert "abcdef" not in exc.value.detail


def test_dotenv_cache_refreshes_on_file_change(desk):
    import os

    desk.home.mkdir(parents=True, exist_ok=True)
    env_file = desk.home / ".env"
    env_file.write_text("INK_TEST_KEY=first\n", encoding="utf-8")
    assert desk.api._dotenv()["INK_TEST_KEY"] == "first"
    env_file.write_text("INK_TEST_KEY=second-value\n", encoding="utf-8")
    info = env_file.stat()
    os.utime(env_file, ns=(info.st_atime_ns, info.st_mtime_ns + 10_000_000))
    assert desk.api._dotenv()["INK_TEST_KEY"] == "second-value"


def test_review_outline_discovery_active_ledger_and_truncation(desk, client, monkeypatch):
    chapter_path = "月港/正文/第一卷/第001章.md"
    desk.tool("write", path=chapter_path, content=("甲" * 12000) + "\n\n" + ("乙" * 8500))
    desk.tool("write", path="月港/大纲/第一卷/第1章-细纲.md", content="细纲要点：码头夜雾")
    desk.tool("write", path="月港/设定/世界观.md", content="⚠ 海水退潮时禁止渡海")
    desk.tool("track", book="月港", chapter=1, kind="fact", text="灯塔没有看守")
    hook = desk.tool("track", book="月港", chapter=1, kind="foreshadow", text="旧船票")["entry"]["id"]
    desk.tool("track", book="月港", chapter=1, kind="foreshadow", id=hook, status="resolved")
    desk.tool("track", book="月港", chapter=1, kind="foreshadow", text="新出现的银铃")

    prompts = []

    def mock(system, prompt, *_):
        prompts.append(prompt)
        idx = len(prompts)
        return {
            "observations": [
                {"kind": "continuity", "severity": "low", "text": "重复意见", "evidence": "甲"},
                {"kind": "style", "severity": "medium", "text": f"分段问题{idx}", "evidence": f"证{idx}"},
            ],
            "deviation": {"degree": "minor" if idx == 1 else "major",
                          "missing_beats": [f"漏点{idx}"], "added_content": []},
            "overall": f"段评{idx}",
        }

    monkeypatch.setattr(desk.api, "_llm_json", mock)
    resp = client.post("/review", json={"book": "月港", "chapter": 1, "path": chapter_path})
    assert resp.status_code == 200
    body = resp.json()
    assert len(prompts) == 2
    assert body["chunks"] == 2
    assert body["truncated"] is False
    assert body["deviation"]["degree"] == "major"
    assert body["deviation"]["missing_beats"] == ["漏点1", "漏点2"]
    assert len(body["observations"]) == 3  # 去重后保留 1 条重复意见 + 2 条分段意见
    assert body["overall"] == "段评1 / 段评2"
    assert "码头夜雾" in prompts[0]
    assert "海水退潮时禁止渡海" in prompts[0]
    assert "灯塔没有看守" in prompts[0]
    assert "新出现的银铃" in prompts[0]
    assert "旧船票" not in prompts[0]


def test_pacing_multi_chunk_uses_last_cliffhanger_and_caps_ultra_long(desk, client, monkeypatch):
    chapter_path = "月港/正文/第001章.md"
    huge = "\n\n".join("丙" * 18000 for _ in range(7))  # > 100,000 字
    desk.tool("write", path=chapter_path, content=huge)
    replies = iter([
        {"tension": 4, "emotion": 5, "info_density": 6, "pace": "slow", "mood": "压抑", "cliffhanger": False, "notes": "n1"},
        {"tension": 6, "emotion": 5, "info_density": 6, "pace": "fast", "mood": "紧张", "cliffhanger": False, "notes": "n2"},
        {"tension": 8, "emotion": 5, "info_density": 6, "pace": "fast", "mood": "紧张", "cliffhanger": False, "notes": "n3"},
        {"tension": 6, "emotion": 5, "info_density": 6, "pace": "fast", "mood": "悬疑", "cliffhanger": False, "notes": "n4"},
        {"tension": 6, "emotion": 7, "info_density": 6, "pace": "slow", "mood": "惊悚", "cliffhanger": True, "notes": "n5"},
    ])
    monkeypatch.setattr(desk.api, "_llm_json", lambda *_: next(replies))
    resp = client.post("/pacing", json={"book": "月港", "chapter": 1, "path": chapter_path})
    assert resp.status_code == 200
    body = resp.json()
    assert body["chunks"] == 5
    assert body["truncated"] is True
    assert body["entry"]["tension"] == 6
    assert body["entry"]["pace"] == "fast"
    assert body["entry"]["mood"] == "惊悚"
    assert body["entry"]["cliffhanger"] is True
    assert body["entry"]["truncated"] is True


def test_usage_handles_corrupt_db_cleanly(desk, client):
    desk.home.mkdir(parents=True, exist_ok=True)
    (desk.home / "state.db").write_text("not a sqlite db", encoding="utf-8")
    resp = client.get("/usage", params={"session": "s1"})
    assert resp.status_code == 502
