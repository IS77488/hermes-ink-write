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
