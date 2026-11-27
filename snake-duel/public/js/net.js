/** WebSocket 连接：自动重连、延迟测量、按消息类型分发。 */
export class Net {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.handlers = new Map();
    this.retry = 0;
    this.pingTimer = null;
    this.rtt = null;
  }

  get connected() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  connect() {
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.emit('open');
      this.sendPing();
      this.pingTimer = setInterval(() => this.sendPing(), 2000);
    };

    ws.onmessage = (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.t !== 'string') return;
      if (msg.t === 'pong') {
        this.rtt = Math.round(performance.now() - msg.at);
        this.emit('rtt', this.rtt);
        return;
      }
      this.emit(msg.t, msg);
    };

    ws.onclose = () => {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.rtt = null;
      this.emit('close');
      const delay = Math.min(5000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => {};
  }

  sendPing() {
    this.send({ t: 'ping', at: performance.now() });
  }

  send(msg) {
    if (this.connected) this.ws.send(JSON.stringify(msg));
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  emit(type, payload) {
    for (const fn of this.handlers.get(type) || []) fn(payload);
  }
}
