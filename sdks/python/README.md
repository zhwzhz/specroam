# SpecRoam · Python SDK

Run Web and Android tests from Python with the SpecRoam local runner. The client requires Python 3.11+ and a built copy of the framework. From the source tree, run `npm ci`, install the dependencies in `requirements-dev.txt` and run `npm run pack:sdk`. Install the resulting wheel from `build/` into the environment of your test project.

Set `SPECROAM_ROOT` to the absolute path of the built framework. This example uses Edge on Windows, the bundled storefront and a rule-based planner. It requires no model or API key.

```python
from specroam import Runner

with Runner.local() as runner:
    task = runner.explore('Find "蓝牙耳机", verify price equals "299.00"',
                          platform="web", planner="heuristic")
    result, report, yaml = task.exploration()
    print(result.verdict, (report or {}).get("actual"))
    if yaml:
        print(yaml)
```

Use `planner="qwen"` after installing the optional local model. A successful exploration replays the actions in a new session before exporting the YAML flow. Only run against isolated test systems.

Licensed under Apache-2.0.
