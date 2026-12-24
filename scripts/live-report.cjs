const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const root = join(process.env.SPECROAM_REPORTS || 'reports', 'live');
const title = process.argv.includes('--web') ? 'web' : 'acceptance';
const { batch, model, rows, revision } = JSON.parse(readFileSync(join(root, title + '.json'), 'utf8'));
const fmt = (n) => (n / 1000).toFixed(2) + ' s';
const names = {
  primary: '常规定位',
  cold: '标识变更',
  warm: '跨进程复用',
  moved: '按钮移动',
  seller: '商家按钮变更',
};
const source = { primary: '原生控件', provider: '模型推理', cache: '缓存命中' };
const device = { web: 'Web', android: 'Android' };
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
const calls = sum('calls');
assert.match(batch, /^[a-f0-9-]{36}$/);
let table = '',
  evidence = '',
  stamp;
for (const [i, r] of rows.entries()) {
  assert.match(r.runId, /^[a-f0-9-]{36}$/);
  const folder = batch + '/' + r.runId;
  const file = (name) => readFileSync(join(root, folder, name));
  const { events, run } = JSON.parse(file('result.json').toString());
  stamp ??= new Date(Number(events[0].unixMs)).toISOString();
  assert.equal(run.verdict, 'PASS');
  assert.equal(events.find((e) => e.kind === 'run.cleaning').payload.writes, 1);
  assert.equal(events.filter((e) => e.kind === 'vision.result').length, r.calls);
  const text = names[r.scenario];
  const clickable = r.frame !== undefined;
  const link = clickable ? `<a href="#r${i}">${text}</a>` : text;
  const result = r.scenario === 'moved' ? '失效后重定位' : source[r.source];
  table += `<tr><td>${device[r.platform]}</td><td>${link}</td><td>${esc(r.sdk)}</td><td>${result}</td><td>${r.calls}</td><td>${r.calls ? fmt(r.modelMs) : '—'}</td><td>${fmt(r.elapsedMs)}</td><td><a href="${folder}/result.json">${esc(r.orderId)}</a></td></tr>`;
  if (!clickable) continue;
  const isPhone = r.platform === 'android';
  const img = r.role === 'buyer' ? 'vision-buyer.png' : 'vision-seller.png';
  const { width, height } = r.frame;
  const log = events
    .filter((e) => /^(vision|locator|cache)\.|^write.intent|^run.finished/.test(e.kind))
    .map(
      (e) =>
        e.seq.padStart(2, '0') +
        '  ' +
        e.kind.padEnd(20) +
        ' ' +
        (e.payload.reason || e.payload.source || e.payload.operation || e.code || ''),
    )
    .join('\n');
  const prior = rows.find((p) => p.platform === r.platform && p.scenario === 'cold');
  let description =
    r.scenario === 'warm'
      ? '与前一组使用相同页面，不同 SDK 进程从 SQLite 读取定位结果并重新校验。'
      : r.scenario === 'moved'
        ? `页面像素变化。丢弃旧点 (${prior.x}, ${prior.y})，重新推理后再点击。`
        : r.scenario === 'seller'
          ? '查询按钮 ID 改变，商家端依靠模型找到查询位置。'
          : '常规标识缺失。通过模型定位、控件复核与下一步状态检查后保存坐标。';
  evidence += `<section class="detail" id="r${i}"><div class="annotation"><small>${device[r.platform]}　/　${r.sdk}</small>
 <h2>${text}</h2><p>${description}</p>
 <dl><dt>点击坐标</dt><dd>(${r.x}, ${r.y})</dd><dt>图像尺寸</dt><dd>${width} × ${height}</dd>
 <dt>模型请求</dt><dd>${r.calls} 次</dd><dt>推理时间</dt><dd>${r.calls ? fmt(r.modelMs) : '—'}</dd>
 <dt>输入 / 输出 Token</dt><dd>${r.usage ? r.usage.input + ' / ' + r.usage.output : '—'}</dd>
 <dt>订单</dt><dd><a href="${folder}/result.json">${esc(r.orderId)} ↗</a></dd></dl>
 <details><summary>展开运行事件</summary><pre>${esc(log)}</pre></details></div>
 <figure class="${isPhone ? 'phone' : ''}"><a class="screen" href="${folder}/${img}"><img alt="${text}的定位截图" src="data:image/png;base64,${file(img).toString('base64')}"><i style="left:${(100 * r.x) / width}%;top:${(100 * r.y) / height}%"></i></a></figure></section>`;
}
const warm = rows.filter((r) => r.scenario === 'warm');
const changes = rows.filter((r) => r.scenario === 'moved');
const seconds = warm
  .map((w) => {
    const cold = rows.find((r) => r.platform === w.platform && r.scenario === 'cold');
    return device[w.platform] + ' 从 ' + fmt(cold.elapsedMs) + ' 降至 ' + fmt(w.elapsedMs);
  })
  .join('，');
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SpecRoam · 真实视觉模型验收</title>
<style>
*{box-sizing:border-box}body{max-width:1130px;margin:auto;padding:40px 22px;background:#f2f5f7;color:#123448;font:15px/1.7 "Segoe UI","Microsoft YaHei",sans-serif}h1,h2{line-height:1.35;margin:12px 0}h1{font-size:32px}h2{font-size:22px}a{color:#056754;text-underline-offset:4px}header{background:#112f40;color:white;padding:32px;border-radius:16px}small{font-size:13px;color:#48657a;font-weight:600}header small{color:#93e7ce}header p{margin-bottom:0}section{background:white;border:1px solid #dae3e7;border-radius:16px;margin-top:20px;padding:24px;scroll-margin-top:12px}table{width:100%;border-collapse:collapse;white-space:nowrap;font-variant-numeric:tabular-nums;text-align:left}td,th{border-bottom:1px solid #dbe5e9;padding:10px 16px 10px 0}th,dt,footer{color:#526c79;font-size:14px}pre,.scroll{overflow:auto}.detail{display:flex;gap:24px;align-items:center}.annotation{flex:1;min-width:0}dl{display:grid;grid-template-columns:160px auto;gap:6px}dd{margin:0;font-weight:600}summary{cursor:pointer;color:#006956}figure{width:55%;margin:0}figure.phone{max-width:246px;margin-inline:10%}.screen{display:block;position:relative;box-shadow:0 0 0 1px #d4e3e7}.screen i{position:absolute;width:18px;height:18px;border:3px solid #d9561f;background:#ffb59a63;box-shadow:0 0 0 2px white;transform:translate(-50%,-50%);border-radius:50%}img{display:block;width:100%}footer{padding:16px;overflow-wrap:anywhere}@media(max-width:720px){body{padding:16px 10px}section,header{padding:16px}h1{font-size:24px}.detail{display:block}figure,figure.phone{margin:22px auto 0;width:100%}}@media print{section{break-inside:avoid}}
</style><header><small>SPECROAM　 /　 QWEN3-VL-2B　 /　 ${stamp.slice(0, 19).replace('T', ' ')} UTC</small>
<h1>${rows.length} 组订单核对通过，每组仅提交一次</h1><div>${calls} 次本地模型推理　 ·　 ${warm.length} 次缓存命中　 ·　 ${changes.length} 次布局失效</div>
<p>同一用例首次缺少控件标识与缓存命中时的端到端用时，${seconds}。每个场景各运行一次，含设备和浏览器准备时间。</p></header>
<section><h2>实测明细</h2><div class="scroll"><table><thead><tr><th>买家端</th><th>场景</th><th>SDK</th><th>定位路径</th><th>推理次数</th><th>推理耗时</th><th>全程</th><th>订单</th></tr></thead><tbody>${table}</tbody></table></div>
<p>点击场景名查看定位依据，圆圈为实际点击位置。点击订单号查看对应事件。商家端均为 Web，提交订单固定使用控件。</p></section>
${evidence}<footer>模型 ${esc(model)} · llama.cpp · 本地示例数据<br>权重版本 ${esc(revision)}</footer></html>`;
writeFileSync(join(root, title + '.html'), page);
console.log('Report:', join(root, title + '.html'));
