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


## Worker API implementation

The first Worker implementation is in `cloudflare/src/index.js`. It implements the existing HTTP contract:

- `GET /health`
- `POST /api/signup`, `POST /api/login`, `POST /api/me`
- `POST /api/friends/code`, `POST /api/friends/add`
- `GET /api/friends`
- `GET/POST /api/friends/:friendId/messages`

It uses the existing D1 binding name `DB` and bcrypt-compatible password hashes, so imported accounts can keep their current password hashes.

### Before deploying this Worker source

1. Keep the current Render service and database untouched.
2. In Worker Settings → Variables and Secrets, add a **Secret** named `JWT_SECRET` with a long random value. Do not put the secret in GitHub or send it in chat.
3. Confirm the existing D1 binding is named exactly `DB` and points to `dice-rpg-db`.
4. Apply `schema.sql` only after checking whether the existing database already contains tables. The statements use `IF NOT EXISTS`, but inspect first so we do not overlook pre-existing data.
5. Fill the existing database's ID into `wrangler.toml` only if deploying with Wrangler. The dashboard binding already supplies the database to a dashboard-managed deployment.

**Important:** this is the HTTP API migration stage only. The existing game still uses Socket.IO events. Cloudflare Durable Objects require a compatible WebSocket client/protocol, so do not change `online-config.js` or point the game at this Worker yet. Multiplayer room migration and two-account verification must happen before switching the frontend.
