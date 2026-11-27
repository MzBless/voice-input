'use strict';

const { Game, tickMsAt } = require('./game');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * 一个房间 = 两个座位 + 一条对局流程：
 * waiting（等待/准备）→ countdown（倒计时）→ playing（对战）→ ended（结算）→ countdown …
 */
class Room {
  constructor(code, rules, send, onEmpty) {
    this.code = code;
    this.rules = rules;
    this.send = send;
    this.onEmpty = onEmpty;
    this.seats = [null, null];
    this.phase = 'waiting';
    this.wins = [0, 0];
    this.draws = 0;
    this.round = 0;
    this.game = null;
    this.timer = null;
    this.startedAt = 0;
  }

  get playerCount() {
    return this.seats.filter(Boolean).length;
  }

  add(client) {
    const seat = this.seats.indexOf(null);
    if (seat < 0) return -1;
    this.seats[seat] = { client, ready: false, rematch: false };
    client.room = this;
    client.seat = seat;
    // 换了对手，比分从 0 开始
    this.wins = [0, 0];
    this.draws = 0;
    this.round = 0;
    this.send(client, { t: 'joined', code: this.code, seat });
    this.broadcastRoom();
    return seat;
  }

  remove(client) {
    const seat = client.seat;
    if (seat < 0 || !this.seats[seat] || this.seats[seat].client !== client) return;
    this.seats[seat] = null;
    client.room = null;
    client.seat = -1;

    if (this.phase === 'playing' && this.game && !this.game.over) {
      const other = seat === 0 ? 1 : 0;
      this.game.finish(this.seats[other] ? other : -1, 'left', []);
      this.finishRound();
    }
    this.clearTimer();
    this.phase = 'waiting';
    this.game = null;
    this.wins = [0, 0];
    this.draws = 0;
    this.round = 0;
    for (const s of this.seats) if (s) {
      s.ready = false;
      s.rematch = false;
    }

    if (this.playerCount === 0) this.onEmpty(this);
    else this.broadcastRoom();
  }

  setReady(client, value) {
    if (this.phase !== 'waiting') return;
    const s = this.seats[client.seat];
    if (!s) return;
    s.ready = Boolean(value);
    this.broadcastRoom();
    if (this.seats.every((x) => x && x.ready)) this.startCountdown();
  }

  requestRematch(client) {
    if (this.phase !== 'ended') return;
    const s = this.seats[client.seat];
    if (!s) return;
    s.rematch = true;
    this.broadcastRoom();
    if (this.seats.every((x) => x && x.rematch)) this.startCountdown();
  }

  turn(client, dir) {
    if (!this.game || (this.phase !== 'playing' && this.phase !== 'countdown')) return;
    this.game.queueTurn(client.seat, dir);
  }

  startCountdown() {
    this.clearTimer();
    this.game = new Game(this.rules);
    this.round++;
    this.phase = 'countdown';
    for (const s of this.seats) if (s) {
      s.ready = false;
      s.rematch = false;
    }
    this.broadcastRoom();
    this.broadcast({ t: 'countdown', ms: this.rules.countdownMs });
    this.broadcastState([]);
    this.timer = setTimeout(() => this.startPlaying(), this.rules.countdownMs);
  }

  startPlaying() {
    this.phase = 'playing';
    this.startedAt = Date.now();
    this.broadcastRoom();
    this.scheduleTick();
  }

  scheduleTick() {
    const elapsed = Date.now() - this.startedAt;
    this.timer = setTimeout(() => this.doTick(), tickMsAt(this.rules, elapsed));
  }

  doTick() {
    this.timer = null;
    if (!this.game || this.phase !== 'playing') return;
    const events = this.game.step();
    if (!this.game.over && Date.now() - this.startedAt >= this.rules.roundMs) this.game.timeUp();
    this.broadcastState(events);
    if (this.game.over) this.finishRound();
    else this.scheduleTick();
  }

  finishRound() {
    this.clearTimer();
    const r = this.game.result;
    if (r.winner >= 0) this.wins[r.winner]++;
    else this.draws++;
    this.phase = 'ended';
    this.broadcast({ t: 'round_end', ...r, wins: this.wins.slice(), draws: this.draws, round: this.round });
    this.broadcastRoom();
  }

  broadcastState(events) {
    if (!this.game) return;
    const elapsed = this.phase === 'playing' ? Date.now() - this.startedAt : 0;
    this.broadcast({
      t: 'state',
      ...this.game.snapshot(),
      events,
      tickMs: tickMsAt(this.rules, elapsed),
      timeLeft: Math.max(0, this.rules.roundMs - elapsed),
    });
  }

  roomInfo() {
    return {
      t: 'room',
      code: this.code,
      phase: this.phase,
      seats: this.seats.map((s) => (s ? { name: s.client.name, ready: s.ready, rematch: s.rematch } : null)),
      wins: this.wins.slice(),
      draws: this.draws,
      round: this.round,
    };
  }

  broadcastRoom() {
    this.broadcast(this.roomInfo());
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const s of this.seats) if (s) this.send(s.client, data);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  dispose() {
    this.clearTimer();
  }
}

class RoomManager {
  constructor(rules, send, { maxRooms = 500 } = {}) {
    this.rules = rules;
    this.send = send;
    this.maxRooms = maxRooms;
    this.rooms = new Map();
  }

  newCode() {
    for (let attempt = 0; attempt < 1000; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.rooms.has(code)) return code;
    }
    return null;
  }

  create() {
    if (this.rooms.size >= this.maxRooms) return null;
    const code = this.newCode();
    if (!code) return null;
    const room = new Room(code, this.rules, this.send, (r) => {
      r.dispose();
      this.rooms.delete(r.code);
    });
    this.rooms.set(code, room);
    return room;
  }

  get(code) {
    return this.rooms.get(code) || null;
  }
}

module.exports = { Room, RoomManager, CODE_CHARS };
