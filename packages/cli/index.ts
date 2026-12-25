import { resolve } from 'node:path';
import { generate } from '../flow/generate';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { compileAny } from '../flow/compile';
import { Fault } from '../compiler';
import { builtins } from '../perception';
import { Runner, exitCode } from '../../sdks/typescript/src';

const studio = existsSync(resolve(__dirname, '../studio/server.js'));
const help = `SpecRoam · 漫测
Usage: specroam <command>

  demo [--android]    Explore the built-in storefront and replay the test
  run <plan>          Run a Web or Android mission or flow
  validate <plan>     Validate a YAML or JSON file
  generate <prompt>   Generate a flow [--android] [--qwen] [--out file]
  get <run-id>        Read a previous run${studio ? '\n  studio              Launch SpecRoam Studio' : ''}
  --version           Print the version
  --help              Show this help`;

async function cli() {
  const [cmd, value, ...args] = process.argv.slice(2);
  if (!cmd || ['--help', '-h', 'help'].includes(cmd)) {
    console.log(help);
    return 0;
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log('SpecRoam ' + require('../../../package.json').version);
    return 0;
  }
  // Keep user-facing paths relative to the caller, even for npm-linked binaries.
  const caller = process.cwd();
  const root = resolve(process.env.SPECROAM_ROOT || resolve(__dirname, '../../..'));
  const path = value && (cmd === 'validate' || cmd === 'run') ? resolve(caller, value) : value;
  for (const name of [
    'SPECROAM_TARGETS',
    'SPECROAM_REPORTS',
    'SPECROAM_STUDIO_DIR',
    'SPECROAM_VISION_PLUGIN',
  ]) {
    if (process.env[name]) process.env[name] = resolve(caller, process.env[name]!);
  }
  if (cmd === 'studio') {
    if (!studio) throw new Error('Studio requires a SpecRoam source checkout.');
    process.chdir(root);
    require('../studio/server');
    return 0;
  }
  if (cmd === 'generate' && path) {
    const output = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
    if (args.includes('--out') && !output) throw new Error('--out requires a filename');
    const result = await generate({
      text: path,
      provider: args.includes('--qwen') ? 'qwen' : 'rules',
      platform: args.includes('--android') ? 'android' : 'web',
    });
    if (output) writeFileSync(resolve(caller, output), result.yamlUtf8, { flag: 'wx' });
    else process.stdout.write(result.yamlUtf8);
    return 0;
  }
  const valid =
    cmd === 'demo'
      ? (!value || value === '--android') && !args.length
      : path && ['validate', 'run', 'get'].includes(cmd);
  if (!valid) {
    console.error(help);
    return 2;
  }
  if (cmd === 'validate') {
    const raw = readFileSync(path);
    const checked = compileAny(
      path.endsWith('.json') ? { irJsonUtf8: raw } : { yamlUtf8: raw.toString('utf8') },
    );
    const provider = checked.kind === 'checkout' ? builtins().create(checked.plan.vision) : undefined;
    console.log(
      JSON.stringify(
        {
          caseId: checked.plan.caseId,
          provider: provider?.name,
          planDigest: checked.planDigest,
          layers: checked.kind === 'agent' ? undefined : checked.levels.map((g) => g.map((s) => s.id)),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  await using runner = await Runner.local();
  if (cmd === 'get') {
    console.log(JSON.stringify(await runner.get(path), null, 2));
    return 0;
  }
  const h =
    cmd === 'demo'
      ? await runner.explore('Find "蓝牙耳机", verify price equals "299.00"', {
          platform: value === '--android' ? 'android' : 'web',
          planner: 'heuristic',
        })
      : await runner.submitFile(path);
  const interrupt = () => {
    h.cancel().catch((e) => console.error(e.message));
  };
  process.once('SIGINT', interrupt);
  try {
    for await (const e of h.watch()) console.error(e.seq, e.kind, e.stepId, e.code);
    const result = await h.get();
    console.log(JSON.stringify(result));
    return exitCode(result.verdict);
  } finally {
    process.off('SIGINT', interrupt);
  }
}
cli()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e instanceof Fault ? [e.code, e.path].join(' ') : e.message);
    process.exitCode = 2;
  });
