export const COLORS = ['#22d3ee', '#fb923c'];
const HEAD_COLORS = ['#a5f3fc', '#fed7aa'];
const FOOD = '#f472b6';
const DIRV = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * 棋盘渲染。服务器每一步发一个快照；两次快照之间，
 * 按蛇的下一步方向把身体平滑地向前推进，让画面跟得上当前时刻。
 */
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cols = 32;
    this.rows = 24;
    this.cell = 20;
    this.snap = null;
    this.recvAt = 0;
    this.particles = [];
    this.lastFrame = performance.now();
    window.addEventListener('resize', () => this.resize());
  }

  setRules(rules) {
    this.cols = rules.cols;
    this.rows = rules.rows;
    this.resize();
  }

  resize() {
    const wrap = this.canvas.parentElement;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (!w || !h) return;
    const cell = Math.max(8, Math.floor(Math.min(w / this.cols, h / this.rows)));
    const dpr = window.devicePixelRatio || 1;
    this.cell = cell;
    this.canvas.style.width = `${cell * this.cols}px`;
    this.canvas.style.height = `${cell * this.rows}px`;
    this.canvas.width = Math.round(cell * this.cols * dpr);
    this.canvas.height = Math.round(cell * this.rows * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setSnapshot(snap) {
    this.snap = snap;
    this.recvAt = performance.now();
    for (const ev of snap.events || []) {
      if (ev.type === 'eat') this.burst(ev.x, ev.y, COLORS[ev.seat], 14);
      if (ev.type === 'die') {
        const head = snap.snakes[ev.seat].b[0];
        if (head) this.burst(head[0], head[1], '#ffffff', 26);
      }
    }
  }

  burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 2 + Math.random() * 5;
      this.particles.push({ x: x + 0.5, y: y + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, color });
    }
  }

  /** opts: { phase, mySeat, myNextDir } */
  draw(opts) {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    const { ctx, cell, cols, rows } = this;
    const W = cell * cols;
    const H = cell * rows;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0a0f1e';
    ctx.fillRect(0, 0, W, H);

    // 网格
    ctx.strokeStyle = 'rgba(120,150,220,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < cols; x++) {
      ctx.moveTo(x * cell + 0.5, 0);
      ctx.lineTo(x * cell + 0.5, H);
    }
    for (let y = 1; y < rows; y++) {
      ctx.moveTo(0, y * cell + 0.5);
      ctx.lineTo(W, y * cell + 0.5);
    }
    ctx.stroke();

    // 边框（墙）
    ctx.save();
    ctx.strokeStyle = 'rgba(165,180,252,0.6)';
    ctx.shadowColor = '#818cf8';
    ctx.shadowBlur = 14;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);
    ctx.restore();

    const snap = this.snap;
    if (snap) {
      this.drawFoods(snap.foods, now);
      const alpha = opts.phase === 'playing' ? Math.min(1, (now - this.recvAt) / snap.tickMs) : 0;
      snap.snakes.forEach((s, seat) => {
        const next = seat === opts.mySeat && opts.myNextDir ? opts.myNextDir : s.q[0] || s.d;
        this.drawSnake(s, seat, s.a ? alpha : 0, next, seat === opts.mySeat);
      });
    }

    this.drawParticles(dt);
  }

  drawFoods(foods, now) {
    const { ctx, cell } = this;
    const pulse = 0.82 + Math.sin(now / 180) * 0.12;
    ctx.save();
    ctx.fillStyle = FOOD;
    ctx.shadowColor = FOOD;
    ctx.shadowBlur = cell * 0.8;
    for (const [x, y] of foods) {
      ctx.beginPath();
      ctx.arc((x + 0.5) * cell, (y + 0.5) * cell, cell * 0.3 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawSnake(s, seat, alpha, nextDir, isMe) {
    const { ctx, cell } = this;
    const body = s.b;
    if (!body.length) return;

    // 每节从当前格子向「下一步所在格子」推进 alpha
    const pts = body.map((p, i) => {
      let tx;
      let ty;
      if (i === 0) {
        const v = DIRV[nextDir] || [0, 0];
        tx = p[0] + v[0];
        ty = p[1] + v[1];
      } else if (i === body.length - 1 && s.g > 0) {
        tx = p[0];
        ty = p[1];
      } else {
        tx = body[i - 1][0];
        ty = body[i - 1][1];
      }
      return [(lerp(p[0], tx, alpha) + 0.5) * cell, (lerp(p[1], ty, alpha) + 0.5) * cell];
    });

    const color = s.a ? COLORS[seat] : 'rgba(140,150,175,0.55)';
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.shadowColor = s.a ? COLORS[seat] : 'transparent';
    ctx.shadowBlur = cell * 0.7;
    ctx.lineWidth = cell * 0.68;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], cell * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }

    // 蛇头
    const [hx, hy] = pts[0];
    ctx.fillStyle = s.a ? HEAD_COLORS[seat] : 'rgba(180,185,200,0.7)';
    ctx.beginPath();
    ctx.arc(hx, hy, cell * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 眼睛朝向下一步方向
    const v = DIRV[s.a ? nextDir : s.d] || [1, 0];
    const px = -v[1];
    const py = v[0];
    ctx.fillStyle = '#0a0f1e';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(hx + v[0] * cell * 0.14 + px * side * cell * 0.17, hy + v[1] * cell * 0.14 + py * side * cell * 0.17, cell * 0.075, 0, Math.PI * 2);
      ctx.fill();
    }

    // 自己的蛇：在头前方画一个方向提示，按键后立即可见
    if (isMe && s.a) {
      const ax = hx + v[0] * cell * 0.85;
      const ay = hy + v[1] * cell * 0.85;
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.beginPath();
      ctx.moveTo(ax + v[0] * cell * 0.2, ay + v[1] * cell * 0.2);
      ctx.lineTo(ax + px * cell * 0.16, ay + py * cell * 0.16);
      ctx.lineTo(ax - px * cell * 0.16, ay - py * cell * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  drawParticles(dt) {
    const { ctx, cell } = this;
    ctx.save();
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.life -= dt * 1.8;
      if (p.life <= 0) continue;
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x * cell - 2, p.y * cell - 2, 4, 4);
    }
    ctx.restore();
    this.particles = this.particles.filter((p) => p.life > 0);
  }
}
