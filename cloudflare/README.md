# DICE RPG Cloudflare API

This folder contains the Cloudflare Worker used only for friend codes, friend lists, and text chat. The existing Render service remains the owner of account signup/login, account records, JWT issuance, and Socket.IO multiplayer battle transport.

## Deployment

The repository-root `wrangler.toml` is already configured for the existing Worker `dice-rpg-api` and D1 database `dice-rpg-db`. Keep the Workers Builds root directory at the repository root. Use:

- Build command: leave blank
- Deploy command: `npx wrangler deploy --config wrangler.toml`
- Preview command: leave unset until a preview environment is configured

Do not create a replacement D1 database. The configured binding is `DB`.

## Required runtime configuration

1. D1 binding: variable name `DB`, database `dice-rpg-db`.
2. Required Worker secret: `JWT_SECRET`. It must exactly match the Render service's `JWT_SECRET` because Render issues HS256 account tokens and Cloudflare verifies those tokens locally. Set it in the Cloudflare Worker Secrets dashboard or with `npx wrangler secret put JWT_SECRET`. Never commit the value or paste it into chat.
3. The Worker checks the token signature, expiry, subject, and display name using Web Crypto. It does not call Render and does not proxy account endpoints.
4. No account password or JWT is stored in D1. The legacy `users.password_hash` column contains only the fixed compatibility marker `render-auth-only`.
5. Render exclusively owns account signup/login, account records, and Socket.IO battle transport. Cloudflare exclusively owns friend codes, friend relationships, and message history. Their only shared contract is the Render-signed JWT and stable user ID.

The Worker creates missing tables with idempotent `CREATE TABLE IF NOT EXISTS` statements on first use. The matching SQL migration is `cloudflare/migrations/0001_init.sql`. It does not drop or clear existing rows.

## API contract

All friend endpoints below are served directly by Cloudflare:

- `POST /api/friends/code`: issue a 7-character friend code valid for 15 minutes.
- `POST /api/friends/add`: add a friend by code; each code is consumed once.
- `GET /api/friends`: return the authenticated user's friend list.
- `GET /api/friends/:friendId/messages?after=ID`: return up to 100 messages after an ID.
- `POST /api/friends/:friendId/messages`: persist a text message (maximum 1,000 characters).

Render continues to serve the existing account endpoints (`POST /api/signup`, `POST /api/login`, `POST /api/me`) and Socket.IO battle events. Those requests are not routed through the Worker.

Messages are persisted in D1. The browser client retrieves messages every two seconds while the chat drawer is open; this is near-real-time polling, not a WebSocket push channel. Polling pauses while the drawer is collapsed.

## Health check and verification

- `GET /health` or `GET /` checks D1 connectivity and returns `jwtSecretConfigured` as a boolean. It never reveals the secret.
- A healthy D1 response alone does not prove account-token verification works. Verify that `jwtSecretConfigured` is `true`, then test with two separate Render accounts: issue a code, add the other account, refresh both friend lists, exchange messages, and reload the chat to confirm D1 persistence.
- The Render `/health` endpoint reports whether its SQLite storage is persistent. If it reports `ephemeral`, account records may be lost when the free service restarts or redeploys; this is separate from Cloudflare D1 message persistence.

## Separation guarantee

Render continues to own the account database, login tokens, and live multiplayer room transport. Cloudflare D1 owns friend codes, friendships, and message history. The Worker does not change Render room state or battle events.
