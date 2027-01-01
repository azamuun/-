'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 10000;
const DATA_FILE = process.env.DATA_FILE || '';        // 任意：永続ディスクのパス
const GRACE_MS = Number(process.env.GRACE_MS || 30000); // 再接続を待つ時間
const FEATURES = ['rooms', 'friends', 'ping', 'resume'];

const players = new Map(); // playerId -> player
const byCode = new Map();  // フレンドコード -> player
const rooms = new Map();   // ルームコード -> {code, members:[player], friendsOnly, reports}
let queue = [];

const codeOf = id => 'F' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 10).toUpperCase();
const CODE_RE = /^F[0-9A-F]{10}$/;
const clean = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24);
const rankOf = r => r >= 1600 ? 'ダイヤ' : r >= 1400 ? 'プラチナ' : r >= 1200 ? 'ゴールド' : r >= 1000 ? 'シルバー' : 'ブロンズ';
const profile = p => ({ rating: p.rating, rank: rankOf(p.rating), wins: p.wins, losses: p.losses, draws: p.draws });
const isOnline = p => !!p.ws && p.ws.readyState === 1;
const send = (p, m) => { if (p && isOnline(p)) p.ws.send(JSON.stringify(m)); };
const mutual = (a, b) => a.friends.has(b.code) && b.friends.has(a.code);

function getPlayer(id) {
  let p = players.get(id);
  if (!p) {
    p = { id, code: codeOf(id), name: '', ovr: null, rating: 1000, wins: 0, losses: 0, draws: 0,
          friends: new Set(), ws: null, room: null, timer: null };
    p.name = 'クラブ' + p.code.slice(1, 5);
    players.set(id, p); byCode.set(p.code, p);
  }
  return p;
}

/* 成績とフレンドの保存（DATA_FILE 指定時のみ） */
let saveTimer = null;
function persist() {
  if (!DATA_FILE || saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const data = [...players.values()].map(p => ({ id: p.id, name: p.name, ovr: p.ovr, rating: p.rating,
      wins: p.wins, losses: p.losses, draws: p.draws, friends: [...p.friends] }));
    fs.writeFile(DATA_FILE + '.tmp', JSON.stringify(data), e => {
      if (e) return console.error(e);
      fs.rename(DATA_FILE + '.tmp', DATA_FILE, err => err && console.error(err));
    });
  }, 1000);
}
if (DATA_FILE && fs.existsSync(DATA_FILE)) {
  for (const d of JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))) {
    Object.assign(getPlayer(d.id), d, { friends: new Set(d.friends) });
  }
}

function statusOf(p) {
  if (!isOnline(p)) return 'offline';
  const room = rooms.get(p.room);
  if (room) return room.members.length > 1 ? 'playing' : 'hosting';
  return queue.includes(p) ? 'searching' : 'online';
}
function sendFriends(p) {
  const friends = [...p.friends].map(code => {
    const f = byCode.get(code);
    if (!f || !mutual(p, f)) return { code, mutual: false, status: 'offline' }; // 承認前は情報を出さない
    const status = statusOf(f);
    return { code, mutual: true, status, name: f.name, rating: f.rating, room: status === 'hosting' ? f.room : null };
  });
  const requests = [...players.values()]
    .filter(o => o !== p && o.friends.has(p.code) && !p.friends.has(o.code))
    .map(o => ({ code: o.code, name: o.name, rating: o.rating }));
  send(p, { type: 'friends', friends, requests });
}
function sendRooms(p) {
  const list = [];
  for (const r of rooms.values()) {
    if (r.members.length !== 1) continue;
    const h = r.members[0], friend = mutual(p, h);
    if (!isOnline(h) || (r.friendsOnly && !friend && h !== p) || r.private && h !== p && !friend) continue;
    list.push({ code: r.code, name: h.name, rating: h.rating, rank: rankOf(h.rating), ovr: h.ovr, friend, mine: h === p });
  }
  list.sort((a, b) => b.friend - a.friend);
  send(p, { type: 'rooms', rooms: list.slice(0, 50) });
}
/* 状態変化はまとめて配信 */
let dirty = null;
function broadcast() {
  if (dirty) return;
  dirty = setTimeout(() => {
    dirty = null;
    for (const p of players.values()) if (isOnline(p)) { sendRooms(p); sendFriends(p); }
  }, 50);
}

function leaveRoom(p) {
  const room = rooms.get(p.room);
  p.room = null;
  if (!room) return;
  room.members = room.members.filter(m => m !== p);
  for (const other of room.members) { other.room = null; send(other, { type: 'opponent-left' }); }
  rooms.delete(room.code);
}
const unqueue = p => { queue = queue.filter(q => q !== p); };
function createRoom(host, opts = {}) {
  unqueue(host); leaveRoom(host);
  let code;
  do code = crypto.randomBytes(3).toString('hex').toUpperCase(); while (rooms.has(code));
  const room = { code, members: [host], friendsOnly: !!opts.friendsOnly, private: !!opts.private, reports: new Map() };
  rooms.set(code, room); host.room = code;
  send(host, { type: 'room-created', room: code });
  return room;
}
function matched(room, p, resumed) {
  const o = room.members.find(m => m !== p);
  send(p, { type: 'matched', room: room.code, resumed,
    opponent: { id: o.code, name: o.name, ovr: o.ovr, rating: o.rating, rank: rankOf(o.rating) }, self: profile(p) });
}
function start(room) { for (const m of room.members) matched(room, m, false); }

/* レートが近い順にマッチ。待ち時間が長いほど許容差を広げる */
function matchmake() {
  queue = queue.filter(isOnline);
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i];
    const allowed = 100 + (Date.now() - a.queuedAt) / 1000 * 40;
    let best = null;
    for (const b of queue) if (b !== a && (!best || Math.abs(b.rating - a.rating) < Math.abs(best.rating - a.rating))) best = b;
    if (best && Math.abs(best.rating - a.rating) <= allowed) {
      unqueue(a); unqueue(best);
      const room = createRoom(a, { private: true });
      room.members.push(best); best.room = room.code;
      start(room); broadcast();
      return matchmake();
    }
  }
}
setInterval(matchmake, 2000);

function finish(room, winnerId) {
  const [a, b] = room.members;
  const score = winnerId === 'draw' ? 0.5 : winnerId === a.id ? 1 : 0;
  const delta = Math.round(32 * (score - 1 / (1 + 10 ** ((b.rating - a.rating) / 400))));
  a.rating += delta; b.rating -= delta;
  if (score === 0.5) { a.draws++; b.draws++; }
  else { const [w, l] = score === 1 ? [a, b] : [b, a]; w.wins++; l.losses++; }
  rooms.delete(room.code);
  for (const [p, d] of [[a, delta], [b, -delta]]) { // 各自には自分の情報だけを返す
    p.room = null;
    send(p, { type: 'result', changes: { [p.id]: d }, profiles: { [p.id]: profile(p) } });
  }
  persist();
}

function setInfo(p, m) {
  if (clean(m.name)) p.name = clean(m.name);
  if (Number.isFinite(m.ovr)) p.ovr = Math.max(0, Math.min(999, Math.round(m.ovr)));
}

const handlers = {
  ping: p => send(p, { type: 'pong' }),
  'update-profile': (p, m) => { setInfo(p, m); persist(); },
  queue: p => {
    if (p.room) return send(p, { type: 'error', message: 'すでにルームにいます。' });
    unqueue(p); p.queuedAt = Date.now(); queue.push(p);
    send(p, { type: 'queued', position: queue.length }); matchmake();
  },
  cancel: p => { unqueue(p); send(p, { type: 'cancelled' }); },
  'create-room': (p, m) => createRoom(p, m),
  'join-room': (p, m) => {
    const room = rooms.get(String(m.code || '').trim().toUpperCase());
    if (!room || room.members.length !== 1 || !isOnline(room.members[0])) return send(p, { type: 'error', message: 'ルームが見つからないか、満員です。' });
    if (room.members[0] === p) return;
    unqueue(p); leaveRoom(p);
    room.members.push(p); p.room = room.code; start(room);
  },
  leave: p => { unqueue(p); leaveRoom(p); },
  relay: (p, m) => {
    for (const o of rooms.get(p.room)?.members || []) if (o !== p) send(o, { type: 'relay', event: m.event });
  },
  finish: (p, m) => { // 両者の申告が一致した場合のみ反映
    const room = rooms.get(p.room);
    if (!room || room.members.length !== 2) return;
    const o = room.members.find(x => x !== p);
    const winner = m.winner === 'draw' ? 'draw' : m.winner === p.id ? p.id : m.winner === o.code ? o.id : null;
    if (!winner) return send(p, { type: 'error', message: '結果の指定が不正です。' });
    room.reports.set(p.id, winner);
    if (room.reports.get(o.id) === winner) return finish(room, winner);
    send(p, { type: 'finish-pending', mine: true }); send(o, { type: 'finish-pending', mine: false });
  },
  'friend-add': (p, m) => {
    const code = String(m.code || '');
    if (!CODE_RE.test(code) || code === p.code || p.friends.size >= 50) return;
    p.friends.add(code); persist();
    const f = byCode.get(code);
    send(p, { type: 'notice', message: f && mutual(p, f) ? 'フレンドになりました。' : 'フレンド申請を登録しました。相手が承認するとオンライン状況が表示されます。' });
  },
  'friend-remove': (p, m) => {
    const code = String(m.code || ''), f = byCode.get(code);
    p.friends.delete(code);
    if (f && f.friends.delete(p.code)) send(f, { type: 'friend-gone', code: p.code });
    persist();
  },
  'friend-invite': (p, m) => {
    const f = byCode.get(String(m.code || ''));
    if (!f || !mutual(p, f) || statusOf(f) !== 'online') return send(p, { type: 'error', message: '今は招待できません。' });
    const room = createRoom(p, { private: true });
    send(f, { type: 'invite', room: room.code, from: { code: p.code, name: p.name } });
  }
};

/* 管理者配布（プレゼントボックス） */
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // 8文字以上。未設定なら管理操作は不可
const GIFT_FILE = DATA_FILE && DATA_FILE + '.gifts.json';
let gifts = GIFT_FILE && fs.existsSync(GIFT_FILE) ? JSON.parse(fs.readFileSync(GIFT_FILE, 'utf8')) : [];
const saveGifts = () => GIFT_FILE && fs.writeFileSync(GIFT_FILE, JSON.stringify(gifts));
const sha = v => crypto.createHash('sha256').update(String(v)).digest();
let fails = 0;
setInterval(() => { fails = 0; }, 60000);
const live = g => !g.end || Date.now() <= Date.parse(g.end + 'T23:59:59+09:00');

function api(path, m) {
  if (path === '/gifts') {
    if (!/^[\w-]{4,64}$/.test(m.playerId || '')) return [400, { error: 'IDが不正です' }];
    const p = getPlayer(m.playerId);
    if (clean(m.name)) p.name = clean(m.name);
    persist();
    return [200, { gifts: gifts.filter(g => live(g) && (g.to === 'all' || g.to === p.code)) }];
  }
  if (ADMIN_KEY.length < 8) return [403, { error: 'サーバーに ADMIN_KEY（8文字以上）が設定されていません' }];
  if (fails >= 10) return [429, { error: '失敗が多すぎます。1分後に試してください' }];
  if (!crypto.timingSafeEqual(sha(m.key), sha(ADMIN_KEY))) { fails++; return [403, { error: '管理キーが違います' }]; }
  if (m.action === 'add') {
    let to = String(m.to || 'all').trim().toUpperCase().replace(/^ALL$/, 'all');
    let picked = null;
    if (to === 'RANDOM') {
      const list = [...players.values()];
      if (!list.length) return [400, { error: 'まだ抽選できるプレイヤーがいません' }];
      picked = list[crypto.randomInt(list.length)];
      to = picked.code;
    }
    if (to !== 'all' && !CODE_RE.test(to)) return [400, { error: 'フレンドコードの形式が違います' }];
    gifts.push({ ...m.gift, id: 'sv_' + Date.now() + crypto.randomBytes(3).toString('hex'), to });
    saveGifts();
    if (picked) return [200, { gifts, players: [...players.values()].map(p => ({ code: p.code, name: p.name })), picked: { code: picked.code, name: picked.name } }];
  } else if (m.action === 'delete') {
    gifts = gifts.filter(g => g.id !== m.id);
    saveGifts();
  }
  return [200, { gifts, players: [...players.values()].map(p => ({ code: p.code, name: p.name })) }];
}

const server = http.createServer((req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(body));
  };
  const path = req.url.split('?')[0];
  if (req.method !== 'POST' || !['/gifts', '/admin'].includes(path)) return reply(200, { name: 'CLUB ASCEND Online', status: 'ok' });
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 32 * 1024) req.destroy(); });
  req.on('end', () => {
    try { reply(...api(path, JSON.parse(raw))); } catch (e) { console.error(e); reply(400, { error: '処理できませんでした' }); }
  });
});
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 });

wss.on('connection', ws => {
  let p = null, count = 0, windowStart = Date.now();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', data => {
    if (Date.now() - windowStart > 10000) { windowStart = Date.now(); count = 0; }
    if (++count > 100) return ws.close(1008);
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.type === 'hello') {
      if (p || typeof m.playerId !== 'string' || !/^[\w-]{4,64}$/.test(m.playerId)) return;
      p = getPlayer(m.playerId);
      if (p.ws && p.ws !== ws) { send(p, { type: 'replaced' }); p.ws.close(); }
      p.ws = ws; clearTimeout(p.timer); unqueue(p);
      setInfo(p, m);
      // 端末側のフレンド一覧を正とする（サーバー再起動後もここで復元される）
      if (Array.isArray(m.friends)) p.friends = new Set(m.friends.filter(c => CODE_RE.test(c) && c !== p.code).slice(0, 50));
      send(p, { type: 'profile', profile: profile(p), features: FEATURES, code: p.code, room: p.room });
      const room = rooms.get(p.room);
      if (room && room.members.length === 2) {
        matched(room, p, true);
        send(room.members.find(x => x !== p), { type: 'opponent-back' });
      }
      persist(); broadcast();
      return;
    }
    if (!p || p.ws !== ws) return;
    const handler = Object.prototype.hasOwnProperty.call(handlers, m.type) && handlers[m.type];
    if (!handler) return send(p, { type: 'error', message: '未対応の操作です。' });
    handler(p, m);
    if (m.type !== 'ping' && m.type !== 'relay') broadcast();
  });
  ws.on('close', () => {
    if (!p || p.ws !== ws) return;
    p.ws = null; unqueue(p);
    if (p.room) {
      for (const o of rooms.get(p.room)?.members || []) if (o !== p) send(o, { type: 'opponent-away' });
      p.timer = setTimeout(() => { if (!p.ws) { leaveRoom(p); broadcast(); } }, GRACE_MS);
    }
    broadcast();
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log('CLUB ASCEND Online listening on ' + PORT));
