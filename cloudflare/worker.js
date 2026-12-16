/**
 * DICE RPG Cloudflare Worker bootstrap.
 *
 * This is deliberately a health-check scaffold, not the production API yet.
 * The existing Render service remains authoritative until account/data migration
 * and the multiplayer WebSocket adapter have both been verified.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({
        ok: true,
        service: "dice-rpg-api",
        runtime: "cloudflare-workers",
        database: await checkDatabase(env.DB),
        migration: "not-started"
      });
    }

    return json({ error: "Not found" }, 404);
  }
};

async function checkDatabase(db) {
  if (!db) return "binding-missing";
  try {
    await db.prepare("SELECT 1 AS ok").first();
    return "connected";
  } catch (error) {
    console.error("D1 health check failed", error);
    return "error";
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
