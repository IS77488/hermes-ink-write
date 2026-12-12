"""Fake-ctx contract tests for the ink plugin.

The most valuable plugin test: what `register()` actually registers must equal
what `plugin.yaml` promises (`provides_tools` / `provides_hooks`), otherwise
`hermes plugins validate` fails catalog CI and the agent sees a half-loaded
plugin.

No Hermes runtime needed — a recording fake `ctx` stands in.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

PLUGIN_DIR = Path(__file__).resolve().parent.parent


def _load_plugin():
    spec = importlib.util.spec_from_file_location("ink_plugin", PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class FakeCtx:
    """Records every registration; mirrors the keyword-only ctx API."""

    def __init__(self) -> None:
        self.tools: list[str] = []
        self.hooks: list[str] = []
        self.commands: list[str] = []
        self.skills: list[str] = []

    def register_tool(self, **kwargs) -> None:  # noqa: ANN003
        self.tools.append(str(kwargs.get("name")))

    def register_hook(self, name: str, fn) -> None:  # noqa: ANN001
        self.hooks.append(name)

    def register_command(self, name: str, fn, **kwargs) -> None:  # noqa: ANN001, ANN003
        self.commands.append(name)

    def register_skill(self, name: str, path) -> None:  # noqa: ANN001
        self.skills.append(name)


def _manifest() -> dict:
    text = (PLUGIN_DIR / "plugin.yaml").read_text(encoding="utf-8")
    yaml = pytest.importorskip("yaml")
    return yaml.safe_load(text)


def test_registered_tools_match_manifest():
    plugin = _load_plugin()
    ctx = FakeCtx()
    plugin.register(ctx)

    assert sorted(ctx.tools) == sorted(_manifest()["provides_tools"]), (
        "provides_tools must equal the names register() actually registers"
    )


def test_registered_hooks_match_manifest():
    plugin = _load_plugin()
    ctx = FakeCtx()
    plugin.register(ctx)

    assert sorted(ctx.hooks) == sorted(_manifest()["provides_hooks"])


def test_workspace_tool_rejects_path_escape(tmp_path, monkeypatch):
    plugin = _load_plugin()
    monkeypatch.setattr(plugin, "_root", lambda: tmp_path)
    (tmp_path / "novel").mkdir(parents=True, exist_ok=True)

    out = json.loads(plugin.ink_workspace({"action": "read", "path": "../../etc/passwd"}))
    assert "error" in out


def test_workspace_write_then_read_roundtrip(tmp_path, monkeypatch):
    plugin = _load_plugin()
    monkeypatch.setattr(plugin, "_root", lambda: tmp_path)
    (tmp_path / "novel").mkdir(parents=True, exist_ok=True)

    written = json.loads(plugin.ink_workspace(
        {"action": "write", "path": "测试书/正文/第001章.md", "content": "# 第一章\n雨夜。"}
    ))
    assert written.get("ok") is True

    read = json.loads(plugin.ink_workspace({"action": "read", "path": "测试书/正文/第001章.md"}))
    assert read["content"].startswith("# 第一章")

    # 建书时自动落一份 AGENTS.md
    assert (tmp_path / "novel" / "测试书" / "AGENTS.md").is_file()


def _load_dashboard_api():
    pytest.importorskip("fastapi")
    spec = importlib.util.spec_from_file_location(
        "ink_dashboard_api", PLUGIN_DIR / "dashboard" / "plugin_api.py")
    assert spec is not None
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


AUX_CONFIG = """\
providers:
  alpha:
    name: Alpha
    base_url: https://alpha.example/v1
    model: m-a
    key_env: TEST_KEY_ALPHA
    models:
      m-a: {}
      m-b: {}
  beta:
    base_url: https://beta.example/v1
    model: m-c
    api_key: literal-key
    models: {m-c: {}, m-d: {}}
  gamma:
    base_url: https://gamma.example/v1
    model: m-e
    key_env: TEST_KEY_MISSING
  delta:
    model: m-f
    api_key: literal-key
"""


def test_aux_models_returns_each_providers_model_list(tmp_path, monkeypatch):
    """辅助模型下拉要拿到 provider 下所有模型，不只是默认那个（外网不可达，纯解析）。"""
    api = _load_dashboard_api()
    (tmp_path / "config.yaml").write_text(AUX_CONFIG, encoding="utf-8")
    (tmp_path / ".env").write_text("TEST_KEY_ALPHA=ka\n", encoding="utf-8")
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.delenv("TEST_KEY_ALPHA", raising=False)
    monkeypatch.delenv("TEST_KEY_MISSING", raising=False)
    api._DOTENV_CACHE = None

    targets = {item["id"]: item for item in api._provider_targets()}

    # 没有 key 的 gamma、没有 base_url 的 delta 不该给用户当选项
    assert set(targets) == {"alpha", "beta"}

    # 默认模型排第一，其余按 config 顺序
    assert targets["alpha"]["models"] == ["m-a", "m-b"]
    assert targets["alpha"]["label"] == "Alpha"
    # inline `models: {...}` 也要认；没有 name 就退回 id
    assert targets["beta"]["models"] == ["m-c", "m-d"]
    assert targets["beta"]["label"] == "beta"

    # 端点下发的候选里不能带 base_url / key
    served = api.aux_models()["providers"]
    assert served and all("_key" not in item and "base_url" not in item for item in served)
    assert {item["id"] for item in served} == {"alpha", "beta"}

