import { createHash } from 'node:crypto';
import { canonical, requireRule } from '../compiler';
import type { Platform } from '../flow/compile';

export interface Assertion {
  target: string;
  match: 'equals' | 'contains' | 'visible';
  value?: string;
}
export interface Mission {
  version: 'explore/1';
  caseId: string;
  platform: Platform;
  profile: string;
  goal: string;
  input?: string;
  expect: Assertion;
  maxSteps: number;
  planner: 'qwen' | 'heuristic';
}
const names = new Map([
  ['价格', 'price'],
  ['库存', 'stock'],
  ['商品名称', 'heading'],
  ['搜索结果', 'result'],
  ['结果', 'result'],
  ['状态', 'status'],
  ['空提示', 'empty'],
]);
const invalid = /[\x00-\x1f]|\$\{/;
const clean = (s: unknown, n: number) =>
  typeof s === 'string' && !!s.trim() && s.length <= n && !invalid.test(s);
function inferred(goal: string) {
  const m = goal.match(
    /(?:验证|断言|检查|确认|assert\s+|check\s+|verify\s+)\s*(价格|库存|商品名称|搜索结果|结果|状态|空提示|price|stock|result|status|heading|id:[\w.-]+)\s*(等于|为|是|包含|显示|可见|equals|contains|is visible|is|=)\s*(.*?)\s*[。.]?$/i,
  );
  requireRule(m, 'ORACLE_REQUIRED', '/expect');
  const key = m[1].toLowerCase();
  const target = key.startsWith('id:') ? key : 'id:' + (names.get(key) ?? key);
  if (/可见|visible/i.test(m[2])) {
    requireRule(!m[3], 'BAD_ORACLE');
    return { target, match: 'visible' };
  }
  return {
    target,
    match: /包含|contains/i.test(m[2]) ? 'contains' : 'equals',
    value: m[3].replace(/^["“「'](.+)["”」']$/, '$1'),
  };
}
export function compileMission(raw: unknown) {
  requireRule(raw && typeof raw === 'object' && !Array.isArray(raw), 'BAD_MISSION');
  const r = raw as Record<string, any>;
  requireRule(
    Object.keys(r).every((k) =>
      ['version', 'caseId', 'goal', 'platform', 'profile', 'input', 'expect', 'maxSteps', 'planner'].includes(
        k,
      ),
    ),
    'BAD_MISSION',
  );
  const {
    version,
    caseId = 'exploration',
    goal,
    platform = 'web',
    profile = 'demo-catalog',
    maxSteps = 10,
    planner = 'qwen',
  } = r;
  requireRule(version === 'explore/1' && clean(goal, 360), 'BAD_MISSION', '/goal');
  requireRule(
    ['web', 'android'].includes(platform) && ['qwen', 'heuristic'].includes(planner),
    'BAD_MISSION',
    '/platform',
  );
  requireRule(
    [caseId, profile].every((s) => typeof s === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(s)),
    'BAD_MISSION',
    '/profile',
  );
  requireRule(Number.isInteger(maxSteps) && maxSteps >= 1 && maxSteps <= 24, 'BAD_BUDGET', '/maxSteps');
  const input =
    r.input === undefined
      ? (goal.match(/(?:搜索|查找|查询|search(?: for)?|find)\s*["“「']([^"”」']+)["”」']/i)?.[1] ??
        goal
          .match(
            /(?:搜索|查找|查询|search for\s+|find\s+)\s*([\w\u4e00-\u9fff -]{1,80}?)(?=[，,。；;]|并(?:验证|打开|检查)|$)/i,
          )?.[1]
          .trim())
      : r.input;
  if (input !== undefined) requireRule(clean(input, 120), 'BAD_INPUT', '/input');
  const expect = r.expect === undefined ? inferred(goal) : r.expect;
  requireRule(
    expect &&
      typeof expect === 'object' &&
      Object.keys(expect).every((k) => ['target', 'match', 'value'].includes(k)) &&
      clean(expect.target, 160) &&
      /^(?:(?:id|testid):[\w.-]+|res:[\w.]+:id\/\w+)$/.test(expect.target) &&
      ['equals', 'contains', 'visible'].includes(expect.match) &&
      (expect.match === 'visible' ? expect.value === undefined : clean(expect.value, 160)),
    'BAD_ORACLE',
    '/expect',
  );
  const plan: Mission = {
    version,
    caseId,
    goal,
    platform,
    profile,
    planner,
    maxSteps,
    expect,
    ...(input !== undefined ? { input } : {}),
  };
  const normalizedIrJson = Buffer.from(canonical(plan));
  return {
    kind: 'agent' as const,
    plan,
    normalizedIrJson,
    planDigest: createHash('sha256').update(normalizedIrJson).digest('hex'),
  };
}
export type CompiledMission = ReturnType<typeof compileMission>;
