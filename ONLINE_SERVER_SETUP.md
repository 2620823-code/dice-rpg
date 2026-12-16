# DICE RPG Online Server

The game page is static, so the online multiplayer server must run as a separate Node.js web service.

## Deploy

1. Deploy this repository as a Node web service using the included `render.yaml`.
2. Keep the generated `JWT_SECRET` private. Render generates it automatically.
3. The server uses `DATA_DIR=/var/data` in production. **The current Render Free web-service plan cannot attach a persistent disk.** To keep SQLite data durable, the web service must use a paid compute plan and have a persistent disk attached with mount path `/var/data`. This changes hosting cost; do not upgrade or attach paid resources without the account owner's approval.
4. After the disk-backed deployment is live, open `https://YOUR-SERVER/health`. The response must contain `storage.persistentDiskMounted: true` and `storage.kind: "persistent-disk"`. If it reports `false`, treat account, friend, and message data as temporary.
5. A free Render Postgres database is not a permanent free replacement: Render documents that free Postgres instances expire after 30 days.
6. After deployment, copy the service's HTTPS URL.
7. Edit `online-config.js` and set `window.DICE_RPG_SERVER_URL` to that URL, then commit the change.
8. Redeploy the static game site. Open the game and choose **온라인 친구 대전**.

## Automated persistence test

Run the integration test against an isolated temporary SQLite directory. It creates two disposable test accounts, adds them as friends, sends a message, restarts the local server process, and verifies that both accounts, the friendship, and the message can still be read. A second test connects two authenticated Socket.IO clients and verifies room joining, synchronized arena selection, readiness-gated battle start, and turn resolution after both actions are submitted.

```bash
npm install
npm test
```

The test does not connect to or modify production data. Its temporary database is deleted after the test. The local test reports ephemeral storage because its temporary directory is not a mounted persistent disk; this verifies SQLite process-restart behavior, not Render disk attachment.

## Local server

```bash
npm install
JWT_SECRET=use-a-long-random-secret npm start
```

Open the game from a local static web server and set `window.DICE_RPG_SERVER_URL` in `online-config.js` to `http://localhost:3000`.

## Notes

- The server supports accounts, 7-character room codes, a maximum of two players, synchronized character setup, and turn-by-turn action submission.
- Room state is held in server memory. If the server restarts, active rooms close.
- User accounts, friendships, and messages are stored in SQLite under `DATA_DIR`; the health endpoint reports whether the configured path is an actual mounted disk. A successful HTTP health response alone does not prove persistence.
- Persistent disks are single-instance storage and disable zero-downtime deploys. Plan for a brief interruption during redeployment.
- This service is separate from Vercel static hosting because a conventional Vercel serverless function is not a persistent Socket.IO server.
