const fs = require('node:fs');
const { join } = require('node:path');
const root = process.env.SPECROAM_REPORTS || 'reports';
const load = (path) => JSON.parse(fs.readFileSync(join(root, path), 'utf8'));
const rows = load('acceptance.json');
const esc = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const titles = { none: '正常结算', 'wrong-order': '同金额错单', 'lost-ack': '模拟回执丢失' };
const sdkName = (row) => (row.sdk === 'python' ? 'Python' : 'TypeScript');
const label = (row) => sdkName(row) + ' · ' + titles[row.injection];
const num = (ms) => (ms / 1000).toFixed(2) + ' s';
let summary = '',
  panels = '';
for (const [i, row] of rows.entries()) {
  if (!/^[a-f0-9-]{36}$/.test(row.runId)) throw Error('Invalid run ID');
  const { run, events } = load(join(row.runId, 'result.json'));
  const find = (kind) => events.find((e) => e.kind === kind);
  const { expected, shop, ledger } = find('assert.observed').payload;
  const writes = find('run.cleaning').payload.writes;
  const duration = num(events.at(-1).unixMs - events[0].unixMs);
  const expectedFailure = row.injection === 'wrong-order';
  if (run.runId !== row.runId || run.verdict !== (expectedFailure ? 'FAIL' : 'PASS') || writes !== 1)
    throw Error('Evidence mismatch');
  const shot = (file, caption) =>
    `<figure><figcaption>${caption}</figcaption><a href="${row.runId}/${file}"><img alt="${caption}" src="data:image/png;base64,${fs.readFileSync(join(root, row.runId, file)).toString('base64')}"></a></figure>`;
  const verdict = expectedFailure ? 'FAIL · 如期拦截' : 'PASS';
  summary += `<tr><td><a href="#run${i}">${label(row)}</a></td><td>${esc(expected.orderId)}</td><td class="${expectedFailure ? 'warn' : ''}">${esc(shop.orderId)}</td><td>${esc(ledger.orderId)}</td><td>${writes}</td><td>${duration}</td><td class="${expectedFailure ? 'warn' : 'ok'}">${verdict}</td></tr>`;
  const detail = expectedFailure
    ? '商家页展示了一笔金额相同的其他订单。完整订单号不一致，断言按预期失败。'
    : row.injection === 'lost-ack'
      ? '在点击成功后模拟运行器未取得首次回执。按操作 ID 查询唯一订单并再次读取买家回执，未重复点击。'
      : '买家回执、商家页面与接口订单号一致，租户、SKU、金额、币种和操作归属校验通过。';
  panels += `<section id="run${i}"><div class="eyebrow">0${i + 1}　/　${esc(run.code)}　·　${duration}</div>
 <h2>${label(row)}</h2><p>${detail}</p>
 <div class="shots">${shot('preview.png', 'Android · 提交前')}${shot('receipt.png', 'Android · 订单 ' + esc(expected.orderId))}${shot('seller.png', 'Web · 订单 ' + esc(shop.orderId))}</div>
 <p class="meta">租户 ${esc(ledger.tenant)}　/　SKU ${esc(ledger.sku)}　/　最小货币单位 ${esc(ledger.minor)} ${esc(ledger.currency)}<br>操作 ID　${esc(ledger.operationId)}<br>运行 ID　<a href="${row.runId}/result.json">${row.runId}</a></p>
 <details><summary>查看 ${events.length} 条事件</summary><pre>${esc(events.map((e) => e.seq.padStart(2, '0') + '   ' + num(e.unixMs - events[0].unixMs).padStart(8) + '   ' + (e.actorId || 'runner').padEnd(7) + '  ' + e.kind + '  ' + e.stepId + '  ' + e.code).join('\n'))}</pre></details></section>`;
}
const stamp = new Date(Number(load(join(rows[0].runId, 'result.json')).events[0].unixMs)).toISOString();
const doc = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SpecRoam · 跨端验收记录</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:48px 24px;background:#f1f5f7;max-width:1152px;color:#123140;font:15px/1.7 "Segoe UI","Microsoft YaHei",sans-serif}h1,h2{line-height:1.3;margin:10px 0}h1{font-size:32px}h2{font-size:23px}section{border:1px solid #dbe4e8;border-radius:14px;margin:22px 0;background:white;padding:24px;scroll-margin-top:12px}a,.ok,.eyebrow{color:#08685d}a{text-underline-offset:3px}.eyebrow{letter-spacing:1px;font-size:13px;font-weight:700}.warn{color:#99470f;font-weight:600}table{border-collapse:collapse;white-space:nowrap;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;border-bottom:1px solid #e0e9ee;padding:10px 10px 10px 0}th,.meta{color:#516974;font-size:13px}.meta{overflow-wrap:anywhere}.shots{display:grid;grid-template-columns:20fr 20fr 60fr;gap:16px}figure{margin:0}img{width:100%;display:block;border:1px solid #dde6ed}figcaption{font-size:14px;font-weight:600;margin-bottom:6px}details{border-top:1px solid #dce5e9;padding-top:12px}summary{cursor:pointer}pre,.scroll{overflow:auto}pre{font-size:13px}@media(max-width:720px){body{padding:24px 12px}section{padding:14px}.shots{grid-template-columns:1fr 1fr}figure:last-child{grid-column:1/-1}}@media print{section{break-inside:avoid}body{padding:0}}
</style><main><header class="eyebrow">SPECROAM　/　${require('../package.json').version}　/　${stamp.slice(0, 19).replace('T', ' ')} UTC</header>
<h1>跨端订单验收记录</h1><p>Android 原生买家端（日语）→ Web 商家端（英语）与只读订单接口并行核验。数据来自本地示例服务。</p>
<section><h2>${rows.length} 组结果符合预期</h2><div class="scroll"><table><thead><tr><th>SDK 与场景</th><th>买家</th><th>商家</th><th>接口</th><th>提交次数</th><th>耗时</th><th>用例结论</th></tr></thead><tbody>${summary}</tbody></table></div>
<p class="meta">错单场景预期返回 FAIL。每组使用独立订单，订单号按字符串比较。<br>共同计划 SHA-256　${esc(rows[0].planDigest)}</p></section>
${panels}</main></html>`;
fs.writeFileSync(join(root, 'acceptance.html'), doc);
console.log('Report:', join(root, 'acceptance.html'));
