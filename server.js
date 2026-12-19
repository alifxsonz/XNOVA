// language: JavaScript, file: server.js, runtime: Node.js 18+
// XNOVA state server: akun, session, ownerInfo, notifs, chat, prices, logo, apk_on
// State disimpan di memori + file data.json biar persisten antar restart.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const DATA_FILE = path.join(__dirname, 'data.json');

const DEFAULT_STATE = {
  accounts: [
    {
      username: 'sonz',
      password: 'xxxxtenco',
      name: 'sonz',
      role: 'OWNER',
      expiredDays: 0,
      expiredAt: 0,
      profileImg: '',
      deviceId: null
    }
  ],
  ownerInfo: 'Selamat datang di halaman Tools.\nPilih menu yang tersedia di bawah ini.',
  apkOn: true,
  logo: null,
  chat: [],
  notifs: [],
  prices: [
    { role: 'MEMBER', price: 0 },
    { role: 'RESELLER', price: 0 },
    { role: 'OWNER', price: 0 }
  ],
  heroImg: '',
  bugHeroImg: ''
};

let state = loadState();

function loadState() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      return Object.assign({}, DEFAULT_STATE, raw);
    }
  } catch (e) {}
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

let saveTimer = null;
function saveState() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
    } catch (e) {
      console.error('[!] save fail:', e.message);
    }
  }, 400);
}

function publicState() {
  return {
    accounts: state.accounts.map(a => ({
      username: a.username,
      name: a.name,
      role: a.role,
      expiredDays: a.expiredDays,
      expiredAt: a.expiredAt,
      profileImg: a.profileImg,
      deviceId: a.deviceId
    })),
    ownerInfo: state.ownerInfo,
    apkOn: state.apkOn,
    logo: state.logo,
    chat: state.chat.slice(-200),
    notifs: state.notifs.slice(0, 30),
    prices: state.prices,
    heroImg: state.heroImg,
    bugHeroImg: state.bugHeroImg
  };
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/' || url === '/index.html') {
    try {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch (e) {
      res.writeHead(500); res.end('index.html missing');
    }
    return;
  }
  if (url === '/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(publicState()));
    return;
  }
  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, accounts: state.accounts.length, chat: state.chat.length }));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.send(JSON.stringify({ type: 'state', state: publicState() }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }

    if (msg.type === 'login') {
      const u = String(msg.username || '').trim().toLowerCase();
      const p = String(msg.password || '').trim();
      const acc = state.accounts.find(a =>
        (a.username || '').toLowerCase() === u &&
        (String(a.password || '').trim() === p)
      );
      if (!acc) {
        ws.send(JSON.stringify({ type: 'login_result', ok: false, error: 'USERNAME ATAU PASSWORD SALAH', silent: msg.silent }));
        return;
      }
      if (!state.apkOn && (acc.role || '').toUpperCase() !== 'OWNER') {
        ws.send(JSON.stringify({ type: 'login_result', ok: false, error: 'USERNAME ATAU PASSWORD SALAH', silent: msg.silent }));
        return;
      }
      if (acc.expiredAt && Date.now() > acc.expiredAt) {
        ws.send(JSON.stringify({ type: 'login_result', ok: false, error: 'AKUN SUDAH EXPIRED', silent: msg.silent }));
        return;
      }
      if (acc.deviceId && msg.deviceId && acc.deviceId !== msg.deviceId) {
        ws.send(JSON.stringify({ type: 'login_result', ok: false, error: 'AKUN SUDAH DIPAKAI DI PERANGKAT LAIN', silent: msg.silent }));
        return;
      }
      if (msg.deviceId) {
        acc.deviceId = msg.deviceId;
        saveState();
      }
      ws.send(JSON.stringify({ type: 'login_result', ok: true, account: {
        username: acc.username, name: acc.name, role: acc.role,
        expiredDays: acc.expiredDays, expiredAt: acc.expiredAt,
        profileImg: acc.profileImg
      }}));
      broadcastState();
      return;
    }

    if (msg.type === 'state_update') {
      const patch = msg.patch || {};
      const op = String(msg.operator || '').toLowerCase();
      const opAcc = state.accounts.find(a => (a.username || '').toLowerCase() === op);
      const isOwner = opAcc && (opAcc.role || '').toUpperCase() === 'OWNER';

      if ('ownerInfo' in patch) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.ownerInfo = String(patch.ownerInfo || '');
      }
      if ('apkOn' in patch) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.apkOn = !!patch.apkOn;
      }
      if ('logo' in patch) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.logo = patch.logo || null;
      }
      if ('heroImg' in patch) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.heroImg = String(patch.heroImg || '');
      }
      if ('bugHeroImg' in patch) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.bugHeroImg = String(patch.bugHeroImg || '');
      }
      if ('prices' in patch && Array.isArray(patch.prices)) {
        if (!isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'owner only' })); return; }
        state.prices = patch.prices;
      }
      saveState();
      broadcastState();
      return;
    }

    if (msg.type === 'account_create') {
      const op = String(msg.operator || '').toLowerCase();
      const opAcc = state.accounts.find(a => (a.username || '').toLowerCase() === op);
      const opRole = opAcc ? (opAcc.role || '').toUpperCase() : '';
      if (opRole !== 'OWNER' && opRole !== 'RESELLER') {
        ws.send(JSON.stringify({ type: 'error', message: 'akses ditolak' }));
        return;
      }
      const u = String(msg.username || '').trim();
      const p = String(msg.password || '').trim();
      const role = String(msg.role || 'MEMBER').toUpperCase();
      const days = parseInt(msg.expiredDays || 0, 10) || 0;

      if (opRole === 'RESELLER' && role === 'OWNER') {
        ws.send(JSON.stringify({ type: 'error', message: 'reseller tidak bisa buat owner' }));
        return;
      }
      if (u.length < 2) { ws.send(JSON.stringify({ type: 'error', message: 'username minimal 2' })); return; }
      if (p.length < 4) { ws.send(JSON.stringify({ type: 'error', message: 'password minimal 4' })); return; }
      if (state.accounts.some(a => (a.username || '').toLowerCase() === u.toLowerCase())) {
        ws.send(JSON.stringify({ type: 'error', message: 'username sudah ada' }));
        return;
      }
      state.accounts.push({
        username: u,
        password: p,
        name: u,
        role: role,
        expiredDays: days,
        expiredAt: days > 0 ? Date.now() + days * 86400000 : 0,
        profileImg: '',
        deviceId: null
      });
      saveState();
      broadcastState();
      ws.send(JSON.stringify({ type: 'account_created', username: u }));
      return;
    }

    if (msg.type === 'account_delete') {
      const op = String(msg.operator || '').toLowerCase();
      const opAcc = state.accounts.find(a => (a.username || '').toLowerCase() === op);
      if (!opAcc || (opAcc.role || '').toUpperCase() !== 'OWNER') {
        ws.send(JSON.stringify({ type: 'error', message: 'owner only' }));
        return;
      }
      const u = String(msg.username || '').toLowerCase();
      if (u === 'sonz') { ws.send(JSON.stringify({ type: 'error', message: 'owner utama tidak bisa dihapus' })); return; }
      state.accounts = state.accounts.filter(a => (a.username || '').toLowerCase() !== u);
      saveState();
      broadcastState();
      return;
    }

    if (msg.type === 'account_update') {
      const u = String(msg.username || '').toLowerCase();
      const acc = state.accounts.find(a => (a.username || '').toLowerCase() === u);
      if (!acc) { ws.send(JSON.stringify({ type: 'error', message: 'akun tidak ditemukan' })); return; }
      const op = String(msg.operator || '').toLowerCase();
      const opAcc = state.accounts.find(a => (a.username || '').toLowerCase() === op);
      const isOwner = opAcc && (opAcc.role || '').toUpperCase() === 'OWNER';
      if (op !== u && !isOwner) { ws.send(JSON.stringify({ type: 'error', message: 'akses ditolak' })); return; }

      if (msg.password) {
        if (op === u && msg.oldPassword !== undefined) {
          if (String(acc.password || '').trim() !== String(msg.oldPassword || '').trim()) {
            ws.send(JSON.stringify({ type: 'error', message: 'PASSWORD LAMA SALAH' }));
            return;
          }
        }
        acc.password = String(msg.password).trim();
      }
      if (typeof msg.profileImg === 'string') acc.profileImg = msg.profileImg;
      if (typeof msg.name === 'string') acc.name = msg.name;
      saveState();
      broadcastState();
      return;
    }

    if (msg.type === 'chat') {
      const item = {
        user: String(msg.user || 'anon').slice(0, 32),
        text: String(msg.text || '').slice(0, 500),
        ts: Date.now()
      };
      state.chat.push(item);
      if (state.chat.length > 200) state.chat.shift();
      saveState();
      broadcastState();
      return;
    }

    if (msg.type === 'notif') {
      const item = {
        app: String(msg.app || 'APP').slice(0, 16),
        text: String(msg.text || '').slice(0, 300),
        ts: Date.now()
      };
      state.notifs.unshift(item);
      if (state.notifs.length > 30) state.notifs.length = 30;
      saveState();
      broadcastState();
      return;
    }
  });
});

function broadcastState() {
  const payload = JSON.stringify({ type: 'state', state: publicState() });
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(payload); });
}

setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

server.listen(PORT, () => {
  console.log('XNOVA server  : http://localhost:' + PORT);
  console.log('WebSocket     : ws://localhost:' + PORT + '/ws');
  console.log('state file    : ' + DATA_FILE);
});