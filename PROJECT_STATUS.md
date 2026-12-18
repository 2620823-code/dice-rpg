# DICE RPG Project Status

Updated: 2026-12-18

## Active source
- Repository: 2620823-code/dice-rpg
- Production branch: main
- Production site: https://dice-rpg.vercel.app
- Final multiplayer repair branch: fix/multiplayer-final-polish

## Latest repair
- Preserved the resolved arena-selection flow; this repair does not change arena permissions or selection rules.
- Restored the waiting overlay wording to "조금만 기달려주세요" and show it immediately for either player after submitting setup readiness or a battle action. The overlay clears on battle start, round/state receipt, errors, and room closure.
- Synchronized guest-side battle visuals. The host captures the attack-animation arguments and non-attack visual-effect descriptors during round resolution, attaches a bounded visual payload to the authoritative state snapshot, and the guest replays the visuals after applying that snapshot. Visual payloads are capped to 16 attack events and 24 effect events per round.
- Restored the opponent-left confirmation: "상대가 나갔습니다,메인화면으로 이동하시겠습니까?" If accepted, the game resets and returns to the home screen; if declined, the interrupted battle is stopped in place.
- Kept existing combat calculations, character data, sprite assets, and stage-selection behavior unchanged.
- Lightweight optimization: transmit only bounded visual-event descriptors alongside the existing state snapshot; keep the existing sprite sheets and pixel-art assets intact to avoid visual regressions.
- Added `.vercelignore` to keep the unused 6.2 MB expanded-UI snapshot and two empty legacy HTML files in GitHub while excluding them from Vercel production uploads.

## Verification status
- Source-level event-flow review completed.
- Two-account live browser verification is still required for waiting overlay timing, guest animation playback, and both branches of the opponent-left confirmation.
- Production deployment is READY and serving the merged repair on `https://dice-rpg.vercel.app`.
- Deployment ID: `dpl_rc5KD9h3fyKUX5nDif2sRDBPHraU`.
- Production commit: `eea72bab83c509b6bbba6cc2e1888b87c7636192`.

## Deployment
- Production branch: main
- Previous production commit: `9217956c9d5f72f7dac920a5bc8c711d24629a08`


## Final multiplayer follow-up — 2026-12-15
- Fixed stale online readiness state: clear `ready` and `actionSent` when a new setup starts, when leaving a room, and when a room closes. This prevents the next "전투 들어가기 · 준비 완료" click from being silently ignored after a prior ready/leave cycle.
- Made opponent departure confirmation independent of Socket.IO listener registration order. During an active battle, `room:closed` now always asks: "상대가 나갔습니다,메인화면으로 이동하시겠습니까?" and handles both return-home and stay-in-place choices.
- Existing battle calculations, arena selection, and animation behavior are unchanged.
- Commit: `f3651d12d1f55ee05970b1b95dafc3ea176e8c5e`.
- Production deployment was triggered; two-account live gameplay verification remains required after it becomes READY.


## Opponent reset/forfeit confirmation follow-up — 2026-12-15
- Fixed the remaining case where the opponent resets during an active battle but the local confirmation was skipped because the legacy `active` flag had already become false by the time `room:closed` arrived.
- Track battle entry independently with `window.__diceOnlineBattleStarted`; set it on `battle:start`, consult it as well as the legacy flag on `room:closed`, and clear it when this tab intentionally emits `room:leave`.
- Preserved the exact confirmation wording and both existing choices (return to main screen / stay on the interrupted battle screen).
- Commit: `b05e871dbfe2e638a2437731341eb31bcf55ded8`.
- Requires two-account production verification: start a battle, have the other player press reset, and confirm the prompt appears on the remaining player's screen.


## Friend system and text chat — 2026-12-16
- Confirmed the online server already contains authenticated friend-code creation (7-character code, 15-minute expiry), friend registration, friend-list retrieval, and text-only direct-message APIs (1,000-character limit).
- Added `friend-system.js`: friend-code issue/display, code-based friend registration, friend list, and text-only chat UI.
- Added a compact in-battle chat drawer. It only enables the battle opponent chat when the opponent is registered as a friend; messages are stored and retrieved through the authenticated friend-message API.
- Updated `online-config.js` to load the friend UI after `online-fixes.js`.
- Existing battle calculations, room creation/joining, readiness, arena selection, and animation code were not modified.
- Source syntax check passed for `friend-system.js`.
- Commits: `f061cac` (friend UI), `b759f3c` (script loading), `1a37c7d` (battle detection and sender identity).
- Deployment and two-account live verification are still pending. The Render health endpoint could not be independently reached in this check.
- Note: Render is currently configured as a free service without a persistent disk. SQLite data may not survive service restarts/redeploys; account/friend/message persistence should be verified or moved to persistent storage before relying on it long term.


## Friend-system hardening follow-up — 2026-12-16
- Confirmed the latest friend-code, friend-list, and text-chat implementation is present on `main`.
- Hardened 7-character friend-code generation to use Node's cryptographic random integer source instead of `Math.random`.
- Enabled SQLite foreign-key enforcement so declared relationship/message cascades are actually enforced.
- Aligned production SQLite storage with Render's documented persistent-disk mount: production defaults to `/var/data`, and `render.yaml` now sets `DATA_DIR=/var/data`.
- Updated server setup notes: a disk must still be attached at `/var/data`; the current Render free plan configuration does not itself provide durable storage. Do not rely on account/friend/message persistence across restarts until that disk is attached.
- Commits: `8027952` (server hardening), `25f9994` (Render data path), documentation follow-up.
- Live health endpoint could not be reached from the available verification environment. Two-account signup/login, friend-code exchange, chat delivery, and restart-persistence tests remain outstanding.


## Online response diagnostic follow-up — 2026-12-16
- Updated `online-config.js` to intercept non-JSON or malformed-JSON responses from the configured online server and convert them into readable JSON errors for the existing login/signup client.
- The diagnostic now reports HTTP status, response content type, and a short response preview instead of the generic "서버 응답을 읽을 수 없습니다." message.
- Added a script-load error log for `online-fixes.js`.
- Commits: `fd634f4`, `6138d98`.
- This improves error visibility but does not prove the Render service is healthy or repair an incorrect Render URL/deployment. Live health, account, friend-code, and messaging tests remain blocked until the Render service endpoint can be verified.

## Server deployment investigation — 2026-12-17
- Rechecked the current `main` branch. Its head is `503fcaa77c6ddb15c10e4d84d633230bc81e316c` (friend-chat control-character filtering).
- Confirmed the deployed source tree contains the authenticated `GET /api/friends` route in `server.js`, plus the friend-code and message endpoints. The configured client base URL is `https://dice-rpg-online.onrender.com`.
- Therefore, a live `Cannot GET /api/friends` response is not explained by the current repository source; it indicates the running Render service is not serving this current `server.js` (wrong service/root/start command or stale deployment). Do not add duplicate routes or alter the client URL without confirming which service answered `/health`.
- Current Render blueprint is still `plan: free` with `DATA_DIR=/var/data`. The earlier `EACCES` failure and lack of a persistent disk mean this configuration cannot be treated as durable storage. Do not reset/recreate the service or database.
- Cloudflare D1 was previously created but reported empty. No verified export of the existing SQLite accounts/friends/messages or completed migration has been confirmed. Do not point production at the empty D1 database.
- Live Render requests could not be independently checked from this environment. Remaining release gates: verify the exact Render service/deploy commit; resolve the live 404; preserve/export any existing SQLite data before storage migration; then test signup/login, friend-code exchange, friend list, two-way chat, and two-account Socket.IO battle.


## Cloudflare friend system integration and verification — 2026-12-18
- Kept Render as the owner of signup, login, account tokens, and Socket.IO multiplayer. Updated `online-config.js` so only legacy `/api/friends` requests are redirected to Cloudflare; account endpoints remain direct to Render.
- Updated the Socket.IO handshake to verify Render-issued JWTs locally against the Render account table. This removes an unnecessary Worker-to-Render validation round trip while preserving Render as the account authority and leaving room/battle events unchanged.
- Updated `friend-system.js`: message refresh is every 2 seconds while the chat drawer is open, refreshes immediately when reopened, and pauses while collapsed.
- Added the Cloudflare Worker source, D1 migration, deployment notes, Wrangler template, and a root `wrangler.toml` configured for the existing `dice-rpg-api` Worker and `dice-rpg-db` database using binding `DB`. No replacement D1 database was created and no rows were dropped.
- Added GitHub Actions checks for Worker/client/server JavaScript syntax, D1 schema constraints and message persistence, and confirmation that account APIs remain on Render. Run `50193281442` passed on `c306e34`; run `50193354276` passed on `b32d4ee`. The latest README-only commit also triggered run `50193450635`, which was still running at the time of this update.
- Vercel production deployment `dpl_B3evpz7m3PBecBJKRjcf2DNV7TJH` reached READY for commit `79431a0120041ba15b88202e8e94cb61f3f8391a`.
- **External release checks still outstanding:** this environment has no connected Cloudflare or Render management session, and direct requests to the Worker and Render endpoints were unavailable. Therefore the current Worker deployment/binding, Render deploy/health/storage status, and real two-account signup/login, friend-code exchange, friend-list symmetry, two-way chat delivery, and two-account Socket.IO battle have not been independently verified here. Do not mark the online feature fully live until these checks pass.
- Render's current free-service configuration may use ephemeral storage when no persistent disk is mounted. Account records remain Render-owned by design; verify the actual `/health` storage report and do not assume account persistence across restarts.


## Independent Render / Cloudflare service boundary — 2026-12-18
- Render is now the sole owner of account signup/login, account records, JWT issuance, and Socket.IO multiplayer. Its Express source no longer registers friend-code, friend-list, or message routes, and no longer creates or queries friend tables.
- Cloudflare Worker is now the sole owner of friend codes, friendships, friend lists, and message history in D1. Its worker source contains no Render URL, no Render fetch/proxy helper, and no account API proxy routes.
- Cloudflare verifies Render-issued HS256 JWTs locally with Web Crypto using the Worker secret `JWT_SECRET`. The shared interface is only the signed JWT and stable user ID; there is no runtime server-to-server request.
- The browser calls Render only for account/session and Socket.IO flows. `friend-system.js` calls the Cloudflare API origin directly. The fetch interception/proxy layer was removed.
- The D1 user row stores only a display-name mirror and a fixed compatibility marker in the legacy `password_hash` column; passwords and JWTs are not stored in D1.
- Added GitHub Actions ownership-boundary checks: Render has no friend routes, Cloudflare has no Render fetch or URL dependency, Cloudflare uses local JWT signature verification, and browser friend requests use the Cloudflare origin.
- **Required deployment secret action:** the Cloudflare Worker secret `JWT_SECRET` must be set to exactly the existing Render `JWT_SECRET` value. The secret is intentionally not committed to GitHub. This must be configured in the Cloudflare Worker dashboard or with `wrangler secret put JWT_SECRET` before friend APIs can authenticate.
- **Live verification gates remain:** confirm the Cloudflare Worker deployment is updated and its D1 binding points to the existing `dice-rpg-db`; configure the matching JWT secret; confirm Render deploys the latest `main` commit and its health endpoint is healthy; test two independent accounts for signup/login, code exchange, friend-list symmetry, two-way message persistence, and Socket.IO battle. These external checks cannot be honestly marked complete without the Cloudflare/Render control-plane connection and two test accounts.
- **Render persistence warning:** `render.yaml` still declares the Render service as free and no persistent disk is declared. Its SQLite account database may be ephemeral across restarts/redeploys. Do not claim durable account persistence until a persistent disk is attached or the account database is migrated to a durable service.


### Independent-server code verification update
- Latest production source commit: `6f8b5902c39a0dd291735aa233ec92b4a47861a5`.
- GitHub Actions run `50195016501` completed successfully, including JavaScript syntax, D1 schema/persistence smoke checks, and strict Render/Cloudflare ownership-boundary assertions.
- Vercel production deployment `dpl_5tehH2BeowYMquVVJoML5mTHTy6q` is `READY` and has the `dice-rpg.vercel.app` production alias.
- Direct live health checks for both the Worker and Render endpoints could not be completed from the available connected services. The Cloudflare `JWT_SECRET` must still be set to the exact Render `JWT_SECRET`; until that is configured, Cloudflare friend API authentication is not live.
