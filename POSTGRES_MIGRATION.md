# PostgreSQL migration (safe, staged)

## Important status
The production service currently uses SQLite at `DATA_DIR=/var/data`. The Render log showed that directory creation failed with EACCES before the server opened SQLite. This does **not** establish whether an older SQLite database exists. Do not delete the old Render service, its disk, or any database until its contents have been backed up and verified.

## Migration sequence
1. Inspect the Render service's Disks page and determine whether a disk is attached and its mount path. If a disk exists, preserve it. If no disk exists, inspect any previously used deployment/volume or local SQLite backup. A free ephemeral filesystem may already have lost data after a restart/redeploy.
2. Obtain a consistent copy of `dice-rpg.sqlite` plus its SQLite WAL/SHM state if applicable. Prefer a SQLite online backup/export while the database is live; do not copy only the main file while WAL writes are active. Keep an untouched backup.
3. Create a Render PostgreSQL database. Keep `DATABASE_URL` private and add it only as a server environment variable. Do not commit credentials.
4. Deploy the PostgreSQL-compatible server only after its connection variable is configured. Keep the existing SQLite service/backup untouched during the transition.
5. Run `npm run migrate:sqlite-to-postgres` from a trusted environment with `SQLITE_PATH` pointing to the verified backup and `DATABASE_URL` pointing to the destination. The importer opens SQLite read-only, refuses non-empty destination tables, wraps the import in one transaction, preserves bcrypt hashes, IDs, relationships, message IDs and timestamps, then compares row counts.
6. Verify sign-in with existing credentials, friend-code issuance/addition, friend listing, message history and sending. Verify counts against the source. Keep the SQLite backup until all checks pass.
7. Switch the Render service to PostgreSQL and verify `/health`, `/api/friends` (401 JSON without a token), and two-account tests. Only then consider retiring SQLite.

## What cannot be done automatically
The SQLite file is not present in this Git repository. The GitHub source code cannot retrieve a private Render filesystem or recover an ephemeral disk. The data import cannot be run until an actual SQLite backup is obtained. Never fabricate old accounts or claim they were migrated without row-count and login verification.

## One-time import command
```bash
SQLITE_PATH=/path/to/dice-rpg.sqlite DATABASE_URL='postgresql://...' npm run migrate:sqlite-to-postgres
```
Use a private terminal; do not paste the connection string into chat, GitHub, screenshots, or source files.
