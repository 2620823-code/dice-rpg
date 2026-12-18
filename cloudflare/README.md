# DICE RPG Cloudflare API

This folder contains the Cloudflare Worker used for friend codes, friend lists, and text-only chat. The existing Render service remains the owner of account signup/login, account tokens, and the Socket.IO multiplayer battle transport.

## Cloudflare Workers Builds

Connect the existing Worker \`dice-rpg-api\` to this repository and the production branch \`main\`. Keep the Workers Builds root directory at the repository root. Use:

- Build command: leave blank
- Deploy command: \`npx wrangler deploy\`
- Preview command: leave unset until a preview environment is configured

The repository-root \`wrangler.toml\` is required before the first successful deployment. Copy \`wrangler.toml.example\` to \`wrangler.toml\`, then replace the D1 database ID placeholder with the exact ID for the existing \`dice-rpg-db\`. Do not create a replacement database.

## Required runtime configuration

1. D1 binding: variable name \`DB\`, database \`dice-rpg-db\`.
2. Optional variable: \`RENDER_AUTH_URL=https://dice-rpg-online.onrender.com\`. The Worker uses this Render origin by default; set it only if the Render service URL changes.
3. No JWT secret is required in Cloudflare. Account passwords and tokens remain on Render. The Worker validates users by forwarding the existing bearer token to Render's \`POST /api/me\`.
4. Keep \`server.js\`, \`render.yaml\`, and the Socket.IO battle event handlers unchanged.

The Worker creates missing tables with idempotent \`CREATE TABLE IF NOT EXISTS\` statements on first use. The matching SQL migration is kept in \`cloudflare/migrations/0001_init.sql\`. It does not drop or clear existing rows.

The \`users.password_hash\` column is retained for compatibility with the existing D1 schema. The Worker writes the fixed marker \`render-auth-only\` there; it never stores or checks account passwords in D1.

## API contract

- \`POST /api/signup\`, \`POST /api/login\`, \`POST /api/me\`: forwarded to Render so the existing account system and token format remain authoritative.
- \`POST /api/friends/code\`: issue a 7-character friend code valid for 15 minutes.
- \`POST /api/friends/add\`: add a friend by code; each code is consumed once.
- \`GET /api/friends\`: return the authenticated user's friend list.
- \`GET /api/friends/:friendId/messages?after=ID\`: return up to 100 messages after an ID.
- \`POST /api/friends/:friendId/messages\`: persist a text message (maximum 1,000 characters).

Messages are persisted in D1. The browser client retrieves messages every two seconds while the chat drawer is open; this is near-real-time polling, not a WebSocket push channel. Polling pauses while the drawer is collapsed.

## Separation guarantee

Render continues to own the account database, login tokens, and live multiplayer room transport. Cloudflare D1 owns friend codes, friendships, and message history. The Worker does not change Render room state or battle events.
