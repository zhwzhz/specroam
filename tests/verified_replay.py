"""Replay approved TypeScript recordings with the Python SDK, in a separate reports directory."""
from pathlib import Path
import json
import os
import sqlite3
import tempfile
from specroam import Runner

source = Path(os.environ.get("SPECROAM_STUDIO_DIR") or "reports/studio").resolve()
cases = json.loads((source / "acceptance.json").read_text(encoding="utf-8"))
assert sorted(case["platform"] for case in cases) == ["android", "web"]
out = Path(tempfile.mkdtemp(prefix="python-replay-", dir="reports")).resolve()
os.environ.update(SPECROAM_REPORTS=str(out), SPECROAM_LAYOUT="moved", SPECROAM_INJECT="none",
                  SPECROAM_VISION_PLUGIN="", VISION_BASE_URL="", VISION_API_KEY="", LLAMA_API_KEY="",
                  SPECROAM_VERIFY_REVISION="", SPECROAM_ALLOW_REMOTE_VISION="0")
original = sqlite3.connect((source / "recordings.sqlite").as_uri() + "?mode=ro", uri=True)
clone = sqlite3.connect(out / "recordings.sqlite")
try:
    original.backup(clone)
finally:
    clone.close()
    original.close()

with Runner.local() as runner:
    for case in cases:
        plan = source / case["replay"] / "plan.json"
        handle = runner.submit_file(plan, replay_revision=case["changed"], deadline_ms=180000)
        events = list(handle.watch())
        result = handle.assert_passed()
        kinds = [e.kind for e in events]
        assert not any(k.startswith(("vision.", "cache.")) for k in kinds)
        assert kinds.count("replay.bound") == 2
        assert kinds.count("write.intent") == kinds.count("write.confirmed") == 1
        def payload(kind):
            return json.loads(next(e for e in events if e.kind == kind).redacted_payload_json)
        assert payload("replay.started")["revision"] == case["changed"]
        assert payload("run.accepted")["mode"] == "STRICT"
        assert payload("devices.ready")["buyer"] == case["platform"]
        assert payload("run.cleaning")["writes"] == 1
        print("Python", case["platform"], handle.run_id, result.verdict, "model calls 0, writes 1")
print("Python replay evidence:", out)
