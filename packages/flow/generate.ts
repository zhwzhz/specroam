import { spawn } from 'node:child_process';
import { stringify } from 'yaml';
import { Action, Flow, Platform, compileFlow } from './compile';
import { Fault, requireRule } from '../compiler';
import { modelLauncher } from '../runtime/resources';

export interface Prompt {
  text: string;
  platform?: Platform;
  provider?: 'rules' | 'qwen';
}
export const demoTargets = ['query', 'search', 'result', 'status', 'reset', 'title', 'footer'];
type Instruction = Pick<Action, 'op' | 'value' | 'target' | 'match'>;
const aliases = new Map<string, string>();
for (const [key, list] of Object.entries({
  query: ['搜索框', '输入框', '查询框', '关键词', 'search box', 'search field', 'input', 'query'],
  search: ['搜索', '查询', '搜索按钮', '查询按钮', 'search', 'search button'],
  reset: ['清空', '重置', '重置按钮', 'reset', 'reset button'],
  result: ['结果', '搜索结果', '查询结果', '结果区', 'result', 'results', 'search result', 'search results'],
  status: ['状态', '状态栏', 'status'],
  title: ['标题', 'title'],
  footer: ['页脚', '底部', 'footer'],
}))
  for (const word of list) aliases.set(word, key);
function splitText(text: string) {
  const parts: string[] = [];
  let s = '',
    end = '';
  for (let index = 0; index < text.length; index++) {
    const c = text[index];
    if (end) {
      s += c;
      if (c === end) end = '';
      continue;
    }
    if (c === '“' || c === '"' || c === '「' || c === "'") {
      end = c === '“' ? '”' : c === '「' ? '」' : c;
      s += c;
      continue;
    }
    const connector =
      s.trim() &&
      text
        .slice(index)
        .match(
          /^(?:(?:并且|然后|并|接着|再)(?=点击|等待|断言|验证|检查|确认|截图|向上|向下)|\s+(?:and then|and|then)\s+(?=click|tap|check|verify|assert|swipe|wait|take|screenshot))/i,
        );
    if (connector) {
      parts.push(s.trim());
      s = '';
      index += connector[0].length - 1;
      continue;
    }
    if (/[，。；,;\n]/.test(c)) {
      if (s.trim()) parts.push(s.trim());
      s = '';
    } else s += c;
  }
  requireRule(!end, 'QUOTE_OPEN');
  if (s.trim()) parts.push(s.trim());
  return parts;
}
function instruction(clause: string, path: string): Instruction {
  const unquote = (s: string) => s.trim().replace(/^["“'「](.*)["”'」]$/s, '$1');
  const target = (s: string) => {
    const key = unquote(s.replace(/^(?:the\s+|按钮\s*)/i, ''));
    if (key.startsWith('#')) return 'id:' + key.slice(1);
    if (/^(id|text|testid|res):/.test(key)) return key;
    const name = aliases.get(key.toLowerCase());
    requireRule(name, 'UNKNOWN_TARGET', path);
    return 'id:' + name;
  };
  let match;
  const s = clause.replace(/^(?:(?:然后|接着|再|请|先|最后|并且|并)\s*|(?:and\s+)?then\s+)/i, '').trim();
  if (/^(?:截图|保存截图|截屏|(?:take (?:a )?)?screenshot)$/i.test(s)) return { op: 'screenshot' };
  if (
    (match = s.match(/^(?:向|往)?([上下左右])滑(?:动)?$/)) ||
    (match = s.match(/^(?:swipe|scroll)\s+(up|down|left|right)$/i))
  ) {
    const directions: Record<string, string> = { 上: 'up', 下: 'down', 左: 'left', 右: 'right' };
    return { op: 'swipe', value: directions[match[1]] ?? match[1].toLowerCase() };
  }
  if ((match = s.match(/^(?:点击|点按|按下|click\s+|tap\s+)\s*(.+)$/i)))
    return { op: 'click', target: target(match[1]) };
  if ((match = s.match(/^(?:等待|wait (?:for )?)\s*(.+?)(?:出现|可见|显示| to appear| to be visible)?$/i)))
    return { op: 'wait', target: target(match[1]) };
  if ((match = s.match(/^(?:读取|提取|read\s+)\s*(.+)$/i))) return { op: 'read', target: target(match[1]) };
  if (
    (match = s.match(/^(?:在|向)?(.+?)(?:中|里)?\s*(?:填写|输入)\s*(.+)$/)) ||
    (match = s.match(/^fill\s+(.+?)\s+with\s+(.+)$/i))
  )
    return { op: 'fill', target: target(match[1]), value: unquote(match[2]) };
  if ((match = s.match(/^(?:enter|type)\s+(.+?)\s+(?:in|into)\s+(.+)$/i)))
    return { op: 'fill', target: target(match[2]), value: unquote(match[1]) };
  if (
    (match = s.match(
      /^(?:断言|验证|确认|检查|assert\s+|check\s+|verify\s+|expect\s+)\s*(.+?)(?:可见|出现| is visible| to be visible)$/i,
    ))
  )
    return { op: 'assert', target: target(match[1]), match: 'visible' };
  if (
    (match = s.match(
      /^(?:断言|验证|确认|检查|assert\s+|check\s+|verify\s+|expect\s+)\s*(.+?)\s*(等于|为|是|包含|显示| equals? | is | contains? | to be |=)\s*(.+)$/i,
    ))
  )
    return {
      op: 'assert',
      target: target(match[1]),
      match: /contain|包含/i.test(match[2]) ? 'contains' : 'equals',
      value: unquote(match[3]),
    };
  throw new Fault('UNRECOGNIZED_CLAUSE', path);
}
export function finish(steps: Action[], provider: string) {
  const actors: Flow['actors'] = {};
  for (const s of steps) {
    requireRule(s.actor === 'android' || s.actor === 'web', 'UNKNOWN_ACTOR');
    actors[s.actor] = { platform: s.actor, profile: 'demo' };
  }
  const plan: Flow = { version: '2.0', caseId: 'generated_flow', actors, steps };
  const checked = compileFlow(plan);
  return { yamlUtf8: stringify(plan, { lineWidth: 0 }), planDigest: checked.planDigest, provider };
}
export function rules(prompt: Prompt) {
  let actor = prompt.platform || 'web';
  const steps: Action[] = [];
  splitText(prompt.text).forEach((raw, i) => {
    const part = raw.replace(/^(?:\d+[.、)]\s*|然后|接着|再|最后|then\s+)/i, '').trim();
    const platform = part.match(
      /^(?:在\s*|切换到\s*|on\s+)?(web|android|网页|浏览器|安卓)\s*(?:端|上)?[：:\s]*/i,
    );
    if (platform) actor = /android|安卓/i.test(platform[1]) ? 'android' : 'web';
    const clause = part
      .slice(platform?.[0].length ?? 0)
      .trim()
      .replace(/\.$/, '');
    const add = (op: Instruction) => steps.push({ id: 's' + (steps.length + 1), actor, ...op });
    const search = clause.match(/^(?:搜索|查询|search for\s+)\s*(?:["“「'](.+?)["”」']|([\w.-]+))$/i);
    if (search) {
      add({ op: 'fill', target: 'id:query', value: search[1] ?? search[2] });
      add({ op: 'click', target: 'id:search' });
    } else add(instruction(clause, '/clauses/' + i));
  });
  return finish(steps, 'rules');
}
let busy = false;
export async function generate(request: Prompt) {
  requireRule(
    typeof request?.text === 'string' && request.text.trim() && request.text.length <= 2000,
    'PROMPT_SIZE',
  );
  requireRule(['web', 'android'].includes(request.platform ?? 'web'), 'UNKNOWN_ACTOR');
  requireRule(['rules', 'qwen'].includes(request.provider ?? 'rules'), 'UNKNOWN_GENERATOR');
  if (request.provider !== 'qwen') return rules(request);
  requireRule(!busy, 'GENERATOR_BUSY');
  busy = true;
  try {
    const raw = await new Promise<string>((ok, fail) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-File', modelLauncher(), '-Generate'], {
        env: {
          ...process.env,
          SPECROAM_PROMPT: Buffer.from(
            JSON.stringify({ text: request.text, platform: request.platform || 'web' }),
          ).toString('base64'),
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (part) => (output += part));
      child.stderr.resume();
      child.once('error', () => fail(new Fault('GENERATOR_START')));
      child.once('close', (code) => {
        const match = /^DRAFT ([a-zA-Z0-9+/=]+)\r?$/m.exec(output);
        if (!code && match) return ok(Buffer.from(match[1], 'base64').toString('utf8'));
        fail(new Fault(/^GEN_ERROR ([A-Z_]+)/m.exec(output)?.[1] || 'GENERATOR_FAILED'));
      });
    });
    return finish(JSON.parse(raw), 'qwen');
  } finally {
    busy = false;
  }
}
