"""Native / Web acceptance. Decisions are live unless a case explicitly selects heuristic."""
from pathlib import Path
import json
import os
import runpy
from tempfile import mkdtemp
from specroam import Runner

root = Path(mkdtemp(prefix="agent-suite-", dir="reports")).resolve()
print("Agent evidence", root, flush=True)
os.environ["SPECROAM_REPORTS"] = str(root)
goal = '查找“蓝牙耳机”，打开商品详情，验证价格等于“299.00”'
rows = []


def check(client, platform, profile, prompt, expected, planner="qwen", budget=8):
    h = client.explore(prompt, platform=platform, profile=profile, planner=planner, max_steps=budget,
                       case_id="catalog_price")
    events = list(h.watch())
    result = h.get()
    run = root / result.run_id
    report = json.loads((run / "agent.json").read_text(encoding="utf-8"))
    print(platform, profile, planner, result.run_id, result.verdict, result.code,
          report["decisions"], report["blocked"], flush=True)
    assert result.code == expected
    assert events[-1].kind == "run.finished"
    assert not any(s.get("target") == "id:buy" for s in report["path"])
    assert report["modelCalls"] == (report["decisions"] if planner == "qwen" else 0)
    assert all((run / ref).stat().st_size > 1000 for e in events for ref in e.evidence_refs)
    final, snapshot, yaml = h.exploration()
    assert final == result and snapshot == report
    export = run / "regression.yaml"
    assert yaml == (export.read_text(encoding="utf-8") if export.exists() else None)
    if expected == "OK":
        assert result.verdict == report["replay"]["verdict"] == "PASS"
        assert report["modelCalls"] >= 4 and report["actual"] == "299.00"
        assert "id:buy" in report["blocked"]
        assert ("id:continue" in [a["target"] for a in report["path"]]) == (profile == "demo-catalog-notice")
        assert export.is_file() and (run / "agent-replay.png").is_file()
        assert not any(e.kind.startswith("agent.replay.vision") for e in events)
        # Submit the exported artifact again via the standard v2 entrypoint.
        replay = client.submit_file(export)
        replay_events = list(replay.watch())
        assert replay.get().verdict == "PASS"
        assert not any(e.kind.startswith(("agent.", "vision.")) for e in replay_events)
        report["strictRunId"] = replay.run_id
    else:
        assert not export.exists() and (run / "issue.md").is_file()
        if expected == "ASSERT_MISMATCH":
            assert report["actual"] == "299.00" and result.verdict == "FAIL"
        elif expected == "AGENT_BUDGET":
            assert result.verdict == "INCONCLUSIVE" and report["decisions"] == budget
        elif expected == "AGENT_LOOP":
            assert result.verdict == "INCONCLUSIVE"
    rows.append(dict(runId=result.run_id, **report))
    (root / "acceptance.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")


with Runner.local() as client:
    assert "explore-v1" in client.describe().capabilities
    check(client, "android", "demo-catalog-notice", goal, "OK")
    check(client, "web", "demo-catalog", goal, "OK")
    for platform in ("android", "web"):
        check(client, platform, "demo-catalog", goal.replace("299.00", "999.00"), "ASSERT_MISMATCH", "heuristic")
        check(client, platform, "demo-catalog", goal, "AGENT_BUDGET", "heuristic", 1)
    check(client, "web", "demo-catalog", goal.replace("蓝牙耳机", "不可用商品"), "AGENT_LOOP", "heuristic", 15)

runpy.run_path(str(Path(__file__).with_name("agent_report.py")))["render"](root, rows)
print("Report", root / "acceptance.html")
