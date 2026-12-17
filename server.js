'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const http = require('node:http');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const Database = require('better-sqlite3');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET && NODE_ENV === 'production') {
  throw new Error('JWT_SECRET 환경 변수를 설정해야 합니다.');
}
const SECRET = JWT_SECRET || 'local-development-secret-change-before-deploy';
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '*').split(',').map(v => v.trim()).filter(Boolean);
let dataDir = process.env.DATA_DIR || (NODE_ENV === 'production' ? '/var/data' : path.join(__dirname, 'data'));
try {
  fs.mkdirSync(dataDir, { recursive: true });
} catch (error) {
  // Render's free instances do not provide persistent disks and may reject
  // writes to /var/data. Keep the service bootable with temporary storage;
  // /health explicitly reports that this storage is not persistent.
  if (NODE_ENV !== 'production' || dataDir !== '/var/data' || !['EACCES', 'EPERM', 'EROFS'].includes(error?.code)) throw error;
  dataDir = path.join(require('node:os').tmpdir(), 'dice-rpg-data');
  fs.mkdirSync(dataDir, { recursive: true });
  console.warn('Persistent storage unavailable; using temporary database directory:', dataDir);
}

const db = new Database(path.join(dataDir, 'dice-rpg.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
const findUser = db.prepare('SELECT id, password_hash, display_name FROM users WHERE id = ?');
const createUser = db.prepare('INSERT INTO users (id, password_hash, display_name) VALUES (?, ?, ?)');
db.exec(`
  CREATE TABLE IF NOT EXISTS friend_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS friendships (
    user_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_low, user_high),
    CHECK (user_low < user_high)
  );
  CREATE TABLE IF NOT EXISTS friend_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_low TEXT NOT NULL,
    user_high TEXT NOT NULL,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_low, user_high) REFERENCES friendships(user_low, user_high) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_friend_messages_pair_id ON friend_messages(user_low, user_high, id);
`);

const app = express();
app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('허용되지 않은 접속 주소입니다.'));
  }
}));
app.use(express.json({ limit: '32kb' }));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));

function signToken(user) {
  return jwt.sign({ sub: user.id, name: user.display_name }, SECRET, { expiresIn: '7d' });
}
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    if (!token) throw new Error('로그인이 필요합니다.');
    req.auth = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: '로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요.' });
  }
}
function publicUser(user) {
  return { id: user.id, name: user.display_name };
}
function persistentDiskMounted() {
  try {
    const resolvedDataDir = fs.realpathSync(dataDir);
    return fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => {
      const fields = line.split(' ');
      const mountPath = fields[4]?.replace(/\\([0-7]{3})/g, (_match, octal) => String.fromCharCode(parseInt(octal, 8)));
      return !!mountPath && path.resolve(mountPath) === resolvedDataDir;
    });
  } catch (_) { return false; }
}
app.get('/health', (_req, res) => {
  let database = 'ok';
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') database = 'error';
  } catch (_) { database = 'error'; }
  const diskMounted = persistentDiskMounted();
  res.status(database === 'ok' ? 200 : 503).json({
    ok: database === 'ok',
    service: 'dice-rpg-online',
    database,
    storage: { persistentDiskMounted: diskMounted, kind: diskMounted ? 'persistent-disk' : 'ephemeral', mountPath: dataDir }
  });
});
app.post('/api/signup', async (req, res) => {
  try {
    const id = String(req.body?.id || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();
    if (!/^[a-z0-9_]{3,24}$/.test(id)) return res.status(400).json({ error: '아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다.' });
    if (password.length < 6 || password.length > 128) return res.status(400).json({ error: '비밀번호는 6~128자로 입력해 주세요.' });
    if (!name || name.length > 24) return res.status(400).json({ error: '이름은 1~24자로 입력해 주세요.' });
    if (findUser.get(id)) return res.status(409).json({ error: '이미 사용 중인 아이디입니다.' });
    const passwordHash = await bcrypt.hash(password, 12);
    createUser.run(id, passwordHash, name);
    const user = { id, display_name: name };
    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    console.error('signup error:', error);
    return res.status(500).json({ error: '회원가입 중 오류가 발생했습니다.' });
  }
});
app.post('/api/login', async (req, res) => {
  try {
    const id = String(req.body?.id || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = findUser.get(id);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    }
    return res.json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    console.error('login error:', error);
    return res.status(500).json({ error: '로그인 중 오류가 발생했습니다.' });
  }
});
app.post('/api/me', auth, (req, res) => {
  const user = findUser.get(req.auth.sub);
  if (!user) return res.status(401).json({ error: '계정을 찾을 수 없습니다.' });
  res.json({ user: publicUser(user) });
});
// Friend codes, friend list, and text-only direct messages.
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }
function cleanMessage(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 1000);
}
app.post('/api/friends/code', auth, (req, res) => {
  const userId = req.auth.sub;
  db.prepare('DELETE FROM friend_codes WHERE expires_at < ?').run(Date.now());
  db.prepare('DELETE FROM friend_codes WHERE user_id = ?').run(userId);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code = Array.from({ length: 7 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');
    if (!db.prepare('SELECT 1 FROM friend_codes WHERE code = ?').get(code)) break;
  }
  const expiresAt = Date.now() + 15 * 60 * 1000;
  db.prepare('INSERT INTO friend_codes (code, user_id, expires_at) VALUES (?, ?, ?)').run(code, userId, expiresAt);
  res.json({ code, expiresAt });
});
app.post('/api/friends/add', auth, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{7}$/.test(code)) return res.status(400).json({ error: '친구 코드 7자리를 확인해 주세요.' });
  const invite = db.prepare('SELECT user_id, expires_at FROM friend_codes WHERE code = ?').get(code);
  if (!invite || invite.expires_at < Date.now()) return res.status(404).json({ error: '유효하지 않거나 만료된 친구 코드입니다.' });
  const me = req.auth.sub;
  if (invite.user_id === me) return res.status(400).json({ error: '자기 자신은 친구로 추가할 수 없습니다.' });
  const [low, high] = orderedPair(me, invite.user_id);
  try {
    db.prepare('INSERT INTO friendships (user_low, user_high) VALUES (?, ?)').run(low, high);
  } catch (error) {
    if (!String(error.message).includes('UNIQUE')) throw error;
  }
  db.prepare('DELETE FROM friend_codes WHERE code = ?').run(code);
  const friend = db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(invite.user_id);
  res.json({ ok: true, friend: publicUser({ id: friend.id, display_name: friend.display_name }) });
});
app.get('/api/friends', auth, (req, res) => {
  const me = req.auth.sub;
  const friends = db.prepare(`
    SELECT u.id, u.display_name AS name, f.created_at
    FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
    WHERE f.user_low = ? OR f.user_high = ?
    ORDER BY u.display_name COLLATE NOCASE
  `).all(me, me, me);
  res.json({ friends });
});
app.get('/api/friends/:friendId/messages', auth, (req, res) => {
  const me = req.auth.sub, friendId = String(req.params.friendId || '');
  const [low, high] = orderedPair(me, friendId);
  const exists = db.prepare('SELECT 1 FROM friendships WHERE user_low = ? AND user_high = ?').get(low, high);
  if (!exists) return res.status(403).json({ error: '친구만 대화할 수 있습니다.' });
  const after = Math.max(0, Number(req.query.after) || 0);
  const messages = db.prepare(`
    SELECT id, sender_id AS senderId, body, created_at AS createdAt
    FROM friend_messages WHERE user_low = ? AND user_high = ? AND id > ?
    ORDER BY id ASC LIMIT 100
  `).all(low, high, after);
  res.json({ messages });
});
app.post('/api/friends/:friendId/messages', auth, (req, res) => {
  const me = req.auth.sub, friendId = String(req.params.friendId || '');
  const body = cleanMessage(req.body?.body);
  if (!body) return res.status(400).json({ error: '메시지를 입력해 주세요.' });
  const [low, high] = orderedPair(me, friendId);
  const exists = db.prepare('SELECT 1 FROM friendships WHERE user_low = ? AND user_high = ?').get(low, high);
  if (!exists) return res.status(403).json({ error: '친구만 대화할 수 있습니다.' });
  const result = db.prepare('INSERT INTO friend_messages (user_low, user_high, sender_id, body) VALUES (?, ?, ?, ?)').run(low, high, me, body);
  const message = db.prepare('SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ message });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: '서버 내부 오류가 발생했습니다.' });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: allowedOrigins.includes('*') ? true : allowedOrigins, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 1e6,
  pingInterval: 25_000,
  pingTimeout: 20_000
});
const AUTH_API_URL = String(process.env.AUTH_API_URL || 'https://dice-rpg-api.2620823.workers.dev').replace(/\\/+$/, '');
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('로그인이 필요합니다.'));
    // Accounts and tokens are owned by Cloudflare D1/Worker. Validate the
    // token there so the ephemeral Render SQLite database is not an identity
    // dependency for multiplayer sessions.
    const response = await fetch(AUTH_API_URL + '/api/me', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}'
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.user?.id) {
      return next(new Error(payload.error || '로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요.'));
    }
    socket.user = {
      sub: payload.user.id,
      name: payload.user.name,
      displayName: payload.user.name
    };
    next();
  } catch (error) {
    console.error('Socket authentication failed:', error);
    next(new Error('계정 인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.'));
  }
});

const rooms = new Map();
const socketRoom = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode() {
  let code;
  do {
    code = Array.from({ length: 7 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}
function roomView(room) {
  return {
    code: room.code,
    status: room.status,
    hostId: room.hostId,
    stage: room.stage || 'castle',
    players: room.players.map(player => ({ id: player.userId, name: player.name }))
  };
}
function publishRoom(room) {
  io.to(room.code).emit('room:update', roomView(room));
}
function leaveRoom(socket, reason = '방 연결이 종료되었습니다.') {
  const code = socketRoom.get(socket.id);
  if (!code) return;
  const room = rooms.get(code);
  socketRoom.delete(socket.id);
  socket.leave(code);
  if (!room) return;
  const wasInBattle = room.status === 'battle';
  room.players = room.players.filter(player => player.socketId !== socket.id);
  if (room.players.length === 0) {
    rooms.delete(code);
    return;
  }
  rooms.delete(code);
  for (const player of room.players) {
    const peer = io.sockets.sockets.get(player.socketId);
    if (peer) {
      socketRoom.delete(peer.id);
      peer.leave(code);
      if (wasInBattle) peer.emit('battle:forfeit', '어리석은 자가 전투를 이탈했습니다');
      peer.emit('room:closed', wasInBattle ? '상대 플레이어가 전투를 이탈했습니다.' : reason);
    }
  }
}
function ack(callback, value) {
  if (typeof callback === 'function') callback(value);
}
function validCharacter(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Number.isFinite(Number(value.hp)) && Number.isFinite(Number(value.maxHp))
    && Number.isFinite(Number(value.str)) && Number.isFinite(Number(value.int))
    && typeof value.cls === 'string';
}

io.on('connection', socket => {
  socket.on('room:create', (_data, callback) => {
    if (socketRoom.has(socket.id)) leaveRoom(socket, '새 방에 입장했습니다.');
    const code = makeCode();
    const room = {
      code, hostId: socket.user.sub, status: 'lobby', stage: 'castle',
      players: [{ userId: socket.user.sub, name: socket.user.displayName, socketId: socket.id }],
      ready: new Map(), actions: new Map()
    };
    rooms.set(code, room);
    socketRoom.set(socket.id, code);
    socket.join(code);
    publishRoom(room);
    ack(callback, { ok: true, room: roomView(room) });
  });

  socket.on('room:join', (data, callback) => {
    const code = String(data?.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!/^[A-Z0-9]{7}$/.test(code) || !room) return ack(callback, { ok: false, error: '방을 찾을 수 없습니다. 비밀번호를 확인해 주세요.' });
    if (room.status !== 'lobby') return ack(callback, { ok: false, error: '이미 게임이 시작된 방입니다.' });
    if (room.players.some(player => player.userId === socket.user.sub)) return ack(callback, { ok: false, error: '이미 해당 방에 참가 중입니다.' });
    if (room.players.length >= 2) return ack(callback, { ok: false, error: '방 인원이 가득 찼습니다.' });
    if (socketRoom.has(socket.id)) leaveRoom(socket, '다른 방에 참가했습니다.');
    room.players.push({ userId: socket.user.sub, name: socket.user.displayName, socketId: socket.id });
    socketRoom.set(socket.id, code);
    socket.join(code);
    publishRoom(room);
    ack(callback, { ok: true, room: roomView(room) });
  });

  socket.on('room:sync', () => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (room) socket.emit('room:update', roomView(room));
  });

  socket.on('room:leave', () => leaveRoom(socket, '상대 플레이어가 방을 나갔습니다.'));

  socket.on('setup:start', (_data, callback) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room || room.hostId !== socket.user.sub) return ack(callback, { ok: false, error: '방장만 준비를 시작할 수 있습니다.' });
    if (room.players.length !== 2) return ack(callback, { ok: false, error: '두 플레이어가 모두 참가해야 합니다.' });
    if (room.status !== 'lobby') return ack(callback, { ok: false, error: '이미 준비가 진행 중입니다.' });
    room.status = 'setup';
    room.stage = room.stage || 'castle';
    room.ready.clear();
    room.actions.clear();
    publishRoom(room);
    io.to(room.code).emit('setup:start', { stage: room.stage });
    ack(callback, { ok: true });
  });

  socket.on('setup:ready', (data, callback) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room || room.status !== 'setup') return ack(callback, { ok: false, error: '캐릭터 준비 단계가 아닙니다.' });
    if (!room.players.some(player => player.socketId === socket.id)) return ack(callback, { ok: false, error: '방 참가자만 준비할 수 있습니다.' });
    if (!validCharacter(data?.character)) return ack(callback, { ok: false, error: '캐릭터 정보가 올바르지 않습니다.' });
    // Include the host's selected battlefield in the readiness packet as a
    // second synchronization path, so the final battle state cannot fall back
    // to a stale stage if a browser-side stage:update listener was missed.
    if (socket.user.sub === room.hostId && data.stage !== undefined) {
      const requestedStage = String(data.stage || '');
      if (!new Set(['castle', 'desert', 'forest', 'coast']).has(requestedStage)) {
        return ack(callback, { ok: false, error: '전장 정보가 올바르지 않습니다.' });
      }
      room.stage = requestedStage;
      io.to(room.code).emit('stage:update', { stage: room.stage });
      publishRoom(room);
    }
    room.ready.set(socket.user.sub, { character: data.character });
    ack(callback, { ok: true });
    // Only the player who has not submitted readiness sees the waiting notice.
    if (room.ready.size === 1) {
      const waitingPlayer = room.players.find(player => player.socketId !== socket.id);
      const waitingSocket = waitingPlayer && io.sockets.sockets.get(waitingPlayer.socketId);
      waitingSocket?.emit('battle:waiting');
    }
    if (room.ready.size === 2) {
      io.to(room.code).emit('battle:waiting:clear');
      const host = room.players.find(player => player.userId === room.hostId);
      const guest = room.players.find(player => player.userId !== room.hostId);
      const hostReady = room.ready.get(host.userId);
      const guestReady = room.ready.get(guest.userId);
      room.status = 'battle';
      room.stage = room.stage || 'castle';
      const players = [hostReady.character, guestReady.character];
      const hostSocket = io.sockets.sockets.get(host.socketId);
      const guestSocket = io.sockets.sockets.get(guest.socketId);
      hostSocket?.emit('battle:start', { players, stage: room.stage, role: 'host' });
      guestSocket?.emit('battle:start', { players, stage: room.stage, role: 'guest' });
    }
  });

  socket.on('stage:select', (data, callback) => {
    const room = rooms.get(socketRoom.get(socket.id));
    const stage = String(data?.stage || '');
    const allowedStages = new Set(['castle', 'desert', 'forest', 'coast']);
    if (!room || !['lobby', 'setup'].includes(room.status)) return ack(callback, { ok: false, error: '전장 선택 단계가 아닙니다.' });
    if (!room.players.some(player => player.socketId === socket.id)) return ack(callback, { ok: false, error: '방 참가자만 전장을 선택할 수 있습니다.' });
    if (room.hostId !== socket.user.sub) return ack(callback, { ok: false, error: '방장만 전장을 선택할 수 있습니다.' });
    if (room.ready.has(room.hostId)) return ack(callback, { ok: false, error: '방장이 준비를 완료한 뒤에는 전장을 변경할 수 없습니다.' });
    if (!allowedStages.has(stage)) return ack(callback, { ok: false, error: '전장 정보가 올바르지 않습니다.' });
    room.stage = stage;
    publishRoom(room);
    io.to(room.code).emit('stage:update', { stage });
    ack(callback, { ok: true, stage });
  });

  socket.on('battle:action', (data, callback) => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room || room.status !== 'battle') return ack(callback, { ok: false, error: '진행 중인 전투가 없습니다.' });
    if (room.actions.has(socket.user.sub)) return ack(callback, { ok: false, error: '이번 턴의 행동은 이미 제출했습니다.' });
    const key = String(data?.key || '');
    const name = String(data?.name || '').slice(0, 80);
    const cost = Number(data?.cost);
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(key) || !name || !Number.isFinite(cost) || cost < 0 || cost > 100) {
      return ack(callback, { ok: false, error: '행동 정보가 올바르지 않습니다.' });
    }
    room.actions.set(socket.user.sub, { key, name, cost });
    ack(callback, { ok: true });
    // Only the player who has not submitted an action sees the waiting notice.
    if (room.actions.size === 1) {
      const waitingPlayer = room.players.find(player => player.socketId !== socket.id);
      const waitingSocket = waitingPlayer && io.sockets.sockets.get(waitingPlayer.socketId);
      waitingSocket?.emit('battle:waiting');
    }
    if (room.actions.size === 2) {
      io.to(room.code).emit('battle:waiting:clear');
      const host = room.players.find(player => player.userId === room.hostId);
      const hostSocket = host && io.sockets.sockets.get(host.socketId);
      const actions = {
        player: room.actions.get(room.hostId),
        enemy: room.actions.get(room.players.find(player => player.userId !== room.hostId).userId)
      };
      hostSocket?.emit('battle:round', { actions });
      room.actions.clear();
    }
  });

  socket.on('battle:state', data => {
    const room = rooms.get(socketRoom.get(socket.id));
    if (!room || room.status !== 'battle' || room.hostId !== socket.user.sub) return;
    if (!data?.snapshot || typeof data.snapshot !== 'object') return;
    const snapshot = data.snapshot;
    if (!validCharacter(snapshot.P) || !validCharacter(snapshot.E)) return;
    const guest = room.players.find(player => player.userId !== room.hostId);
    const guestSocket = guest && io.sockets.sockets.get(guest.socketId);
    guestSocket?.emit('battle:state', { snapshot });
    if (snapshot.active === false) {
      room.status = 'finished';
      setTimeout(() => {
        const current = rooms.get(room.code);
        if (current === room) {
          for (const player of room.players) {
            const peer = io.sockets.sockets.get(player.socketId);
            if (peer) { socketRoom.delete(peer.id); peer.leave(room.code); peer.emit('room:closed', '전투가 종료되었습니다.'); }
          }
          rooms.delete(room.code);
        }
      }, 3000);
    }
  });

  socket.on('disconnect', () => leaveRoom(socket, '상대 플레이어의 연결이 끊겼습니다.'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`DICE RPG online server listening on :${PORT}`);
});
