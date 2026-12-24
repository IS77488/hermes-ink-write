"""Inline desktop/workbench.css (and desktop/src/*.js) into desktop/plugin.js.

Kept as a compatibility entry point delegating to scripts/build-desktop.py:

    python scripts/build-css.py          # rebuild desktop/plugin.js
    python scripts/build-css.py --check  # exit 1 when the bundle is stale
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main() -> int:
    result = subprocess.run([sys.executable, str(HERE / "build-desktop.py"), *sys.argv[1:]])
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
