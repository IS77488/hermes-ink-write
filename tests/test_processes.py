"""The agent and gateway can live in different Python processes."""

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def test_processes_preserve_every_entry(desk):
    desk.book.mkdir(parents=True)
    root = Path(__file__).resolve().parents[1]
    code = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import ink_state

book = Path(sys.argv[2])
for i in range(8):
    result = ink_state.record(book, 'track', {
        'kind': 'fact', 'chapter': i+1, 'text': sys.argv[3] + '-' + str(i)
    })
    print(result['entry']['id'])
"""

    def worker(i):
        return subprocess.check_output(
            [sys.executable, "-I", "-B", "-c", code, str(root), str(desk.book), str(i)],
            text=True, timeout=30,
        ).splitlines()

    with ThreadPoolExecutor(max_workers=3) as pool:
        groups = list(pool.map(worker, range(3)))
    ids = {item for group in groups for item in group}
    assert ids == {f"A{i}" for i in range(1, 25)}
    ledger = json.loads((desk.book / desk.state.CONTINUITY_JSON).read_text(encoding="utf-8"))
    assert {r["text"] for r in ledger["facts"]} == {f"{p}-{i}" for p in range(3) for i in range(8)}
    assert (desk.book / desk.state.CONTINUITY_MD).read_text(encoding="utf-8") == desk.state.render_continuity_md(ledger)
