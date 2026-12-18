'use strict';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const PASSWORD_ITERATIONS = 100000;
const RATE_WINDOW_MS = 10 * 60 * 1000;

const SCHEMA = [
  \`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )\`,
  \`CREATE TABLE IF NOT EXISTS friend_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )\`,
  \`CREATE TABLE IF NOT EXISTS friendships (
    user_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_low, user_high),
    CHECK (user_low < user_high)
  )\`,
  \`CREATE TABLE IF NOT EXISTS friend_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_low TEXT NOT NULL,
    user_high TEXT NOT NULL,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_low, user_high)
      REFERENCES friendships(user_low, user_high) ON DELETE CASCADE
  )\`,
  'CREATE INDEX IF NOT EXISTS idx_friend_codes_user_id ON friend_codes(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_friend_messages_pair_id ON friend_messages(user_low, user_high, id)',
  \`CREATE TABLE IF NOT EXISTS api_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    hits INTEGER NOT NULL
  )\`
];

let schemaReady = false;
let schemaInFlight = null;

async function ensureSchema(db) {
  if (schemaReady) return;
  if (!schemaInFlight) {
    schemaInFlight = db.batch(SCHEMA.map(sql => db.prepare(sql)))
      .then(() => { schemaReady = true; })
      .catch(error => {
        schemaInFlight = null;
        throw error;
      });
  }
  await schemaInFlight;
}

function base64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function jsonBase64Url(value) {
  return base64Url(encoder.encode(JSON.stringify(value)));
}

function parseJsonBase64Url(value) {
  return JSON.parse(decoder.decode(fromBase64Url(value)));
}

function getSecret(env) {
  const secret = String(env.DICE_RPG_JWT_SECRET || env.AUTH_JWT_SECRET || env.JWT_SECRET || '');
  if (secret.length < 32) throw new Error('JWT_SECRET_NOT_CONFIGURED');
  return secret;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signToken(user, env) {
  const now = Math.floor(Date.now() / 1000);
  const header = jsonBase64Url({ alg: 'HS256', typ: 'JWT' });
  const payload = jsonBase64Url({
    sub: user.id,
    name: user.display_name,
    iss: 'dice-rpg-api',
    aud: 'dice-rpg',
    iat: now,
    exp: now + TOKEN_TTL_SECONDS
  });
  const unsigned = header + '.' + payload;
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(getSecret(env)), encoder.encode(unsigned));
  return unsigned + '.' + base64Url(new Uint8Array(signature));
}

async function verifyToken(token, env) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts.some(part => !part)) return null;
  try {
    const header = parseJsonBase64Url(parts[0]);
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    const valid = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(getSecret(env)),
      fromBase64Url(parts[2]),
      encoder.encode(parts[0] + '.' + parts[1])
    );
    if (!valid) return null;
    const claims = parseJsonBase64Url(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    if (!claims.sub || claims.iss !== 'dice-rpg-api' || claims.aud !== 'dice-rpg' ||
        !Number.isFinite(claims.exp) || claims.exp <= now) return null;
    return claims;
  } catch (error) {
    if (error && error.message === 'JWT_SECRET_NOT_CONFIGURED') throw error;
    return null;
  }
}

function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt,
    iterations: PASSWORD_ITERATIONS
  }, key, 256);
  return 'pbkdf2-sha256$' + PASSWORD_ITERATIONS + '$' + base64Url(salt) + '$' +
    base64Url(new Uint8Array(bits));
}

async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 600000) return false;
  try {
    const salt = fromBase64Url(parts[2]);
    const expected = fromBase64Url(parts[3]);
    if (salt.length !== 16 || expected.length !== 32) return false;
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const actual = new Uint8Array(await crypto.subtle.deriveBits({
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations
    }, key, 256));
    return equalBytes(actual, expected);
  } catch (_) {
    return false;
  }
}

function jsonResponse(request, payload, status) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type'
  });
  const responseBody = status === 204 ? null : JSON.stringify(payload);
  return new Response(responseBody, { status: status || 200, headers });
}

function getBearerToken(request) {
  const value = request.headers.get('Authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function readJson(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 32768) throw new Error('REQUEST_TOO_LARGE');
  const raw = await request.text();
  if (raw.length > 32768) throw new Error('REQUEST_TOO_LARGE');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_JSON');
    return parsed;
  } catch (_) {
    throw new Error('INVALID_JSON');
  }
}

async function checkRateLimit(request, db, env, route, limit) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const secret = getSecret(env);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secret + '|' + ip));
  const key = route + ':' + base64Url(new Uint8Array(digest));
  const windowStart = Math.floor(Date.now() / RATE_WINDOW_MS) * RATE_WINDOW_MS;
  await db.prepare(\`INSERT INTO api_rate_limits (bucket_key, window_start, hits)
    VALUES (?, ?, 1)
    ON CONFLICT(bucket_key) DO UPDATE SET
      hits = CASE WHEN api_rate_limits.window_start = excluded.window_start
                  THEN api_rate_limits.hits + 1 ELSE 1 END,
      window_start = excluded.window_start\`).bind(key, windowStart).run();
  const row = await db.prepare('SELECT hits FROM api_rate_limits WHERE bucket_key = ?').bind(key).first();
  return Number(row && row.hits) <= limit;
}

function publicUser(user) {
  return { id: user.id, name: user.display_name };
}

function orderedPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function makeFriendCode() {
  const random = crypto.getRandomValues(new Uint8Array(7));
  return Array.from(random, value => CODE_ALPHABET[value % CODE_ALPHABET.length]).join('');
}

async function requireUser(request, env, db) {
  const claims = await verifyToken(getBearerToken(request), env);
  if (!claims) return null;
  const user = await db.prepare('SELECT id, display_name FROM users WHERE id = ?').bind(claims.sub).first();
  return user || null;
}

async function handleSignup(request, env, db) {
  const input = await readJson(request);
  const id = String(input.id || '').trim().toLowerCase();
  const password = String(input.password || '');
  const name = String(input.name || '').trim();

  if (!/^[a-z0-9_]{3,24}$/.test(id)) {
    return jsonResponse(request, { error: '아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다.' }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return jsonResponse(request, { error: '비밀번호는 6~128자로 입력해 주세요.' }, 400);
  }
  if (!name || name.length > 24) {
    return jsonResponse(request, { error: '이름은 1~24자로 입력해 주세요.' }, 400);
  }
  if (!(await checkRateLimit(request, db, env, 'signup', 8))) {
    return jsonResponse(request, { error: '회원가입 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429);
  }

  const passwordHash = await hashPassword(password);
  try {
    await db.prepare('INSERT INTO users (id, password_hash, display_name) VALUES (?, ?, ?)')
      .bind(id, passwordHash, name).run();
  } catch (error) {
    const message = String(error && error.message || '');
    if (/unique|constraint/i.test(message)) {
      return jsonResponse(request, { error: '이미 사용 중인 아이디입니다.' }, 409);
    }
    throw error;
  }

  const user = { id, display_name: name };
  return jsonResponse(request, { token: await signToken(user, env), user: publicUser(user) }, 201);
}

async function handleLogin(request, env, db) {
  const input = await readJson(request);
  const id = String(input.id || '').trim().toLowerCase();
  const password = String(input.password || '');
  if (!/^[a-z0-9_]{3,24}$/.test(id) || !password || password.length > 128) {
    return jsonResponse(request, { error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  }
  if (!(await checkRateLimit(request, db, env, 'login', 20))) {
    return jsonResponse(request, { error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429);
  }
  const user = await db.prepare('SELECT id, password_hash, display_name FROM users WHERE id = ?').bind(id).first();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return jsonResponse(request, { error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  }
  return jsonResponse(request, { token: await signToken(user, env), user: publicUser(user) }, 200);
}

async function handleMe(request, env, db) {
  const user = await requireUser(request, env, db);
  if (!user) return jsonResponse(request, { error: '로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요.' }, 401);
  return jsonResponse(request, { user: publicUser(user) }, 200);
}

async function handleFriendCode(request, env, db) {
  const user = await requireUser(request, env, db);
  if (!user) return jsonResponse(request, { error: '로그인이 필요합니다.' }, 401);
  await db.prepare('DELETE FROM friend_codes WHERE expires_at <= ?').bind(Date.now()).run();
  await db.prepare('DELETE FROM friend_codes WHERE user_id = ?').bind(user.id).run();

  for (let attempt = 0; attempt < 8; attempt++) {
    const code = makeFriendCode();
    const expiresAt = Date.now() + 15 * 60 * 1000;
    try {
      await db.prepare('INSERT INTO friend_codes (code, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(code, user.id, expiresAt).run();
      return jsonResponse(request, { code, expiresAt }, 200);
    } catch (error) {
      if (!/unique|constraint/i.test(String(error && error.message || ''))) throw error;
    }
  }
  return jsonResponse(request, { error: '친구 코드를 발급하지 못했습니다. 다시 시도해 주세요.' }, 503);
}

async function handleAddFriend(request, env, db) {
  const user = await requireUser(request, env, db);
  if (!user) return jsonResponse(request, { error: '로그인이 필요합니다.' }, 401);
  const input = await readJson(request);
  const code = String(input.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{7}$/.test(code)) {
    return jsonResponse(request, { error: '친구 코드 7자리를 확인해 주세요.' }, 400);
  }

  const now = Date.now();
  const candidate = await db.prepare('SELECT user_id FROM friend_codes WHERE code = ? AND expires_at > ?')
    .bind(code, now).first();
  if (!candidate) return jsonResponse(request, { error: '유효하지 않거나 만료된 친구 코드입니다.' }, 404);
  if (candidate.user_id === user.id) return jsonResponse(request, { error: '자기 자신은 친구로 추가할 수 없습니다.' }, 400);

  // DELETE ... RETURNING consumes a code exactly once, even when two users submit it concurrently.
  const invite = await db.prepare('DELETE FROM friend_codes WHERE code = ? AND expires_at > ? RETURNING user_id')
    .bind(code, now).first();
  if (!invite) return jsonResponse(request, { error: '이미 사용되었거나 만료된 친구 코드입니다.' }, 409);
  const friend = await db.prepare('SELECT id, display_name FROM users WHERE id = ?').bind(invite.user_id).first();
  if (!friend) return jsonResponse(request, { error: '친구 계정을 찾을 수 없습니다.' }, 404);

  const pair = orderedPair(user.id, friend.id);
  await db.prepare('INSERT OR IGNORE INTO friendships (user_low, user_high) VALUES (?, ?)')
    .bind(pair[0], pair[1]).run();
  return jsonResponse(request, { ok: true, friend: publicUser(friend) }, 200);
}

async function handleFriendList(request, env, db) {
  const user = await requireUser(request, env, db);
  if (!user) return jsonResponse(request, { error: '로그인이 필요합니다.' }, 401);
  const result = await db.prepare(\`
    SELECT u.id, u.display_name AS name, f.created_at
    FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
    WHERE f.user_low = ? OR f.user_high = ?
    ORDER BY u.display_name COLLATE NOCASE
  \`).bind(user.id, user.id, user.id).all();
  return jsonResponse(request, { friends: result.results || [] }, 200);
}

async function handleMessages(request, env, db, friendId, url) {
  const user = await requireUser(request, env, db);
  if (!user) return jsonResponse(request, { error: '로그인이 필요합니다.' }, 401);
  if (!/^[a-z0-9_]{3,24}$/.test(friendId)) {
    return jsonResponse(request, { error: '친구 계정 정보가 올바르지 않습니다.' }, 400);
  }
  const pair = orderedPair(user.id, friendId);
  const friendship = await db.prepare('SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ?')
    .bind(pair[0], pair[1]).first();
  if (!friendship) return jsonResponse(request, { error: '친구만 대화할 수 있습니다.' }, 403);

  if (request.method === 'GET') {
    const afterText = url.searchParams.get('after');
    const after = afterText === null ? 0 : Number(afterText);
    if (!Number.isSafeInteger(after) || after < 0) {
      return jsonResponse(request, { error: '메시지 조회 기준이 올바르지 않습니다.' }, 400);
    }
    const result = await db.prepare(\`
      SELECT id, sender_id AS senderId, body, created_at AS createdAt
      FROM friend_messages
      WHERE user_low = ? AND user_high = ? AND id > ?
      ORDER BY id ASC
      LIMIT 100
    \`).bind(pair[0], pair[1], after).all();
    return jsonResponse(request, { messages: result.results || [] }, 200);
  }

  const input = await readJson(request);
  const body = String(input.body || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 1000);
  if (!body) return jsonResponse(request, { error: '메시지를 입력해 주세요.' }, 400);
  const inserted = await db.prepare(
    'INSERT INTO friend_messages (user_low, user_high, sender_id, body) VALUES (?, ?, ?, ?)'
  ).bind(pair[0], pair[1], user.id, body).run();
  const messageId = Number(inserted.meta && inserted.meta.last_row_id);
  if (!Number.isSafeInteger(messageId) || messageId < 1) {
    return jsonResponse(request, { error: '메시지를 저장하지 못했습니다.' }, 500);
  }
  const message = await db.prepare(
    'SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages WHERE id = ?'
  ).bind(messageId).first();
  return jsonResponse(request, { message }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return jsonResponse(request, {}, 204);

    try {
      if (!env.DB) {
        return jsonResponse(request, { ok: false, error: 'Cloudflare D1의 DB 바인딩이 설정되지 않았습니다.' }, 503);
      }
      await ensureSchema(env.DB);

      if (url.pathname === '/' || url.pathname === '/health') {
        await env.DB.prepare('SELECT 1 AS ok').first();
        return jsonResponse(request, {
          ok: true,
          service: 'dice-rpg-api',
          runtime: 'cloudflare-workers',
          database: 'connected'
        }, 200);
      }

      if (url.pathname === '/api/signup' && request.method === 'POST') {
        return await handleSignup(request, env, env.DB);
      }
      if (url.pathname === '/api/login' && request.method === 'POST') {
        return await handleLogin(request, env, env.DB);
      }
      if ((url.pathname === '/api/me') && (request.method === 'POST' || request.method === 'GET')) {
        return await handleMe(request, env, env.DB);
      }
      if (url.pathname === '/api/friends/code' && request.method === 'POST') {
        return await handleFriendCode(request, env, env.DB);
      }
      if (url.pathname === '/api/friends/add' && request.method === 'POST') {
        return await handleAddFriend(request, env, env.DB);
      }
      if (url.pathname === '/api/friends' && request.method === 'GET') {
        return await handleFriendList(request, env, env.DB);
      }

      const messageMatch = url.pathname.match(/^\/api\/friends\/([^/]+)\/messages$/);
      if (messageMatch && (request.method === 'GET' || request.method === 'POST')) {
        let friendId;
        try { friendId = decodeURIComponent(messageMatch[1]); }
        catch (_) { return jsonResponse(request, { error: '친구 계정 정보가 올바르지 않습니다.' }, 400); }
        return await handleMessages(request, env, env.DB, friendId, url);
      }

      return jsonResponse(request, { error: '요청한 API를 찾을 수 없습니다.' }, 404);
    } catch (error) {
      if (error && error.message === 'JWT_SECRET_NOT_CONFIGURED') {
        return jsonResponse(request, {
          error: 'Cloudflare Worker의 DICE_RPG_JWT_SECRET 시크릿을 설정해야 합니다.'
        }, 503);
      }
      if (error && error.message === 'REQUEST_TOO_LARGE') {
        return jsonResponse(request, { error: '요청 데이터가 너무 큽니다.' }, 413);
      }
      if (error && error.message === 'INVALID_JSON') {
        return jsonResponse(request, { error: 'JSON 요청 형식이 올바르지 않습니다.' }, 400);
      }
      console.error('DICE RPG API error:', error && error.message ? error.message : 'unknown error');
      return jsonResponse(request, { error: '서버 내부 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
    }
  }
};
