'use strict';

/**
 * 端到端联机测试：启动真实服务器，用两个 WebSocket 客户端模拟两名玩家，
 * 走完 创建 → 加入 → 准备 → 倒计时 → 对战 → 结算 → 再来一局 → 对手离开。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { start, PROTOCOL_VERSION } = require('../server/index');

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    inbox.push(msg);
    for (const w of waiters.slice()) if (w.pred(msg)) {
      waiters.splice(waiters.indexOf(w), 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    }
  });
  return {
    ws,
    inbox,
    open: () => new Promise((r) => ws.once('open', r)),
    send: (m) => ws.send(JSON.stringify(m)),
    waitFor(pred, ms = 8000) {
      const hit = inbox.find(pred);
      if (hit) {
        inbox.splice(inbox.indexOf(hit), 1);
        return Promise.resolve(hit);
      }
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        w.timer = setTimeout(() => reject(new Error('等待消息超时')), ms);
        waiters.push(w);
      });
    },
    clear: () => inbox.splice(0),
  };
}

test('两名玩家完整对局并再来一局', { timeout: 30000 }, async () => {
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const a = client(srv.port);
    const b = client(srv.port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'hello', v: PROTOCOL_VERSION });
    b.send({ t: 'hello', v: PROTOCOL_VERSION });
    await a.waitFor((m) => m.t === 'welcome');
    await b.waitFor((m) => m.t === 'welcome');

    // 加入前的错误情况
    b.send({ t: 'join', code: 'ZZZZ', name: 'B' });
    assert.equal((await b.waitFor((m) => m.t === 'error')).code, 'not_found');

    a.send({ t: 'create', name: '小青' });
    const joinedA = await a.waitFor((m) => m.t === 'joined');
    assert.equal(joinedA.seat, 0);
    assert.match(joinedA.code, /^[A-Z0-9]{4}$/);

    b.send({ t: 'join', code: joinedA.code.toLowerCase(), name: '小橙' });
    const joinedB = await b.waitFor((m) => m.t === 'joined');
    assert.equal(joinedB.seat, 1);

    const roomA = await a.waitFor((m) => m.t === 'room' && m.seats[1]);
    assert.equal(roomA.seats[0].name, '小青');
    assert.equal(roomA.seats[1].name, '小橙');

    // 第三个人进不来
    const c = client(srv.port);
    await c.open();
    c.send({ t: 'hello', v: PROTOCOL_VERSION });
    await c.waitFor((m) => m.t === 'welcome');
    c.send({ t: 'join', code: joinedA.code, name: 'C' });
    assert.equal((await c.waitFor((m) => m.t === 'error')).code, 'full');
    c.ws.close();

    // 非法消息不会让服务器崩溃
    a.ws.send('not json');
    a.send({ t: 'turn', dir: 'sideways' });
    a.send({ t: 'unknown' });

    // 双方准备 → 倒计时，两边收到同一份初始状态
    a.send({ t: 'ready', value: true });
    b.send({ t: 'ready', value: true });
    await a.waitFor((m) => m.t === 'countdown');
    await b.waitFor((m) => m.t === 'countdown');
    const s0a = await a.waitFor((m) => m.t === 'state');
    const s0b = await b.waitFor((m) => m.t === 'state');
    assert.deepEqual(s0a.snakes, s0b.snakes);

    // 玩家 A 转向朝上，会撞墙；玩家 B 的画面里能看到 A 转向
    a.send({ t: 'turn', dir: 'up' });
    await a.waitFor((m) => m.t === 'room' && m.phase === 'playing');
    const seenByB = await b.waitFor((m) => m.t === 'state' && m.tick >= 1);
    assert.equal(seenByB.snakes[0].d, 'up');

    const endA = await a.waitFor((m) => m.t === 'round_end', 10000);
    const endB = await b.waitFor((m) => m.t === 'round_end', 10000);
    assert.equal(endA.winner, 1);
    assert.deepEqual(endA, endB); // 两边结算一致
    assert.deepEqual(endA.deaths, [{ seat: 0, cause: 'wall' }]);
    assert.deepEqual(endA.wins, [0, 1]);

    // 再来一局：双方都确认后重新倒计时，比分保留
    a.clear();
    b.clear();
    a.send({ t: 'rematch' });
    const half = await b.waitFor((m) => m.t === 'room' && m.seats[0] && m.seats[0].rematch);
    assert.equal(half.phase, 'ended');
    b.send({ t: 'rematch' });
    await a.waitFor((m) => m.t === 'countdown');
    const round2 = await b.waitFor((m) => m.t === 'room' && m.phase === 'countdown');
    assert.equal(round2.round, 2);
    assert.deepEqual(round2.wins, [0, 1]);

    // 对手离开：房间回到等待状态
    b.ws.close();
    const after = await a.waitFor((m) => m.t === 'room' && !m.seats[1]);
    assert.equal(after.phase, 'waiting');
    a.ws.close();
  } finally {
    await srv.close();
  }
});

test('对战中途离开，留下的玩家获胜', { timeout: 20000 }, async () => {
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const a = client(srv.port);
    const b = client(srv.port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'hello', v: PROTOCOL_VERSION });
    b.send({ t: 'hello', v: PROTOCOL_VERSION });
    a.send({ t: 'create', name: 'A' });
    const { code } = await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'ready', value: true });
    b.send({ t: 'ready', value: true });
    await a.waitFor((m) => m.t === 'room' && m.phase === 'playing');
    b.send({ t: 'leave' });
    const end = await a.waitFor((m) => m.t === 'round_end');
    assert.equal(end.winner, 0);
    assert.equal(end.reason, 'left');
    a.ws.close();
  } finally {
    await srv.close();
  }
});

test('版本不一致会被拒绝，静态页面和健康检查可访问', async () => {
  const srv = await start({ port: 0, host: '127.0.0.1' });
  try {
    const a = client(srv.port);
    await a.open();
    a.send({ t: 'hello', v: 999 });
    assert.equal((await a.waitFor((m) => m.t === 'error')).code, 'version');
    a.ws.close();

    const base = `http://127.0.0.1:${srv.port}`;
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /蛇行对决/);
    assert.equal((await fetch(`${base}/js/main.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 403);
  } finally {
    await srv.close();
  }
});
