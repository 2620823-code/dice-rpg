# DICE RPG Cloudflare API foundation

This directory is a separate Cloudflare Worker deployment target. It does not replace the static game site and does not change the current Render service.

## Current scope

- Worker entry point: `worker.js`
- D1 binding: `DB`
- D1 database: `dice-rpg-db`
- Initial schema mirrors the SQLite schema currently present in the repository's `server.js`.
- `GET /health` checks that the Worker is running and that D1 can execute a query.

## Important migration finding

The current repository's production server code uses `better-sqlite3` and stores data in `DATA_DIR` (production default `/var/data`). It does not currently contain a PostgreSQL connection or PostgreSQL migration code. Therefore, do not assume that the source data is PostgreSQL. Before importing anything, verify the actual Render service's active database/storage and export a backup.

The SQL migration creates empty tables only. It does not copy users, password hashes, friend codes, friendships, messages, or game records.

## Deployment setup

In Cloudflare Workers & Pages, create a new Worker named `dice-rpg-api` from this repository and set its root directory to `cloudflare`. The entry point is `worker.js`. Configure the D1 binding with variable name `DB` and select `dice-rpg-db`.

If the dashboard asks for a build command, leave it empty for this no-build JavaScript Worker. Do not alter or delete the existing static `dice-rpg` Worker.

After deployment, request `/health`. Expected JSON includes `"ok":true` and `"database":"connected"`.

## Not production-ready yet

The existing browser client uses Socket.IO events. Cloudflare Workers/Durable Objects use a different WebSocket runtime, so a compatible transport adapter and room-state implementation must be completed and tested before changing `online-config.js` to point at this Worker.

Keep Render running as the current production server until:
1. a verified backup of the actual Render data source exists;
2. account login and friend/message data have been imported and reconciled;
3. the browser client has been adapted to the new WebSocket protocol;
4. two-device room, readiness, stage synchronization, battle action/state, disconnect, and chat tests pass.
