# SpecRoam · TypeScript SDK

Install the TypeScript client in your Node.js 24+ project.

```sh
npm install https://github.com/zhwzhz/specroam/releases/download/v0.6.0/specroam-sdk-0.6.0.tgz
```

The client connects to the [SpecRoam runner](https://github.com/zhwzhz/specroam). For `Runner.local()`, build the runner in that checkout with `npm ci` and `npm run build`. The runner is separate from the SDK.

Set `SPECROAM_ROOT` to the absolute path of the built framework. This example uses Edge on Windows and the built-in storefront. The rule-based planner needs no model or API key.

```ts
import { Runner } from '@specroam/sdk';

async function main() {
  await using runner = await Runner.local();
  const task = await runner.explore('Find "蓝牙耳机", verify price equals "299.00"', {
    platform: 'web', planner: 'heuristic',
  });
  const { run, report, regressionYaml } = await task.exploration();
  console.log(run.verdict, report?.actual);
  if (regressionYaml) console.log(regressionYaml);
}

main().catch(console.error);
```

Use `planner: 'qwen'` after installing the optional local model. A successful exploration replays the actions in a new session before exporting the YAML flow. Only run against isolated test systems.

Licensed under Apache-2.0.
