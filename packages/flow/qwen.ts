import { Fault, requireRule } from '../compiler';
import { demoTargets, finish } from './generate';
import { Action } from './compile';

async function main() {
  const { text, platform } = JSON.parse(Buffer.from(process.env.SPECROAM_PROMPT!, 'base64').toString('utf8'));
  const endpoint = process.env.VISION_BASE_URL;
  requireRule(endpoint && /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(endpoint), 'LOCAL_GENERATOR_REQUIRED');
  const schema = {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        minItems: 1,
        maxItems: 16,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [
                'fill',
                'click',
                'wait',
                'equals',
                'contains',
                'visible',
                'read',
                'swipe',
                'screenshot',
                'unsupported',
              ],
            },
            target: { type: 'string', enum: [...demoTargets, 'none'] },
            value: { type: 'string', maxLength: 160 },
          },
          required: ['op', 'target', 'value'],
          additionalProperties: false,
        },
      },
    },
    required: ['steps'],
    additionalProperties: false,
  };
  const prompt =
    'Convert this user test request to ordered UI actions. Do not invent values or add steps. Use the exact text from the user, preserving language. Available targets: query = 搜索框 input, search = 搜索 button, reset = 重置 button, result = 搜索结果, status = 状态, title = 标题, footer = 页脚. fill takes target query and literal value. click takes search or reset. equals, contains and visible are assertions. wait waits for target. swipe uses target none and value up/down/left/right. screenshot uses target none. For unused value use empty string. If unsupported use op unsupported. Example: 搜索 A7 并验证结果包含 A7 => {"steps":[{"op":"fill","target":"query","value":"A7"},{"op":"click","target":"search","value":""},{"op":"contains","target":"result","value":"A7"}]}. Return JSON only.';
  const response = await fetch(endpoint + '/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(120000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.VISION_API_KEY },
    body: JSON.stringify({
      model: 'qwen3-vl-2b-local',
      temperature: 0,
      max_tokens: 900,
      response_format: { type: 'json_schema', json_schema: { name: 'flow', strict: true, schema } },
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: text },
      ],
    }),
  });
  requireRule(response.ok, 'GENERATOR_HTTP');
  const choice = ((await response.json()) as any).choices?.[0];
  requireRule(choice?.finish_reason === 'stop', 'DRAFT_TRUNCATED');
  const raw = JSON.parse(choice.message.content).steps;
  requireRule(Array.isArray(raw) && raw.length > 0 && raw.length <= 16, 'BAD_DRAFT');
  const steps: Action[] = raw.map(({ op, target, value }, i) => {
    requireRule(op !== 'unsupported' && typeof value === 'string' && typeof target === 'string', 'BAD_DRAFT');
    const assert = ['equals', 'contains', 'visible'].includes(op);
    const withValue = ['fill', 'swipe', 'equals', 'contains'].includes(op);
    const withTarget = !['screenshot', 'swipe'].includes(op);
    if (withTarget) requireRule(demoTargets.includes(target), 'BAD_DRAFT');
    if (withValue && op !== 'swipe')
      requireRule(value && text.includes(value) && !value.includes('$' + '{'), 'UNSUPPORTED_LITERAL');
    return {
      id: 's' + (i + 1),
      actor: platform,
      op: assert ? 'assert' : op,
      ...(assert ? { match: op } : {}),
      ...(withTarget ? { target: 'id:' + target } : {}),
      ...(withValue ? { value } : {}),
    };
  });
  if (/验证|断言|检查|确认|assert|check|verify|expect/i.test(text))
    requireRule(
      steps.some((s) => s.op === 'assert'),
      'MISSING_ASSERTION',
    );
  finish(steps, 'qwen');
  console.log('DRAFT ' + Buffer.from(JSON.stringify(steps)).toString('base64'));
}
main().catch((e) => {
  console.log('GEN_ERROR ' + (e instanceof Fault ? e.code : 'GENERATOR_OUTPUT'));
  process.exitCode = 1;
});
