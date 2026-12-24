const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const root = join(process.env.SPECROAM_REPORTS || 'reports', 'vision');
const name = process.argv.includes('--web') ? 'web' : 'acceptance';
const data = JSON.parse(readFileSync(join(root, name + '.json'), 'utf8'));
const esc = (v) =>
  String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const total = (key) => data.reduce((sum, r) => sum + r[key], 0);
let table = '',
  panels = '',
  stamp;
for (const [i, r] of data.entries()) {
  assert.match(r.runId, /^[a-f0-9-]{36}$/);
  const file = (path) => readFileSync(join(root, r.runId, path));
  const { run, events } = JSON.parse(file('result.json').toString());
  const all = (kind) => events.filter((e) => e.kind === kind);
  stamp ??= new Date(Number(events[0].unixMs)).toISOString();
  const bad = r.scenario === 'off-target';
  assert.equal(run.code, bad ? 'VISION_TARGET_DENIED' : 'OK');
  assert.equal(all('vision.clicked').length, bad ? 0 : 2);
  assert.equal(all('run.cleaning')[0].payload.writes, bad ? 0 : 1);
  const platform = r.platform === 'android' ? 'Android' : 'Web';
  const sdk = r.sdk === 'python' ? 'Python' : 'TypeScript';
  const provider = r.provider === 'mock' ? 'Mock' : 'OpenAI 兼容';
  const label = bad ? '错误坐标已拦截' : '订单核对通过';
  const style = bad ? 'deny' : 'pass';
  const title = platform + ' · ' + provider + ' · ' + sdk;
  table += `<tr><td><a href="#case${i}">0${i + 1}　${platform}</a></td><td>${provider}</td><td>${sdk}</td><td>${r.calls} / ${r.http}</td><td>${r.clicks}</td><td>${r.writes}</td><td class="${style}">${label}</td></tr>`;
  const shots = all('vision.candidate')
    .map((e) => {
      const f = all('vision.frame').find((v) => v.payload.frameId === e.payload.frameId);
      const buyer = e.actorId === 'buyer';
      const { x, y } = e.payload;
      assert.ok(typeof x === 'number' && typeof y === 'number' && x >= 0 && y >= 0 && x < 1 && y < 1);
      const fileName = 'vision-' + (buyer ? 'buyer' : 'seller') + '.png';
      const px = Math.floor(f.payload.width * x),
        py = Math.floor(f.payload.height * y);
      return `<figure class="${e.payload.platform === 'android' ? 'phone' : ''}"><figcaption>${buyer ? '买家预览' : '商家查询'} · ${px}, ${py}</figcaption>
    <a href="${r.runId}/${fileName}" class="screen"><img alt="${buyer ? '买家端' : '商家端'}原始截图" src="data:image/png;base64,${file(fileName).toString('base64')}">
     <i class="${style}" style="left:${100 * x}%;top:${100 * y}%"></i></a></figure>`;
    })
    .join('');
  const steps = events
    .filter(
      (e) =>
        e.kind.startsWith('vision.') ||
        e.kind === 'write.intent' ||
        e.kind === 'step.failed' ||
        e.kind === 'run.finished',
    )
    .map((e) => {
      const p = e.payload;
      const text =
        e.kind === 'vision.result'
          ? p.operation + '　' + (p.confidence * 100).toFixed(0) + '%　' + p.durationMs + ' ms'
          : e.kind === 'vision.clicked'
            ? '点击 (' + p.x + ', ' + p.y + ')'
            : e.code;
      return [e.seq.padStart(2, '0'), (e.actorId || 'runner').padEnd(7), e.kind.padEnd(20), text].join(
        '  ',
      );
    })
    .join('\n');
  panels += `<section id="case${i}"><small>0${i + 1}　/　${esc(run.code)}</small><h2>${title}</h2>
 <p class="${style}">${bad ? '错误候选在预览步骤被拒绝，未点击，未提交。' : '订单 ' + esc(r.orderId) + ' 与商家页、只读接口一致。写入由固定控件执行。'}</p>
 <div class="shots">${shots}</div><details><summary>视觉事件与写入记录</summary><pre>${esc(steps)}</pre></details>
 <a class="id" href="${r.runId}/result.json">${r.runId} ↗</a></section>`;
}
writeFileSync(
  join(root, name + '.html'),
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>视觉插件 · 跨端验收</title>
<style>
*{box-sizing:border-box}body{margin:auto;background:#f2f5f7;color:#132e3e;font:15px/1.7 'Segoe UI','Microsoft YaHei',sans-serif;max-width:1120px;padding:36px 20px}a{color:#126858;text-underline-offset:4px}header{background:#0e3043;color:#fff;padding:28px;border-radius:16px}header small{color:#9de4ce}h1,h2{line-height:1.4;margin:8px 0 12px}h1{font-size:30px}h2{font-size:21px}small{color:#506a7d;font-weight:600;letter-spacing:.7px}section{padding:24px;background:#fff;border:1px solid #d5e0e8;border-radius:16px;margin-top:20px;scroll-margin-top:12px}header p{margin-bottom:0}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;white-space:nowrap}th{text-align:left;color:#506a7d;font-size:13px}td,th{border-bottom:1px solid #dde7ed;padding:10px 16px 10px 0}.deny{color:#a44313}.pass{color:#056558}.shots{display:flex;align-items:start;gap:20px;flex-wrap:wrap}figure{margin:0;flex:1 1 300px;max-width:800px}.phone{max-width:245px}figcaption{margin:8px 0;font-size:14px}.screen{display:block;position:relative;box-shadow:0 0 0 1px #d6e4ec}img{width:100%;display:block}.screen i{position:absolute;transform:translate(-50%,-50%);width:18px;height:18px;box-shadow:0 0 0 2px white;border:3px solid currentColor;background:#ffffff80;border-radius:50%}.screen .pass{color:#00756b}.screen .deny{color:#e46313}details{border-top:1px solid #e2e8ec;margin:24px 0 8px;padding-top:12px}summary{cursor:pointer}.scroll,pre{overflow:auto}pre{font-size:13px}.id{font:13px monospace;overflow-wrap:anywhere}@media(max-width:640px){body{padding:14px}section,header{padding:16px}h1{font-size:24px}}@media print{section{break-inside:avoid}}
</style><header><small>SPECROAM　/　VISION　/　${stamp.slice(0, 19).replace('T', ' ')} UTC</small>
<h1>${data.length} 组视觉插件测试符合预期</h1>
<div>${total('calls')} 次插件调用　 ·　${total('http')} 次本机 HTTP 请求　 ·　${total('writes')} 次订单提交</div>
<p>使用驱动采集的真实界面截图。兼容服务在本机按像素定位，提取和断言为预设响应。本报告不衡量真实大模型识别能力。</p></header>
<section><h2>验收明细</h2><div class="scroll"><table><thead><tr><th>买家端</th><th>插件</th><th>SDK</th><th>调用 / HTTP</th><th>视觉点击</th><th>提交</th><th>结果</th></tr></thead><tbody>${table}</tbody></table></div>
<p>点击端名查看现场。绿色圆圈标出通过校验的候选位置，橙色代表被拦截的位置。坐标单位为原始截图像素。</p></section>
${panels}</html>`,
);
console.log('Report:', join(root, name + '.html'));
