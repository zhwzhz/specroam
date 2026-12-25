# SpecRoam · Python SDK

Install the [Python client from PyPI](https://pypi.org/project/specroam/) in a Python 3.11+ environment.

```sh
python -m pip install specroam
python -m specroam demo
```

The wheel includes the compiled Runner, its JavaScript dependencies and the demo fixtures. pip also installs Node.js 24 via [nodejs-wheel-binaries](https://pypi.org/project/nodejs-wheel-binaries/). You can run the demo in an empty folder with Microsoft Edge on Windows. No checkout, npm, build, model or API key is needed.

`Runner.local()` starts the bundled Runner. The demo checks the price and replays the steps in a new session. Look for `PASS` and `reports/<runId>/regression.yaml` in your project.

```python
from specroam import Runner

with Runner.local() as runner:
    task = runner.explore('Find "蓝牙耳机", verify price equals "299.00"',
                          platform="web")
    result, report, yaml = task.exploration()
    print(result.verdict, (report or {}).get("actual"))
    if yaml:
        print(yaml)
```

Run a saved flow with `python -m specroam run case.yaml`. For Android, start a dedicated test emulator and local Appium with UiAutomator2, put adb on PATH, set `SPECROAM_SERIAL` to its emulator ID and run `python -m specroam demo --android`. The SDK includes the test APK. [Setup guide](https://github.com/zhwzhz/specroam/blob/main/GUIDE.md)

Since 0.7.0, SDK exploration defaults to the rule-based planner. For Qwen, set `SPECROAM_ROOT` to a [checkout with the optional model configured](https://github.com/zhwzhz/specroam/blob/main/LIVE.md) and pass `planner="qwen"`. Remove a previous override to use the bundled Runner.

Licensed under Apache-2.0.
