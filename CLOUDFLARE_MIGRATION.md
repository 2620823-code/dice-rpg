# Cloudflare D1 migration (staged; production is not switched yet)

## What this branch contains
- `cloudflare/schema.sql`: D1 tables for users, friend codes, friendships, and messages.
- `cloudflare/worker.js`: compatible REST endpoints for signup/login/me/friends/chat.
- `wrangler.toml`: Worker and D1 binding template.
- `scripts/export_sqlite_to_d1.py`: consistent SQLite snapshot/export to D1-importable SQL. Password hashes and message IDs are preserved.

The existing Render server and frontend configuration are intentionally unchanged. Do not point the live client at this Worker yet. Multiplayer currently uses Socket.IO; the Worker REST layer does not yet replace that protocol. A separate Durable Objects/WebSocket migration and client adapter are required before the full online game can move.

## Cloudflare setup
1. In Cloudflare, open the existing D1 database and copy its database ID. Replace `REPLACE_WITH_EXISTING_D1_DATABASE_ID` in `wrangler.toml`. Do not create a second empty database if the intended D1 database already exists.
2. From the repository root, install Wrangler as a development tool if it is not already available: `npm install --save-dev wrangler`.
3. Apply the schema to the existing D1 database:
   `npx wrangler d1 execute dice-rpg-db --remote --file=cloudflare/schema.sql`
4. Set the Worker secret:
   `npx wrangler secret put JWT_SECRET`
   Use the existing Render JWT_SECRET only if you can securely retrieve and reuse its exact value. If it cannot be recovered, existing login tokens will expire/be rejected after cutover, but account passwords remain valid and users can log in again.
5. Set `ALLOWED_ORIGINS` to the exact production frontend origin (for example, `https://dice-rpg.vercel.app`) in Worker variables.
6. Deploy only after the D1 database ID, schema, secret, and health endpoint have been verified:
   `npx wrangler deploy`
7. Test `GET /health`, signup/login with a disposable test account, friend-code exchange, friend list, and two-way chat. Do not use a real account as the first test.

## Existing SQLite data: backup before import
The failed Render log shows that the current process cannot create `/var/data`; it does **not** prove that an old SQLite database exists or is recoverable. Do not assume the database is at that path and do not overwrite or delete anything.

If an existing SQLite file can be recovered from a prior Render disk/snapshot or another backup:
1. Download a copy and keep the original untouched.
2. Run:
   `python scripts/export_sqlite_to_d1.py /path/to/dice-rpg.sqlite /tmp/dice-rpg-import.sql`
3. Review the printed row counts for users, friend codes, friendships, and messages.
4. Import into D1:
   `npx wrangler d1 execute dice-rpg-db --remote --file=/tmp/dice-rpg-import.sql`
5. Verify row counts in D1 before switching any client traffic.

If no SQLite file or backup is available, stop and report that fact. Do not create replacement accounts or claim old members were migrated.

## Release gates still open
- Confirm whether any Render SQLite file/backup exists and obtain it safely.
- Configure the real D1 database ID and Worker secrets; this requires access to the user's Cloudflare dashboard/CLI.
- Deploy and test the REST Worker.
- Migrate multiplayer rooms from Socket.IO to Durable Objects/WebSockets and update the browser client; this is not implemented in this foundation commit.
- Only then update `online-config.js` and perform two-account production verification.
