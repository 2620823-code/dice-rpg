import bcrypt from "bcryptjs";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\\+/g, "-").replace(/\\//g, "_");
}
function decodeB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signToken(user, secret) {
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ sub: user.id, name: user.display_name, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })));
  const input = header + "." + payload;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(input));
  return input + "." + b64url(new Uint8Array(signature));
}
async function verifyToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  try {
    const input = parts[0] + "." + parts[1];
    const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), decodeB64url(parts[2]), new TextEncoder().encode(input));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(decodeB64url(parts[1])));
    if (!payload.sub || !payload.exp || payload.exp <= Date.now() / 1000) return null;
    return payload;
  } catch { return null; }
}
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }
function cleanMessage(value) {
  return String(value || "").replace(/[\\u0000-\\u001f\\u007f]/g, " ").trim().slice(0, 1000);
}
function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join("");
}
async function auth(request, env) {
  const header = request.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\\s+/i, "");
  if (!env.JWT_SECRET) throw new Error("JWT_SECRET binding is missing");
  return verifyToken(token, env.JWT_SECRET);
}
async function handle(request, env) {
  if (!env.DICE_DB) return json({ error: "D1 binding DICE_DB is not configured." }, 503);
  if (!env.JWT_SECRET) return json({ error: "JWT_SECRET is not configured." }, 503);
  const url = new URL(request.url), path = url.pathname;
  if (request.method === "GET" && path === "/health") {
    try {
      await env.DICE_DB.prepare("SELECT 1").first();
      return json({ ok: true, service: "dice-rpg-cloudflare", database: "ok", storage: "cloudflare-d1" });
    } catch { return json({ ok: false, database: "error" }, 503); }
  }
  if (request.method === "POST" && path === "/api/signup") {
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || "").trim().toLowerCase();
    const password = String(body.password || "");
    const name = String(body.name || "").trim();
    if (!/^[a-z0-9_]{3,24}$/.test(id)) return json({ error: "아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다." }, 400);
    if (password.length < 6 || password.length > 128) return json({ error: "비밀번호는 6~128자로 입력해 주세요." }, 400);
    if (!name || name.length > 24) return json({ error: "이름은 1~24자로 입력해 주세요." }, 400);
    const existing = await env.DICE_DB.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
    if (existing) return json({ error: "이미 사용 중인 아이디입니다." }, 409);
    const hash = await bcrypt.hash(password, 12);
    await env.DICE_DB.prepare("INSERT INTO users (id, password_hash, display_name) VALUES (?, ?, ?)").bind(id, hash, name).run();
    const user = { id, display_name: name };
    return json({ token: await signToken(user, env.JWT_SECRET), user: { id, name } }, 201);
  }
  if (request.method === "POST" && path === "/api/login") {
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = await env.DICE_DB.prepare("SELECT id, password_hash, display_name FROM users WHERE id = ?").bind(id).first();
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, 401);
    return json({ token: await signToken(user, env.JWT_SECRET), user: { id: user.id, name: user.display_name } });
  }

  const identity = await auth(request, env);
  if (!identity) return json({ error: "로그인이 필요합니다. 다시 로그인해 주세요." }, 401);
  if (request.method === "POST" && path === "/api/me") {
    const user = await env.DICE_DB.prepare("SELECT id, display_name FROM users WHERE id = ?").bind(identity.sub).first();
    if (!user) return json({ error: "계정을 찾을 수 없습니다." }, 401);
    return json({ user: { id: user.id, name: user.display_name } });
  }
  if (request.method === "POST" && path === "/api/friends/code") {
    const now = Date.now();
    await env.DICE_DB.prepare("DELETE FROM friend_codes WHERE expires_at < ? OR user_id = ?").bind(now, identity.sub).run();
    let code = makeCode();
    for (let i = 0; i < 4 && await env.DICE_DB.prepare("SELECT 1 FROM friend_codes WHERE code = ?").bind(code).first(); i++) code = makeCode();
    const expiresAt = now + 15 * 60 * 1000;
    await env.DICE_DB.prepare("INSERT INTO friend_codes (code, user_id, expires_at) VALUES (?, ?, ?)").bind(code, identity.sub, expiresAt).run();
    return json({ code, expiresAt });
  }
  if (request.method === "POST" && path === "/api/friends/add") {
    const body = await request.json().catch(() => ({}));
    const code = String(body.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{7}$/.test(code)) return json({ error: "친구 코드 7자리를 확인해 주세요." }, 400);
    const invite = await env.DICE_DB.prepare("SELECT user_id, expires_at FROM friend_codes WHERE code = ?").bind(code).first();
    if (!invite || invite.expires_at < Date.now()) return json({ error: "유효하지 않거나 만료된 친구 코드입니다." }, 404);
    if (invite.user_id === identity.sub) return json({ error: "자기 자신은 친구로 추가할 수 없습니다." }, 400);
    const [low, high] = orderedPair(identity.sub, invite.user_id);
    try {
      await env.DICE_DB.prepare("INSERT INTO friendships (user_low, user_high) VALUES (?, ?)").bind(low, high).run();
    } catch (error) {
      if (!String(error.message).includes("UNIQUE")) throw error;
    }
    await env.DICE_DB.prepare("DELETE FROM friend_codes WHERE code = ?").bind(code).run();
    const friend = await env.DICE_DB.prepare("SELECT id, display_name FROM users WHERE id = ?").bind(invite.user_id).first();
    return json({ ok: true, friend: { id: friend.id, name: friend.display_name } });
  }
  if (request.method === "GET" && path === "/api/friends") {
    const result = await env.DICE_DB.prepare(`
      SELECT u.id, u.display_name AS name, f.created_at
      FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
      WHERE f.user_low = ? OR f.user_high = ? ORDER BY u.display_name COLLATE NOCASE
    `).bind(identity.sub, identity.sub, identity.sub).all();
    return json({ friends: result.results || [] });
  }
  const messagesMatch = path.match(/^\\/api\\/friends\\/([^/]+)\\/messages$/);
  if (messagesMatch) {
    const friendId = decodeURIComponent(messagesMatch[1]);
    const [low, high] = orderedPair(identity.sub, friendId);
    const friendship = await env.DICE_DB.prepare("SELECT 1 FROM friendships WHERE user_low = ? AND user_high = ?").bind(low, high).first();
    if (!friendship) return json({ error: "친구만 대화할 수 있습니다." }, 403);
    if (request.method === "GET") {
      const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
      const result = await env.DICE_DB.prepare(`
        SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages
        WHERE user_low = ? AND user_high = ? AND id > ? ORDER BY id ASC LIMIT 100
      `).bind(low, high, after).all();
      return json({ messages: result.results || [] });
    }
    if (request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const message = cleanMessage(body.body);
      if (!message) return json({ error: "메시지를 입력해 주세요." }, 400);
      const inserted = await env.DICE_DB.prepare("INSERT INTO friend_messages (user_low, user_high, sender_id, body) VALUES (?, ?, ?, ?)").bind(low, high, identity.sub, message).run();
      const saved = await env.DICE_DB.prepare("SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages WHERE id = ?").bind(inserted.meta.last_row_id).first();
      return json({ message: saved }, 201);
    }
  }
  return json({ error: "Not found" }, 404);
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map(x => x.trim());
    const corsOrigin = allowed.includes("*") || allowed.includes(origin) ? (origin || "*") : "null";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": corsOrigin, "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "authorization,content-type", "access-control-max-age": "86400", "vary": "Origin"
    }});
    try {
      const response = await handle(request, env);
      const headers = new Headers(response.headers);
      headers.set("access-control-allow-origin", corsOrigin);
      headers.set("vary", "Origin");
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      console.error("DICE RPG Worker error:", error);
      return json({ error: "서버 내부 오류가 발생했습니다." }, 500);
    }
  }
};
