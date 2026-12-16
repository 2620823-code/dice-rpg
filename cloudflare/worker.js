import bcrypt from "bcryptjs";

const DEFAULT_ORIGINS = [
  "https://dice-rpg.vercel.app"
];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const encoder = new TextEncoder();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
        const database = await checkDatabase(env.DB);
        return json({
          ok: database === "connected",
          service: "dice-rpg-api",
          runtime: "cloudflare-workers",
          database,
          api: "accounts-friends-chat"
        }, database === "connected" ? 200 : 503, cors);
      }

      if (!env.DB) return json({ error: "데이터베이스 연결이 설정되지 않았습니다." }, 503, cors);

      if (request.method === "POST" && url.pathname === "/api/signup") {
        const body = await readJson(request);
        const id = String(body.id || "").trim().toLowerCase();
        const password = String(body.password || "");
        const name = String(body.name || "").trim();

        if (!/^[a-z0-9_]{3,24}$/.test(id)) {
          return json({ error: "아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다." }, 400, cors);
        }
        if (password.length < 6 || password.length > 128) {
          return json({ error: "비밀번호는 6~128자로 입력해 주세요." }, 400, cors);
        }
        if (!name || name.length > 24) {
          return json({ error: "이름은 1~24자로 입력해 주세요." }, 400, cors);
        }
        if (!env.JWT_SECRET) return json({ error: "서버 인증 설정이 완료되지 않았습니다." }, 503, cors);

        const existing = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
        if (existing) return json({ error: "이미 사용 중인 아이디입니다." }, 409, cors);

        const passwordHash = await bcrypt.hash(password, 12);
        await env.DB.prepare(
          "INSERT INTO users (id, password_hash, display_name) VALUES (?, ?, ?)"
        ).bind(id, passwordHash, name).run();

        const user = { id, name };
        return json({ token: await signToken(user, env.JWT_SECRET), user }, 201, cors);
      }

      if (request.method === "POST" && url.pathname === "/api/login") {
        const body = await readJson(request);
        const id = String(body.id || "").trim().toLowerCase();
        const password = String(body.password || "");
        const user = await env.DB.prepare(
          "SELECT id, password_hash, display_name FROM users WHERE id = ?"
        ).bind(id).first();

        if (!user || !(await bcrypt.compare(password, user.password_hash))) {
          return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, 401, cors);
        }
        if (!env.JWT_SECRET) return json({ error: "서버 인증 설정이 완료되지 않았습니다." }, 503, cors);

        const publicUser = { id: user.id, name: user.display_name };
        return json({ token: await signToken(publicUser, env.JWT_SECRET), user: publicUser }, 200, cors);
      }

      if (request.method === "POST" && url.pathname === "/api/me") {
        const auth = await authenticate(request, env);
        if (!auth.ok) return json({ error: auth.error }, 401, cors);
        const user = await env.DB.prepare(
          "SELECT id, display_name FROM users WHERE id = ?"
        ).bind(auth.user.sub).first();
        if (!user) return json({ error: "계정을 찾을 수 없습니다." }, 401, cors);
        return json({ user: { id: user.id, name: user.display_name } }, 200, cors);
      }

      if (url.pathname === "/api/friends/code" && request.method === "POST") {
        const auth = await authenticate(request, env);
        if (!auth.ok) return json({ error: auth.error }, 401, cors);
        const now = Date.now();
        await env.DB.prepare("DELETE FROM friend_codes WHERE expires_at < ?").bind(now).run();
        await env.DB.prepare("DELETE FROM friend_codes WHERE user_id = ?").bind(auth.user.sub).run();

        let code = "";
        for (let attempt = 0; attempt < 8; attempt++) {
          code = randomCode(7);
          const exists = await env.DB.prepare("SELECT code FROM friend_codes WHERE code = ?").bind(code).first();
          if (!exists) break;
          code = "";
        }
        if (!code) return json({ error: "친구 코드를 발급하지 못했습니다. 다시 시도해 주세요." }, 503, cors);

        const expiresAt = now + 15 * 60 * 1000;
        await env.DB.prepare(
          "INSERT INTO friend_codes (code, user_id, expires_at) VALUES (?, ?, ?)"
        ).bind(code, auth.user.sub, expiresAt).run();
        return json({ code, expiresAt }, 200, cors);
      }

      if (url.pathname === "/api/friends/add" && request.method === "POST") {
        const auth = await authenticate(request, env);
        if (!auth.ok) return json({ error: auth.error }, 401, cors);
        const body = await readJson(request);
        const code = String(body.code || "").trim().toUpperCase();
        if (!/^[A-Z0-9]{7}$/.test(code)) {
          return json({ error: "친구 코드 7자리를 확인해 주세요." }, 400, cors);
        }
        const invite = await env.DB.prepare(
          "SELECT user_id, expires_at FROM friend_codes WHERE code = ?"
        ).bind(code).first();
        if (!invite || invite.expires_at < Date.now()) {
          return json({ error: "유효하지 않거나 만료된 친구 코드입니다." }, 404, cors);
        }
        if (invite.user_id === auth.user.sub) {
          return json({ error: "자기 자신은 친구로 추가할 수 없습니다." }, 400, cors);
        }

        const [low, high] = orderedPair(auth.user.sub, invite.user_id);
        try {
          await env.DB.prepare(
            "INSERT INTO friendships (user_low, user_high) VALUES (?, ?)"
          ).bind(low, high).run();
        } catch (error) {
          if (!String(error?.message || error).toLowerCase().includes("unique")) throw error;
        }
        await env.DB.prepare("DELETE FROM friend_codes WHERE code = ?").bind(code).run();
        const friend = await env.DB.prepare(
          "SELECT id, display_name FROM users WHERE id = ?"
        ).bind(invite.user_id).first();
        if (!friend) return json({ error: "친구 계정을 찾을 수 없습니다." }, 404, cors);
        return json({ ok: true, friend: { id: friend.id, name: friend.display_name } }, 200, cors);
      }

      if (url.pathname === "/api/friends" && request.method === "GET") {
        const auth = await authenticate(request, env);
        if (!auth.ok) return json({ error: auth.error }, 401, cors);
        const result = await env.DB.prepare(`
          SELECT u.id, u.display_name AS name, f.created_at
          FROM friendships f
          JOIN users u ON u.id = CASE WHEN f.user_low = ? THEN f.user_high ELSE f.user_low END
          WHERE f.user_low = ? OR f.user_high = ?
          ORDER BY u.display_name COLLATE NOCASE
        `).bind(auth.user.sub, auth.user.sub, auth.user.sub).all();
        return json({ friends: result.results || [] }, 200, cors);
      }

      const messageRoute = url.pathname.match(/^\/api\/friends\/([^/]+)\/messages$/);
      if (messageRoute && (request.method === "GET" || request.method === "POST")) {
        const auth = await authenticate(request, env);
        if (!auth.ok) return json({ error: auth.error }, 401, cors);
        const friendId = decodeURIComponent(messageRoute[1]);
        const [low, high] = orderedPair(auth.user.sub, friendId);
        const friendship = await env.DB.prepare(
          "SELECT 1 AS ok FROM friendships WHERE user_low = ? AND user_high = ?"
        ).bind(low, high).first();
        if (!friendship) return json({ error: "친구만 대화할 수 있습니다." }, 403, cors);

        if (request.method === "GET") {
          const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
          const result = await env.DB.prepare(`
            SELECT id, sender_id AS senderId, body, created_at AS createdAt
            FROM friend_messages
            WHERE user_low = ? AND user_high = ? AND id > ?
            ORDER BY id ASC LIMIT 100
          `).bind(low, high, after).all();
          return json({ messages: result.results || [] }, 200, cors);
        }

        const body = await readJson(request);
        const message = cleanMessage(body.body);
        if (!message) return json({ error: "메시지를 입력해 주세요." }, 400, cors);
        const result = await env.DB.prepare(
          "INSERT INTO friend_messages (user_low, user_high, sender_id, body) VALUES (?, ?, ?, ?)"
        ).bind(low, high, auth.user.sub, message).run();
        const saved = await env.DB.prepare(
          "SELECT id, sender_id AS senderId, body, created_at AS createdAt FROM friend_messages WHERE id = ?"
        ).bind(result.meta.last_row_id).first();
        return json({ message: saved }, 201, cors);
      }

      return json({ error: "Not found" }, 404, cors);
    } catch (error) {
      console.error("DICE RPG Worker request failed:", error);
      if (error instanceof SyntaxError) return json({ error: "요청 JSON 형식이 올바르지 않습니다." }, 400, cors);
      return json({ error: "서버 내부 오류가 발생했습니다." }, 500, cors);
    }
  }
};

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const configured = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(","))
    .split(",").map(value => value.trim()).filter(Boolean);
  const allowed = configured.includes("*") || configured.includes(origin);
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (allowed && origin) headers["Access-Control-Allow-Origin"] = configured.includes("*") ? "*" : origin;
  return headers;
}

async function checkDatabase(db) {
  if (!db) return "binding-missing";
  try {
    await db.prepare("SELECT 1 AS ok").first();
    return "connected";
  } catch (error) {
    console.error("D1 health check failed:", error);
    return "error";
  }
}

async function readJson(request) {
  const value = await request.json();
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SyntaxError("Invalid JSON object");
  return value;
}

async function authenticate(request, env) {
  if (!env.JWT_SECRET) return { ok: false, error: "서버 인증 설정이 완료되지 않았습니다." };
  const header = request.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  try {
    if (!token) throw new Error("missing token");
    const user = await verifyToken(token, env.JWT_SECRET);
    return { ok: true, user };
  } catch {
    return { ok: false, error: "로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요." };
  }
}

async function signToken(user, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = base64url(encoder.encode(JSON.stringify({
    sub: user.id, name: user.name, iat: now, exp: now + 7 * 24 * 60 * 60
  })));
  const data = header + "." + payload;
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return data + "." + base64url(new Uint8Array(signature));
}

async function verifyToken(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("invalid token");
  const data = parts[0] + "." + parts[1];
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
  );
  const signature = unbase64url(parts[2]);
  const valid = await crypto.subtle.verify("HMAC", key, signature, encoder.encode(data));
  if (!valid) throw new Error("invalid signature");
  const payload = JSON.parse(new TextDecoder().decode(unbase64url(parts[1])));
  if (!payload.sub || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error("expired token");
  }
  return payload;
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function unbase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }
function randomCode(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => CODE_CHARS[byte % CODE_CHARS.length]).join("");
}
function cleanMessage(value) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 1000);
}
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}
