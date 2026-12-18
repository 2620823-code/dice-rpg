'use strict';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AUTH_CACHE_TTL_MS = 15000;
const AUTH_CACHE_MAX = 512;
const RENDER_AUTH_DEFAULT = 'https://dice-rpg-online.onrender.com';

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

function authServerUrl(env) {
  return String(env.RENDER_AUTH_URL || RENDER_AUTH_DEFAULT).replace(/\/+$/, '');
}

async function fetchRenderApi(path, request, env) {
  const headers = new Headers({ Accept: 'application/json' });
  const contentType = request.headers.get('Content-Type');
  const authorization = request.headers.get('Authorization');
  if (contentType) headers.set('Content-Type', contentType);
  if (authorization) headers.set('Authorization', authorization);

  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') body = await request.text();
  const upstream = await fetch(authServerUrl(env) + path, {
    method: request.method,
    headers,
    body
  });
  const raw = await upstream.text();
  const type = upstream.headers.get('Content-Type') || '';
  if (!type.toLowerCase().includes('application/json')) {
    const preview = raw.replace(/\s+/g, ' ').trim().slice(0, 160);
    return {
      status: upstream.ok ? 502 : upstream.status,
      payload: {
        error: 'Render 인증 서버가 JSON이 아닌 응답을 반환했습니다. HTTP ' +
          upstream.status + (preview ? ', 응답: ' + preview : '')
      }
    };
  }
  try {
    const payload = raw ? JSON.parse(raw) : {};
    return { status: upstream.status, payload };
  } catch (_) {
    return {
      status: 502,
      payload: { error: 'Render 인증 서버의 JSON 응답을 해석할 수 없습니다.' }
    };
  }
}

async function fetchRenderUser(token, env) {
  const upstream = await fetch(authServerUrl(env) + '/api/me', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: '{}'
  });
  const raw = await upstream.text();
  const contentType = upstream.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { ok: false, status: 503, error: 'Render 인증 서버가 JSON이 아닌 응답을 반환했습니다.' };
  }
  let payload;
  try { payload = raw ? JSON.parse(raw) : {}; }
  catch (_) { return { ok: false, status: 503, error: 'Render 인증 서버의 응답을 해석할 수 없습니다.' }; }
  if (!upstream.ok || !payload.user || !payload.user.id) {
    return {
      ok: false,
      status: upstream.status === 401 ? 401 : 503,
      error: payload.error || 'Render 인증 서버에서 로그인 상태를 확인하지 못했습니다.'
    };
  }
  const id = String(payload.user.id).trim().toLowerCase();
  const name = String(payload.user.name || '').trim();
  if (!/^[a-z0-9_]{3,24}$/.test(id) || !name || name.length > 24) {
    return { ok: false, status: 502, error: 'Render 인증 서버의 계정 정보 형식이 올바르지 않습니다.' };
  }
  return { ok: true, user: { id, name, display_name: name } };
}

async function resolveUser(request, env, db) {
  const token = getBearerToken(request);
  if (!token || token.length > 4096) {
    return { user: null, status: 401, error: '로그인이 필요합니다.' };
  }

  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token));
  const cacheKey = base64Url(new Uint8Array(digest));
  const now = Date.now();
  const cached = authCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { user: cached.user, status: 200 };
  }
  if (cached) authCache.delete(cacheKey);

  const verified = await fetchRenderUser(token, env);
  if (!verified.ok) return { user: null, status: verified.status, error: verified.error };

  const user = verified.user;
  // Account passwords remain exclusively on Render. The D1 compatibility
  // column stores a non-authenticating marker and is never read for login.
  await db.prepare(
    "INSERT INTO users (id, password_hash, display_name) VALUES (?, 'render-auth-only', ?) " +
    'ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name'
  ).bind(user.id, user.name).run();

  if (authCache.size >= AUTH_CACHE_MAX) {
    const oldestKey = authCache.keys().next().value;
    if (oldestKey) authCache.delete(oldestKey);
  }
  authCache.set(cacheKey, { user, expiresAt: now + AUTH_CACHE_TTL_MS });
  return { user, status: 200 };
}

function publicUser(user) {
  return { id: user.id, name: user.name || user.display_name };
}

function orderedPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function makeFriendCode() {
  const random = crypto.getRandomValues(new Uint8Array(7));
  return Array.from(random, value => CODE_ALPHABET[value % CODE_ALPHABET.length]).join('');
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
      // Keep Render's account validation available even if the D1 binding is
      // temporarily unhealthy; the existing Socket.IO battle server depends on this proxy.
      if (url.pathname === '/api/signup' || url.pathname === '/api/login' || url.pathname === '/api/me') {
        const proxied = await fetchRenderApi(url.pathname + url.search, request, env);
        return jsonResponse(request, proxied.payload, proxied.status);
      }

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
          accountAuth: 'render'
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
