import { DurableObject } from "cloudflare:workers";

/**
 * Initial Cloudflare Worker entry point.
 *
 * This first scaffold intentionally exposes only health/status and a guarded
 * WebSocket route. Existing production clients continue using Render until
 * the API and Socket.IO compatibility layer have been implemented and tested.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      try {
        const result = await env.DB.prepare("SELECT 1 AS ok").first();
        return Response.json({
          ok: result?.ok === 1,
          service: "dice-rpg-online-cloudflare",
          database: "d1",
          realtime: "durable-objects",
          migrationStage: "scaffold"
        }, { status: result?.ok === 1 ? 200 : 503 });
      } catch (error) {
        return Response.json({
          ok: false,
          service: "dice-rpg-online-cloudflare",
          error: "D1 연결을 확인할 수 없습니다."
        }, { status: 503 });
      }
    }

    if (url.pathname.startsWith("/ws/room/")) {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("WebSocket upgrade required", { status: 426 });
      }
      const roomCode = url.pathname.split("/").pop();
      if (!/^[A-Z0-9]{7}$/.test(roomCode || "")) {
        return Response.json({ error: "방 코드 형식이 올바르지 않습니다." }, { status: 400 });
      }
      const room = env.ROOMS.getByName(roomCode);
      return room.fetch(request);
    }

    return Response.json({
      service: "dice-rpg-online-cloudflare",
      status: "scaffold",
      message: "아직 이전 API 및 기존 클라이언트 호환 계층이 연결되지 않았습니다."
    }, { status: 200 });
  }
};

/**
 * Durable Object foundation. Room rules and the existing Socket.IO event
 * contract will be ported in a later step; this class is not yet a production
 * multiplayer endpoint.
 */
export class DiceRoom extends DurableObject {
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("WebSocket upgrade required", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connectedAt: Date.now() });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    // Deliberately do not accept game commands until authentication and
    // room-state validation are implemented.
    ws.send(JSON.stringify({
      type: "notice",
      message: "Cloudflare 실시간 서버 기반 연결 확인. 게임 명령은 아직 비활성화 상태입니다."
    }));
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
  }

  async webSocketError(ws) {
    try { ws.close(1011, "WebSocket error"); } catch {}
  }
}
