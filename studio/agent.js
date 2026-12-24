'use strict';
const agentStudio = (() => {
  const defaults = '查找“蓝牙耳机”，打开商品详情，验证价格等于“299.00”';
  const modelNames = { qwen: 'Qwen3-VL 2B', heuristic: '本地规则' };
  const profiles = {
    'demo-catalog': '商品目录',
    'demo-catalog-notice': '商品目录 · 含提示页',
    demo: '搜索示例',
    custom: '自定义测试目标',
  };
  const ops = { click: '点击', fill: '输入', assert: '断言' };
  const feedback = {
    ORACLE_REQUIRED: '请写明期望结果，如“验证价格等于「299.00」”，或展开下方的断言设置。',
    BAD_ORACLE: '请指定有效的标识、匹配方式和期望值。',
    ORACLE_DENIED: '该配置未允许读取目标控件，请检查断言或权限。',
    EXPLORATION_DISABLED: '目标未显式允许探索。请先在本地目标文件配置 exploration。',
    PROFILE_MISSING: '找不到该本地目标配置。',
    BAD_BUDGET: '请将决策上限设为 1 到 24 之间的整数。',
    BAD_MISSION: '请检查平台、目标和配置名称。',
  };
  const spec = {
    platform: 'web',
    profile: 'demo-catalog',
    goal: defaults,
    planner: 'qwen',
    maxSteps: 8,
    custom: '',
    target: '',
    value: '',
    match: 'equals',
    input: '',
  };
  let focus = '',
    cache,
    fetching = '',
    error = '',
    current,
    chosen = 0,
    inFlight = false,
    advanced = false;
  const action = (name, title, ic = '', cl = 'btn', id = '', disabled = false) =>
    `<button data-agent="${name}" data-key="${esc(id)}" class="${cl}" ${disabled ? 'disabled' : ''}>${ic ? icon(ic) : ''}${esc(title)}</button>`;
  const options = (list, choice) =>
    Object.entries(list)
      .map(
        ([v, label]) => `<option value="${esc(v)}" ${choice === v ? 'selected' : ''}>${esc(label)}</option>`,
      )
      .join('');
  const field = (key, title, control) =>
    `<label class="field">${title}${control || `<input data-spec="${key}" value="${esc(spec[key])}">`}</label>`;
  const select = (key, title, items) =>
    field(key, title, `<select data-spec="${key}">${options(items, spec[key])}</select>`);
  const update = () => {
    if (section === 'agent') render();
  };
  function help() {
    dialog(
      '如何探索页面',
      '<h3>明确可验证的目标</h3><p>例如“查找「机械键盘」，打开详情，验证库存为「有货」”。模型按页面状态选择动作，运行器核对期望结果。</p><h3>限制可操作范围</h3><p>商品目录支持查询、导航和读取，禁止购买。自定义站点和 APK 需先配置 exploration。输入和截图会保存在本机，请使用测试数据。</p><h3>复用路径</h3><p>成功后在独立会话回放，验证通过可导出 YAML 或送到用例编排页。未完成的任务仅生成诊断和证据。</p>',
    );
  }
  function form(running) {
    return `<section class="panel agform"><div class="line"><h2>探索目标</h2>${action('help', '填写指南', 'circle-help', 'link')}</div>
   <fieldset ${running || inFlight ? 'disabled' : ''}>
   <textarea aria-label="探索目标" maxlength="360" data-spec="goal">${esc(spec.goal)}</textarea>
   <div class="agplatform">${Object.keys(os)
     .map((p) =>
       action(
         'os',
         os[p],
         p === 'web' ? 'monitor' : 'smartphone',
         'btn ' + (spec.platform === p ? 'picked' : ''),
         p,
       ),
     )
     .join('')}</div>
   ${select('profile', '测试环境', profiles)}
   ${spec.profile === 'custom' ? field('custom', '本地目标配置名') : ''}
   <div class="agpair">${select('planner', '决策方式', state.modelReady ? modelNames : { heuristic: '本地规则' })}${field('maxSteps', '决策上限', `<input type="number" min="1" max="24" data-spec="maxSteps" value="${esc(spec.maxSteps)}">`)}</div>
   <details id="agadvanced" ${advanced ? 'open' : ''}><summary>指定输入和断言</summary><div class="inside">
   ${field('input', '输入文本 · 默认从目标提取')}${field('target', '断言控件 · 例如 id:price')}
   <div class="agpair">${select('match', '匹配方式', { equals: '等于', contains: '包含', visible: '可见' })}${field('value', '预期文本')}</div>
   </div></details></fieldset>
   ${error ? `<div role="alert" class="callout error">${esc(error)}</div>` : ''}
   ${running ? action('stop', state.activity.stopping ? '正在停止…' : '停止探索', 'square', 'btn danger agstart', '', state.activity.stopping) : action('start', inFlight ? '正在启动…' : '开始探索', 'play', 'btn primary agstart', '', !!isBusy() || inFlight)}
   <p class="mini">${icon('shield-check')}仅操作已授权控件，成功后自动回放。</p></section>`;
  }
  function entries(events) {
    return events
      .filter((e) => e.kind === 'agent.observed')
      .map((e) => {
        const steps = events.filter((s) => s.stepId === e.stepId);
        const pick = steps.find((s) => s.kind === 'agent.decision')?.payload;
        const verify = steps.find((s) => s.kind === 'agent.assertion')?.payload;
        const pass = steps.some((s) => s.kind === 'step.passed');
        const replan = steps.some((s) => s.kind === 'agent.replan');
        const title = replan
          ? '页面变化，重新观察'
          : verify
            ? '验证 ' + verify.target
            : pick
              ? ops[pick.op] + ' ' + (pick.label || pick.target)
              : '观察页面';
        return { ...e.payload, step: e.stepId, shot: e.evidenceRefs[0], pick, verify, title, pass, replan };
      });
  }
  function shot(id, file, alt) {
    return /^agent-(?:[0-9]{1,2}|replay)\.png$/.test(file)
      ? `<a target="_blank" rel="noopener" href="/api/shot/${esc(id)}/${file}"><img alt="${esc(alt)}" src="/api/shot/${esc(id)}/${file}"></a>`
      : empty('没有可用截图');
  }
  const status = (r) =>
    r.verdict === 'INCONCLUSIVE'
      ? badge('未完成', 'warn')
      : r.verdict === 'CANCELLED'
        ? badge('已停止')
        : r.code === 'ASSERT_MISMATCH'
          ? badge('断言失败', 'bad')
          : verdict(r);
  function timeline(r, data) {
    const rows = entries(data.events);
    const last = rows.at(-1);
    const a = r.exploration;
    return `<div class="line heading"><h2>探索轨迹</h2><div class="row">${platform(r.platform)}${status(r)}</div></div>
     <p class="aggoal">${esc(a.goal)}</p>
     <div class="agnums"><div><b>${a.states ?? 0}</b> 页面状态</div><div><b>${a.decisions ?? 0}</b> 决策</div><div><b>${r.modelCalls}</b> 模型调用</div><div><b>${sec(r.ms)}</b> 总耗时</div></div>
     <div class="agpath"><div>${rows.map((entry, i) => `<button class="agline" data-agent="show" data-key="${i}"><span class="agcount ${entry.pass ? 'ok' : ''}">${i + 1}</span><span><b>${esc(entry.title)}</b><small>${esc(entry.pick?.target || entry.verify?.actual || '查看状态')}</small></span>${icon('chevron-right')}</button>`).join('') || empty('没有可用的操作记录')}</div>
     <div class="agshot">${last ? shot(r.runId, last.shot, '最后一次观察') : ''}</div></div>
     <div class="line heading agreview"><span class="mini ${a.verified ? 'ok' : ''}">${icon(a.verified ? 'circle-check' : 'circle-alert')}${a.verified ? '新会话回放通过' : '未导出回归用例'}</span>
     ${action('report', '查看报告', 'arrow-up-right', 'link', r.runId)}</div>`;
  }
  async function preview(id) {
    fetching = id;
    try {
      const response = await api('run/' + id);
      if (fetching === id) {
        cache = response;
        update();
      }
    } catch (e) {
      toast(e.message);
    } finally {
      if (fetching === id) fetching = '';
    }
  }
  function view(bar) {
    const a = state.activity,
      running = a?.active && a.action === 'agent';
    if (!state.modelReady) spec.planner = 'heuristic';
    const history = state.runs.filter((r) => r.action === 'agent');
    const r =
      history.find((r) => r.runId === focus) ||
      history.find((r) => r.exploration?.verified && r.exploration.planner === 'qwen') ||
      history[0];
    let content;
    if (running) {
      const steps = a.trace || [];
      content = `<div class="line"><h2>实时探索</h2>${badge('运行中', 'info')}</div>${steps.map((s, i) => `<div class="agline"><span class="agcount">${i + 1}</span>${esc(ops[s.op])} <code>${esc(s.target)}</code></div>`).join('')}<p class="callout">${esc(a.stage)} · ${steps.length} 次决策</p>`;
    } else if (!r) content = `<h2>探索轨迹</h2>${empty('启动后在此查看页面状态与决策路径。')}`;
    else if (cache?.run.runId === r.runId) content = timeline(r, cache);
    else {
      if (fetching !== r.runId) queueMicrotask(() => preview(r.runId));
      content = empty('正在读取探索证据…');
    }
    return `<div class="line heading"><div><h1>自主探索</h1><p class="subtitle">描述测试目标，让 Agent 按当前页面选择操作并验证结果。</p></div>${badge('本地执行', 'info')}</div>${bar}
   <div class="aglayout">${form(running)}<section class="panel agpanel">${content}</section></div>
   <section class="panel actions"><div class="panelhead line"><h2>探索记录</h2><span class="mini">共 ${history.length} 次</span></div>${
     history.length
       ? table(
           ['测试目标', '平台', '决策方式', '决策数', '结果', '开始时间', ''],
           history.map(
             (h) =>
               `<tr><td class="agdesc" title="${esc(h.exploration.goal)}">${esc(h.exploration.goal)}</td><td>${platform(h.platform)}</td><td>${modelNames[h.exploration.planner]}</td><td>${h.exploration.decisions ?? 0}</td><td>${status(h)}</td><td>${time(h.at)}</td><td>${action('report', '详情', '', 'link', h.runId)}</td></tr>`,
           ),
         )
       : empty('尚无探索记录')
   }</section>`;
  }
  function detail(r, events, index) {
    const summary = events.find((e) => e.kind === 'agent.report')?.payload || {};
    const yaml = events.find((e) => e.kind === 'agent.export')?.payload.yaml;
    const rows = entries(events);
    current = { r, events, summary, yaml, rows };
    focus = r.runId;
    cache = { run: r, events };
    chosen = index ?? Math.max(rows.length - 1, 0);
    const available = r.verdict === 'PASS' && summary.replay?.verdict === 'PASS' && yaml;
    const brief = `<div class="row">${status(r)} ${platform(r.platform)} ${badge(modelNames[r.exploration.planner])}<span class="mini">${summary.decisions || 0} 次决策 · ${summary.modelCalls || 0} 次模型调用 · ${sec(r.ms)}</span></div>
    <p class="aggoal">${esc(r.exploration.goal)}</p>
    <div class="callout ${r.verdict === 'FAIL' ? 'error' : ''}">${esc(summary.diagnosis || r.code)} ${summary.assertion ? `<br>目标 <code>${esc(summary.assertion.target)}</code>　预期 ${esc(summary.assertion.value ?? '可见')}　实际 ${esc(summary.actual ?? '未获取')}` : ''}</div>`;
    dialog(
      '探索报告 · ' + r.runId.slice(0, 8),
      brief +
        `<div class="evidence"><div class="steps">${rows.map((s, i) => action('entry', s.title, s.pass ? 'circle-check' : s.replan ? 'refresh-cw' : 'circle-alert', i === chosen ? 'selected' : '', i)).join('')}${available ? action('entry', '新会话回放', 'shield-check', '', rows.length) : ''}</div><div id="agdetail"></div></div>
   <details><summary>查看运行事件</summary><pre>${esc(JSON.stringify(events, null, 2))}</pre></details>`,
      action('json', '报告 JSON', 'file-down') +
        (available
          ? action('yaml', '导出 YAML', 'download') +
            action('open', '到用例编排', 'arrow-right', 'btn primary')
          : action('issue', '导出诊断', 'download')),
      true,
    );
    showEntry(chosen);
    update();
  }
  function showEntry(i) {
    const { r, rows } = current,
      entry = rows[i];
    document
      .querySelectorAll('[data-agent=entry]')
      .forEach((b) => b.classList.toggle('selected', Number(b.dataset.key) === i));
    $('#agdetail').innerHTML = entry
      ? `<div class="line"><b>${esc(entry.title)}</b><small class="mono">${esc(entry.state)}</small></div>
   <div class="tray agshot">${shot(r.runId, entry.shot, '操作前截图')}</div>
   <dl><dt>可选操作</dt><dd>${entry.options.map((o) => esc(ops[o.op] + ' ' + o.label + ' (' + o.target + ')')).join('、') || '无'}</dd>
   <dt>排除或禁用</dt><dd>${esc(entry.blocked.join('、') || '无')}</dd>
   <dt>本步结果</dt><dd>${entry.replan ? '页面变化，未执行' : entry.verify ? esc(entry.verify.actual) : entry.pick ? `${esc(entry.pick.target)} · 决策用时 ${sec(entry.pick.ms)}` : '未发出动作'}</dd></dl>`
      : r.exploration.verified
        ? `<h3>严格回放 · 未调用模型</h3><div class="tray agshot">${shot(r.runId, 'agent-replay.png', '回放最终截图')}</div>`
        : empty('未取得页面证据');
  }
  function download(name, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function start() {
    if (inFlight || isBusy()) return;
    const mission = {
      version: 'explore/1',
      caseId: 'studio_agent',
      goal: spec.goal.trim(),
      platform: spec.platform,
      profile: spec.profile === 'custom' ? spec.custom.trim() : spec.profile,
      planner: spec.planner,
      maxSteps: Number(spec.maxSteps),
    };
    if (advanced && spec.input) mission.input = spec.input;
    if (advanced && spec.target)
      mission.expect = {
        target: spec.target.trim(),
        match: spec.match,
        ...(spec.match === 'visible' ? {} : { value: spec.value }),
      };
    if (advanced && spec.value && !spec.target) throw new Error('请指定断言控件。');
    if (
      spec.profile === 'custom' &&
      !confirm(
        '将探索已授权的本地测试目标 ' +
          mission.profile +
          '，每个成功动作都会在新会话中再次执行。请确认使用隔离的测试数据。',
      )
    )
      return;
    error = '';
    inFlight = true;
    update();
    try {
      const a = await api('agent', mission);
      state.activity = a;
      await reload();
    } finally {
      inFlight = false;
      update();
    }
  }
  async function doAction(b) {
    const { agent: k, key } = b.dataset;
    if (k === 'help') return help();
    if (k === 'os') {
      spec.platform = key;
      update();
    }
    if (k === 'start') return start();
    if (k === 'stop') {
      await api('agent/stop', { id: state.activity.id });
      return reload();
    }
    if (k === 'show')
      return detail(
        state.runs.find((r) => r.runId === cache.run.runId),
        cache.events,
        Number(key),
      );
    if (k === 'report') return runDetail(key);
    if (k === 'entry') return showEntry(Number(key));
    if (k === 'json') download('agent.json', JSON.stringify(current.summary, null, 2));
    if (k === 'yaml') download('regression.yaml', current.yaml);
    if (k === 'issue') {
      const s = current.summary;
      download(
        'issue.md',
        `# 探索诊断 · ${s.code}\n\n${s.goal}\n\n${s.diagnosis}\n\n- 运行 ID ${current.r.runId}\n- 目标 ${JSON.stringify(s.assertion)}\n- 实际 ${s.actual ?? '未到达断言'}\n\n## 步骤\n\n${current.rows.map((e) => `- ${e.step} ${e.title}`).join('\n')}\n`,
      );
    }
    if (k === 'open') {
      await flowStudio.openDraft(current.yaml);
      modal.close();
      document.querySelector('#nav [data-id=flow]').click();
    }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-agent]');
    if (b)
      doAction(b).catch((e) => {
        error = feedback[e.message.split(' · ')[0]] || e.message;
        update();
        if (modal.open) toast(error);
      });
  });
  document.addEventListener('input', (e) => {
    const key = e.target.dataset.spec;
    if (key) spec[key] = e.target.value;
  });
  document.addEventListener('change', (e) => {
    const key = e.target.dataset.spec;
    if (key) {
      spec[key] = e.target.value;
      if (key === 'profile') update();
    }
  });
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.target.id === 'agadvanced' && e.target.isConnected) advanced = e.target.open;
    },
    true,
  );
  return { view, detail, help };
})();
