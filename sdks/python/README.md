# SpecRoam · Python SDK

Install the Python 3.11+ client in your test environment.

```sh
python -m pip install https://github.com/zhwzhz/specroam/releases/download/v0.6.0/specroam-0.6.0-py3-none-any.whl
```

The client connects to the [SpecRoam runner](https://github.com/zhwzhz/specroam). For `Runner.local()`, install Node.js 24 and build that checkout with `npm ci` and `npm run build`. The runner is separate from the Python wheel.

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
