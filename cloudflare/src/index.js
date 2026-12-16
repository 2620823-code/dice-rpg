import bcrypt from "bcryptjs";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://dice-rpg.vercel.app",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function fail(message, status = 400) { return json({ error: message }, status); }
function cleanMessage(value) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1000);
}
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }
function b64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function decodeB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0));
}
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signToken(user, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ sub: user.id, name: user.display_name, iat: now, exp: now + 7 * 86400 })));
  const input = header + "." + payload;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(input));
  return input + "." + b64url(signature);
}
async function verifyToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("invalid token");
  const input = parts[0] + "." + parts[1];
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), decodeB64url(parts[2]), new TextEncoder().encode(input));
  if (!ok) throw new Error("invalid signature");
  const payload = JSON.parse(new TextDecoder().decode(decodeB64url(parts[1])));
  if (!payload.sub || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("expired");
  return payload;
}
async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}
async function authenticate(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  try {
    const payload = await verifyToken(token, env.JWT_SECRET);
    const user = await env.DB.prepare("SELECT id, display_name FROM users WHERE id = ?").bind(payload.sub).first();
    return user ? { sub: user.id, display_name: user.display_name } : null;
  } catch { return null; }
}
function publicUser(user) { return { id: user.id, name: user.display_name }; }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const result = await env.DB.prepare("SELECT COUNT(*) AS count FROM users").first();
        return json({ ok: true, service: "dice-rpg-api", database: "ok", users: result.count });
      } catch (error) {
        return fail("D1 데이터베이스 연결에 실패했습니다.", 503);
      }
    }
    if (!url.pathname.startsWith("/api/")) return fail("요청한 경로를 찾을 수 없습니다.", 404);

    if (url.pathname === "/api/signup" && request.method === "POST") {
      const body = await readBody(request);
      const id = String(body?.id || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const name = String(body?.name || "").trim();
      if (!/^[a-z0-9_]{3,24}$/.test(id)) return fail("아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다.");
      if (password.length < 6 || password.length > 128) return fail("비밀번호는 6~128자로 입력해 주세요.");
      if (!name || name.length > 24) return fail("이름은 1~24자로 입력해 주세요.");
      const existing = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
      if (existing) return fail("이미 사용 중인 아이디입니다.", 409);
      const passwordHash = await bcrypt.hash(password, 12);
      try {
        await env.DB.prepare("INSERT INTO users (id, password_hash, display_name) VALUES (?, ?, ?)").bind(id, passwordHash, name).run();
      } catch { return fail("이미 사용 중인 아이디이거나 회원가입을 처리하지 못했습니다.", 409); }
      const user = { id, display_name: name };
      return json({ token: await signToken(user, env.JWT_SECRET), user: publicUser(user) }, 201);
    }

    if (url.pathname === "/api/login" && request.method === "POST") {
      const body = await readBody(request);
      const id = String(body?.id || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const user = await env.DB.prepare("SELECT id, password_hash, display_name FROM users WHERE id = ?").bind(id).first();
      if (!user || !(await bcrypt.compare(password, user.password_hash))) return fail("아이디 또는 비밀번호가 올바르지 않습니다.", 401);
      return json({ token: await signToken(user, env.JWT_SECRET), user: publicUser(user) });
    }

    const user = await authenticate(request, env);
    if (!user) return fail("로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요.", 401);
    if (url.pathname === "/api/me" && request.method === "POST") return json({ user: publicUser(user) });

    if (url.pathname === "/api/friends/code" && request.method === "POST") {
      const now = Date.now();
      await env.DB.prepare("DELETE FROM friend_codes WHERE expires_at < ? OR user_id = ?").bind(now, user.sub).run();
      let code = "";
      for (let attempt = 0; attempt < 10; attempt++) {
        const bytes = crypto.getRandomValues(new Uint8Array(7));
        code = Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join("");
        const exists = await env.DB.prepare("SELECT code FROM friend_codes WHERE code = ?").bind(code).first();
        if (!exists) break;
        code = "";
      }
      if (!code) return fail("친구 코드 발급에 실패했습니다. 다시 시도해 주세요.", 503);
      const expiresAt = now + 15 * 60 * 1000;
      await env.DB.prepare("INSERT INTO friend_codes (code, user_id, expires_at) VALUES (?, ?, ?)").bind(code, user.sub, expiresAt).run();
      return json({ code, expiresAt });
    }

    if (url.pathname === "/api/friends/add" && request.method === "POST") {
      const body = await readBody(request);
      const code = String(body?.code || "").trim().toUpperCase();
      if (!/^[A-Z0-9]{7}$/.test(code)) return fail("친구 코드 7자리를 확인해 주세요.");
      const invite = await env.DB.prepare("SELECT user_id, expires_at FROM friend_codes WHERE code = ?").bind(code).first();
      if (!invite || invite.expires_at < Date.now()) return fail("유효하지 않거나 만료된 친구 코드입니다.", 404);
      if (invite.user_id === user.sub) return fail("자기 자신은 친구로 추가할 수 없습니다.");
      const [low, high] = orderedPair(user.sub, invite.user_id);
      await env.DB.prepare("INSERT OR IGNORE INTO friendships (user_low, user_high) VALUES (?, ?)").bind(low, high).run();
      await env.DB.prepare("DELETE FROM friend_codes WHERE code = ?").bind(code).run();
      const friend = await env.DB.prepare("SELECT id, display_name FROM users WHERE id = ?").bind(invite.user_id).first();
      return json({ ok: true, friend: publicUser(friend) });
    }

    if (url.pathname === "/api/friends" && request.method === "GET") {
      const result = await env.DB.prepare(`
        SELECT u.id, u.display_name AS name, f.created_at
        FROM friendships f JOIN users u
          ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
        WHERE f.user_low = ? OR f.user_high = ?
        ORDER BY u.display_name COLLATE NOCASE
      `).bind(user.sub, user.sub, user.sub).all();
      return json({ friends: result.results || [] });
    }

    const messageRoute = url.pathname.match(/^\/api\/friends\/([^/]+)\/messages$/);
    if (messageRoute) {
      const friendId = decodeURIComponent(messageRoute[1]);
      const [low, high] = orderedPair(user.sub, friendId);
      const friendship = await env.DB.prepare("SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ?").bind(low, high).first();
      if (!friendship) return fail("친구만 대화할 수 있습니다.", 403);
      if (request.method === "GET") {
        const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
        const result = await env.DB.prepare(`
          SELECT id, sender_id AS senderId, body, created_at AS createdAt
          FROM friend_messages WHERE user_low = ? AND user_high = ? AND id > ?
          ORDER BY id ASC LIMIT 100
        `).bind(low, high, after).all();
        return json({ messages: result.results || [] });
      }
      if (request.method === "POST") {
        const body = await readBody(request);
        const message = cleanMessage(body?.body);
        if (!message) return fail("메시지를 입력해 주세요.");
        const inserted = await env.DB.prepare("INSERT INTO friend_messages (user_low, user_high, sender_id, body) VALUES (?, ?, ?, ?)").bind(low, high, user.sub, message).run();
        const saved = await env.DB.prepare("SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages WHERE id = ?").bind(inserted.meta.last_row_id).first();
        return json({ message: saved }, 201);
      }
    }
    return fail("요청한 경로를 찾을 수 없습니다.", 404);
  }
};
