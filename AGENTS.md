# Working on Sweatshop

This project contains the local service, web client, two original office renderers, and Electron shell. See [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/contract.md](docs/contract.md). The ten role reports in [docs/reports](docs/reports/) describe the original build and the evidence behind it.

## Run and inspect

Use Node 24. The checkout on the original Mac has an optional local runtime.

```sh
export PATH="$PWD/.local/node/bin:$PATH"
npm run check
npm run qa
npm run qa:live
npm run qa:monitor
npm run qa:public
npm run qa:gear
npm run qa:office
npm run qa:commands
npm run qa:desks
```

`npm run desktop` runs the current source in Electron. `npm run package` creates installable artifacts under `release/`. Browser and desktop tests need local sockets. Use the temporary profile helpers in the existing tests for verification. [TESTING.md](TESTING.md) lists commands and coverage.

## Project boundaries

- `server/events.mjs` is shared with `server/relay.mjs`. Keep this pair portable using Node built-ins. A provider hook may be invoked while HQ is closed and must never block work simply because the relay cannot connect.
- `server/setup.mjs` owns provider file changes. Use the review, backup and stale-file checks for edits. Keep a provider's own trust and approval prompts intact.
- `server/codex.mjs` observes the existing server. Check new protocol fields against the locally generated schema and official documentation. A thread record alone cannot authorize steering. Mutation requests require explicit user confirmation.
- `server/store.mjs` owns SQLite schema migrations and transactional materialization. Keep content such as prompts, command arguments, raw outputs and commentary out of storage, logs and snapshots.
- Keep monitor details in the short-lived feed in `server/monitor.mjs`. Only `server/preview.mjs` should extract command and file previews. Keep character histories in renderer memory. Use only the narrow local model bridge for generation. Never send chat to a service or coding agent, and never include private history in a public reply.
- `web/main.js` owns app state, keyboards, view switching and modal actions. Handle provider strings as text and escape HTML interpolations. Keep Demo isolates in `web/demo.js`. Do not write demo events to the live service.
- `web/office2d.js`, `web/studio.js` and `web/sprites.js` draw the 2D view. `web/view3d.js`, `web/world.js` and `web/characters.js` implement the Three.js views. Both use the same zero-based seat numbers and local floor indices.
- Keep recorded speech in `server/speech.mjs`. Preserve the distinction between actual teammate sends, public progress, private chat and local character dialogue. A manager visit or summons must never control a coding client.
- Keep inventory effects local. Render photos from the office scene and let `desktop/photos.cjs` own file access. Do not pass arbitrary file paths, chat, terminal panels or desktop captures through the photo bridge.
- `desktop/main.cjs` owns the window, tray, menus and single-instance behavior. Keep the renderer sandboxed. `scripts/package.mjs` stages an explicit runtime allowlist. Update that list when adding runtime files.
- Keep generated caches and temporary credentials out of distributable archives. Only use isolated test profiles in automated tests. Never connect the test suite to a user's real provider settings.

