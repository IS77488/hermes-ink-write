"""Fake-ctx contract tests for the oh-story plugin.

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
    spec = importlib.util.spec_from_file_location("oh_story_plugin", PLUGIN_DIR / "__init__.py")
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
