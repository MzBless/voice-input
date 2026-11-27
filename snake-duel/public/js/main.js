import { Net } from './net.js';
import { Renderer } from './render.js';
import { bindInput } from './input.js';

const PROTOCOL_VERSION = 1;
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const CAUSE_TEXT = {
  wall: '撞上了墙',
  self: '咬到了自己',
  opponent: '撞上了对手的身体',
  head: '迎头相撞',
};

const $ = (sel) => document.querySelector(sel);
const els = {
  conn: $('#conn'),
  toast: $('#toast'),
  name: $('#name'),
  joinCode: $('#join-code'),
  homeError: $('#home-error'),
  roomCode: $('#room-code'),
  inviteLink: $('#invite-link'),
  seat0: $('#seat-0'),
  seat1: $('#seat-1'),
  btnReady: $('#btn-ready'),
  roomScore: $('#room-score'),
  hudTime: $('#hud-time'),
  hudMatch: $('#hud-match'),
  countdown: $('#countdown'),
  result: $('#result'),
  resultTitle: $('#result-title'),
  resultReason: $('#result-reason'),
  resultScore: $('#result-score'),
  rematchStatus: $('#rematch-status'),
  btnRematch: $('#btn-rematch'),
  youAre: $('#you-are'),
  ping: $('#ping'),
};
const screens = {
  home: $('#screen-home'),
  room: $('#screen-room'),
  match: $('#screen-match'),
};

const app = {
  screen: 'home',
  rules: null,
  code: null,
  seat: -1,
  room: null,
  snap: null,
  result: null,
  countdownEnd: 0,
  lastCountNum: null,
  localTurns: [],
};

const wsUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
const net = new Net(wsUrl);
const renderer = new Renderer($('#board'));

// ---------------- 页面工具 ----------------

function show(name) {
  app.screen = name;
  for (const [key, el] of Object.entries(screens)) el.hidden = key !== name;
  if (name === 'match') requestAnimationFrame(() => renderer.resize());
}

let toastTimer = null;
function toast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.hidden = true), 2600);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function playerName(seat) {
  if (seat === app.seat) return '你';
  const s = app.room && app.room.seats[seat];
  return s ? s.name : seat === 0 ? '青蛇' : '橙蛇';
}

function currentName() {
  const name = els.name.value.trim();
  localStorage.setItem('snake-duel-name', name);
  return name;
}

function fmtTime(ms) {
  const sec = Math.ceil(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function resetToHome() {
  app.code = null;
  app.seat = -1;
  app.room = null;
  app.snap = null;
  app.result = null;
  app.localTurns = [];
  els.result.hidden = true;
  els.countdown.hidden = true;
  history.replaceState(null, '', '/');
  show('home');
}

// ---------------- 网络事件 ----------------

net.on('open', () => {
  els.conn.classList.add('ok');
  net.send({ t: 'hello', v: PROTOCOL_VERSION });
});

net.on('close', () => {
  els.conn.classList.remove('ok');
  els.conn.textContent = '连接断开，正在重连…';
  els.ping.textContent = '延迟 -- ms';
  if (app.code) {
    toast('与服务器的连接断开了，已退出房间');
    resetToHome();
  }
});

net.on('welcome', (m) => {
  app.rules = m.rules;
  renderer.setRules(m.rules);
});

net.on('rtt', (rtt) => {
  els.ping.textContent = `延迟 ${rtt} ms`;
});

net.on('error', (m) => {
  if (app.screen === 'home') els.homeError.textContent = m.message;
  else toast(m.message);
});

net.on('joined', (m) => {
  app.code = m.code;
  app.seat = m.seat;
  app.result = null;
  els.homeError.textContent = '';
  els.roomCode.textContent = m.code;
  els.inviteLink.value = `${location.origin}/?room=${m.code}`;
  history.replaceState(null, '', `/?room=${m.code}`);
});

net.on('left', () => resetToHome());

net.on('room', (m) => {
  const prev = app.room;
  app.room = m;
  if (prev && prev.seats.filter(Boolean).length === 2 && m.seats.filter(Boolean).length < 2) {
    toast('对手离开了房间');
  }

  if (m.phase === 'waiting') {
    app.result = null;
    els.result.hidden = true;
    els.countdown.hidden = true;
    show('room');
    renderLobby();
  } else {
    if (app.screen !== 'match') show('match');
    if (m.phase !== 'ended') els.result.hidden = true;
    renderHudNames();
    if (m.phase === 'ended' && app.result) renderResult();
  }
});

net.on('countdown', (m) => {
  app.result = null;
  app.countdownEnd = performance.now() + m.ms;
  app.lastCountNum = null;
  els.result.hidden = true;
  els.countdown.hidden = false;
});

net.on('state', (m) => {
  if (app.snap && m.tick < app.snap.tick && m.tick !== 0) return; // 丢弃过期快照
  app.snap = m;
  app.localTurns = [];
  renderer.setSnapshot(m);
  renderHudStats();
});

net.on('round_end', (m) => {
  app.result = m;
  renderResult();
});

// ---------------- 渲染 UI ----------------

function renderLobby() {
  const r = app.room;
  [els.seat0, els.seat1].forEach((el, i) => {
    const s = r.seats[i];
    el.classList.toggle('empty', !s);
    el.classList.toggle('me', i === app.seat);
    if (!s) {
      el.innerHTML = `<div class="swatch"></div><div class="seat-name">等待对手加入…</div><div class="seat-status">${i === 0 ? '青蛇' : '橙蛇'}</div>`;
      return;
    }
    el.innerHTML = `<div class="swatch"></div>
      <div class="seat-name">${escapeHtml(s.name)}${i === app.seat ? '（你）' : ''}</div>
      <div class="seat-status ${s.ready ? 'ready' : ''}">${s.ready ? '已准备' : '未准备'}</div>`;
  });
  const me = r.seats[app.seat];
  const ready = Boolean(me && me.ready);
  els.btnReady.classList.toggle('on', ready);
  els.btnReady.textContent = ready ? '已准备（空格取消）' : '准备（空格）';
  els.roomScore.textContent = r.round > 0 ? `总比分 ${r.wins[0]} : ${r.wins[1]}${r.draws ? `（平 ${r.draws}）` : ''}` : '';
}

function renderHudNames() {
  const r = app.room;
  for (const i of [0, 1]) {
    const s = r.seats[i];
    $(`#hud-name-${i}`).textContent = s ? `${s.name}${i === app.seat ? '（你）' : ''}` : '已离开';
  }
  els.hudMatch.textContent = `第 ${r.round} 局 · 总比分 ${r.wins[0]} : ${r.wins[1]}`;
  els.youAre.textContent = app.seat === 0 ? '你是青蛇' : '你是橙蛇';
  els.youAre.style.color = app.seat === 0 ? 'var(--p0)' : 'var(--p1)';
}

function renderHudStats() {
  const snap = app.snap;
  if (!snap) return;
  snap.snakes.forEach((s, i) => {
    $(`#hud-score-${i}`).textContent = s.sc;
    $(`#hud-len-${i}`).textContent = `长度 ${s.b.length}${s.a ? '' : ' · 出局'}`;
  });
  els.hudTime.textContent = fmtTime(snap.timeLeft);
  els.hudTime.classList.toggle('low', snap.timeLeft <= 30000);
}

function renderResult() {
  const r = app.result;
  if (!r || !app.room) return;
  let title;
  let cls;
  if (r.winner < 0) {
    title = '平局';
    cls = 'draw';
  } else if (r.winner === app.seat) {
    title = '你赢了！';
    cls = 'win';
  } else {
    title = '你输了';
    cls = 'lose';
  }
  els.resultTitle.textContent = title;
  els.resultTitle.className = cls;

  let reason;
  if (r.reason === 'time') reason = '时间到，按得分判定胜负';
  else if (r.reason === 'left') reason = '对手离开了房间';
  else if (r.deaths.length === 2 && r.deaths.every((d) => d.cause === 'head')) reason = '两条蛇迎头相撞，同归于尽';
  else reason = r.deaths.map((d) => `${playerName(d.seat)}${CAUSE_TEXT[d.cause] || '出局了'}`).join('，');
  els.resultReason.textContent = reason;
  els.resultScore.textContent = `本局得分 ${r.scores[0]} : ${r.scores[1]}　·　总比分 ${r.wins[0]} : ${r.wins[1]}`;

  const seats = app.room.seats;
  const me = seats[app.seat];
  const opp = seats[app.seat === 0 ? 1 : 0];
  if (!opp) {
    els.rematchStatus.textContent = '对手已离开，等待新对手加入';
    els.btnRematch.disabled = true;
  } else if (me && me.rematch) {
    els.rematchStatus.textContent = '已请求再来一局，等待对手确认…';
    els.btnRematch.disabled = true;
  } else {
    els.rematchStatus.textContent = opp.rematch ? `${opp.name} 想再来一局！` : '';
    els.btnRematch.disabled = false;
  }
  els.countdown.hidden = true;
  els.result.hidden = false;
}

// ---------------- 输入 ----------------

function myNextDir() {
  const s = app.snap && app.snap.snakes[app.seat];
  if (!s) return null;
  const all = s.q.concat(app.localTurns);
  return all[0] || s.d;
}

function onDir(dir) {
  if (app.screen !== 'match' || !app.room || !app.snap || app.seat < 0) return;
  if (app.room.phase !== 'playing' && app.room.phase !== 'countdown') return;
  const s = app.snap.snakes[app.seat];
  if (!s || !s.a) return;
  const all = s.q.concat(app.localTurns);
  const last = all.length ? all[all.length - 1] : s.d;
  if (dir === last || dir === OPPOSITE[last] || all.length >= 2) return;
  app.localTurns.push(dir);
  net.send({ t: 'turn', dir });
}

function toggleReady() {
  const me = app.room && app.room.seats[app.seat];
  if (!me) return;
  net.send({ t: 'ready', value: !me.ready });
}

function requestRematch() {
  if (!els.btnRematch.disabled) net.send({ t: 'rematch' });
}

function leaveRoom() {
  net.send({ t: 'leave' });
  resetToHome();
}

bindInput({
  onDir,
  onAction() {
    if (app.screen === 'room') toggleReady();
    else if (app.screen === 'match' && app.room && app.room.phase === 'ended') requestRematch();
  },
});

// ---------------- 按钮 ----------------

function requireConnection() {
  if (!net.connected) {
    els.homeError.textContent = '还没连上服务器，请稍候再试';
    return false;
  }
  return true;
}

$('#btn-create').addEventListener('click', () => {
  if (!requireConnection()) return;
  net.send({ t: 'create', name: currentName() });
});

function joinRoom() {
  if (!requireConnection()) return;
  const code = els.joinCode.value.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) {
    els.homeError.textContent = '请输入 4 位房间码';
    return;
  }
  net.send({ t: 'join', code, name: currentName() });
}

$('#btn-join').addEventListener('click', joinRoom);
els.joinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinRoom();
});
els.joinCode.addEventListener('input', () => {
  els.joinCode.value = els.joinCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

$('#btn-copy').addEventListener('click', async () => {
  const text = els.inviteLink.value;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    els.inviteLink.select();
    document.execCommand('copy');
  }
  toast('邀请链接已复制，发给你的对手吧');
});

els.btnReady.addEventListener('click', toggleReady);
els.btnRematch.addEventListener('click', requestRematch);
$('#btn-leave').addEventListener('click', leaveRoom);
$('#btn-quit').addEventListener('click', leaveRoom);

// ---------------- 主循环 ----------------

function frame() {
  if (app.screen === 'match') {
    const phase = app.room ? app.room.phase : 'waiting';
    renderer.draw({ phase, mySeat: app.seat, myNextDir: myNextDir() });

    if (phase === 'countdown') {
      const left = app.countdownEnd - performance.now();
      const num = left > 0 ? Math.ceil(left / 1000) : 'GO';
      if (num !== app.lastCountNum) {
        app.lastCountNum = num;
        els.countdown.innerHTML = `<span class="pop">${num}</span>`;
      }
      els.countdown.hidden = false;
    } else if (phase === 'playing' && app.lastCountNum !== 'GO-done') {
      // GO 停留片刻后消失
      if (app.lastCountNum !== 'GO') els.countdown.innerHTML = '<span class="pop">GO</span>';
      app.lastCountNum = 'GO-done';
      setTimeout(() => {
        if (app.room && app.room.phase === 'playing') els.countdown.hidden = true;
      }, 600);
    }
  }
  requestAnimationFrame(frame);
}

// ---------------- 启动 ----------------

els.name.value = localStorage.getItem('snake-duel-name') || '';
const inviteCode = new URLSearchParams(location.search).get('room');
if (inviteCode) {
  els.joinCode.value = inviteCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  els.homeError.textContent = '';
}
show('home');
net.connect();
requestAnimationFrame(frame);
