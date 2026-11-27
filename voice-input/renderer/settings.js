const $ = (id) => document.getElementById(id);
let state = null;

const DEFAULTS = {
  sttModel: 'mistralai/voxtral-small-24b-2507',
  polishModel: 'deepseek/deepseek-chat',
  baseUrl: 'https://openrouter.ai/api/v1',
};

function setMsg(text, kind) {
  $('msg').textContent = text || '';
  $('msg').className = kind || '';
}

function payload() {
  return {
    apiKey: $('key').value,
    sttModel: $('stt').value.trim(),
    polishModel: $('polish').value.trim(),
    baseUrl: $('base').value.trim(),
  };
}

function renderResults(steps) {
  const box = $('results');
  box.innerHTML = '';
  box.style.display = 'block';
  for (const s of steps) {
    const row = document.createElement('div');
    row.className = 'step';
    const badge = document.createElement('span');
    badge.className = 'badge ' + (s.skipped ? 'skip' : s.ok ? 'ok' : 'err');
    badge.textContent = s.skipped ? '跳过' : s.ok ? '通过' : '失败';
    const body = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = s.name;
    const detail = document.createElement('div');
    detail.className = 'detail';
    detail.textContent = s.detail;
    body.append(name, detail);
    row.append(badge, body);
    box.append(row);
  }
}

async function init() {
  state = await window.settings.get();
  $('stt').value = state.sttModel;
  $('polish').value = state.polishModel;
  $('base').value = state.baseUrl;
  $('file').textContent = state.file;
  if (state.hasKey) {
    $('key').placeholder = `已保存(${state.keyHint}),留空表示不修改`;
    $('keyHint').textContent = 'Key 保存在本机的配置文件中(明文)。留空表示继续使用已保存的 Key。';
  }
  $('envWarn').style.display = state.envKey ? 'block' : 'none';
  $('key').focus();
}

$('toggle').onclick = () => {
  const show = $('key').type === 'password';
  $('key').type = show ? 'text' : 'password';
  $('toggle').textContent = show ? '隐藏' : '显示';
};

$('reset').onclick = () => {
  $('stt').value = DEFAULTS.sttModel;
  $('polish').value = DEFAULTS.polishModel;
  $('base').value = DEFAULTS.baseUrl;
};

$('open').onclick = () => window.settings.openFile();

$('test').onclick = async () => {
  setMsg('');
  $('test').disabled = true;
  $('save').disabled = true;
  $('test').textContent = '测试中…';
  try {
    renderResults(await window.settings.test(payload()));
  } catch (e) {
    setMsg('测试失败:' + (e && e.message ? e.message : e), 'err');
  } finally {
    $('test').disabled = false;
    $('save').disabled = false;
    $('test').textContent = '测试连接';
  }
};

$('save').onclick = async () => {
  setMsg('');
  $('save').disabled = true;
  try {
    const r = await window.settings.save(payload());
    if (!r.ok) {
      setMsg(r.error, 'err');
      $('save').disabled = false;
      return;
    }
    setMsg('已保存,现在可以按住 Ctrl+Alt+Space 说话了。窗口即将关闭…', 'ok');
    setTimeout(() => window.settings.close(), 1800);
  } catch (e) {
    setMsg('保存失败:' + (e && e.message ? e.message : e), 'err');
    $('save').disabled = false;
  }
};

init();
