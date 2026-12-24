"""Create and verify an offline Ink runtime ZIP. No host installation or network access."""

from __future__ import annotations

import argparse
import hashlib
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXCLUDED_SKILL_PREFIXES = {("story-setup", "references", name) for name in ("antigravity", "codex", "opencode", "zcode")}
FILES = (
    "plugin.yaml", "__init__.py", "ink_files.py", "ink_state.py", "ink_boards.py",
    "assets/AGENTS.template.md", "dashboard/manifest.json", "dashboard/plugin_api.py",
    "desktop/plugin.js", "desktop/workbench.css", "docs/hermes-guide.md", "docs/provenance.md",
    "tests/selftest.py", "LICENSE",
)


def contents() -> list[Path]:
    skills = ROOT / "skills" / "ink"
    paths = [ROOT / name for name in FILES]
    for path in skills.rglob("*"):
        rel_parts = path.relative_to(skills).parts
        if any(p.startswith(".") or p in ("node_modules", "__pycache__") for p in rel_parts):
            continue
        if len(rel_parts) >= 3 and rel_parts[:3] in EXCLUDED_SKILL_PREFIXES:
            continue
        if path.is_file() and path.suffix.lower() not in {".pyc", ".pyo", ".log", ".tmp"}:
            paths.append(path)
    return sorted(paths)


def build(output: Path) -> None:
    subprocess.run([sys.executable, "-I", "-B", str(ROOT / "scripts/build-desktop.py"), "--check"], check=True)
    paths = contents()
    with tempfile.TemporaryDirectory() as temp:
        scratch = Path(temp)
        tmp_zip = scratch / "candidate.zip"
        with zipfile.ZipFile(tmp_zip, "w") as archive:
            for path in paths:
                if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
                    raise ValueError(f"unexpected link: {path}")
                # Stable order, timestamps and mode bits make repeated local builds comparable.
                info = zipfile.ZipInfo("ink/" + path.relative_to(ROOT).as_posix())
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(tmp_zip) as archive:
            archive.extractall(scratch)
        for path in paths:
            if (scratch / "ink" / path.relative_to(ROOT)).read_bytes() != path.read_bytes():
                raise RuntimeError(f"ZIP round trip failed: {path}")
        subprocess.run([sys.executable, "-I", "-B", "tests/selftest.py"], cwd=scratch / "ink", check=True)
        data = tmp_zip.read_bytes()
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("xb") as handle:
        handle.write(data)
    print(f"Verified {len(paths)} files in {output}")
    print(f"SHA256  {hashlib.sha256(data).hexdigest()}")


def main() -> None:
    manifest = (ROOT / "plugin.yaml").read_text(encoding="utf-8")
    version = re.search(r'^version:\s*["\']?([0-9a-zA-Z.+-]+)', manifest, re.M)[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / f"ink-{version}.zip")
    args = parser.parse_args()
    if args.output.exists():
        parser.error(f"{args.output} already exists, use --output with a new path")
    build(args.output)


if __name__ == "__main__":
    main()
