'use strict';

const $ = (selector) => document.querySelector(selector);
const all = (selector) => document.querySelectorAll(selector);
const url = new URL(location.href);
const english = url.searchParams.get('lang') === 'en';
const local = (zh, en) => (english ? en : zh);

if (english) {
  document.documentElement.lang = 'en';
  document.title = 'SpecRoam · AI-native testing for Web and Android';
  all('[data-en]').forEach((el) => (el.textContent = el.dataset.en));
  all('[data-label]').forEach((el) => el.setAttribute('aria-label', el.dataset.label));
  $('meta[name=description]').content = $('.intro p').textContent;
  $('#lang').lang = 'zh-CN';
  $('#lang').setAttribute('aria-label', '切换到中文');
  $('#lang span').textContent = '中文';
}

$('#lang').onclick = () => {
  const target = new URL(location.href);
  if (english) target.searchParams.delete('lang');
  else target.searchParams.set('lang', 'en');
  location.assign(target);
};

function showMenu(open) {
  $('#nav').classList.toggle('open', open);
  $('#menu').setAttribute('aria-expanded', String(open));
}
$('#menu').onclick = () => showMenu(!$('#nav').classList.contains('open'));
document.addEventListener('click', (e) => {
  if (!e.target.closest('#menu')) showMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#nav').classList.contains('open')) {
    showMenu(false);
    $('#menu').focus();
  }
});

// The final assertion is performed by the runner after the agent's last action.
const actions = [
  ['click', 'browse', local('点击「搜索商品」', 'Open product search')],
  ['fill', 'keyword', local('输入「蓝牙耳机」', 'Enter “蓝牙耳机”')],
  ['click', 'find', local('点击「搜索」', 'Run search')],
  ['click', 'details', local('查看商品详情', 'Open product details')],
  ['click', 'continue', local('确认并继续查看商品', 'Confirm and continue')],
  ['assert', 'price', local('验证价格等于 299.00', 'Verify the price is 299.00')],
];
let platform, steps, index;
const number = (n) => String(n).padStart(2, '0');

function selectStep(i) {
  index = i;
  const [op, id, label] = steps[i];
  all('#steps button').forEach((button, n) => {
    if (i === n) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  $('#shot').src = `demo/${platform}-${i + 1}.png`;
  $('#shot').alt = `${platform} · ${label}`;
  $('#position').textContent = `${number(i + 1)} / ${number(steps.length)}`;
  $('#operation').textContent = `${op} · id:${id}`;
  $('#prev').disabled = i === 0;
  $('#next').disabled = i === steps.length - 1;
}

function setPlatform(name) {
  const lastId = steps?.[index][1] ?? 'price';
  platform = name;
  steps = actions.filter(([, id]) => platform === 'android' || id !== 'continue');
  all('[data-platform]').forEach((el) =>
    el.setAttribute('aria-pressed', String(el.dataset.platform === name)),
  );
  $('.viewer').classList.toggle('phone', name === 'android');
  $('#yaml').href = `demo/${name}.yaml`;
  $('#yaml').download = `specroam-${name}.yaml`;
  $('#steps').replaceChildren(
    ...steps.map(([, , label], i) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      const n = document.createElement('b');
      n.textContent = i + 1;
      button.append(n, label);
      button.onclick = () => selectStep(i);
      li.append(button);
      return li;
    }),
  );
  const matched = steps.findIndex(([, id]) => id === lastId);
  selectStep(matched === -1 ? steps.length - 1 : matched);
}
setPlatform('web');
all('[data-platform]').forEach((el) => (el.onclick = () => setPlatform(el.dataset.platform)));
$('#prev').onclick = () => selectStep(index - 1);
$('#next').onclick = () => selectStep(index + 1);

function enlarge(img) {
  $('dialog img').src = img.src;
  $('dialog img').alt = img.alt;
  $('dialog').showModal();
}
$('#view-step').onclick = () => enlarge($('#shot'));
$('#view-studio').onclick = () => enlarge($('#view-studio img'));
$('#close').onclick = () => $('dialog').close();
$('dialog').onclick = (e) => {
  if (e.target === $('dialog')) $('dialog').close();
};

let sample = $('#cli');
let timer;
all('[data-sample]').forEach((button) => {
  button.onclick = () => {
    sample.hidden = true;
    sample = document.getElementById(button.dataset.sample);
    sample.hidden = false;
    $('#cli-note').hidden = sample.id !== 'cli';
    $('#sdk-note').hidden = sample.id === 'cli';
    const install = document.getElementById('install-' + sample.id);
    $('#install').hidden = !install;
    all('#install code').forEach((el) => (el.hidden = el !== install));
    if (install) {
      $('#package-name').textContent = install.dataset.package;
      $('#install-source').href =
        install.dataset.source || 'https://github.com/zhwzhz/specroam/releases/tag/v0.6.0';
    }
    $('#copy-status').textContent = '';
    all('[data-sample]').forEach((el) => el.setAttribute('aria-pressed', String(el === button)));
  };
});
$('#copy').onclick = () => copyText(sample);
$('#copy-install').onclick = () => copyText($('#install code:not([hidden])'));
async function copyText(element) {
  clearTimeout(timer);
  try {
    await navigator.clipboard.writeText(element.textContent);
    $('#copy-status').textContent = local('已复制', 'Copied');
  } catch {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $('#copy-status').textContent = local('已选中，请手动复制', 'Selected. Copy manually.');
  }
  timer = setTimeout(() => ($('#copy-status').textContent = ''), 2400);
}
