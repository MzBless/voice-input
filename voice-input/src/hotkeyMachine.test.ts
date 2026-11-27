import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HotkeyMachine, HotkeyEvent } from './hotkeyMachine';

function setup(holdMs = 300) {
  let t = 0;
  const events: HotkeyEvent[] = [];
  const m = new HotkeyMachine((e) => events.push(e), holdMs, () => t);
  return { m, events, advance: (ms: number) => { t += ms; } };
}

test('按住说话:按下开始,超过阈值后松开结束', () => {
  const { m, events, advance } = setup();
  m.onKeyDown();
  assert.deepEqual(events, ['start']);
  advance(2000);
  m.onKeyUp();
  assert.deepEqual(events, ['start', 'stop']);
  assert.equal(m.state, 'idle');
});

test('点按切换:快速松开后继续录音,再按一次结束', () => {
  const { m, events, advance } = setup();
  m.onKeyDown();
  advance(100);
  m.onKeyUp();
  assert.deepEqual(events, ['start']);
  assert.equal(m.state, 'recording-toggle');
  advance(3000);
  m.onKeyDown(); // 第二次按下即结束
  assert.deepEqual(events, ['start', 'stop']);
  m.onKeyUp(); // 第二次的松开不应再触发任何事件
  assert.deepEqual(events, ['start', 'stop']);
  assert.equal(m.state, 'idle');
});

test('按住时系统发出的重复 keydown 被忽略', () => {
  const { m, events, advance } = setup();
  m.onKeyDown();
  advance(500);
  m.onKeyDown();
  m.onKeyDown();
  assert.deepEqual(events, ['start']);
  m.onKeyUp();
  assert.deepEqual(events, ['start', 'stop']);
});

test('恰好等于阈值算按住', () => {
  const { m, events, advance } = setup(300);
  m.onKeyDown();
  advance(300);
  m.onKeyUp();
  assert.deepEqual(events, ['start', 'stop']);
});

test('reset 后可重新开始', () => {
  const { m, events, advance } = setup();
  m.onKeyDown();
  advance(100);
  m.onKeyUp();
  m.reset();
  m.onKeyDown();
  assert.deepEqual(events, ['start', 'start']);
});

test('孤立的 keyup 不产生事件', () => {
  const { m, events } = setup();
  m.onKeyUp();
  assert.deepEqual(events, []);
});
