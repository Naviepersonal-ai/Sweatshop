# Sweatshop verification

## Version 1.10.4 on December 30

All 279 Node tests passed. The work view, monitor, live discovery and isolated window sharing suites passed. The packaged Mac app passed the desktop and generated moving window checks. The Mac archive passed checksum and decompression verification.

- Run `npm run qa:workview` to check the Snapshots tab with a synthetic tool image followed by another command, report snapshots, repeated window stills, deletion and worker changes. It also checks freezing an existing video and stopping capture.
- After building, run `node scripts/snapshot-expiry-qa.mjs`. This test pins an image near expiry, blocks new monitor reads, checks that the screen and service both release the picture and compares the original test transcript byte for byte.
- The packaged desktop test switches between two workers without screen access, checks the filtered report canvas and verifies that the prior canvas was cleared. The separate `scripts/share-video-smoke.mjs` test uses only its generated test pattern. It verifies the new still’s pixels, stopped tracks and canvas disposal.

## Version 1.10.3 on December 30

All 270 Node tests and the live, monitor and work view browser checks passed with temporary profiles. The **Agents** test switches between sibling Claude workers, Codex and Gemini and checks that only the selected agent’s previews appear. The work view check follows an edit, image and later command, reopens a prior preview and jumps from a completed worker to a working desk.

The packaged desktop test opened a seven-worker monitor, switched between two Claude subagents and followed a new report without a single display capture request. It passed through restart with isolated profiles. Two LaunchServices checks of the installed app reported no persistent screen grant and selected the system picker route for optional video.

The packaged video check uses an isolated, uniquely named test pattern. It simulates a covered office during selection, verifies the track is disabled, then checks for red and green video frames after the office becomes visible. This exercises the authorized list route. Confirming Apple's separate system picker still requires the user to choose a window.

## Version 1.10.2 on December 30

The 263 Node tests include separate cases for denied and restricted access, rejecting audio and untrusted requests, falling back from an empty list, returning to the approved list on a later request and handling late responses. The browser monitor and work view suites passed.

On macOS 15 or newer, build the packaged app using `npm run package`. Use the bundle path for the LaunchServices check and the executable for the isolated Electron checks. Quit Sweatshop before running the launch check. A second instance can otherwise keep `open -W` waiting. Use an interactive, unlocked Mac so the test windows can receive native focus.

```sh
bundle="$PWD/release/Sweatshop-darwin-arm64/Sweatshop.app"
node scripts/share-launch-check.mjs "$bundle"
node scripts/share-system-smoke.mjs "$bundle/Contents/MacOS/Sweatshop"
```

The launch check runs before the service starts and prints only version, permission status, native configuration availability and chosen route. The system check simulates denial in a temporary process, verifies activation of the real single-window picker and confirms worker activity stays visible. It does not choose any window. Complete the consent check in a normal launch by choosing a window with sample content, changing that content and stopping the video. The separate generated-pattern check below exercises the approved window list. Its grant may differ from the Finder launch. Run that check before the system check and close any open system picker before starting other GUI tests. On the 1.10.2 verification run the picker activation and two installed launch checks passed. The generated-pattern test stopped before enumeration because its temporary test window could not receive native focus. Real playback after an Apple picker selection remains a manual check.

## Version 1.10.1 on December 29

All 259 Node tests passed. The work view, monitor, Electron permission, packaged desktop and isolated desk browser suites passed. The Mac ZIP passed checksum and decompression checks. The updated permission test uses the real chooser with synthetic sources and checks that scripted clicks cannot select a window.

For an opt-in playback check on macOS, use an executable with Screen Recording permission. The test opens a generated color pattern in a separate process and launches Sweatshop with a temporary profile.

```sh
node scripts/share-video-smoke.mjs "$HOME/Applications/Sweatshop.app/Contents/MacOS/Sweatshop"
```

The test enumerates window metadata without thumbnails, keeps only the exact test window ID and random title, and fails if the fixture is missing. It exercises a focus change, cancellation, retry, refresh and filtering. It verifies red and green pixels in the decoded video, a single window surface and track shutdown. The packaged app passed. No frames are saved.

## Version 1.10 on December 29

All 255 Node tests and 13 browser and Electron suites passed. The first commands run timed out after a worker was rehired. A diagnostic run and a repeat of the unchanged test both passed. The upgrade checks cover closed tabs, break history, the desk and office controls, guest selection and keyboard help.

The packaged Apple Silicon app passed startup, offline chat, worker monitoring, saved photos, browser isolation and public HTTPS checks. Its ZIP passed checksum and decompression checks.

## Version 1.9 on December 29

All 259 Node tests and 13 browser and Electron suites passed. The installation matched the packaged app archive, passed local signature verification and reopened its local activity service. The signed Apple Silicon build passed the desktop smoke test, including local Qwen replies, automatic discovery, monitor selection and persisted photos. In a separate temporary profile the packaged browser loaded example.com over public HTTPS. The Mac ZIP passed both checksum and decompression checks.

The new Node tests cover tool images from Claude Code, Codex and Gemini CLI fixtures, source edit filtering, numeric result summaries, timeline accuracy, frame expiry and memory limits. Window tests cover canceled requests, late selections, unexpected audio, full displays and cleanup.

- `npm run qa:workview` uses temporary provider records and a canvas video in Chrome. It checks automatic edit and image refresh, pinning, returning to Latest, worker isolation, stream cleanup and exclusion of preview payloads from browser storage and SQLite.
- `npm run qa:share` exercises Electron’s macOS permission flow with a synthetic window. It checks the selected video grant and rejects unrelated clicks and audio requests. The fixture stops before Chromium captures anything. Neither suite enumerates or captures a real desktop. Use the separate playback check above for real video. The system permission prompt requires a manual check. The Electron test skips other platforms.
- `npm run qa:browser` exercises the executive desk browser and Inbox Dash. The web check opens the browser by keyboard and by clicking the monitor in first person. The desktop check supplies local HTTPS test pages and checks history, sandbox separation, surface bounds, keyboard controls and cleanup. Set `SWEATSHOP_CHECK_HTTPS=1` to load example.com over the internet before the desktop fixtures.

## Version 1.8 on December 29

All 220 Node tests passed. New cases cover the five-tab threshold, project filters, storage bounds, duplicate terminal reports, upper floors, interruptions before contact, and a break starting during a dozing worker’s patrol swing. Both renderers can react to one simultaneous group of break contacts without reporting a second hit.

Run `npm run qa:rounds` after installing the test dependencies. This isolated browser suite uses seven synthetic session snapshots. It closes a room, watches workers resume and finish while hidden, checks a second floor, replays a swing, disables and reenables automatic patrol and verifies persistence after reload. It exercises Option+R, Home, End, both Delete keys, Summon, H, J and the throne control, and checks a 390-pixel layout. The network guard rejects provider writes. Set `SWEATSHOP_PREVIEWS=1` to capture screenshots in `.local`.

All ten browser suites passed. The long-list test confirmed 51 separate break records and checked that a replay at the bottom of the list remained visible after scrolling. Refresh preserved the same set of contacts. The packaged desktop test verified that an isolated profile kept its closed room across restarts. It also exercised Qwen, private and public replies, photos and manager orders. The three-room desktop fixture seeds the closed tab through the settings bridge. The seven-room browser fixture tests the visible close controls directly.

The Apple Silicon ZIP passed checksum and decompression checks. The installation passed signature verification, matched the packaged app archive and reopened the local activity service.

## Version 1.7 on December 29

All 200 automated tests passed. The new tests cover both extra desks, manager commands, route cancellation, firing during a pending reply, dismissal and rehiring in separate modes, and Ellis's physical and spoken reactions.

All nine browser suites passed. Run `npm run qa:desks` to exercise both extra desks in an isolated Live office and in Demo. The tests use both desk plaques in 2D, the projected 3D monitors and the first-person camera. They cover sitting and standing, opening a monitor, inviting a worker, cuffing and targeting Ellis, taking him off the floor and rehiring him. The Live suite checks the before-and-after activity snapshots, network log, browser storage and SQLite for unintended changes. The new screenshots are `Your-desk.png`, `Ellis-actions.png` and `Desks-3D.png` in `.local`.

The packaged desktop test used a muted, temporary profile. It exercised both extra desks and the manager controls with Qwen active, verified the photo after restart and checked the application sandbox. The Mac ZIP passed checksum and decompression checks. Further checks verified that the hidden manager picker cannot redirect a summons and that requesting a seat while returning from the office reaches the player’s desk.

## Version 1.6 on December 29

All 186 Node tests passed. New checks cover the twenty escorted routes, cancellation, manager order replacement, hidden and reassigned workers, game-only flags, character dialogue interruption, local voice choice and mute. Silent native synthesis produced nonempty files with eight English voices and one Thai voice. The automated checks do not measure speaker volume.

The commands suite runs a temporary Live office against sample records. It checks the **I** shortcut, desk and guest cuffs, “get out”, “ur getting fired”, rehire, voice mute and impact text. It checks an inspection during a paused patrol, automatic and explicit strikes, and office access in all three views. It compares the live snapshot before and after and checks the request log, SQLite and browser storage for game orders. Its voice bridge records test lines in memory. It writes `.local/Manager.png`.

All seven browser suites and the equipment preview checks passed. The packaged desktop test verified the offline Qwen model, dismissal and a manager order with the voice bridge muted, a persisted photo and a clean restart. The Mac ZIP passed checksum and decompression checks. The installed app passed signature verification, matched the packaged app archive and reopened its local service.

## Version 1.5 on December 29

All 159 Node tests passed. The new checks cover recorded speech for all three providers, private field exclusion, stable identities, 20 distinct worker personalities, five physical reactions, patrol paths, 2D shutter continuity, 3D selfie framing and album compatibility with throne room JPEGs.

All six browser suites passed. The equipment preview run also verified a first-person reaction bubble, the smallest desktop layout, a cross-room summons, cancellation of a timer during a view change and a single photo on repeated Space keydown. The signed Mac app restored a saved JPEG on restart, used the bundled local model for both public and private replies and passed archive and signature verification. A local read-only scan observed six Codex and three Claude updates. No recent directed messages or Gemini records appeared during that scan. The directed messages and Gemini speech checks used temporary sample recordings.

The office suite replays two isolated Claude Code SendMessage records between sample workers. It verifies sender, recipient, portrait and replay, summons guests from both the list and the detail panel, and checks private replies, a decoded photo, changing reactions and unchanged activity. To regenerate the two screenshots, run `SWEATSHOP_PREVIEWS=1 node scripts/office-qa.mjs`. The preview files go to `.local`.

## Version 1.4 on December 29

All 145 Node tests and five browser suites passed on Apple Silicon. The equipment tests cover all 20 desk approaches, single impacts, misses, target changes, pose geometry, camera capture and photo file handling. A separate browser run checked the three slots, a walk-up hit, grid and timer controls, posed selfies, a 3D photo, reload and deletion. It verified unchanged activity and ranking data and checked for unexpected requests. The preview script also checked the footer layout at four window widths.

The development and packaged Electron tests saved a JPEG selfie in a temporary profile, quit the app, reopened it and loaded the saved image. Both runs included Live discovery, the monitor, generated public and private replies, tray behavior and shutdown. The Mac ZIP passed its checksum and archive integrity check.

## Version 1.3 on December 29

All 131 automated checks and four browser suites passed on Apple Silicon. The new public chat suite checked room and office announcements, speaker rotation and replay, switching views and modes, clearing pending replies, and isolation of direct messages. It checked requests, browser storage, the snapshot and SQLite for leaked conversation text. The layout tests cover all 1,140 three-desk combinations on a full floor at two sizes.

The desktop smoke test uses a temporary profile with seven sample workers. It requests an original mascot idea in a private conversation and asks the crew for pizza toppings. It checks for generated replies in both conversations and the correct speaker over a private desk. The Mac build uses Qwen with llama.cpp. The Apple helper reported that Apple Intelligence was disabled, so the test left it off. Natural language answers vary. Use the reported event feed for task evidence.

## Version 1.2 on December 29

All 108 automated tests and the three browser suites passed. The monitor suite replayed Claude Code, Codex and Gemini CLI recordings, appended a command during the test and checked desk switching. It verified that chat text stayed out of network requests, that K, X and Q made no provider requests, and that command previews stayed out of snapshots and SQLite. The desktop smoke test passed in development and in the signed Apple Silicon build.

The installed copy matched the packaged app and rejected an unauthenticated monitor request. A separate read-only scan found tool previews in current Claude and Codex sessions. Gemini CLI coverage used sample recordings. The older results below describe those versions. Version 1.2 uses local character chat throughout the office.

## Version 1.1 on December 29

All 89 automated tests passed on Node 24. The browser suite and the signed macOS package loaded five concurrent Claude workflow workers plus Codex and Gemini CLI from temporary provider directories. The browser suite checked automatic refresh, score stability on repeat scans, ties, crown transfers and navigation between rooms. The installed build checks included a worker finishing while the test app was closed. On restart the former leader was removed from the ranking.

The installed Mac app also detected five active Claude workflow children and an active Codex session. Its Claude tool counts matched a fresh read of local evidence. There were no Gemini CLI recordings available for a personal live check. The Gemini verification used local sample recordings. No provider settings were changed.

## Original release checks

Tested on 28 December 2026 on Apple Silicon, macOS 26.5.1, Node 24.24.0 and Electron 45.8.2. The browser suite used an isolated Chrome profile. The [installation guide](INSTALLATION.md) covers the required provider setup and official references. Individual [specialist reports](docs/reports/) record earlier milestones. The figures here describe the integrated build.

## Results

| Check | Evidence | Limits |
| --- | --- | --- |
| Real Codex subagents | The packaged app attached to the local Codex 0.179.0 observer while the original client ran two sibling workers. The office saw both starts, assigned different seats in the same room, approached each desk, opened E and V, and recorded both completions. The same keys, parent, seats, completion states, counters and history were still present after quitting and reopening with the observer disabled. | The IDE supplied recent records and zero loaded turns. The status was Unknown until the reported ending. No live controls were sent to these workers. |
| Real Codex integration, earlier probes | A separate read-only check passed six distinct project children through the event hub, SQLite and HTTP snapshots. Three confirmed completions were visible during that observation window. [Report 02](docs/reports/02.md) describes the first creation-to-completion probe. | A poll can miss activity outside the recent-record window. An IDE with no compatible source cannot be observed. |
| Active Codex controls | A real disposable 0.179.0 App Server used a local synthetic Responses endpoint. Two root sessions in the same folder received separate tabs. K plus confirmation delivered the exact user text to the active turn. V showed the fixture’s public commentary and excluded the prompt. Stop interrupted the selected turn. The other thread completed. Both outcomes survived an offline restart. X returned a matching experimental queue receipt after reconnection. | No account, cloud model, active personal session or approval request was involved. A queue receipt establishes acceptance only. |
| Codex hooks | A temporary profile loaded all ten generated command hooks. The CLI reported them as untrusted. The isolated relay and UI tests covered tool, permission and subagent payloads. | Trust prompts remained in place. Invoking a trusted hook from the user’s own Codex profile was outside this check. |
| Claude Code | The packaged wizard installed its own executable as a hook in a disposable profile. Claude Code 2.1.358 ran two local test turns. The relay received SessionStart, two UserPromptSubmit events, two Stop events and SessionEnd. A message queued between turns appeared as labelled hook context in the second local model request. The same desk and six history entries returned after a full restart. | The CLI was genuine. Responses came from a loopback fixture. Child identities were verified with isolated payloads. No signed-in Claude session was used. |
| Gemini CLI | CLI Core 0.74.1 recognized all seven event names and decoded the hook context. Its native AgentStartEvent and AgentFinishEvent, logger and OpenTelemetry HTTP exporter reached the opt-in local collector with a synthetic child. The worker had a separate seat, a parent and one completion, retained after restart. Removing telemetry stopped the collector. | The actual CLI stopped with exit 55 pending a workspace trust decision. No trust setting was changed. A signed-in Gemini session and a real delegated Gemini task remain unverified. |
| Application | 67 Node tests passed. Browser tests exercised movement, collision paths to all 20 desks, live updates, both 3D cameras, setup, provider switching, settings preservation, message review, cancellation, late replies, desk swaps, filtered rooms, theme changes, disconnects and recovery. Demo actions made zero writes to the live service. | Synthetic provider fixtures are isolated from personal accounts. The browser test does not measure model speed. |
| Apple Silicon app | Development and packaged smoke tests exercised renderer isolation, native menus, all three relay probes, WebGL, keyboard controls, menu-bar hide and restore, window placement and shutdown. The ZIP and app signatures were checked. | The bundled app is signed locally. It has no Apple Developer ID or notarization. Only one physical display was available. Windows and a second physical display remain unverified. |

No personal CLI settings were installed, approved or removed. No real provider prompts or private worker IDs are in this report. The actual worker check used an isolated HQ profile with observation scoped to the current project. The automated checks never create paid provider work.

## Reproduce the build and tests

Use the project root. The first command selects the local runtime on the original Mac. Install Node 24 separately on a clean machine. `npm ci` installs the locked dependencies and replaces the generated `node_modules` directory.

```sh
export PATH="$PWD/.local/node/bin:$PATH"
npm ci
node node_modules/electron/install.js
npm run check
npm run qa
npm run qa:live
npm run qa:monitor
npm run qa:public
npm run qa:gear
npm run qa:office
npm run qa:commands
npm run qa:desks
npm run qa:rounds
npm run qa:workview
npm run qa:share
npm run qa:browser
node scripts/gear-previews.mjs
npm run setup:offline
npm run setup:offline -- --verify
npm run smoke
npm run package
```

The HTTP tests need permission to listen on 127.0.0.1. The browser suite expects Google Chrome. Electron checks need a desktop session and temporarily open a window. Quit any previous copy before running the packaged checks.

```sh
APP="release/Sweatshop-darwin-arm64/Sweatshop.app"
BIN="$APP/Contents/MacOS/Sweatshop"
SWEATSHOP_CHECK_MODEL=1 node scripts/desktop-smoke.mjs "$BIN"
codesign --verify --deep --strict "$APP"
(cd release && shasum -a 256 -c Sweatshop-mac-arm64.zip.sha256)
unzip -tq release/Sweatshop-mac-arm64.zip
```

### Optional integration checks

Run these commands separately. The Codex protocol and controls tests use temporary profiles with no credentials. They use the local Codex binary and its version-specific Unix socket support. The application itself only connects to an existing server.

```sh
npm run verify:codex
node scripts/codex-desktop-check.mjs "$BIN"
```

With Claude Code available on PATH, `node scripts/cli-checks.mjs claude "$BIN"` runs a local synthetic two-turn check using actual hook commands. `node scripts/cli-checks.mjs gemini` is an optional CLI startup probe. It can stop for trust and is not a substitute for a signed-in session. Use the provider’s ordinary interactive review to make trust decisions.

The Gemini SDK fixture uses a separate, optional dependency tree. It never installs anything in your actual CLI configuration.

```sh
npm install --prefix .local/sdk --no-save --ignore-scripts --omit=optional --no-audit --no-fund @google/gemini-cli-core@0.74.1
node scripts/gemini-sdk-check.mjs
```

The SDK can print notices about its metric interval and deprecated metric reader option. The fixture checks delivery after an explicit flush, recovery and removal. The separate [collector checks](docs/reports/03.md) also exercised rejection of a wrong endpoint token and duplicate reports.

## Live acceptance in your own IDE

1. Open the app in **Live** and connect the desired provider in **Connect**. For Codex, enable the observer when a compatible local server exists. Review lifecycle hooks and the provider’s own trust decisions for tool activity. Use **Test relay** for transport only.
2. In the original IDE or terminal, open a fresh local project session. Ask the provider for two read-only workers that inspect separate project documents. Keep at most five actual workers running concurrently. Use a small task you would ordinarily run because an authenticated provider may charge for its work.
3. Check for a room tab, two distinct child IDs and seats, the expected parent link, and activity supported by the provider. Walk with WASD, sprint with Shift or click an aisle. Approach a worker, press **E**, then **V**. Test the overview and first person with the camera buttons or F.
4. Compare the reported endings to the source client. Open a second root session in the same project and check that a different tab appears. Repeat with a second provider if available. A Gemini child requires the reviewed local telemetry connection.
5. Compare the **Live view** timeline and **Terminal** with a recent tool call in the original client. If previews are available, pin one and use **Follow latest** to resume following. Press **T**, ask “What are you doing?” and confirm that the reply appears only in local chat. Try a shortcut outside the text box, post the draft with Enter and check that the coding client receives nothing. Switch workers to check that each has its own conversation.
6. Change a name or outfit, swap two seats and wait for the next observation. After completion, disconnect the observer, quit with **⌘Q** and reopen. Verify stored history and preferences with observation off. Reconnect if desired.
7. Press **G**. Post to **This room** and then **All rooms**. Click a speaker’s name to replay a bubble. Verify that private conversations never appear in the public feed.
8. Switch to **Demo**, choose 20 workers and experiment. Switch back to **Live**. The demo roster and draft must disappear.

To check real window video separately, use an open window containing only sample text. In **Live view**, choose **Watch my window** and cancel once. Reopen the picker and select the sample window. Change the text and check that the video follows. Switch to **Terminal**, then return to **Live view**. The video should remain stopped until you select a window again.

For an independent, read-only measurement, run `npm run observe -- 120` while project workers run. It prints aggregate counts and states for two minutes. For the stricter desktop workflow, use `node scripts/live-desktop.mjs "$BIN" 180` and start two sibling workers in the original client after the ready message. The checker needs both observed starts and completions in the allotted time. It walks to the two desks and tests an offline restart with an isolated database. It reads project metadata and never sends instructions.

## Scale

The Chrome test adds synthetic hook metadata in batches of at most four simultaneous local requests. The first measurement includes selecting the test room. The timing ends when the expected roster count is visible. The storage test measures an in-memory SQLite database and excludes transport and rendering. The measurements below are samples from a single run.

| Occupants | Floors | New reports in browser batch | Time to roster | SQLite events | Ingest | Snapshot |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 1 | 10 | 75 ms | 260 | 2.7 ms | 0.6 ms |
| 25 | 2 | 15 | 33 ms | 650 | 6.8 ms | 0.8 ms |
| 50 | 3 | 25 | 34 ms | 1,300 | 12.6 ms | 1.1 ms |

The benchmark launches zero model processes. It cannot predict the memory, billing, response time or heat of 50 simultaneous coding sessions. [Report 10](docs/reports/10.md) contains an earlier measurement and the broader QA scope.

## Diagrams and recording

The [original architecture PDF](release/Architecture.pdf) documents version 1.0. See [ARCHITECTURE.md](ARCHITECTURE.md) for the current monitor and local chat diagrams. The generation script parses each diagram, checks its SVG and XML, and verifies the output page count. Use a local Mermaid install with the existing Chrome browser.

```sh
npm install --prefix .local/diagrams --no-save --ignore-scripts --no-audit --no-fund mermaid@11.12.0
node scripts/diagrams.mjs
```

[Office-tour.mp4](release/Office-tour.mp4) is a silent recording of the version 1.0 app in Demo. It shows the 20-worker office, prompts, navigation, room tabs and the two 3D cameras. `node scripts/tour.mjs` re-records it with local Chrome and FFmpeg with libx264. The script also replaces the three release screenshots.

## Portable source

Run `python3 scripts/archive.py` with Python 3.9 or newer after creating the previews and diagrams to rebuild the source ZIP and its SHA-256 file. The script compares every archived file to the checkout. Generated app bundles, dependency trees, testing profiles, settings, local databases, logs and caches are outside its allowlist.
