import { createHash } from 'node:crypto';
import { requireRule } from '../compiler';
import type { Mark, Profile } from '../flow/screens';
import type { Mission } from './mission';
import type { Option } from './planner';

export type Access = NonNullable<Profile['exploration']>;
const unsafe =
  /buy|purchase|pay(?:ment)?|delete|remove|checkout|send|confirm|submit|logout|password|secret|token|otp|credit|购买|支付|删除|提交|发送|登录|退出|密码|验证码|下单|确认订单|转账|取消订单|授权/i;
export function policy(m: Mission, profile: Profile): Access {
  const access = profile.exploration;
  requireRule(
    access &&
      [access.click, access.fill, access.read].every(
        (list) =>
          Array.isArray(list) &&
          list.length <= 64 &&
          list.every((t) => typeof t === 'string' && /^(?:id|testid|res):[\w.:/-]+$/.test(t)),
      ),
    'EXPLORATION_DISABLED',
  );
  requireRule(
    access.read.includes(m.expect.target) &&
      !access.fill.includes(m.expect.target) &&
      !access.click.includes(m.expect.target),
    'ORACLE_DENIED',
  );
  return access;
}
export function inspect(m: Mission, marks: Mark[], access: Access) {
  const options: Option[] = [],
    view: string[] = [],
    blocked: string[] = [],
    entries: string[] = [];
  let observed: string | undefined;
  const count = new Map<string, number>();
  for (const mark of marks) count.set(mark.target, (count.get(mark.target) ?? 0) + 1);
  for (const mark of marks) {
    const { target, input, clickable, enabled, sensitive, text } = mark;
    const label = mark.label.replace(/\s+/g, ' ').slice(0, 80);
    const unique = count.get(target) === 1;
    if (target === m.expect.target) requireRule(unique && !sensitive && !input, 'ORACLE_AMBIGUOUS');
    if (sensitive || !unique || unsafe.test(target + ' ' + mark.label + ' ' + (input ? '' : text))) {
      if (input || clickable) blocked.push(sensitive ? '[sensitive]' : target.slice(0, 120));
      continue;
    }
    if (access.read.includes(target) && !input && !clickable) {
      if (target === m.expect.target) observed = text;
      view.push(target + ' ' + text.slice(0, 72));
      entries.push(target + '=' + text);
    }
    if (!input && !clickable) continue;
    if (!enabled || !(input ? access.fill : access.click).includes(target)) {
      blocked.push(target);
      continue;
    }
    if (input && (!m.input || text === m.input)) {
      entries.push(target + '=filled');
      continue;
    }
    entries.push(target + ':' + label);
    options.push({ target, label, op: input ? 'fill' : 'click' });
  }
  requireRule(options.length <= 24, 'TOO_MANY_OPTIONS');
  const state = createHash('sha256').update(JSON.stringify(entries.sort())).digest('hex').slice(0, 16);
  return { state, view: view.slice(0, 12), options, blocked: [...new Set(blocked)], observed };
}
