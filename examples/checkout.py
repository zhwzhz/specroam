from pathlib import Path
import json
import sys
from specroam import Runner, Plan

with Runner.local() as runner:
    path = next((arg for arg in sys.argv[1:] if arg != "--web"), "examples/checkout.yaml")
    if "--web" in sys.argv[1:]:
        if Path(path).suffix not in (".yaml", ".yml"):
            raise ValueError("--web requires the checkout YAML")
        text = Path(path).read_text(encoding="utf-8")
        if "platform: android" not in text:
            raise ValueError("--web requires the Android checkout YAML")
        run = runner.submit(Plan(yaml_utf8=text.replace("platform: android", "platform: web")))
    else:
        run = runner.submit_file(path)
    for event in run.watch():
        print(event.seq, event.kind, event.actor_id, event.step_id, event.code, flush=True)
    result = run.get()
    print(json.dumps(dict(runId=run.run_id, verdict=result.verdict, code=result.code,
                          planDigest=result.plan_digest)))
    sys.exit({"PASS": 0, "FAIL": 1, "ERROR": 2, "INCONCLUSIVE": 3, "CANCELLED": 4}.get(result.verdict, 2))
