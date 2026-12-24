import { Runner, exitCode } from '../sdks/typescript/src';
import { readFileSync } from 'node:fs';

async function main() {
  await using runner = await Runner.local();
  const args = process.argv.slice(2);
  const file = args.find((arg) => arg !== '--web') || 'examples/checkout.yaml';
  const web = args.includes('--web');
  const text = web ? readFileSync(file, 'utf8') : '';
  if (web && (!/\.ya?ml$/.test(file) || !text.includes('platform: android')))
    throw new Error('--web requires the Android checkout YAML');
  const run = web
    ? await runner.submit({
        yamlUtf8: text.replace('platform: android', 'platform: web'),
      })
    : await runner.submitFile(file);
  for await (const event of run.watch()) {
    console.log(event.seq, event.kind, event.actorId, event.stepId, event.code);
  }
  const result = await run.get();
  console.log(JSON.stringify(result));
  process.exitCode = exitCode(result.verdict);
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
