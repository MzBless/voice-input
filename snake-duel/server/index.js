'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { DEFAULT_RULES } = require('./game');
const { RoomManager } = require('./rooms');

const PROTOCOL_VERSION = 1;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_MSG_PER_SEC = 40;
const MAX_BUFFERED = 1 << 20;
const DIR_SET = new Set(['up', 'down', 'left', 'right']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(filePath).pipe(res);
  });
}

function sanitizeName(raw) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim()
    .slice(0, 12);
  return name || '无名蛇';
}

function send(client, msg) {
  const ws = client.ws;
  if (ws.readyState !== 1 || ws.bufferedAmount > MAX_BUFFERED) return;
  ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
}

function sendError(client, code, message) {
  send(client, { t: 'error', code, message });
}

function start({ port = Number(process.env.PORT) || 3000, host = process.env.HOST || '0.0.0.0', rules = DEFAULT_RULES } = {}) {
  const rooms = new RoomManager(rules, send);
  const server = http.createServer(serveStatic);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
  let nextId = 1;

  wss.on('connection', (ws) => {
    const client = { id: nextId++, ws, name: '无名蛇', room: null, seat: -1, hello: false, alive: true, winStart: Date.now(), winCount: 0 };

    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.isAlive = true;

    ws.on('message', (data, isBinary) => {
      // 限流
      const now = Date.now();
      if (now - client.winStart >= 1000) {
        client.winStart = now;
        client.winCount = 0;
      }
      if (++client.winCount > MAX_MSG_PER_SEC || isBinary) return;

      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      handle(client, msg);
    });

    ws.on('close', () => {
      if (client.room) client.room.remove(client);
    });
    ws.on('error', () => {});
  });

  function handle(client, msg) {
    if (msg.t === 'ping') {
      if (typeof msg.at === 'number') send(client, { t: 'pong', at: msg.at });
      return;
    }
    if (msg.t === 'hello') {
      if (msg.v !== PROTOCOL_VERSION) {
        sendError(client, 'version', '游戏版本已更新，请刷新页面');
        return;
      }
      client.hello = true;
      send(client, { t: 'welcome', id: client.id, v: PROTOCOL_VERSION, rules });
      return;
    }
    if (!client.hello) return;

    switch (msg.t) {
      case 'create': {
        if (client.room) client.room.remove(client);
        client.name = sanitizeName(msg.name);
        const room = rooms.create();
        if (!room) return sendError(client, 'busy', '服务器房间已满，请稍后再试');
        room.add(client);
        return;
      }
      case 'join': {
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        if (!/^[A-Z0-9]{4}$/.test(code)) return sendError(client, 'bad_code', '房间码是 4 位字母或数字');
        const room = rooms.get(code);
        if (!room) return sendError(client, 'not_found', '没有找到这个房间，检查一下房间码');
        if (client.room === room) return;
        if (room.playerCount >= 2) return sendError(client, 'full', '这个房间已经坐满了');
        if (client.room) client.room.remove(client);
        client.name = sanitizeName(msg.name);
        room.add(client);
        return;
      }
      case 'ready':
        if (client.room) client.room.setReady(client, msg.value);
        return;
      case 'rematch':
        if (client.room) client.room.requestRematch(client);
        return;
      case 'turn':
        if (client.room && DIR_SET.has(msg.dir)) client.room.turn(client, msg.dir);
        return;
      case 'leave':
        if (client.room) client.room.remove(client);
        send(client, { t: 'left' });
        return;
      default:
    }
  }

  // 心跳：清理掉线但未关闭的连接
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const close = () =>
        new Promise((r) => {
          clearInterval(heartbeat);
          for (const ws of wss.clients) ws.terminate();
          wss.close();
          server.close(() => r());
        });
      resolve({ server, wss, rooms, port: server.address().port, close });
    });
  });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

if (require.main === module) {
  start().then(({ port }) => {
    console.log('\n  蛇行对决 · 服务器已启动\n');
    console.log(`  本机打开:   http://localhost:${port}`);
    for (const ip of lanAddresses()) console.log(`  局域网打开: http://${ip}:${port}`);
    console.log('\n  按 Ctrl+C 停止服务器\n');
  });
}

module.exports = { start, PROTOCOL_VERSION };
