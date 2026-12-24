"""Exercise local Qwen generation, native Android, cross-actor dependencies and a mismatched oracle."""
from pathlib import Path
import json
import tempfile
import os
from specroam import Runner, Plan

home = Path(tempfile.mkdtemp(prefix="flow-android-", dir="reports")).resolve()
print("Evidence", home, flush=True)
os.environ["SPECROAM_REPORTS"] = str(home)

with Runner.local() as runner:
    text = "在搜索框输入“蓝牙耳机”，点击搜索按钮，检查搜索结果包含“耳机”，最后截图。"
    draft = runner.generate(text, platform="android", provider="qwen")
    assert draft.provider == "qwen"
    (home / "generated.yaml").write_text(draft.yaml_utf8, encoding="utf-8")
    checked = runner.validate(Plan(yaml_utf8=draft.yaml_utf8))
    assert not checked.errors and checked.plan_digest == draft.plan_digest
    plan = json.loads(checked.normalized_ir_json)
    assert [s["op"] for s in plan["steps"]] == ["fill", "click", "assert", "screenshot"]
    assert plan["steps"][0]["value"] == "蓝牙耳机"
    assert plan["steps"][2]["match"] == "contains" and plan["steps"][2]["value"] == "耳机"
    assert plan["actors"]["android"]["platform"] == "android"
    for name, source, expected in [
        ("generated", Plan(yaml_utf8=draft.yaml_utf8), "OK"),
        ("mismatch", Plan(yaml_utf8=draft.yaml_utf8.replace("value: 耳机","value: 键盘")), "ASSERT_MISMATCH"),
        ("cross", Plan(yaml_utf8=Path("examples/flow.cross.yaml").read_text(encoding="utf-8")), "OK"),
    ]:
        handle = runner.submit(source, deadline_ms=180000)
        events = list(handle.watch())
        result = handle.get()
        print(name, result.run_id, result.verdict, result.code, flush=True)
        assert result.code == expected
        assert result.verdict == ("PASS" if expected == "OK" else "FAIL")
        assert events[-1].kind == "run.finished"
        assert not any(e.kind.startswith("vision.") for e in events)
        if name == "mismatch":
            assert any(e.kind == "step.failed" and e.step_id == "s3" and e.evidence_refs for e in events)
            assert not any(e.step_id == "s4" for e in events)
        if name == "cross":
            assert len([e for e in events if e.kind == "step.passed"]) == 10
        for e in events:
            for ref in e.evidence_refs:
                assert (home / result.run_id / ref).stat().st_size > 1000
