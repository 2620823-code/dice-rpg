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
