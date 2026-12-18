# DICE RPG Cloudflare API

This folder contains the Cloudflare Worker used only for DICE RPG account, friend-code, friend-list, and text-chat REST APIs. The existing Render Socket.IO server remains the multiplayer battle transport.

## Cloudflare Workers Builds

Configure the existing Worker \`dice-rpg-api\` to use this repository and its \`main\` branch. Set the Workers Builds root directory to the repository root, then use:

- Build command: leave blank
- Deploy command: \`npx wrangler deploy\`
- Preview command: \`npx wrangler deploy --env preview\` (optional; only after a preview environment is configured)

The repository root \`wrangler.toml\` is required before the first successful deployment. Copy \`wrangler.toml.example\` to \`wrangler.toml\`, then replace the D1 database ID placeholder with the exact ID for the existing \`dice-rpg-db\`. Do not create a replacement database.

## Required runtime settings

1. D1 binding: variable name \`DB\`, database \`dice-rpg-db\`.
2. Worker secret: \`DICE_RPG_JWT_SECRET\`. Generate a random secret at least 32 characters long and add it under Workers & Pages → \`dice-rpg-api\` → Settings → Variables and Secrets → Add secret. Do not commit this secret and do not paste it into chat.
3. Keep the secret unchanged after users register; changing it invalidates existing login tokens.
4. Production URL: \`https://dice-rpg-api.2620823.workers.dev\`.

The Worker creates missing tables with idempotent \`CREATE TABLE IF NOT EXISTS\` statements on first use. The matching SQL migration is kept in \`cloudflare/migrations/0001_init.sql\` for reproducible database setup. It does not drop or clear existing rows.

## API contract

- \`POST /api/signup\` → \`{ token, user: { id, name } }\`
- \`POST /api/login\` → \`{ token, user: { id, name } }\`
- \`POST /api/me\` or \`GET /api/me\` → \`{ user: { id, name } }\`
- \`POST /api/friends/code\` → 7-character code, valid for 15 minutes
- \`POST /api/friends/add\` → add a friend using that code
- \`GET /api/friends\` → friend list
- \`GET /api/friends/:friendId/messages?after=ID\` → up to 100 messages
- \`POST /api/friends/:friendId/messages\` → save a text message (maximum 1,000 characters)

Messages are persisted in D1. The current browser client retrieves new messages by polling while a chat is open; this is near-real-time polling rather than a WebSocket push channel.

## Separation guarantee

Do not change \`server.js\`, \`render.yaml\`, or the Socket.IO room/battle events for this deployment. Render continues to own the live battle room transport; the Worker provides the REST APIs above.
