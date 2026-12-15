"""用独立临时目录挂载真实插件和 API，测试过程不碰本机 Hermes 与书稿。"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest


ROOT = Path(__file__).resolve().parents[1]


def _module(name: str, path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "user"))
    monkeypatch.delenv("HERMES_PROFILE", raising=False)
    api = _module("ink_test_api", "dashboard/plugin_api.py")
    plugin = _module("ink_test_plugin", "__init__.py")
    monkeypatch.setattr(plugin, "_root", lambda: tmp_path)
    monkeypatch.setattr(api, "_root", lambda: tmp_path)

    def no_network(*args, **kwargs):
        pytest.fail("测试不能调用网关或实际模型")

    call_model = api._llm_json
    monkeypatch.setattr(api, "_llm_json", no_network)
    monkeypatch.setattr(api, "_gateway", no_network)

    def tool(action, **args):
        return json.loads(plugin.ink_workspace({"action": action, **args}))

    return SimpleNamespace(api=api, plugin=plugin, tool=tool, state=api.state, files=api.files,
                           call_model=call_model,
                           home=tmp_path / "user", root=tmp_path, base=tmp_path / "novel",
                           ref=tmp_path / "_reference", book=tmp_path / "novel" / "月港")


@pytest.fixture
def client(desk):
    import asyncio

    import httpx
    from fastapi import FastAPI

    app = FastAPI()
    app.include_router(desk.api.router)
    # 使用 HTTPX 的 ASGI 传输层，不依赖 Starlette TestClient 的特定版本。
    async def request(method, url, **kwargs):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                    base_url="http://test") as http:
            return await http.request(method, url, **kwargs)

    def call(method):
        return lambda url, **kw: asyncio.run(request(method, url, **kw))

    return SimpleNamespace(get=call("GET"), put=call("PUT"), post=call("POST"))
