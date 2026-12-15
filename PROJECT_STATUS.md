# DICE RPG Project Status

Updated: 2026-12-15

## Active source
- Repository: 2620823-code/dice-rpg
- Branch: main
- Production site: https://dice-rpg.vercel.app

## Latest repair
- Fixed online arena selection permissions to use the online controller's room/host state instead of decoding Socket.IO internals. This also clears stale pointer-event blocking so the host can select an arena.
- Preserved a host's arena choice made before setup: the choice is sent to the server when the room enters setup, then synchronized to both players.
- Fixed the battle sprite renderer's frame limit. The authored sprite sheets are eight poses wide; the renderer previously clamped frames to 0–3 even though skill sequences use frames 0–7. It now derives the frame count from the loaded image width and renders all available poses.
- Existing battle rules and instructional text were left intact.

## Deployment
- Commit: 06b22720a9d7ca20262e6159bc4060cb15ae0102
- Vercel production deployment: dpl_BF474HMqrsss9sn6kG5hSe5rh8Eg
- Deployment state at check: READY

## Remaining verification
- Run a two-account test in separate browser sessions.
- Confirm the host can select all four arenas both before and after setup begins, and the guest cannot change the arena.
- Confirm the selected arena appears on both clients and in the battle.
- Verify sprite motion and skill effects across the playable classes.
- Recheck all Korean instructional text and battle messages in the deployed UI.

Note: the production deployment completed successfully, but the two-account browser test has not yet been performed in this session.
