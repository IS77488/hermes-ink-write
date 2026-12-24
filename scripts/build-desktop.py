"""Build desktop/plugin.js from desktop/src/*.js and desktop/workbench.css.

The desktop runtime loads a single plugin.js file from a file:// page, resolving
only @hermes/plugin-sdk, react, and react/jsx-runtime. Keeping the sources under
desktop/src/ makes maintenance clean while keeping the delivered bundle single-file:

    python scripts/build-desktop.py          # rebuild desktop/plugin.js
    python scripts/build-desktop.py --check  # exit 1 when bundle is stale
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
SRC_DIR = HERE / "desktop" / "src"
CSS_FILE = HERE / "desktop" / "workbench.css"
BUNDLE = HERE / "desktop" / "plugin.js"

MODULES = (
    "constants.js",
    "api.js",
    "helpers.js",
    "markdown.js",
    "manuscript.js",
    "components.js",
    "workbench.js",
)

HEADER = """\
/**
 * Ink · Hermes Desktop，单文件插件（由 scripts/build-desktop.py 从 desktop/src/ 与 workbench.css 生成）。
 * 宿主只提供 SDK、React 与 JSX runtime。修改源码后运行 python scripts/build-desktop.py。
 */

import { PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, host } from '@hermes/plugin-sdk'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const memoize = fn => (typeof memo === 'function' ? memo(fn) : fn)
"""


def build_source() -> str:
    css = CSS_FILE.read_text(encoding="utf-8")
    css_line = "const CSS = " + json.dumps(css, ensure_ascii=False)
    parts = [HEADER.rstrip(), "", css_line]
    for name in MODULES:
        content = (SRC_DIR / name).read_text(encoding="utf-8").strip()
        parts.extend(["", f"/* ── src/{name} ── */", "", content])
    return "\n".join(parts) + "\n"


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    expected = build_source()
    current = BUNDLE.read_text(encoding="utf-8") if BUNDLE.is_file() else ""
    if current == expected:
        css_len = len(CSS_FILE.read_text(encoding="utf-8"))
        print(f"ok: bundle is current ({css_len} css chars, {len(MODULES)} modules)")
        return 0
    if "--check" in args:
        print("stale: run scripts/build-desktop.py", file=sys.stderr)
        return 1
    BUNDLE.write_text(expected, encoding="utf-8", newline="\n")
    css_len = len(CSS_FILE.read_text(encoding="utf-8"))
    print(f"wrote {BUNDLE.name}: {css_len} css chars, {len(MODULES)} modules")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
