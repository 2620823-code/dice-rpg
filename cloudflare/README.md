# DICE RPG — Cloudflare server migration

This directory is an isolated migration scaffold. It does not replace the
current Render service or change the production frontend configuration.

## Target architecture

- Cloudflare Workers: HTTP API and authentication endpoints.
- Cloudflare D1: users, friend codes, friendships, and direct text messages.
- Durable Objects: authoritative two-player room state and hibernatable
  WebSocket connections.

## Data preservation rules

1. Keep the existing Render service and its database untouched during migration.
2. Export the existing SQLite database before importing any records.
3. Import user IDs, bcrypt password hashes, display names, timestamps,
   friendships, and messages. Do not reset passwords or recreate accounts.
4. Verify row counts and representative account/friend/message relationships.
5. Do not switch `online-config.js` to the Cloudflare URL until API and
   two-account multiplayer tests pass.
6. Keep the old service available for rollback until the new service is stable.

## Important compatibility work still required

The current browser client uses the Socket.IO protocol. A plain Worker
WebSocket endpoint is not Socket.IO-compatible. Before production cutover,
implement and test either a compatible Socket.IO transport or a coordinated
client adapter for the existing events:

- room:create, room:join, room:sync, room:leave
- setup:start, setup:ready
- stage:select
- battle:action, battle:round, battle:state
- battle:waiting, battle:waiting:clear, battle:start
- battle:forfeit, room:closed, room:update, stage:update

The current scaffold intentionally does not implement those game commands.

## Local development

Install the Wrangler development dependency at the repository root, then use
the Cloudflare dashboard or Wrangler CLI to authenticate and create resources.
The D1 migration is in `migrations/0001_initial.sql`.

Do not run production imports until a verified database export and backup exist.
