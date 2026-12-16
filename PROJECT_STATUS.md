# DICE RPG Project Status

Updated: 2026-12-15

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


## PostgreSQL migration preparation — 2026-12-16
- Created isolated branch `feature/postgres-migration`; production `main` was not changed and no Render deployment was triggered.
- Added `scripts/migrate-sqlite-to-postgres.js`: opens the SQLite source read-only, checks SQLite integrity, refuses a non-empty PostgreSQL destination, imports users (including existing bcrypt hashes), friend codes, friendships and messages in one transaction, preserves message IDs/timestamps, and verifies row counts.
- Added `pg` dependency and `migrate:sqlite-to-postgres` npm script.
- Added `POSTGRES_MIGRATION.md` with backup, import, verification and cutover sequence.
- Important: `server.js` still uses SQLite at this stage. The production database has not been switched. Do not deploy this preparation branch as the final migration.
- The actual SQLite database file is not in GitHub and cannot be read from repository access. Its existence and contents on Render remain unverified. Obtain a consistent backup before attempting import or changing production storage.


## Render storage inspection — 2026-12-16
- User-provided Render screenshot confirms the online web service is on the Free compute instance. Render's notice explicitly states Free instances do not support persistent disks.
- Therefore there is no attached persistent disk available to retain SQLite at `/var/data` on this service. The latest attempted deploy to commit `503fcaa` failed; the currently shown Live service remains on `762a159`.
- This screenshot does not prove whether a SQLite file from an earlier runtime still exists elsewhere. Its presence and contents remain unknown. Do not claim old account data is recoverable until an actual backup is found and verified.
- Next user-side step: create a Render PostgreSQL database (separate from the web service), then add its private internal connection string as `DATABASE_URL` to the web service. Do not share the connection string in chat or commit it to GitHub.
