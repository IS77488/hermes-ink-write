"""No-pytest self-check for the ink plugin.

Run with the plain interpreter:
    python tests/selftest.py
Exits non-zero on the first failed contract. `test_plugin.py` is the pytest
twin for CI; this file exists so a machine without pytest can still verify the
manifest/registration contract.
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import tempfile
from pathlib import Path

PLUGIN_DIR = Path(__file__).resolve().parent.parent

# Windows 上 stdout 默认是 cp1252，打印中文检查名会 UnicodeEncodeError。
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # noqa: BLE001 — 老解释器没有 reconfigure 就算了
            pass


def load_plugin():
    spec = importlib.util.spec_from_file_location("ink_state_plugin", PLUGIN_DIR / "__init__.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FakeCtx:
    def __init__(self):
        self.tools, self.hooks, self.commands, self.skills = [], [], [], []

    def register_tool(self, **kwargs):
        self.tools.append(str(kwargs.get("name")))

    def register_hook(self, name, fn):
        self.hooks.append(name)

    def register_command(self, name, fn, **kwargs):
        self.commands.append(name)

    def register_skill(self, name, path):
        self.skills.append(name)


def manifest_lists():
    text = (PLUGIN_DIR / "plugin.yaml").read_text(encoding="utf-8")
    out = {}
    for key in ("provides_tools", "provides_hooks"):
        match = re.search(rf"^{key}:\s*\[(.*?)\]\s*$", text, re.M)
        items = []
        if match and match.group(1).strip():
            items = [part.strip().strip('"\'') for part in match.group(1).split(",")]
        out[key] = items
    return out


def main() -> int:
    plugin = load_plugin()
    ctx = FakeCtx()
    plugin.register(ctx)
    declared = manifest_lists()

    checks = [
        ("provides_tools", sorted(declared["provides_tools"]) == sorted(ctx.tools),
         f"declared={declared['provides_tools']} registered={ctx.tools}"),
        ("provides_hooks", sorted(declared["provides_hooks"]) == sorted(ctx.hooks),
         f"declared={declared['provides_hooks']} registered={ctx.hooks}"),
        ("commands", bool(ctx.commands), f"registered={ctx.commands}"),
        ("14 个小说包技能", len(set(ctx.skills)) == len(ctx.skills) == 14, f"count={len(ctx.skills)}"),
        ("桌面入口", all((PLUGIN_DIR / rel).is_file() for rel in
                       ("desktop/plugin.js", "desktop/workbench.css", "dashboard/manifest.json",
                        "dashboard/plugin_api.py", "assets/AGENTS.template.md")), "缺少运行文件"),
    ]

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "novel").mkdir(parents=True, exist_ok=True)
        plugin._root = lambda: root

        escape = json.loads(plugin.ink_workspace({"action": "read", "path": "../../etc/passwd"}))
        checks.append(("path escape refused", "error" in escape, str(escape)[:80]))

        written = json.loads(plugin.ink_workspace(
            {"action": "write", "path": "测试书/正文/第001章.md", "content": "# 第一章\n雨夜。"}))
        checks.append(("write ok", written.get("ok") is True, str(written)[:80]))

        read = json.loads(plugin.ink_workspace({"action": "read", "path": "测试书/正文/第001章.md"}))
        checks.append(("read roundtrip", read.get("content", "").startswith("# 第一章"), str(read)[:80]))

        agents = root / "novel" / "测试书" / "AGENTS.md"
        checks.append(("AGENTS.md auto", agents.is_file(), str(agents)))

        tracked = json.loads(plugin.ink_workspace({
            "action": "track", "book": "测试书", "chapter": 1,
            "kind": "foreshadow", "text": "第三格遗言", "plan": "第5章回收"}))
        checks.append(("track add", tracked.get("ok") is True and tracked.get("entry", {}).get("id") == "F1",
                       str(tracked)[:120]))

        ledger = root / "novel" / "测试书" / "追踪" / "连续性.md"
        checks.append(("continuity projection", ledger.is_file() and "未回收伏笔" in ledger.read_text(encoding="utf-8"),
                       str(ledger)))

        closed = json.loads(plugin.ink_workspace({
            "action": "track", "book": "测试书", "chapter": 5,
            "kind": "foreshadow", "id": "F1", "status": "resolved"}))
        checks.append(("track resolve", closed.get("entry", {}).get("status") == "resolved", str(closed)[:120]))

        summed = json.loads(plugin.ink_workspace({
            "action": "summary", "book": "测试书", "chapter": 1,
            "title": "第三夜", "text": "陈默听见第三格遗言。"}))
        recap = root / "novel" / "测试书" / "追踪" / "前情提要.md"
        checks.append(("summary + recap", summed.get("ok") is True and recap.is_file()
                       and "第三夜" in recap.read_text(encoding="utf-8"), str(summed)[:120]))

        # 老 AGENTS.md（无标记）应被追加约定而不是覆盖
        legacy = root / "novel" / "测试书" / "AGENTS.md"
        legacy.write_text("# 老约定\n用户自己写的\n", encoding="utf-8")
        plugin.ink_workspace({"action": "list"})
        checks.append(("列目录不改老书", legacy.read_text(encoding="utf-8") == "# 老约定\n用户自己写的\n", ""))
        plugin.ink_workspace({"action": "write", "path": "测试书/大纲/总纲.md", "content": "大纲"})
        text = legacy.read_text(encoding="utf-8")
        checks.append(("AGENTS.md 老书追加", plugin._state_module().files.AGENTS_MARKER in text and "用户自己写的" in text,
                       text[:80].replace("\n", " ")))

        idea = json.loads(plugin.ink_workspace({
            "action": "idea", "book": "测试书", "text": "太平间第二具尸体有同样勒痕",
            "kind": "plot", "priority": 4}))
        ideas_md = root / "novel" / "测试书" / "追踪" / "灵感.md"
        checks.append(("idea add + 灵感.md", idea.get("ok") is True and ideas_md.is_file()
                       and "勒痕" in ideas_md.read_text(encoding="utf-8"), str(idea)[:100]))

        plugin.ink_workspace({"action": "write", "path": "测试书/正文/第001章.md", "content": "# 第一章\n第二版。"})
        versions = list((root / "novel" / "测试书" / "正文" / ".versions").glob("*.md"))
        checks.append(("正文 version archive", len(versions) == 1, str([p.name for p in versions])))

        def call(action, **params):
            return json.loads(plugin.ink_workspace({"action": action, "book": "测试书", **params}))

        path = "正文/第001章.md"
        latest = call("read", path=path)
        conflict = call("write", path=path, expected_revision=read.get("revision"), content="旧版本强写")
        checks.append(("旧稿冲突拦截", "error" in conflict and call("read", path=path) == latest, str(conflict)))
        duplicate = call("write", path=path, expected_revision="", content="重新创建")
        checks.append(("同名文件保护", "error" in duplicate, str(duplicate)))
        unchanged = call("write", path=path, expected_revision=latest.get("revision"), content=latest["content"])
        checks.append(("重复保存无归档", unchanged.get("changed") is False and not unchanged.get("archived"),
                       str(unchanged)))
        params = {"pattern": "第二版", "glob": "正文/*.md", "replacement": "第三版"}
        preview = call("replace", **params)
        checks.append(("替换预览不写盘", preview.get("files_changed") == 1 and preview.get("dry_run")
                       and call("read", path=path) == latest, str(preview)))
        result = call("replace", dry_run=False, **params)
        checks.append(("批量替换归档", result.get("hits") == 1 and result["files"][0].get("archived")
                       and "第三版" in call("read", path=path)["content"], str(result)))
        checks.append(("搜索不含旧稿", call("search", pattern="第二版").get("hits") == 0, "匹配了旧稿"))
        checks.append(("追踪投影保护", "error" in call("write", path="追踪/连续性.md", content="覆盖"),
                       "投影不应允许直接修改"))

    failed = 0
    for name, ok, detail in checks:
        print(("PASS " if ok else "FAIL ") + name + ("  (" + detail + ")" if not ok else ""))
        failed += 0 if ok else 1

    print(f"\n{len(checks) - failed}/{len(checks)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
