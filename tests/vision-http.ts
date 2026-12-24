import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { captureFrame, fixturePoint } from '../packages/perception';

export type ResponseMode =
  | 'success'
  | 'off-target'
  | 'low'
  | 'unauthorized'
  | 'broken'
  | 'tool'
  | 'slow'
  | 'out-of-range'
  | 'mismatch'
  | 'redirect'
  | 'oversized';
export async function compatibleFixture() {
  const key = 'local-contract-probe-only';
  const calls: { operation: string; frameId: string; platform: string; role: string }[] = [];
  const model = 'fixture-vision-v1';
  const control: { mode: ResponseMode } = { mode: 'success' };
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer ' + key);
      assert.equal(req.headers['content-type'], 'application/json');
      let text = '';
      for await (const chunk of req) text += chunk;
      const contents = JSON.parse(text);
      assert.equal(contents.model, model);
      assert.equal(contents.stream, false);
      assert.equal(contents.response_format.type, 'json_object');
      const [system, user] = contents.messages;
      assert.equal(system.role, 'system');
      assert.equal(user.role, 'user');
      const [question, image] = user.content;
      assert.equal(question.type, 'text');
      assert.equal(image.type, 'image_url');
      assert.match(image.image_url.url, /^data:image\/png;base64,/);
      const { operation, platform, role, width, height, prompt } = JSON.parse(question.text);
      assert.ok(prompt.length > 0);
      const frame = captureFrame(Buffer.from(image.image_url.url.split(',')[1], 'base64'), platform, role);
      assert.equal(width, frame.width);
      assert.equal(height, frame.height);
      calls.push({ operation, platform, role, frameId: frame.id });
      const { mode } = control;
      if (mode === 'unauthorized') {
        res.writeHead(401).end('never echo ' + key);
        return;
      }
      if (mode === 'redirect') {
        res.writeHead(307, { Location: '/v1/other' }).end();
        return;
      }
      if (mode === 'broken') {
        res.end('invalid JSON' + key);
        return;
      }
      if (mode === 'slow') {
        setTimeout(() => res.end('{}'), 300);
        return;
      }
      if (mode === 'oversized') {
        res.end('x'.repeat(70000));
        return;
      }
      const answer =
        operation === 'locate'
          ? mode === 'off-target'
            ? { x: 0.01, y: 0.02 }
            : mode === 'out-of-range'
              ? { x: 1, y: 0.2 }
              : fixturePoint(frame)
          : operation === 'extract'
            ? { value: 'A7' }
            : { passed: mode !== 'mismatch' };
      const content = JSON.stringify({
        ...answer,
        confidence: mode === 'low' ? 0.3 : 0.97,
        ...(mode === 'tool' ? { action: 'click' } : {}),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          id: 'fixture',
          object: 'chat.completion',
          model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 41, completion_tokens: 8, total_tokens: 49 },
        }),
      );
    } catch {
      res.writeHead(400).end('invalid contract request');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    key,
    model,
    calls,
    control,
    baseURL: 'http://127.0.0.1:' + addr.port + '/v1',
    async close() {
      const end = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await end;
    },
  };
}
