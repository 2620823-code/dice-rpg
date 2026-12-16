import bcrypt from "bcryptjs";
import { DurableObject } from "cloudflare:workers";

const encoder = new TextEncoder();
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers });
const cleanText = (value, max = 1000) =>
  String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "*").split(",").map(v => v.trim());
  const headers = {
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  if (!origin || allowed.includes("*")) headers["Access-Control-Allow-Origin"] = "*";
  else if (allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function fromB64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function jwtKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
async function signToken(user, secret) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(encoder.encode(JSON.stringify({ sub: user.id, name: user.display_name, iat: now, exp: now + 7 * 86400 })));
  const input = head + "." + body;
  const signature = await crypto.subtle.sign("HMAC", await jwtKey(secret), encoder.encode(input));
  return input + "." + b64url(new Uint8Array(signature));
}
async function verifyToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("invalid token");
  const input = parts[0] + "." + parts[1];
  const valid = await crypto.subtle.verify("HMAC", await jwtKey(secret), fromB64url(parts[2]), encoder.encode(input));
  if (!valid) throw new Error("invalid signature");
  const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  if (!payload.sub || !payload.exp || payload.exp <= Math.floor(Date.now() / 1000)) throw new Error("expired token");
  return payload;
}
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }
function makeFriendCode() {
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => CODE_CHARS[byte % CODE_CHARS.length]).join("");
}
async function authenticate(request, env) {
  const secret = env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");
  const header = request.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  return verifyToken(token, secret);
}
async function routeApi(request, env, url) {
  const method = request.method;
  const path = url.pathname;
  const secret = env.JWT_SECRET;
  if (!secret) return json({ error: "서버 인증 설정이 완료되지 않았습니다." }, 503);

  if (method === "POST" && path === "/api/signup") {
    const body = await request.json().catch(() => ({}));
    const id = cleanText(body.id, 24).toLowerCase();
    const password = String(body.password || "");
    const name = cleanText(body.name, 24);
    if (!/^[a-z0-9_]{3,24}$/.test(id)) return json({ error: "아이디는 영문 소문자, 숫자, 밑줄로 3~24자여야 합니다." }, 400);
    if (password.length < 6 || password.length > 128) return json({ error: "비밀번호는 6~128자로 입력해 주세요." }, 400);
    if (!name) return json({ error: "이름은 1~24자로 입력해 주세요." }, 400);
    try {
      const hash = await bcrypt.hash(password, 12);
      await env.DB.prepare("INSERT INTO users (id,password_hash,display_name) VALUES (?,?,?)").bind(id, hash, name).run();
      const user = { id, display_name: name };
      return json({ token: await signToken(user, secret), user: { id, name } }, 201);
    } catch (error) {
      if (/unique|primary key/i.test(String(error?.message))) return json({ error: "이미 사용 중인 아이디입니다." }, 409);
      throw error;
    }
  }

  if (method === "POST" && path === "/api/login") {
    const body = await request.json().catch(() => ({}));
    const id = cleanText(body.id, 24).toLowerCase();
    const password = String(body.password || "");
    const user = await env.DB.prepare("SELECT id,password_hash,display_name FROM users WHERE id=?").bind(id).first();
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, 401);
    return json({ token: await signToken(user, secret), user: { id: user.id, name: user.display_name } });
  }

  let auth;
  try { auth = await authenticate(request, env); }
  catch { return json({ error: "로그인 정보가 유효하지 않습니다. 다시 로그인해 주세요." }, 401); }
  if (!auth) return json({ error: "로그인이 필요합니다." }, 401);

  if ((method === "GET" || method === "POST") && path === "/api/me") {
    const user = await env.DB.prepare("SELECT id,display_name FROM users WHERE id=?").bind(auth.sub).first();
    if (!user) return json({ error: "계정을 찾을 수 없습니다." }, 401);
    return json({ user: { id: user.id, name: user.display_name } });
  }

  if (method === "POST" && path === "/api/friends/code") {
    await env.DB.prepare("DELETE FROM friend_codes WHERE expires_at < ? OR user_id = ?").bind(Date.now(), auth.sub).run();
    let code = "";
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = makeFriendCode();
      const exists = await env.DB.prepare("SELECT 1 FROM friend_codes WHERE code=?").bind(candidate).first();
      if (!exists) { code = candidate; break; }
    }
    if (!code) return json({ error: "친구 코드를 발급하지 못했습니다. 다시 시도해 주세요." }, 503);
    const expiresAt = Date.now() + 15 * 60 * 1000;
    await env.DB.prepare("INSERT INTO friend_codes (code,user_id,expires_at) VALUES (?,?,?)").bind(code, auth.sub, expiresAt).run();
    return json({ code, expiresAt });
  }

  if (method === "POST" && path === "/api/friends/add") {
    const body = await request.json().catch(() => ({}));
    const code = cleanText(body.code, 7).toUpperCase();
    if (!/^[A-Z0-9]{7}$/.test(code)) return json({ error: "친구 코드 7자리를 확인해 주세요." }, 400);
    const invite = await env.DB.prepare("SELECT user_id,expires_at FROM friend_codes WHERE code=?").bind(code).first();
    if (!invite || invite.expires_at < Date.now()) return json({ error: "유효하지 않거나 만료된 친구 코드입니다." }, 404);
    if (invite.user_id === auth.sub) return json({ error: "자기 자신은 친구로 추가할 수 없습니다." }, 400);
    const [low, high] = orderedPair(auth.sub, invite.user_id);
    try {
      await env.DB.prepare("INSERT INTO friendships (user_low,user_high) VALUES (?,?)").bind(low, high).run();
    } catch (error) {
      if (!/unique|primary key/i.test(String(error?.message))) throw error;
    }
    await env.DB.prepare("DELETE FROM friend_codes WHERE code=?").bind(code).run();
    const friend = await env.DB.prepare("SELECT id,display_name FROM users WHERE id=?").bind(invite.user_id).first();
    return json({ ok: true, friend: { id: friend.id, name: friend.display_name } });
  }

  if (method === "GET" && path === "/api/friends") {
    const result = await env.DB.prepare(`
      SELECT u.id,u.display_name AS name,f.created_at
      FROM friendships f JOIN users u
      ON u.id=CASE WHEN f.user_low=? THEN f.user_high ELSE f.user_low END
      WHERE f.user_low=? OR f.user_high=?
      ORDER BY u.display_name COLLATE NOCASE
    `).bind(auth.sub, auth.sub, auth.sub).all();
    return json({ friends: result.results || [] });
  }

  const messageMatch = path.match(/^\/api\/friends\/([^/]+)\/messages$/);
  if (messageMatch) {
    const friendId = decodeURIComponent(messageMatch[1]);
    const [low, high] = orderedPair(auth.sub, friendId);
    const friendship = await env.DB.prepare("SELECT 1 AS ok FROM friendships WHERE user_low=? AND user_high=?").bind(low, high).first();
    if (!friendship) return json({ error: "친구만 대화할 수 있습니다." }, 403);
    if (method === "GET") {
      const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
      const result = await env.DB.prepare(`
        SELECT id,sender_id AS senderId,body,created_at AS createdAt
        FROM friend_messages WHERE user_low=? AND user_high=? AND id>?
        ORDER BY id ASC LIMIT 100
      `).bind(low, high, after).all();
      return json({ messages: result.results || [] });
    }
    if (method === "POST") {
      const body = await request.json().catch(() => ({}));
      const message = cleanText(body.body, 1000);
      if (!message) return json({ error: "메시지를 입력해 주세요." }, 400);
      const result = await env.DB.prepare("INSERT INTO friend_messages (user_low,user_high,sender_id,body) VALUES (?,?,?,?)").bind(low, high, auth.sub, message).run();
      const saved = await env.DB.prepare("SELECT id,sender_id AS senderId,body,created_at AS createdAt FROM friend_messages WHERE id=?").bind(result.meta.last_row_id).first();
      return json({ message: saved }, 201);
    }
  }
  return json({ error: "요청한 API를 찾을 수 없습니다." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      if (url.pathname === "/health") {
        try {
          const result = await env.DB.prepare("SELECT 1 AS ok").first();
          return json({ ok: result?.ok === 1, service: "dice-rpg-online-cloudflare", database: "d1", realtime: "durable-objects", migrationStage: "api" }, result?.ok === 1 ? 200 : 503, headers);
        } catch {
          return json({ ok: false, service: "dice-rpg-online-cloudflare", error: "D1 연결을 확인할 수 없습니다." }, 503, headers);
        }
      }
      if (url.pathname.startsWith("/api/")) {
        const response = await routeApi(request, env, url);
        const merged = new Headers(response.headers);
        for (const [key, value] of Object.entries(headers)) merged.set(key, value);
        return new Response(response.body, { status: response.status, headers: merged });
      }
      if (url.pathname.startsWith("/ws/room/")) {
        if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket upgrade required", { status: 426, headers });
        const roomCode = url.pathname.split("/").pop();
        if (!/^[A-Z0-9]{7}$/.test(roomCode || "")) return json({ error: "방 코드 형식이 올바르지 않습니다." }, 400, headers);
        const room = env.ROOMS.getByName(roomCode);
        return room.fetch(request);
      }
      return json({ service: "dice-rpg-online-cloudflare", status: "api-ready", message: "계정·친구·채팅 API가 준비되었습니다. 실시간 대전 전환은 아직 진행 중입니다." }, 200, headers);
    } catch (error) {
      console.error("DICE RPG Worker error:", error);
      return json({ error: "서버 내부 오류가 발생했습니다." }, 500, headers);
    }
  }
};

export class DiceRoom extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket upgrade required", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectedAt: Date.now() });
    server.send(JSON.stringify({ type: "connected", status: "transport-only" }));
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws, message) {
    ws.send(JSON.stringify({ type: "notice", message: "실시간 대전 명령은 Socket.IO 호환 어댑터 구현 후 활성화됩니다." }));
  }
  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
  }
  async webSocketError(ws) {
    try { ws.close(1011, "WebSocket error"); } catch {}
  }
}
