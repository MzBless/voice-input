'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, DEFAULT_RULES, tickMsAt } = require('../server/game');

function place(game, seat, cells, dir) {
  const s = game.snakes[seat];
  s.body = cells.map(([x, y]) => ({ x, y }));
  s.dir = dir;
  s.queue = [];
  s.grow = 0;
}

test('不能直接掉头，也不能重复同一方向', () => {
  const g = new Game();
  assert.equal(g.queueTurn(0, 'left'), false); // 向右时不能向左
  assert.equal(g.queueTurn(0, 'right'), false);
  assert.equal(g.queueTurn(0, 'up'), true);
  assert.equal(g.queueTurn(0, 'down'), false); // 相对上一次缓存的 up 是掉头
  assert.equal(g.queueTurn(0, 'left'), true);
  assert.equal(g.queueTurn(0, 'down'), false); // 最多缓存 2 次
});

test('撞墙出局，对手获胜', () => {
  const g = new Game();
  g.foods = [];
  g.queueTurn(0, 'up');
  let n = 0;
  while (!g.over && n++ < 50) g.step();
  assert.equal(g.over, true);
  assert.equal(g.result.winner, 1);
  assert.deepEqual(g.result.deaths, [{ seat: 0, cause: 'wall' }]);
});

test('吃到食物：长度 +1，得分 +10', () => {
  const g = new Game();
  place(g, 0, [[5, 5], [4, 5], [3, 5]], 'right');
  g.foods = [{ x: 6, y: 5 }];
  g.step();
  assert.equal(g.snakes[0].body.length, 4);
  assert.equal(g.snakes[0].score, DEFAULT_RULES.foodScore);
  assert.equal(g.foods.length, DEFAULT_RULES.foodCount); // 食物会补充
});

test('迎头相撞：双方出局，平局', () => {
  const g = new Game();
  g.foods = [];
  place(g, 0, [[10, 5], [9, 5], [8, 5]], 'right');
  place(g, 1, [[12, 5], [13, 5], [14, 5]], 'left');
  g.step();
  assert.equal(g.over, true);
  assert.equal(g.result.winner, -1);
});

test('相邻对冲（互换位置）也判双方出局', () => {
  const g = new Game();
  g.foods = [];
  place(g, 0, [[10, 5], [9, 5], [8, 5]], 'right');
  place(g, 1, [[11, 5], [12, 5], [13, 5]], 'left');
  g.step();
  assert.equal(g.result.winner, -1);
});

test('撞上对手身体：自己出局，对手获胜', () => {
  const g = new Game();
  g.foods = [];
  place(g, 0, [[10, 4], [9, 4], [8, 4]], 'down');
  place(g, 1, [[12, 5], [11, 5], [10, 5], [9, 5]], 'right');
  g.step();
  assert.equal(g.result.winner, 1);
  assert.equal(g.result.deaths[0].cause, 'opponent');
});

test('咬到自己出局', () => {
  const g = new Game();
  g.foods = [];
  place(g, 0, [[5, 5], [6, 5], [6, 6], [5, 6], [4, 6], [4, 5]], 'left');
  g.queueTurn(0, 'down');
  g.step(); // 头移到 (5,6)，那里是自己的身体
  assert.equal(g.result.deaths[0].cause, 'self');
});

test('追着自己的尾巴走是安全的（尾巴同时离开）', () => {
  const g = new Game();
  g.foods = [];
  place(g, 0, [[2, 2], [2, 3], [3, 3], [3, 2]], 'right');
  g.step();
  assert.equal(g.over, false);
  assert.deepEqual(g.snakes[0].body[0], { x: 3, y: 2 });
});

test('时间到：比得分，再比长度', () => {
  const g = new Game();
  g.snakes[1].score = 20;
  g.timeUp();
  assert.equal(g.result.winner, 1);
  assert.equal(g.result.reason, 'time');

  const g2 = new Game();
  g2.timeUp();
  assert.equal(g2.result.winner, -1);
});

test('速度随时间加快，并有上限', () => {
  assert.equal(tickMsAt(DEFAULT_RULES, 0), 125);
  assert.equal(tickMsAt(DEFAULT_RULES, 20000), 115);
  assert.equal(tickMsAt(DEFAULT_RULES, 10 * 60000), DEFAULT_RULES.minTickMs);
});
