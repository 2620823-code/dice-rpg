# DICE RPG Online Server

The game page is static, so the online multiplayer server must run as a separate Node.js web service.

## Deploy

1. Deploy this repository as a Node web service using the included `render.yaml`.
2. Keep the generated `JWT_SECRET` private. Render generates it automatically.
3. The server now uses `DATA_DIR=/var/data` in production. Attach a persistent disk mounted at `/var/data` in the hosting dashboard so accounts, friendships, and messages survive restarts. Without that disk (including on hosting tiers that do not support persistent disks), data remains on the temporary filesystem and can be lost.
4. After deployment, copy the service's HTTPS URL.
5. Edit `online-config.js` and set `window.DICE_RPG_SERVER_URL` to that URL, then commit the change.
6. Redeploy the static game site. Open the game and choose **온라인 친구 대전**.

## Local test

```bash
npm install
JWT_SECRET=use-a-long-random-secret npm start
```

Open the game from a local static web server and set `window.DICE_RPG_SERVER_URL` in `online-config.js` to `http://localhost:3000`.

## Notes

- The server supports accounts, 7-character room codes, a maximum of two players, synchronized character setup, and turn-by-turn action submission.
- Room state is held in server memory. If the server restarts, active rooms close.
- User accounts are stored in SQLite under `DATA_DIR`; use persistent storage in production.
- This service is separate from Vercel static hosting because a conventional Vercel serverless function is not a persistent Socket.IO server.
