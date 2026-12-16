# DICE RPG Cloudflare migration

This directory starts a **parallel migration** from the current Node.js + SQLite + Socket.IO service. It does not replace the production server yet.

## Target architecture

- Cloudflare Workers: authenticated HTTP API (signup/login/profile/friends/messages).
- Cloudflare D1: durable user, friend-code, friendship, and message tables.
- Cloudflare Durable Objects: authoritative 2-player room state and WebSocket session coordination.
- Existing Vercel static game remains in place and will point to the new API only after verification.

## Data preservation rules

1. Do not delete or reset the Render service or its database.
2. Do not assume a Render free filesystem is durable. The currently deployed service may have lost data after a restart; first establish which database file is the latest valid source.
3. Export from a copy of the SQLite database, not from a live WAL database file copied alone. If SQLite WAL mode is enabled, obtain a consistent SQLite backup or include the matching WAL/SHM files while the service is stopped.
4. Keep the export JSON private. It contains password hashes and private chat messages. Never commit it to GitHub.
5. Import users before friend codes/friendships/messages. Preserve user IDs, bcrypt password hashes, friendship pairs, message IDs, and timestamps.
6. Compare per-table row counts and sample login/friend/chat behavior before switching the frontend.
7. Keep the old server available until the Cloudflare deployment passes two-account tests.

## Prepare a read-only export

From a trusted environment with the repository dependencies installed:

```sh
node cloudflare/export-sqlite.js /secure/path/dice-rpg.sqlite ./dice-rpg-backup.json
```

The exporter opens the source database read-only and reports row counts. Store the output securely and do not upload it to a public repository.

## D1 setup

1. Create a D1 database in the Cloudflare dashboard.
2. Apply `cloudflare/schema.sql` using the D1 console or Wrangler.
3. Record the database name and ID for the Worker configuration.

## Not switched yet

The current production client still targets the Render Socket.IO endpoint in `online-config.js`. Do not change that URL until the Worker API and Durable Object room protocol are implemented and verified. The current Socket.IO server keeps rooms in process memory, so simply moving its files to Workers would not preserve multiplayer behavior.
