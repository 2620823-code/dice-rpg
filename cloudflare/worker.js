'use strict';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, display_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  'CREATE TABLE IF NOT EXISTS friend_codes (code TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS friendships (user_low TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, user_high TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_low, user_high), CHECK (user_low < user_high))',
  'CREATE TABLE IF NOT EXISTS friend_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_low TEXT NOT NULL, user_high TEXT NOT NULL, sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_low, user_high) REFERENCES friendships(user_low, user_high) ON DELETE CASCADE)',
  'CREATE INDEX IF NOT EXISTS idx_friend_codes_user_id ON friend_codes(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_friend_messages_pair_id ON friend_messages(user_low, user_high, id)'
];

let schemaReady = false;
let schemaInFlight = null;

const authCache = new Map();

// Generate an unpredictable, human-shareable 7-character invitation code.
function makeFriendCode() {
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

// Keep friendship keys in a stable order to satisfy the D1 CHECK constraint.
function orderedPair(firstId, secondId) {
  const first = String(firstId);
  const second = String(secondId);
  return first < second ? [first, second] : [second, first];
}

function publicUser(user) {
  return {
    id: String(user.id),
    name: String(user.display_name || user.name || user.id)
  };
}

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

function jsonResponse(request, payload, status) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type'
  });
  return new Response(status === 204 ? null : JSON.stringify(payload), {
    status: status || 200,
    headers
  });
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

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function resolveUser(request, env, db) {
  const token = getBearerToken(request);
  if (!token || token.length > 4096 || !env.JWT_SECRET) {
    return { user: null, status: 401, error: '로그인이 필요하거나 친구 서버 인증 설정이 완료되지 않았습니다.' };
  }
  try {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('invalid token');
    const header = JSON.parse(decoder.decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(decoder.decode(decodeBase64Url(parts[1])));
    if (header.alg !== 'HS256' || !claims.sub || !claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) throw new Error('invalid claims');
    const key = await crypto.subtle.importKey('raw', encoder.encode(env.JWT_SECRET), {name:'HMAC',hash:'SHA-256'}, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, decodeBase64Url(parts[2]), encoder.encode(parts[0] + '.' + parts[1]));
    if (!valid) throw new Error('invalid signature');
    const id = String(claims.sub).trim().toLowerCase();
    const name = String(claims.name || '').trim();
    if (!/^[a-z0-9_]{3,24}$/.test(id) || !name || name.length > 24) throw new Error('invalid user');
    const user = {id,name,display_name:name};
    await db.prepare("INSERT INTO users (id,password_hash,display_name) VALUES (?,'render-auth-only',?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name").bind(id,name).run();
    return {user,status:200};
  } catch (_) {
    return {user:null,status:401,error:'로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요.'};
  }
}

async function handleFriendCode(request, env, db) {
  const auth = await resolveUser(request, env, db);
  if (!auth.user) return jsonResponse(request, { error: auth.error }, auth.status);
  const user = auth.user;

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
  const auth = await resolveUser(request, env, db);
  if (!auth.user) return jsonResponse(request, { error: auth.error }, auth.status);
  const user = auth.user;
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

  // Consume the one-time code atomically before creating the friendship.
  const invite = await db.prepare('DELETE FROM friend_codes WHERE code = ? AND expires_at > ? RETURNING user_id')
    .bind(code, now).first();
  if (!invite) return jsonResponse(request, { error: '이미 사용되었거나 만료된 친구 코드입니다.' }, 409);

  const friend = await db.prepare('SELECT id, display_name FROM users WHERE id = ?')
    .bind(invite.user_id).first();
  if (!friend) return jsonResponse(request, { error: '친구 계정을 찾을 수 없습니다.' }, 404);

  const pair = orderedPair(user.id, friend.id);
  await db.prepare('INSERT OR IGNORE INTO friendships (user_low, user_high) VALUES (?, ?)')
    .bind(pair[0], pair[1]).run();
  return jsonResponse(request, {
    ok: true,
    friend: publicUser(friend)
  }, 200);
}

async function handleFriendList(request, env, db) {
  const auth = await resolveUser(request, env, db);
  if (!auth.user) return jsonResponse(request, { error: auth.error }, auth.status);
  const user = auth.user;
  const result = await db.prepare(
    'SELECT u.id, u.display_name AS name, f.created_at ' +
    'FROM friendships f ' +
    'JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END ' +
    'WHERE f.user_low = ? OR f.user_high = ? ' +
    'ORDER BY u.display_name COLLATE NOCASE'
  ).bind(user.id, user.id, user.id).all();
  return jsonResponse(request, { friends: result.results || [] }, 200);
}

async function handleMessages(request, env, db, friendId, url) {
  const auth = await resolveUser(request, env, db);
  if (!auth.user) return jsonResponse(request, { error: auth.error }, auth.status);
  const user = auth.user;
  if (!/^[a-z0-9_]{3,24}$/.test(friendId)) {
    return jsonResponse(request, { error: '친구 계정 정보가 올바르지 않습니다.' }, 400);
  }
  const pair = orderedPair(user.id, friendId);
  const friendship = await db.prepare(
    'SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ?'
  ).bind(pair[0], pair[1]).first();
  if (!friendship) return jsonResponse(request, { error: '친구만 대화할 수 있습니다.' }, 403);

  if (request.method === 'GET') {
    const afterText = url.searchParams.get('after');
    const after = afterText === null ? 0 : Number(afterText);
    if (!Number.isSafeInteger(after) || after < 0) {
      return jsonResponse(request, { error: '메시지 조회 기준이 올바르지 않습니다.' }, 400);
    }
    const result = await db.prepare(
      'SELECT id, sender_id AS senderId, body, created_at AS createdAt ' +
      'FROM friend_messages WHERE user_low = ? AND user_high = ? AND id > ? ' +
      'ORDER BY id ASC LIMIT 100'
    ).bind(pair[0], pair[1], after).all();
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
          database: 'connected',
          accountAuth: 'local-jwt-verification',
          jwtSecretConfigured: Boolean(env.JWT_SECRET)
        }, 200);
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
      const message = error && error.message ? error.message : '';
      if (message === 'REQUEST_TOO_LARGE') {
        return jsonResponse(request, { error: '요청 데이터가 너무 큽니다.' }, 413);
      }
      if (message === 'INVALID_JSON') {
        return jsonResponse(request, { error: 'JSON 요청 형식이 올바르지 않습니다.' }, 400);
      }
      console.error('DICE RPG API error:', message || 'unknown error');
      return jsonResponse(request, { error: '서버 내부 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
    }
  }
};
