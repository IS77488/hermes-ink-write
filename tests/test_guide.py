"""说明书中的工具示例应当可以按顺序运行。"""

import json
import re
from pathlib import Path


def test_hermes_guide_examples(desk, client):
    doc = Path(__file__).resolve().parents[1] / "docs/hermes-guide.md"
    commands = re.findall(r"```json\n(.*?)\n```", doc.read_text(encoding="utf-8"), re.S)
    inputs = [json.loads(command) for command in commands]
    assert [item["action"] for item in inputs] == [
        "list", "write", "read", "write", "track", "summary", "idea", "search", "replace",
    ]
    book = inputs[1]["book"]
    revision = ""
    for args in inputs:
        if args.get("expected_revision") == "<读取返回的版本号>":
            assert revision
            args["expected_revision"] = revision
        result = desk.tool(**args)
        assert "error" not in result
        if args["action"] == "list":
            assert result["entries"] == []
            assert client.post("/book", json={"book": book}).status_code == 200
        elif args["action"] == "read":
            revision = result["revision"]
        elif args["action"] == "write":
            assert result["changed"] and bool(result["archived"]) == bool(revision)
        elif args["action"] == "search":
            assert result["hits"] == 1
        elif args["action"] == "replace":
            assert result["dry_run"] and result["hits"] == 1
        else:
            assert result["ok"]
    assert desk.tool("read", book=book, path=inputs[1]["path"])["content"] == inputs[3]["content"]
    assert len(list((desk.base / book / "追踪").glob("*.md"))) == 6
