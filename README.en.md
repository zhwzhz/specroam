<img src="docs/brand/specroam.svg" width="76" height="76" alt="SpecRoam" />

# SpecRoam (漫测)

**An AI-native testing framework for Web and Android**

Describe the goal. Let AI roam. Replay verified paths as deterministic YAML tests.

[Website and interactive demo](https://zhwzhz.github.io/specroam/?lang=en) · [中文](README.md) · [Setup](GUIDE.md) · [Agent guide](AGENT.md) · [Contributing](CONTRIBUTING.md) · [Apache-2.0](LICENSE)

Give the agent a goal such as `Find "蓝牙耳机", verify price equals "299.00"`. It chooses from allowed controls on the current page. The runner reads the price independently and replays the path in a new session. It exports a v2 YAML flow only after both checks pass. Future runs of that flow need no model.

![Studio showing four actions, the price assertion and a verified replay](docs/images/studio.png)

## Install an SDK and run your first test

Open a project folder on Windows with Microsoft Edge and choose one option. Both SDKs include the compiled Runner and demo fixtures. You can start in an empty folder without cloning the repository, building the Runner or setting environment variables.

**[Python 3.11+](sdks/python/README.md)** · [PyPI](https://pypi.org/project/specroam/)

```sh
pip install specroam
python -m specroam demo
```

**[TypeScript · Node.js 24+](sdks/typescript/README.md)** · [npm](https://www.npmjs.com/package/@specroam/sdk)

```sh
npm install @specroam/sdk
npx specroam demo
```

If `npm ls @specroam/sdk` still shows 0.6.0, install the 0.7.0 release archive directly from GitHub before running the demo.

```sh
npm install https://github.com/zhwzhz/specroam/releases/download/v0.7.0/specroam-sdk-0.7.0.tgz
npx specroam demo
```

pip installs Node.js automatically. On Windows PowerShell you can use `npm.cmd` and `npx.cmd`. To upgrade from 0.6.0, run `python -m pip install -U specroam` or `npm install @specroam/sdk@latest` and remove any old `SPECROAM_ROOT` override.

The demo uses local rules to find the earbuds, check the price of `299.00` and replay the steps in a new session. Look for `"verdict":"PASS"` and inspect `reports/<runId>/` in your project for screenshots, `agent.json` and `regression.yaml`. Run a saved flow with `python -m specroam run case.yaml` or `npx specroam run case.yaml`.

**Android** requires a dedicated emulator, adb and local Appium with UiAutomator2. Set `SPECROAM_SERIAL` to the emulator ID and append `--android` to the demo command. The SDK includes the fixture APK. Both archives are also available in [GitHub Release v0.7.0](https://github.com/zhwzhz/specroam/releases/tag/v0.7.0).

## Run Studio from source

Install Node.js 24 and Microsoft Edge. From the repository root in PowerShell, run the following commands.

```powershell
npm.cmd ci
npm.cmd run demo:agent
```

This [offline example](examples/agent.offline.yaml) runs a rule-based planner on a local storefront. It requires no model, API key, Python installation or Android device. Expect `"verdict":"PASS"` and inspect `reports/<runId>/` for screenshots, `agent.json` and `regression.yaml`. To reproduce a failure, change the expected price to `999.00` in the example and run it again. Look for `ASSERT_MISMATCH` and `issue.md`.

Run `npm.cmd run studio` and open [Studio](http://127.0.0.1:4816/#agent) to inspect decisions and edit verified flows. The current UI and detailed guides are in Chinese. A fresh checkout starts with an empty history.

## CLI and SDKs

After the first build, use the Windows launcher from the repository root.

```powershell
.\specroam.cmd --version
.\specroam.cmd validate examples/agent.offline.yaml
.\specroam.cmd run examples/agent.offline.yaml
.\specroam.cmd studio
```

## Use the local model

After the quick start, install Python 3.11+ on Windows x64. The optional installer downloads about 1.95 GB of pinned Qwen3-VL-2B weights, the projector and the llama.cpp CPU runtime. Run the following commands to try the [Web task](examples/agent.web.yaml).

```powershell
python -X utf8 scripts/install-vlm.py
npm.cmd run specroam -- run examples/agent.web.yaml
```

The agent chooses clicks and text input from the DOM or Android accessibility tree. Screenshots document the result. Screenshot-based locator fallback is available separately for the v1 checkout example.

## Project map

| Area | Start here |
| --- | --- |
| Goal-driven exploration | [Web mission](examples/agent.web.yaml), [Android mission](examples/agent.android.yaml), [policy](packages/agent/policy.ts) |
| Deterministic orchestration | [Cross-device YAML](examples/flow.cross.yaml), [flow schema](contracts/flow.schema.json) |
| Shared local runner | [gRPC contract](contracts/runner.proto), [Python](examples/checkout.py), [TypeScript](examples/checkout.ts) |
| Recording and visual recovery | [Studio](STUDIO.md), [vision provider](VISION.md), [model setup](LIVE.md) |

Install Python dependencies with `python -m pip install --target .local/py -r requirements-dev.txt`. Run `npm.cmd test` for the Node and Python suites and `npm.cmd run test:studio` for the browser UI. The root npm package is marked private to prevent accidental publication. The CLI runs from source. This release distributes SDK archives through GitHub Releases.

The Android suite requires the [dedicated emulator and Appium setup](GUIDE.md). With that setup and the model installed, run `npm.cmd run test:agent`. This version was exercised on Windows with Edge and an Android 9 emulator. Physical devices and iOS have not been verified.

Use isolated test data. A successful exploration executes actions again during replay. Keep Studio on loopback, grant only the controls required for the test and scrub screenshots and logs before sharing. See [security guidance](SECURITY.md).

The framework and both SDKs use [Apache-2.0](LICENSE). See [third-party components](THIRD_PARTY.md) and [release notes](CHANGELOG.md).
