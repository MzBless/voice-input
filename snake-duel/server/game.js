'use strict';

/**
 * 纯游戏逻辑：不依赖网络，便于测试。
 * 服务器是唯一裁判：移动、食物、碰撞、得分、胜负全部在这里计算。
 */

const DIRS = Object.freeze({
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
});

const OPPOSITE = Object.freeze({
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
});

const DEFAULT_RULES = Object.freeze({
  cols: 32,
  rows: 24,
  startLength: 4,
  foodCount: 2,
  foodScore: 10,
  baseTickMs: 125, // 开局每秒 8 格
  minTickMs: 70, // 最快每秒约 14 格
  speedUpEveryMs: 20000, // 每 20 秒加速一档
  speedStepMs: 10,
  roundMs: 180000, // 每局最长 3 分钟
  countdownMs: 3000,
  maxQueuedTurns: 2,
});

function makeSnake(headX, y, dir, length) {
  const [dx] = DIRS[dir];
  const body = [];
  for (let i = 0; i < length; i++) body.push({ x: headX - dx * i, y });
  return { body, dir, queue: [], alive: true, score: 0, grow: 0, death: null };
}

function tickMsAt(rules, elapsedMs) {
  const steps = Math.floor(Math.max(0, elapsedMs) / rules.speedUpEveryMs);
  return Math.max(rules.minTickMs, rules.baseTickMs - steps * rules.speedStepMs);
}

class Game {
  constructor(rules = DEFAULT_RULES, rng = Math.random) {
    this.rules = rules;
    this.rng = rng;
    this.reset();
  }

  reset() {
    const { cols, rows, startLength, foodCount } = this.rules;
    const third = Math.floor(rows / 3);
    this.snakes = [
      makeSnake(startLength + 1, third, 'right', startLength),
      makeSnake(cols - startLength - 2, rows - 1 - third, 'left', startLength),
    ];
    this.foods = [];
    this.tick = 0;
    this.over = false;
    this.result = null;
    for (let i = 0; i < foodCount; i++) this.spawnFood();
  }

  /** 玩家请求转向：不能掉头，不能重复，最多缓存 maxQueuedTurns 次。 */
  queueTurn(seat, dir) {
    if (this.over || !Object.prototype.hasOwnProperty.call(DIRS, dir)) return false;
    const s = this.snakes[seat];
    if (!s || !s.alive) return false;
    const last = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
    if (dir === last || dir === OPPOSITE[last]) return false;
    if (s.queue.length >= this.rules.maxQueuedTurns) return false;
    s.queue.push(dir);
    return true;
  }

  inBounds(p) {
    return p.x >= 0 && p.y >= 0 && p.x < this.rules.cols && p.y < this.rules.rows;
  }

  /** 推进一步；两条蛇同时移动，同时判定。返回本步事件。 */
  step() {
    if (this.over) return [];
    this.tick++;
    const events = [];

    const heads = this.snakes.map((s) => {
      if (!s.alive) return null;
      if (s.queue.length) s.dir = s.queue.shift();
      const [dx, dy] = DIRS[s.dir];
      return { x: s.body[0].x + dx, y: s.body[0].y + dy };
    });

    // 吃食物（在移动前确定是否增长，保证尾巴不缩回）
    const eaten = new Set();
    heads.forEach((h, seat) => {
      if (!h) return;
      const fi = this.foods.findIndex((f) => f.x === h.x && f.y === h.y);
      if (fi >= 0) {
        const s = this.snakes[seat];
        s.grow += 1;
        s.score += this.rules.foodScore;
        eaten.add(fi);
        events.push({ type: 'eat', seat, x: h.x, y: h.y });
      }
    });
    if (eaten.size) this.foods = this.foods.filter((_, i) => !eaten.has(i));

    // 移动身体
    this.snakes.forEach((s, seat) => {
      const h = heads[seat];
      if (!h) return;
      s.body.unshift(h);
      if (s.grow > 0) s.grow--;
      else s.body.pop();
    });

    // 碰撞判定（基于所有蛇移动后的位置）
    const deaths = [];
    this.snakes.forEach((s, seat) => {
      const h = heads[seat];
      if (!h) return;
      let cause = null;
      if (!this.inBounds(h)) cause = 'wall';
      else if (s.body.slice(1).some((p) => p.x === h.x && p.y === h.y)) cause = 'self';
      else {
        this.snakes.forEach((o, oSeat) => {
          if (cause || oSeat === seat) return;
          const oh = heads[oSeat];
          if (oh && oh.x === h.x && oh.y === h.y) cause = 'head';
          else if (o.body.slice(oh ? 1 : 0).some((p) => p.x === h.x && p.y === h.y)) cause = 'opponent';
        });
      }
      if (cause) deaths.push({ seat, cause });
    });

    for (const d of deaths) {
      const s = this.snakes[d.seat];
      s.alive = false;
      s.death = d.cause;
      if (!this.inBounds(s.body[0])) s.body.shift(); // 撞墙时蛇头不画到棋盘外
      s.queue = [];
      events.push({ type: 'die', seat: d.seat, cause: d.cause });
    }

    while (this.foods.length < this.rules.foodCount && this.spawnFood());

    if (deaths.length) {
      const alive = this.snakes.map((s, i) => (s.alive ? i : -1)).filter((i) => i >= 0);
      this.finish(alive.length === 1 ? alive[0] : -1, 'death', deaths);
    }
    return events;
  }

  /** 时间到：比得分，再比长度，仍相同为平局。 */
  timeUp() {
    if (this.over) return;
    const [a, b] = this.snakes;
    let winner = -1;
    if (a.score !== b.score) winner = a.score > b.score ? 0 : 1;
    else if (a.body.length !== b.body.length) winner = a.body.length > b.body.length ? 0 : 1;
    this.finish(winner, 'time', []);
  }

  finish(winner, reason, deaths) {
    this.over = true;
    this.result = {
      winner,
      reason,
      deaths,
      scores: this.snakes.map((s) => s.score),
      lengths: this.snakes.map((s) => s.body.length),
    };
  }

  spawnFood() {
    const { cols, rows } = this.rules;
    const taken = new Set();
    for (const s of this.snakes) for (const p of s.body) taken.add(p.y * cols + p.x);
    for (const f of this.foods) taken.add(f.y * cols + f.x);
    const free = [];
    for (let i = 0; i < cols * rows; i++) if (!taken.has(i)) free.push(i);
    if (!free.length) return false;
    const idx = free[Math.floor(this.rng() * free.length)];
    this.foods.push({ x: idx % cols, y: Math.floor(idx / cols) });
    return true;
  }

  snapshot() {
    return {
      tick: this.tick,
      snakes: this.snakes.map((s) => ({
        b: s.body.map((p) => [p.x, p.y]),
        d: s.dir,
        q: s.queue.slice(),
        g: s.grow,
        a: s.alive,
        sc: s.score,
      })),
      foods: this.foods.map((f) => [f.x, f.y]),
    };
  }
}

module.exports = { Game, DEFAULT_RULES, DIRS, OPPOSITE, tickMsAt };
