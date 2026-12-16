# DICE RPG — Cloudflare server migration

This directory is an isolated migration. It does not replace the current Render service or change the production frontend configuration.

## Target architecture

- Cloudflare Workers: HTTP API and authentication.
- Cloudflare D1: users, friend codes, friendships, and direct text messages.
- Durable Objects: authoritative two-player room state and WebSocket connections.

## Current implementation status

- [x] D1 schema for accounts, friend codes, friendships, and messages.
- [x] Worker health endpoint and D1 connectivity check.
- [x] Signup/login using bcrypt password hashes and HS256 JWTs.
- [x] Authenticated profile, friend-code, friend-list, and text-message APIs.
- [ ] Durable Object room lifecycle and game event protocol.
- [ ] Browser client adapter. The current browser uses Socket.IO; a plain WebSocket is not protocol-compatible.
- [ ] Export/import and row-count verification for existing production data.
- [ ] Two-account live multiplayer and persistence tests.

The Worker APIs preserve the existing route shapes used by the browser client. Password hashes from the existing SQLite database can be imported unchanged because the Worker uses bcryptjs for verification. Set a new private `JWT_SECRET` Worker secret; existing sessions may need to log in again after cutover.

## Data preservation rules

1. Keep the existing Render service and its database untouched during migration.
2. Export the existing SQLite database before importing any records.
3. Import user IDs, bcrypt password hashes, display names, timestamps, friendships, and messages. Do not reset passwords or recreate accounts.
4. Import active friend codes only if still valid; otherwise users can issue fresh codes after migration.
5. Verify row counts and representative account/friend/message relationships.
6. Do not switch `online-config.js` to the Cloudflare URL until API and two-account multiplayer tests pass.
7. Keep the old service available for rollback until the new service is stable.

## Cloudflare setup

1. Create a D1 database named `dice-rpg-online`.
2. Add its real database ID to `wrangler.jsonc` as `database_id`.
3. Create or connect the Worker named `dice-rpg-online`.
4. Add a Worker secret named `JWT_SECRET` (use a long random value; do not commit it).
5. Optionally set `ALLOWED_ORIGINS` to the production game origin, for example `https://dice-rpg.vercel.app`.
6. From this directory, install dependencies and apply the initial D1 migration to the intended environment:
   - Local test: `npm install`, then `npm run d1:local`.
   - Remote database: `npm run d1:remote` only after confirming the D1 database ID and backup.
7. Deploy only after the D1 binding and secret are configured.

Do not run production imports until a verified database export and backup exist. Do not switch the game frontend yet: the real-time room transport is not complete.
