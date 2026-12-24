'use strict';
const $ = (s) => document.querySelector(s);
const modal = $('#dialog');
const session = $('meta[name=specroam-session]').content;
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (t) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[t],
  );
const icon = (name) => `<i class="ic" aria-hidden="true" style="--icon:url(/icons/${name}.svg)"></i>`;
for (const el of document.querySelectorAll('[data-icon]'))
  el.style.setProperty('--icon', `url(/icons/${el.dataset.icon}.svg)`);
const btn = (act, title, id = '', cl = 'btn', ic = '', extra = '') =>
  `<button class="${cl}" data-do="${act}" data-id="${esc(id)}" ${extra}>${ic ? icon(ic) : ''}${esc(title)}</button>`;
const badge = (label, color = '') => `<span class="badge ${color}">${esc(label)}</span>`;
const empty = (t) => `<div class="empty">${icon('inbox')}${esc(t)}</div>`;
const time = (t) => new Date(t).toLocaleString('sv-SE').slice(5);
const sec = (ms) => (ms / 1000).toFixed(1) + ' s';
const os = { web: 'Web', android: 'Android' },
  layouts = {
    normal: '原始界面',
    renamed: '买家控件改名',
    moved: '改名后移动',
    'seller-renamed': '商家控件改名',
  };
const verbs = {
  agent: '自主探索',
  flow: '用例执行',
  manual: '手动录制',
  record: '录制',
  replay: '严格回放',
  verify: '验证',
  approve: '批准',
  reject: '驳回',
  rollback: '回滚',
};
const nav = [
  ['home', '执行概览', 'layout-dashboard', '查看 Web 与 Android 的运行结果、定位变化和回放证据。'],
  ['agent', '自主探索', 'compass', '输入目标，观察每次决策，验证成功路径。'],
  ['flow', '用例编排', 'workflow', '生成、编辑和运行跨端测试步骤。'],
  ['runs', '运行记录', 'history', '按平台、订单号或运行 ID 查找记录，查看步骤和截图。'],
  ['versions', '录制版本', 'layers', '同一测试方案按平台管理版本。每次回放都会生成新的测试订单。'],
  ['repairs', '自愈审核', 'scan-search', '这里只显示控件标识发生变化的录制。通过正反例验证后可人工批准。'],
  ['history', '操作日志', 'scroll-text', '查看最近 200 次录制、验证和审核操作。'],
];
const stepName = {
  locate: '预览商品',
  submit: '提交订单',
  shop: '商家查询',
  ledger: '接口核对',
  compare: '订单断言',
};
const platform = (p) =>
  `<span class="mini">${icon(p === 'android' ? 'smartphone' : 'monitor')}${os[p] || '未知'}</span>`;
let state,
  section = location.hash === '#agent' ? 'agent' : location.hash === '#flow' ? 'flow' : 'home',
  filter = '',
  term = '',
  page = 0,
  detail,
  timer,
  poll,
  serial = 0;
const changes = (r) => Object.values(r.bindings).filter((b) => b.key !== b.previous);
const rev = (id) => state.revisions.find((r) => r.id === id);
const active = (r) => state.revisions.find((a) => a.scope === r.scope && a.active);
const isBusy = () => (state.activity?.active ? 'disabled' : '');
const status = (r) =>
  r.active
    ? badge('当前生效', 'good')
    : {
        draft: badge('待验证', 'warn'),
        verified: badge('待批准', 'info'),
        approved: badge('历史版本'),
        rejected: badge('已驳回'),
      }[r.status];
const verdict = (r) =>
  r.negative && r.code === 'ASSERT_MISMATCH' && r.verdict === 'FAIL'
    ? badge('错单已拦截', 'info')
    : r.negative
      ? badge('反例异常', 'bad')
      : r.code === 'REPLAY_STALE'
        ? badge('定位已失效', 'warn')
        : r.verdict === 'PASS'
          ? badge('通过', 'good')
          : badge(r.code, 'bad');
const label = (r) =>
  r.negative
    ? '错单反例'
    : r.action === 'verify'
      ? '正例验证'
      : r.action === 'record' && r.changes.length
        ? '自愈录制'
        : verbs[r.action];
const diff = (b) =>
  `<div class="diff"><code>${esc(b.previous)}</code>${icon('arrow-right')}<code class="new">${esc(b.key)}</code></div>`;
const errors = {
  REPLAY_STALE: '回放标识或方案已失效，请检查运行记录并重新录制。',
  BUSY: '已有任务在执行，请稍后再试。',
  REVISION_CONFLICT: '生效版本已变更，请刷新后重新录制。',
  VLM_NOT_INSTALLED: '未找到本地模型，请先安装或改用 Mock。',
  FORBIDDEN: '会话已失效，请重新加载页面。',
  WORKER_FAILED: '运行器启动失败，请检查本地依赖和设备日志。',
};
async function api(path, data) {
  const res = await fetch(
    '/api/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'x-specroam-session': session, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {},
  );
  const value = await res.json();
  if (!res.ok) throw new Error((errors[value.error] || value.error) + (value.path ? ' · ' + value.path : ''));
  return value;
}
function toast(text) {
  clearTimeout(timer);
  const el = $('#toast');
  el.hidden = false;
  el.textContent = text;
  timer = setTimeout(() => (el.hidden = true), 4400);
}
function dialog(title, body, foot = '', wide = false) {
  modal.className = wide ? 'wide' : '';
  modal.innerHTML = `<div class="panelhead line"><h2>${esc(title)}</h2>${btn('close', '', '', 'iconbtn', 'x', 'aria-label="关闭"')}</div><div class="content">${body}</div>${foot ? `<div class="modalfoot">${foot}</div>` : ''}`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
const segmented = () =>
  `<div class="seg">${Object.entries({ '': '全部', ...os })
    .map(([k, v]) => btn('filter', v, k, k === filter ? 'selected' : ''))
    .join('')}</div>`;
function chart() {
  const data = state.runs
    .filter((r) => !filter || filter === r.platform)
    .slice(0, 16)
    .reverse();
  if (!data.length) return empty('还没有运行记录');
  const tick = Math.max(1, Math.ceil(Math.max(...data.map((r) => r.ms)) / 4000));
  const lines = Array.from(
    { length: 5 },
    (_, i) => `<div class="gridline" style="bottom:${i * 25}%"><span>${i * tick}s</span></div>`,
  ).join('');
  const colors = { web: '#5369ec', android: '#21b69c' };
  return `<div class="chart-key">${Object.entries(colors)
    .map(([k, c]) => `<span class="key" style="--color:${c}">${os[k]}</span>`)
    .join('')}<span class="spacer"></span>最近 ${data.length} 次运行</div>
 <div class="chart">${lines}<div class="bars">${data
   .map((r, i) => {
     const text = `${os[r.platform]} · ${label(r)}`;
     return `<button class="bar" data-do="run" data-id="${esc(r.runId)}" style="--color:${colors[r.platform]}" aria-label="${text} ${sec(r.ms)}"><b style="height:${r.ms / (tick * 40)}%"></b><small>${String(i + 1).padStart(2, '0')}</small><span>${text}<br>${sec(r.ms)} · ${time(r.at).slice(6)}</span></button>`;
   })
   .join('')}</div></div>`;
}
const table = (headers, rows) =>
  `<div class="scroll"><table><thead><tr>${headers.map((t) => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
function runTable(rows) {
  return rows.length
    ? table(
        ['运行 ID', '买家端', '任务', '用例或界面', '结果', '耗时', '模型调用', '开始时间', ''],
        rows.map(
          (r) =>
            `<tr data-do="run" data-id="${esc(r.runId)}"><td class="mono">${esc(r.runId.slice(0, 8))}</td><td>${platform(r.platform)}</td><td>${label(r)}</td><td>${esc(r.caseId || layouts[r.layout] || '—')}</td><td>${verdict(r)}</td><td>${sec(r.ms)}</td><td>${r.modelCalls} 次</td><td class="muted">${time(r.at)}</td><td>${btn('run', '详情', r.runId, 'link')}</td></tr>`,
        ),
      )
    : empty('没有符合条件的记录');
}
function overview() {
  const { runs, revisions } = state;
  const repairs = revisions.filter((r) => changes(r).length);
  const metrics = [
    [
      '运行总数',
      runs.length,
      `Web ${runs.filter((r) => r.platform === 'web').length}　 Android ${runs.filter((r) => r.platform === 'android').length}`,
      'activity',
      '',
      'runs',
    ],
    [
      '正向通过',
      runs.filter((r) => r.verdict === 'PASS' && !r.negative).length,
      `另有 ${runs.filter((r) => r.negative && r.code === 'ASSERT_MISMATCH').length} 次错单拦截`,
      'circle-check',
      'green',
      'runs',
    ],
    [
      '修复提案',
      repairs.length,
      `${repairs.filter((r) => ['draft', 'verified'].includes(r.status)).length} 个版本待处理`,
      'scan-search',
      'purple',
      'repairs',
    ],
    [
      '模型调用',
      runs.reduce((s, r) => s + r.modelCalls, 0),
      `严格回放调用 ${runs.filter((r) => ['replay', 'verify'].includes(r.action)).reduce((s, r) => s + r.modelCalls, 0)} 次`,
      'sparkles',
      'orange',
      'runs',
    ],
  ];
  return `<div class="metrics">${metrics.map(([name, value, note, ic, cl, key]) => `<button class="metric" data-do="nav" data-id="${key}"><span class="tile ${cl}">${icon(ic)}</span><span class="metric-label">${name}</span><strong>${value}</strong><span class="note">${note}</span></button>`).join('')}</div>
 <div class="grid"><section class="panel pad"><div class="line"><h2>运行耗时</h2>${segmented()}</div>${chart()}</section>
 <section class="panel pad repair"><div class="line"><h2>最近修复</h2>${btn('nav', '查看全部', 'repairs', 'link', 'arrow-up-right')}</div>
 ${
   repairs
     .slice(0, 2)
     .map(
       (r) =>
         `<button class="smallrow" data-do="revision" data-id="${esc(r.id)}"><span class="line"><span class="row">${platform(r.platform)}<b>${changes(r)[0] === r.bindings.locate ? '结算预览' : '订单查询'}</b></span>${status(r)}</span>${diff(changes(r)[0])}</button>`,
     )
     .join('') || empty('尚未产生定位修复')
 }</section></div>
 <section class="panel"><div class="panelhead line"><h2>最近运行</h2>${btn('nav', '全部记录', 'runs', 'link', 'arrow-up-right')}</div>${runTable(runs.slice(0, 6))}</section>`;
}
function listRuns() {
  const rows = state.runs.filter(
    (r) =>
      (!filter || r.platform === filter) &&
      [r.runId, r.order, r.code, r.revision, r.caseId, r.exploration?.goal, label(r)]
        .join(' ')
        .toLowerCase()
        .includes(term.toLowerCase()),
  );
  const max = Math.max(1, Math.ceil(rows.length / 10));
  page = Math.min(page, max - 1);
  return `<div class="line heading filter">${segmented()}<input type="search" id="search" aria-label="搜索运行" placeholder="搜索用例、运行 ID、订单或错误码" value="${esc(term)}"></div><section class="panel">${runTable(rows.slice(page * 10, page * 10 + 10))}</section><div class="line actions"><span class="mini">共 ${rows.length} 条记录</span><div class="row">${btn('prev', '', '', 'btn', 'chevron-left', `aria-label="上一页" ${page ? '' : 'disabled'}`)}${page + 1} / ${max}${btn('next', '', '', 'btn', 'chevron-right', `aria-label="下一页" ${page + 1 < max ? '' : 'disabled'}`)}</div></div>`;
}

function revisions() {
  const rows = state.revisions.filter(
    (r) => (!filter || r.platform === filter) && (section === 'versions' || changes(r).length),
  );
  return `<div class="row filter">${segmented()}<span class="muted">共 ${rows.length} 个版本</span></div><div class="list">${
    rows
      .map(
        (r) => `<section class="revision panel pad">
 <div><div class="row">${platform(r.platform)}<b>v${r.number}</b>${status(r)}</div><p class="subtitle">${layouts[r.layout] || '—'} · ${time(r.created)}</p></div>
 <div>${changes(r).map(diff).join('') || `<span class="mini">沿用现有控件标识</span>`}<p class="subtitle">${r.actions.length} 个步骤 · ${r.check ? '已验证正例和错单反例' : '尚未完成验证'}</p></div>
 <div class="row">${btn('run', '录制证据', r.runId, 'link')}${btn('revision', ['verified', 'draft'].includes(r.status) ? '审核版本' : '版本详情', r.id)}</div></section>`,
      )
      .join('') || empty('还没有匹配的录制版本')
  }</div>`;
}
function historyTable() {
  return `<section class="panel actions">${table(
    ['时间', '操作', '平台', '目标版本', '原版本', '版本 ID'],
    state.history.map((h) => {
      const r = rev(h.revision);
      return `<tr><td>${time(h.at)}</td><td>${verbs[h.action]}</td><td>${platform(r.platform)}</td><td>${btn('revision', 'v' + r.number, r.id, 'link')}</td><td>${h.prior ? 'v' + rev(h.prior).number : '—'}</td><td class="mono">${esc(r.id)}</td></tr>`;
    }),
  )}${state.history.length ? '' : empty('还没有版本操作')}</section>`;
}
function revision(id) {
  const r = rev(id);
  const pending = ['draft', 'verified'].includes(r.status);
  const actions = [
    btn('run', '录制证据', r.runId, 'btn', 'image'),
    pending ? btn('confirm-reject', '驳回', id, 'btn danger', '', isBusy()) : '',
    r.status === 'draft' ? btn('verify', '验证正反例', id, 'btn primary', 'play', isBusy()) : '',
    r.status === 'verified' ? btn('confirm-approve', '批准生效', id, 'btn primary', 'check', isBusy()) : '',
    r.active
      ? btn('replay', '严格回放', id, 'btn primary', 'play', isBusy())
      : r.status === 'approved'
        ? btn('confirm-rollback', '回滚至此版本', id, 'btn', '', '' + isBusy())
        : '',
  ];
  const body = `<div class="line">${status(r)}<span class="mini">${time(r.created)}</span></div>
 <dl><dt>版本 ID</dt><dd class="mono">${esc(r.id)}</dd><dt>界面</dt><dd>${layouts[r.layout]}</dd><dt>上个版本</dt><dd>${r.parent ? 'v' + rev(r.parent).number : '首次录制'}</dd>
 ${Object.entries(r.bindings)
   .map(
     ([key, b]) =>
       `<dt>${stepName[key]}</dt><dd>${b.key === b.previous ? `<code>${esc(b.key)}</code>` : diff(b)}<span class="mini">${{ selector: '控件定位', provider: '视觉定位', cache: '缓存定位' }[b.source]}</span></dd>`,
   )
   .join('')}
 </dl>${r.check ? `<div class="row callout">查看验证证据 ${btn('run', '正例通过', r.check.positive, 'link')}${btn('run', '错单已拦截', r.check.negative, 'link')}</div>` : pending ? '<div class="callout">验证将在隔离的订单样例中执行两次严格回放，分别核对正常订单与错单。</div>' : ''}
 <h3>录制步骤</h3>${table(
   ['步骤', '执行端', '操作目标'],
   r.actions.map(
     (a) =>
       `<tr><td>${stepName[a.step]}</td><td>${os[a.platform] || 'API'}</td><td class="mono">${esc(a.target)}</td></tr>`,
   ),
 )}
 <details><summary>步骤依赖与方案摘要</summary><pre>${esc(JSON.stringify({ digest: r.digest, actions: r.actions }, null, 2))}</pre></details>`;
  dialog(`${os[r.platform]} · 录制版本 v${r.number}`, body, actions.join(''));
}
function confirmReview(action, id) {
  const r = rev(id),
    head = active(r);
  const message =
    action === 'reject'
      ? '驳回后这个草稿将无法再启用。'
      : `当前生效版本为 ${head ? 'v' + head.number : '无'}。后续严格回放将使用 v${r.number}。`;
  dialog(
    `确认${verbs[action]} ${os[r.platform]} v${r.number}`,
    `<p>${message}</p>`,
    btn('revision', '返回', id) +
      btn(
        'apply',
        '确认' + verbs[action],
        id,
        'btn primary',
        '',
        `data-action="${action}" data-expected="${esc(head?.id || '')}"`,
      ),
  );
}
function form(action, id) {
  const capture = action === 'record';
  const heads = state.revisions.filter((r) => r.active);
  if (!capture && !heads.length)
    return dialog(
      '还没有可回放的版本',
      '请先录制并完成正反例验证，批准一个版本后即可回放。',
      btn('nav', '查看录制版本', 'versions', 'btn primary'),
    );
  const select = (name, title, opts, value) =>
    `<label class="field">${title}<select id="${name}">${Object.entries(opts)
      .map(
        ([key, text]) =>
          `<option value="${esc(key)}" ${value === key ? 'selected' : ''}>${esc(text)}</option>`,
      )
      .join('')}</select></label>`;
  const chosen = rev(id) || heads.find((r) => r.platform === 'web') || heads[0];
  const choices = capture
    ? select('device', '买家端', os, 'web')
    : select(
        'version',
        '生效版本',
        Object.fromEntries(
          heads.map((r) => [r.id, `${os[r.platform]} · v${r.number} · ${layouts[r.layout]}`]),
        ),
        chosen.id,
      );
  const models = state.modelReady
    ? { qwen: 'Qwen3-VL 2B · 本地推理', mock: 'Mock · 本地测试替身' }
    : { mock: 'Mock · 本地测试替身' };
  dialog(
    capture ? '新建录制' : '严格回放',
    choices +
      select('layout', '测试界面', layouts, capture ? 'normal' : chosen.layout) +
      (capture ? select('model', '视觉插件', models, 'qwen') : '') +
      `<div class="callout">${capture ? '运行一次跨端订单流程。控件未命中时才请求视觉定位，执行成功后保存为待审核草稿。' : '按已批准的控件标识执行，跳过模型和视觉缓存。标识失效时停止回放。'}<br>订单仅写入本地测试服务。Android 任务会启动专用模拟器。</div>`,
    btn('close', '取消') + btn('start', capture ? '开始录制' : '开始回放', action, 'btn primary', 'play'),
  );
}
function eventName(key) {
  const e = detail?.events.find((e) => e.stepId === key && e.kind === 'step.started');
  return key === 'system' ? '运行事件' : e?.payload?.op ? key + ' · ' + e.payload.op : stepName[key] || key;
}
function evidenceStep(key) {
  const events = detail.events.filter((e) => (e.stepId || 'system') === key);
  const info = events.find((e) => e.kind === 'vision.result')?.payload;
  const pt = events.find((e) => e.kind === 'vision.candidate')?.payload;
  const refs = [...new Set(events.flatMap((e) => e.evidenceRefs))].filter((f) =>
    /^(preview|seller|receipt|vision-(buyer|seller)|flow-[0-9]{1,2})\.png$/.test(f),
  );
  for (const b of modal.querySelectorAll('.steps button'))
    b.classList.toggle('selected', key === b.dataset.id);
  $('#stepDetail').innerHTML =
    `<div class="row"><h3>${esc(eventName(key))}</h3>${info ? badge((info.provider === 'mock' ? 'Mock' : info.model) + ' · ' + sec(info.durationMs), 'info') : ''}</div>
 ${events
   .filter((e) => ['healing.candidate', 'replay.bound'].includes(e.kind))
   .map((e) =>
     e.kind === 'healing.candidate'
       ? diff(e.payload)
       : `<p class="subtitle">回放标识 <code>${esc(e.payload.key)}</code></p>`,
   )
   .join('')}
 ${refs.map((ref) => `<figure class="tray"><figcaption class="mini">${ref.startsWith('flow-') ? '步骤截图' : ref.startsWith('vision-') ? '视觉定位 · 点击前' : { 'preview.png': '结算预览 · 点击后', 'receipt.png': '买家回执', 'seller.png': '商家查询结果' }[ref]}</figcaption><a class="frame" target="_blank" rel="noopener" href="/api/shot/${esc(detail.run.runId)}/${ref}"><img alt="${ref}" src="/api/shot/${esc(detail.run.runId)}/${ref}">${pt && ref.startsWith('vision-') ? `<span class="pin" style="left:${Number(pt.x) * 100}%;top:${Number(pt.y) * 100}%"></span>` : ''}</a></figure>`).join('')}
 <details ${refs.length ? '' : 'open'}><summary>步骤事件 · ${events.length} 条</summary><pre>${esc(JSON.stringify(events, null, 2))}</pre></details>`;
}
async function runDetail(id) {
  detail = await api('run/' + id);
  const { events } = detail,
    r = state.runs.find((row) => row.runId === id);
  if (r.action === 'agent') return agentStudio.detail(r, events);
  const steps = [...new Set(events.map((e) => e.stepId || 'system'))];
  const menu = steps
    .map((key) => {
      const ok = events.some((e) => e.stepId === key && e.kind === 'step.passed');
      return btn(
        'step',
        eventName(key),
        key,
        ok ? 'ok' : key === 'system' ? '' : 'failed',
        key === 'system' ? 'list' : ok ? 'circle-check' : 'circle-alert',
      );
    })
    .join('');
  dialog(
    `${os[r.platform] || ''} · ${label(r)} · ${id.slice(0, 8)}`,
    `<div class="row">${verdict(r)} ${badge(r.code)}<span class="mini">${time(r.at)} · ${sec(r.ms)} · 模型调用 ${r.modelCalls} 次${r.action === 'flow' ? ' · ' + esc(r.caseId) : ' · 提交 ' + (r.writes ?? '—') + ' 次'}</span>${r.order ? badge('订单 ' + r.order) : ''}</div>
 <div class="evidence"><div class="steps">${menu}</div><div id="stepDetail"></div></div>`,
    (rev(r.revision) ? btn('revision', '查看版本', r.revision) : '') + btn('close', '关闭'),
    true,
  );
  evidenceStep(
    events.find((e) => e.kind === 'vision.result')?.stepId ||
      events.find((e) => e.kind === 'step.failed')?.stepId ||
      events.find((e) => e.stepId && e.evidenceRefs?.length)?.stepId ||
      steps[1] ||
      'system',
  );
}

function render() {
  const [, name, , description] = nav.find(([key]) => key === section);
  $('#crumb').textContent = name;
  $('#nav').innerHTML = nav
    .map(([key, title, ic]) =>
      btn(
        'nav',
        title,
        key,
        'navitem' + (key === section ? ' active' : ''),
        ic,
        key === section ? 'aria-current="page"' : '',
      ),
    )
    .join('');
  $('#environment').innerHTML =
    `<span class="mini">${icon('cpu')}${state.modelReady ? 'Qwen3-VL 2B · 已安装' : 'Mock · 本地可用'}</span>`;
  const a = state.activity;
  const bar = a?.active
    ? `<div class="row progress"><span class="spin">${icon('loader-circle')}</span>${os[a.platform]} · ${verbs[a.action]} · ${esc(a.stage)} ${a.progress?.negative ? '错单反例' : ''} ${esc(stepName[a.progress?.step] || a.progress?.step || '')}<span class="spacer"></span>${Math.round((Date.now() - a.started) / 1000)} 秒</div>`
    : a?.error
      ? `<div class="callout error">上次任务失败 · ${esc(errors[a.error] || a.error)}</div>`
      : '';
  $('#main').innerHTML =
    section === 'agent'
      ? agentStudio.view(bar)
      : section === 'flow'
        ? flowStudio.view(bar)
        : `<div class="line heading"><div><h1>${name}</h1><p class="subtitle">${description}</p></div><div class="row">${btn('nav', '用例编排', 'flow', 'btn', 'workflow')}${btn('replay', '严格回放', '', 'btn', 'play', isBusy())}${btn('record', '新建录制', '', 'btn primary', 'plus', isBusy())}</div></div>${bar}` +
          { home: overview, runs: listRuns, history: historyTable, versions: revisions, repairs: revisions }[
            section
          ]();
}
async function reload() {
  const turn = ++serial;
  clearTimeout(poll);
  const before = state?.activity;
  try {
    const next = await api('state');
    if (turn !== serial) return;
    state = next;
    const focus = document.activeElement?.id === 'search' && $('#search').selectionStart;
    render();
    if (focus !== false && $('#search')) {
      $('#search').focus();
      $('#search').setSelectionRange(focus, focus);
    }
    if (before?.active && !state.activity?.active) {
      const a = state.activity;
      toast(a?.error ? errors[a.error] || a.error : '任务完成，已更新运行记录');
      if (!modal.open && a && !a.error) {
        const row = a.rows[0];
        if (a.action === 'agent' || a.action === 'replay' || a.action === 'flow') await runDetail(row.runId);
        else if (a.action !== 'manual') revision(row.revision);
      }
    }
    if (state.activity?.active) poll = setTimeout(reload, state.recorder ? 9000 : 1000);
  } catch (e) {
    if (!state) $('#main').innerHTML = empty('工作台连接失败，请刷新重试。');
    toast(e.message);
    if (before?.active) poll = setTimeout(reload, 3500);
  }
}
async function command(b) {
  const { do: act, id } = b.dataset;
  if (act === 'menu') return $('#sidebar').classList.toggle('open');
  $('#sidebar').classList.remove('open');
  if (act === 'help' && section === 'agent') return agentStudio.help();
  if (act === 'help' && section === 'flow')
    return dialog(
      '用例编排指南',
      '<h3>从示例开始</h3><p>默认使用本地搜索示例。试试输入“在搜索框输入「A7」，点击搜索，断言结果等于「A7」”。Qwen 模式支持单端搜索场景，规则模式可以在句首指定 Web 或 Android。</p><h3>调整执行顺序</h3><p>拖动步骤或使用上下箭头排序。未写依赖时按列表顺序执行。显式依赖保留原值，跨端搜索示例展示了并行与变量传递。</p><h3>保存与运行</h3><p>保存会创建本地副本。点击运行后可在运行记录检查步骤和截图。手动录制会在设备上立即执行动作。</p>',
    );
  if (act === 'help')
    return dialog(
      '使用指南',
      `<h3>1　录制订单流程</h3><p>选择买家端与测试界面。商家端使用 Web，账本由 API 独立核对。工作台读取本地示例项目的运行数据。</p>
 <h3>2　检查定位修复</h3><p>选择控件改名的界面来测试旧标识失效。打开录制证据查看截图，红圈标出模型返回的位置。仅验证通过的稳定控件标识可用于回放。</p>
 <h3>3　验证并批准</h3><p>在录制版本里验证正常流程和错单反例。确认后点击批准生效。历史版本可回滚。</p>
 <h3>4　严格回放</h3><p>选择已生效的版本与对应界面。回放会执行真实的本地测试操作，跳过模型。若标识失效，请重新录制。</p>`,
    );
  if (act === 'refresh') {
    await reload();
    return;
  }
  if (act === 'close') return modal.close();
  if (act === 'nav') {
    if (state.activity?.action === 'manual' && state.activity.active && id !== 'flow')
      return toast('请先结束手动录制');
    section = id;
    window.history.replaceState(
      null,
      '',
      id === 'agent' ? '#agent' : id === 'flow' ? '#flow' : location.pathname,
    );
    term = filter = '';
    page = 0;
    modal.close();
    window.scrollTo(0, 0);
    return render();
  }
  if (act === 'filter') {
    filter = id;
    page = 0;
    return render();
  }
  if (act === 'prev' || act === 'next') {
    page += act === 'next' ? 1 : -1;
    return render();
  }
  if (act === 'revision') return revision(id);
  if (act === 'run') return runDetail(id);
  if (act === 'step') return evidenceStep(id);
  if (act === 'record' || act === 'replay') return form(act, id);
  if (act.startsWith('confirm-')) return confirmReview(act.slice(8), id);
  b.disabled = true;
  try {
    if (act === 'apply') {
      const { action, expected } = b.dataset;
      await api('review', { id, action, expected });
      modal.close();
      toast('已' + verbs[action]);
    } else if (act === 'start' || act === 'verify') {
      const action = act === 'verify' ? 'verify' : id;
      const version = rev(action === 'verify' ? id : $('#version')?.value);
      const job = {
        action,
        platform: version?.platform || $('#device').value,
        id: version?.id,
        layout: $('#layout')?.value || version.layout,
        model: $('#model')?.value || 'mock',
      };
      const activity = await api('jobs', job);
      state.activity = activity;
      modal.close();
    }
    await reload();
  } finally {
    b.disabled = false;
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b)
    command(b).catch((err) => {
      if (modal.open) modal.close();
      toast(err.message);
      reload();
    });
  else if (!e.target.closest('aside')) $('#sidebar').classList.remove('open');
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'search') return;
  term = e.target.value;
  page = 0;
  const slot = $('#main .panel');
  const tmp = document.createElement('div');
  tmp.innerHTML = listRuns();
  slot.nextElementSibling.replaceWith(tmp.querySelector('.actions'));
  slot.replaceWith(tmp.querySelector('.panel'));
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'version') $('#layout').value = rev(e.target.value).layout;
});
reload();
