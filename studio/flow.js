'use strict';
const flowStudio = (() => {
  const names = {
    fill: '输入',
    click: '点击',
    wait: '等待可见',
    read: '读取文本',
    assert: '断言',
    swipe: '滑动',
    screenshot: '截图',
  };
  const icons = {
    fill: 'text-cursor-input',
    click: 'mouse-pointer-2',
    wait: 'timer',
    read: 'scan-text',
    assert: 'circle-check',
    swipe: 'move',
    screenshot: 'camera',
  };
  const errors = {
    UNKNOWN_TARGET: '找不到控件别名，请用 id:标识 或 text:文字。',
    UNRECOGNIZED_CLAUSE: '无法解析指令，请用逗号分隔动作。',
    ACTOR_RACE: '同一参与端上的动作需要明确先后关系。',
    BAD_REFERENCE: '请引用已执行的读取步骤的 .text 输出。',
    CYCLE: '步骤依赖形成循环。',
    BAD_YAML: '请检查 YAML 缩进和重复字段。',
    FLOW_SCHEMA: '字段、数据类型或动作不符合 2.0 格式。',
    MISSING_STEP: '依赖的步骤不存在。',
    BAD_TARGET: '请检查控件定位方式。',
    UNKNOWN_INPUT: '输入变量不存在。',
    DUPLICATE_STEP: '步骤 ID 已被占用。',
    PROFILE_MISSING: '请先配置本地测试目标。',
    BAD_DRAFT: '模型未能生成有效动作，请细化描述。',
  };
  let draft,
    cases = [],
    tab = 'steps',
    yaml = '',
    dirty = false,
    platform = 'web',
    provider = 'rules',
    error = '',
    busy = '',
    loading = false,
    frame,
    manualLoading = false,
    dragIndex = -1;
  let text = '在搜索框输入“蓝牙耳机”，点击搜索，等待结果出现，验证结果包含“耳机”，最后截图';
  const options = (items, current) =>
    Object.entries(items)
      .map(
        ([key, label]) =>
          `<option value="${esc(key)}" ${key === current ? 'selected' : ''}>${esc(label)}</option>`,
      )
      .join('');
  const button = (k, label, ic, style = 'btn', i = '', lock = false) =>
    `<button type="button" class="${style}" data-f="${k}" data-i="${esc(i)}" ${lock || busy ? 'disabled' : ''}>${ic ? icon(ic) : ''}${esc(label)}</button>`;
  const tool = (action, title, ic, i, disabled = false) =>
    `<button class="iconbtn" data-f="${action}" data-i="${i}" aria-label="${title}" title="${title}" ${busy || disabled ? 'disabled' : ''}>${icon(ic)}</button>`;
  const update = () => {
    if (section === 'flow') render();
  };
  const accept = (value) => {
    draft = value;
    yaml = value.yaml;
    dirty = false;
    error = '';
    tab = 'steps';
  };
  const fail = (e) => {
    const [code, path] = e.message.split(' · ');
    const spot = path?.match(/^\/(clauses|steps)\/(\d+)(.*)/);
    const where = spot ? `第 ${Number(spot[2]) + 1} ${spot[1] === 'steps' ? '步' : '句'} ${spot[3]}` : path;
    error = [where, errors[code] || code].filter(Boolean).join(' · ');
    if (modal.open) $('#falert') ? ($('#falert').textContent = error) : modal.close();
  };
  async function load(id) {
    const [next, list] = await Promise.all([api('flows/' + id), api('flows')]);
    cases = list;
    accept(next);
  }
  function rows() {
    const { steps, actors } = draft.plan;
    const parallel = draft.layers.some((layer) => layer.length > 1);
    return `<div class="flowsteps">${steps
      .map((s, i) => {
        const layer = draft.layers.findIndex((l) => l.includes(s.id)) + 1;
        const data = [
          s.target,
          s.op === 'assert' ? { equals: '等于', visible: '可见', contains: '包含' }[s.match || 'equals'] : '',
          s.value !== undefined ? JSON.stringify(s.value) : '',
        ].filter(Boolean);
        return `<div class="flowstep" draggable="${!busy}" data-pos="${i}">
    <span class="grip">${icon('grip-vertical')}</span>
    <span class="findex">${String(i + 1).padStart(2, '0')}</span>
    <span class="tile ${s.op === 'assert' ? 'green' : s.op === 'read' || s.op === 'wait' ? 'purple' : ''}">${icon(icons[s.op])}</span>
    <button data-f="edit" data-i="${i}" class="stepbody">
      <span class="row"><b>${names[s.op]}</b><span class="muted mono">${esc(s.id)}</span>${parallel ? badge('第 ' + layer + ' 组', 'info') : ''}</span>
      <span class="mini mono">${esc(data.join('  ') || '保存当前画面')}</span>
      ${s.after ? `<span class="mini">依赖 ${esc(s.after.join('、') || '无')}</span>` : ''}
    </button>
    <span class="mini fdevice">${icon(actors[s.actor].platform === 'web' ? 'monitor' : 'smartphone')}${esc(s.actor)}</span>
    <div class="row tools">${tool('up', '上移', 'chevron-up', i, i === 0)}${tool('down', '下移', 'chevron-down', i, i === steps.length - 1)}${tool('edit', '编辑步骤', 'pencil', i)}${tool('delete', '删除步骤', 'trash-2', i, steps.length === 1)}</div>
    </div>`;
      })
      .join('')}</div>`;
  }
  function library() {
    const item = (id, ic, name, info) =>
      `<button class="fcase" data-f="load" data-i="${id}">${icon(ic)}<span>${esc(name)}<small>${esc(info)}</small></span>${icon('chevron-right')}</button>`;
    return `<section class="panel fcases"><div class="line"><h2>用例库</h2>${button('import', '导入', 'upload', 'link')}<input id="fyamlfile" type="file" accept=".yaml,.yml,.json" hidden></div>
   ${item('web', 'monitor', '商品搜索', 'Web · 示例')}${item('cross', 'layers', '跨端搜索与传值', 'Android + Web · 示例')}
   ${cases.map((c) => item(c.id, 'file-code', c.name, c.steps + ' 步 · ' + c.id.slice(0, 8))).join('')}</section>`;
  }
  function editorView() {
    if (!draft) return empty('正在读取示例用例…');
    const { plan, layers } = draft;
    return `<div class="panel feditor">
   <div class="line heading ftitle"><div><h2>${esc(plan.caseId)}</h2><div class="mini">${plan.steps.length} 个步骤 · ${layers.length} 组执行 · ${draft.platforms.map((p) => os[p]).join(' + ')}</div></div>
   <div class="seg">${button('tab', '步骤', 'list-ordered', tab === 'steps' ? 'selected' : '', 'steps')}${button('tab', 'YAML', 'code-xml', tab === 'yaml' ? 'selected' : '', 'yaml')}</div></div>
   ${tab === 'steps' ? rows() : `<textarea id="fyaml" spellcheck="false" aria-label="用例 YAML" ${busy ? 'readonly' : ''}>${esc(yaml)}</textarea>`}
   <div class="line fbottom heading"><span id="fvalid" class="mini ${dirty ? '' : 'ok'}">${dirty ? '修改后待校验' : icon('circle-check') + ' 校验通过 · ' + draft.digest.slice(0, 8)}</span>
   <div class="row">${tab === 'steps' ? button('add', '添加步骤', 'plus', 'link') : button('validate', '校验 YAML', 'check', 'btn')}${button('export', '导出', 'download', 'link')}</div></div>
   </div>`;
  }
  function view(bar) {
    if (!draft && !loading) {
      loading = true;
      load('web').catch(fail).finally(update);
    }
    const manual = state.activity?.action === 'manual' && state.activity.active;
    const disabled = !!isBusy() || !draft;
    return `<div class="line heading"><div><h1>用例编排</h1><p class="subtitle">用自然语言起草测试，检查步骤后在指定设备上执行。</p></div>
    <div class="row">${manual ? button('stop', '结束录制', 'square', 'btn primary', '', !state.recorder) : button('manual', '手动录制', 'circle-dot', 'btn', '', disabled) + button('save', '保存用例', 'save', 'btn', '', disabled) + button('run', '运行用例', 'play', 'btn primary', '', disabled)}</div></div>
    ${bar}${error ? `<div class="callout error" role="alert">${esc(error)}</div>` : ''}
    ${
      manual
        ? manualView()
        : `<div class="fg"><div class="fleft"><section class="panel fprompt">
    <div class="row"><span class="fstar">${icon('sparkles')}</span><h2>自然语言生成</h2></div>
    <textarea id="ftext" aria-label="自然语言需求" maxlength="2000" ${busy ? 'readonly' : ''}>${esc(text)}</textarea>
    <div class="row foptions"><select id="fplatform" aria-label="默认平台">${options(os, platform)}</select><select id="fprovider" aria-label="生成方式">${options(state.modelReady ? { rules: '本地规则', qwen: 'Qwen3-VL 2B' } : { rules: '本地规则' }, provider)}</select></div>
    ${button('generate', busy === 'generate' ? '正在生成草稿…' : '生成草稿', 'wand-sparkles', 'btn primary', '', disabled)}
    <p class="muted">生成后可编辑，点击运行才会操作设备。</p>
    </section>${library()}</div><div>${editorView()}</div></div>`
    }`;
  }

  const field = (id, label, control) => `<label class="field" id="${id}field">${label}${control}</label>`;
  const input = (name, value) => `<input id="${name}" value="${esc(value)}" spellcheck="false">`;
  function edit(index) {
    const steps = draft.plan.steps;
    const s = steps[index] || {
      actor: steps.at(-1).actor,
      op: 'click',
      target: 'id:search',
      id: 'step' + (index + 1),
    };
    dialog(
      steps[index] ? '编辑步骤' : '添加步骤',
      `<div class="fedit">
   ${field('fid', '步骤 ID', input('fid', s.id))}
   ${field('factor', '参与端', `<select id="factor">${options(Object.fromEntries(Object.keys(draft.plan.actors).map((k) => [k, k])), s.actor)}</select>`)}
   ${field('fop', '动作', `<select id="fop">${options(names, s.op)}</select>`)}
   ${field('ftime', '超时毫秒', input('ftime', s.timeoutMs || 10000))}
   ${field('ftarget', '控件标识', input('ftarget', s.target))}
   ${field('fmatch', '匹配方式', `<select id="fmatch">${options({ equals: '等于', contains: '包含', visible: '可见' }, s.match)}</select>`)}
   ${field('fvalue', '值或变量', input('fvalue', s.value))}
   ${field('fafter', '依赖步骤 ID，以逗号分隔', input('fafter', s.after?.join(',') ?? ''))}</div>
   <label class="mini"><input type="checkbox" id="froot" ${s.after?.length === 0 ? 'checked' : ''}>无依赖，可与其他端并行</label>
   <div class="callout">空白依赖默认接在上一条之后。搜索示例可选 id:query、id:search、id:result、id:reset、id:status。使用 \${步骤ID.text} 引用读取结果。</div><div id="falert" role="alert" class="failed"></div>`,
      btn('close', '取消') + button('apply', '应用步骤', 'check', 'btn primary', index),
    );
    fields();
  }
  function fields() {
    const op = $('#fop').value,
      assert = op === 'assert';
    $('#ftargetfield').hidden = ['swipe', 'screenshot'].includes(op);
    $('#fmatchfield').hidden = !assert;
    $('#fvaluefield').hidden = !(
      op === 'fill' ||
      op === 'swipe' ||
      (assert && $('#fmatch').value !== 'visible')
    );
    $('#fafter').disabled = $('#froot').checked;
  }
  async function applyPlan(plan) {
    accept(await api('flows/check', { plan }));
  }
  async function move(i, j) {
    const plan = structuredClone(draft.plan);
    if (i === j || !plan.steps[i] || !plan.steps[j]) return;
    plan.steps.splice(j, 0, ...plan.steps.splice(i, 1));
    await applyPlan(plan);
  }
  function manualView() {
    if (!state.recorder) return empty('正在准备设备和独立会话…');
    if (!frame && !manualLoading) {
      manualLoading = true;
      queueMicrotask(() => handle('refresh'));
    }
    const steps = frame?.draft?.plan?.steps || [];
    return `<section class="panel pad actions"><div class="line heading"><h2>实时录制 · ${os[state.activity.platform]}</h2><div class="row">${button('refresh', '刷新画面', 'refresh-cw')}${button('gesture', '上滑', 'arrow-up', 'btn', 'up')}${button('gesture', '下滑', 'arrow-down', 'btn', 'down')}${button('snap', '截图', 'camera')}</div></div>
   <p class="subtitle">点击预览中的控件来选择动作。录制会实际操作设备，空闲三分钟后结束。</p>
   <div class="evidence"><div>${steps.map((s, i) => `<p class="fitem">${i + 1}　${names[s.op]}　<code>${esc(s.target || s.value)}</code></p>`).join('') || empty('等待第一次操作')}</div>
   <div class="tray">${frame ? `<img id="fmimg" src="data:image/png;base64,${frame.frame}" alt="当前测试画面">` : empty('正在读取画面…')}</div></div></section>`;
  }
  function selectMark(event) {
    const img = event.target,
      rect = img.getBoundingClientRect(),
      x = ((event.clientX - rect.x) * img.naturalWidth) / rect.width,
      y = ((event.clientY - rect.y) * img.naturalHeight) / rect.height;
    const mark = frame.marks
      .filter((m) => x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h)
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (!mark) return toast('此处没有可录制的控件标识。');
    dialog(
      '录制控件操作',
      field('mtarget', '目标', input('mtarget', mark.target)) +
        field(
          'mop',
          '动作',
          `<select id="mop">${options({ click: '点击', fill: '输入', assert: '断言文本相等', wait: '等待可见', read: '读取文本' }, mark.input ? 'fill' : 'click')}</select>`,
        ) +
        field('mvalue', '输入或期望的文本', input('mvalue', '')) +
        `<div id="falert" class="failed"></div>`,
      btn('close', '取消') + button('touch', '执行并录入', 'check', 'btn primary'),
    );
    $('#mvaluefield').hidden = !mark.input;
  }
  async function interact(action) {
    const next = await api('flows/interact', { id: state.recorder, seq: frame?.seq, action });
    frame = next;
    if (frame.draft) accept(frame.draft);
  }
  async function handle(k, i = '', extra) {
    if (busy) return;
    const n = Number(i);
    error = '';
    if (k === 'add' || k === 'edit') return edit(k === 'add' ? draft.plan.steps.length : n);
    if (k === 'import') return $('#fyamlfile').click();
    if (k === 'manual')
      return dialog(
        '手动录制',
        field('mos', '平台', `<select id="mos">${options(os, platform)}</select>`) +
          field('mprofile', '本地目标配置名', input('mprofile', 'demo')) +
          '<p class="muted">在独立会话中选择控件，实际执行并记入用例。请使用测试数据，避免输入敏感信息。</p>',
        btn('close', '取消') + button('begin', '开始录制', 'circle-dot', 'btn primary'),
      );
    busy = k;
    if (k === 'generate') update();
    try {
      if (k === 'generate') {
        accept(await api('flows/generate', { text, platform, provider }));
        toast(provider === 'rules' ? '已按规则生成草稿' : '本地 Qwen 已生成草稿');
      } else if (k === 'load') await load(i);
      else if (k === 'apply') {
        const plan = structuredClone(draft.plan);
        const s = {
          id: $('#fid').value,
          actor: $('#factor').value,
          op: $('#fop').value,
          timeoutMs: Number($('#ftime').value),
        };
        if (!$('#ftargetfield').hidden) s.target = $('#ftarget').value;
        if (!$('#fmatchfield').hidden) s.match = $('#fmatch').value;
        if (!$('#fvaluefield').hidden) s.value = $('#fvalue').value;
        if ($('#froot').checked) s.after = [];
        else if ($('#fafter').value.trim())
          s.after = $('#fafter')
            .value.split(/[,，]/)
            .map((x) => x.trim());
        plan.steps[n] = s;
        await applyPlan(plan);
        modal.close();
      } else if (k === 'delete') {
        const plan = structuredClone(draft.plan);
        plan.steps.splice(n, 1);
        await applyPlan(plan);
      } else if (k === 'up' || k === 'down' || k === 'move') {
        await move(n, k === 'move' ? extra : n + (k === 'up' ? -1 : 1));
      } else if (k === 'begin') {
        frame = null;
        manualLoading = false;
        state.activity = await api('flows/manual', {
          platform: $('#mos').value,
          profile: $('#mprofile').value,
        });
        modal.close();
        await reload();
      } else if (k === 'refresh') await interact();
      else if (k === 'stop') {
        await api('flows/interact', { id: state.recorder, stop: true });
        await reload();
      } else if (k === 'gesture') await interact({ op: 'swipe', value: i });
      else if (k === 'snap') await interact({ op: 'screenshot' });
      else if (k === 'touch') {
        const op = $('#mop').value;
        const action = { op, target: $('#mtarget').value };
        if (!$('#mvaluefield').hidden) action.value = $('#mvalue').value;
        modal.close();
        await interact(action);
      } else {
        if (k === 'upload') {
          yaml = await extra.text();
          dirty = true;
          tab = 'yaml';
        }
        if (dirty || k === 'validate') accept(await api('flows/check', { yaml }));
        if (k === 'tab') tab = i;
        if (k === 'save') {
          const item = await api('flows/save', { yaml });
          cases.unshift(item);
          toast('已在本地保存用例副本');
        }
        if (k === 'export') {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([yaml], { type: 'text/yaml' }));
          a.download = draft.plan.caseId + '.yaml';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        }
        if (k === 'run') {
          if (Object.values(draft.plan.actors).some((a) => a.profile !== 'demo')) {
            dialog(
              '运行自定义测试目标',
              `<p>将操作本机配置的 ${esc([...new Set(Object.values(draft.plan.actors).map((a) => a.profile))].join('、'))}。请核对测试环境和数据，点击和输入可能改变应用状态。</p>`,
              btn('close', '取消') + '<button class="btn primary" data-f="confirmRun">确认运行</button>',
            );
          } else await run();
        }
        if (k === 'confirmRun') {
          modal.close();
          await run();
        }
      }
    } catch (e) {
      fail(e);
      if (state.recorder) await reload();
    } finally {
      busy = '';
      update();
    }
  }
  async function run() {
    state.activity = await api('flows/run', { yaml, digest: draft.digest });
    await reload();
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (b) handle(b.dataset.f, b.dataset.i);
    if (e.target.id === 'fmimg' && !busy) selectMark(e);
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'ftext') text = e.target.value;
    if (e.target.id === 'fyaml') {
      yaml = e.target.value;
      dirty = true;
      $('#fvalid').textContent = '修改后待校验';
      $('#fvalid').classList.remove('ok');
    }
  });
  document.addEventListener('change', (e) => {
    const { id, value, files } = e.target;
    if (id === 'fplatform') platform = value;
    if (id === 'fprovider') provider = value;
    if (id === 'fyamlfile' && files?.length) handle('upload', '', files[0]);
    if (['fop', 'fmatch', 'froot'].includes(id)) fields();
    if (id === 'mop') $('#mvaluefield').hidden = !['assert', 'fill'].includes(value);
  });
  document.addEventListener('dragstart', (e) => {
    const row = e.target.closest('[data-pos]');
    if (row) {
      dragIndex = Number(row.dataset.pos);
      e.dataTransfer.setData('text/plain', String(dragIndex));
    }
  });
  document.addEventListener('dragover', (e) => {
    const row = e.target.closest('[data-pos]');
    if (row && dragIndex >= 0) {
      e.preventDefault();
      row.classList.add('drop');
    }
  });
  document.addEventListener('dragleave', (e) => e.target.closest('[data-pos]')?.classList.remove('drop'));
  document.addEventListener('dragend', () => {
    dragIndex = -1;
    document.querySelectorAll('.drop').forEach((el) => el.classList.remove('drop'));
  });
  document.addEventListener('drop', (e) => {
    const row = e.target.closest('[data-pos]');
    if (row && dragIndex >= 0) {
      e.preventDefault();
      handle('move', dragIndex, Number(row.dataset.pos));
    }
  });
  return {
    view,
    openDraft: async (source) => {
      const [data, list] = await Promise.all([api('flows/check', { yaml: source }), api('flows')]);
      accept(data);
      cases = list;
      loading = true;
    },
  };
})();
