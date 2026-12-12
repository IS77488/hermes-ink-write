"""Inline desktop/workbench.css into desktop/plugin.js.

The desktop bundle is a single plugin.js loaded from a file:// page, so the
stylesheet cannot be fetched at runtime (relative URLs never reach the backend).
This keeps the CSS as a readable file in the repo and embeds it into the bundle:

    python scripts/build-css.py          # rewrite the const CSS line
    python scripts/build-css.py --check  # exit 1 when the bundle is stale

Run it after editing workbench.css.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
CSS_FILE = HERE / "desktop" / "workbench.css"
BUNDLE = HERE / "desktop" / "plugin.js"
LINE = re.compile(r"^const CSS = .*$", re.MULTILINE)


def main() -> int:
    css = CSS_FILE.read_text(encoding="utf-8")
    bundle = BUNDLE.read_text(encoding="utf-8")
    literal = "const CSS = " + json.dumps(css, ensure_ascii=False)

    if not LINE.search(bundle):
        print("plugin.js: no `const CSS = ...` line found", file=sys.stderr)
        return 2

    current = LINE.search(bundle).group(0)
    if current == literal:
        print(f"ok: bundle is current ({len(css)} css chars)")
        return 0

    if "--check" in sys.argv:
        print("stale: run scripts/build-css.py", file=sys.stderr)
        return 1

    BUNDLE.write_text(LINE.sub(lambda _: literal, bundle, count=1), encoding="utf-8")
    print(f"wrote {BUNDLE.name}: {len(css)} css chars inlined")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
