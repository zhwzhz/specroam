# SpecRoam · TypeScript SDK

Install the [TypeScript client from npm](https://www.npmjs.com/package/@specroam/sdk) in your Node.js 24+ project.

```sh
npm install @specroam/sdk
npx specroam demo
```

The package includes the compiled Runner and demo fixtures. You can run the demo in an empty folder with Microsoft Edge on Windows. No checkout, build, model or API key is needed.

`Runner.local()` starts the bundled Runner. The demo checks the price and replays the steps in a new session. Look for `PASS` and `reports/<runId>/regression.yaml` in your project.

```ts
import { Runner } from '@specroam/sdk';

async function main() {
  await using runner = await Runner.local();
  const task = await runner.explore('Find "蓝牙耳机", verify price equals "299.00"', {
    platform: 'web',
  });
  const { run, report, regressionYaml } = await task.exploration();
  console.log(run.verdict, report?.actual);
  if (regressionYaml) console.log(regressionYaml);
}

main().catch(console.error);
```

Run a saved flow with `npx specroam run case.yaml`. For Android, start a dedicated test emulator and local Appium with UiAutomator2, put adb on PATH, set `SPECROAM_SERIAL` to its emulator ID and run `npx specroam demo --android`. The SDK includes the test APK. [Setup guide](https://github.com/zhwzhz/specroam/blob/main/GUIDE.md)

Since 0.7.0, SDK exploration defaults to the rule-based planner. For Qwen, set `SPECROAM_ROOT` to a [checkout with the optional model configured](https://github.com/zhwzhz/specroam/blob/main/LIVE.md) and pass `planner: 'qwen'`. Remove a previous override to use the bundled Runner.

Licensed under Apache-2.0.
