# Install Sweatshop 1.10.4

## Apple Silicon Mac

1. On this Mac, launch **Sweatshop** from Spotlight or open `~/Applications/Sweatshop.app`. For a fresh copy, use `release/Sweatshop-darwin-arm64/Sweatshop.app` or expand `release/Sweatshop-mac-arm64.zip` after packaging. Move the app to its permanent location before adding hooks.
2. The app includes its own runtime and opens in **Live**. Leave your coding client running and select **Live** again for an immediate scan. **Demo** shows a separate simulated crew.
3. Use **Connect** for optional provider integrations. CLI detection checks the environment path and common macOS directories. Desktop and Terminal paths can differ. Live can find local records even if the app cannot locate a CLI executable.
4. Closing the window normally hides the office in the menu bar. Use its icon to show the window. **Quit Sweatshop** stops the local service. The app remembers window placement and keeps the office available without an IDE.

The Mac build was locally signed and checked with `codesign` on Apple Silicon. It has no Apple Developer ID signature or notarization. If macOS refuses a transferred copy, build it locally from the supplied sources or use the browser command below. Keep system protection settings enabled.

Before moving the app, replacing it or starting another copy, use **⌘Q**. Closing the window can leave the old instance running in the menu bar. Launch the intended copy and choose **Review update** for installed hooks after a move.

## Automatic discovery

Live reads recent session files on this computer at startup, when you select **Live**, and roughly every three seconds while the office is visible in Live mode. With a worker monitor open, the interval shortens to about one second. The scanner pauses in Demo and when the window is hidden. Previously configured hooks can still deliver events to the running service. You can observe agents without enabling hooks, telemetry or remote control.

| Source | Local evidence |
| --- | --- |
| Claude Code | Session status under `~/.claude/sessions` and transcripts under `~/.claude/projects`, including subagents and nested Workflow runs |
| Codex | Local records under `~/.codex/sessions` and the local thread index when available |
| Gemini CLI | Project chat records and identified child sessions under `~/.gemini/tmp` or `~/.cache/.gemini/tmp` |

The scanner respects `CLAUDE_CONFIG_DIR` and `CODEX_HOME` when set to absolute paths. For Gemini discovery, an absolute `GEMINI_CLI_HOME` changes the base directory containing `.gemini`. A private Antigravity conversation, a cloud-only session or an unrecorded child can be invisible. The scanner never starts workers or changes provider files. It parses recent records locally. The office database stores event metadata and excludes raw prompts, command arguments and tool output.

**Leaderboard** spans all rooms. To rank, a worker must have a working status, a report less than two minutes old and a positive count of observed tool calls in the past ten minutes. A tool start counts once even if the tool later fails. Results, repeated scans and status updates add no points. When both hooks and local records report calls, the larger of their separate counts is used per worker to avoid counting overlapping reports twice. The top score earns the crown, shared on a tie. Calls measure activity only. File reads are bounded, so large bursts, delayed writes, missing records or time away from Live can leave gaps. Provider coverage varies.

When the project filter matches more than five rooms, each tab has an **×** until only one remains open. Closing a tab leaves discovery and activity running. Click **Summon** to reopen a room or **Summon all** to restore the full list. Use **Option+R** (**Alt+R**) to focus tabs, the arrow keys to move, **Enter** to visit and **Delete** to close.

## Your desk and Ellis

Press **H** or click **Your desk** to sit down and check the floor monitors. Press **H** again to stand. Your desk and Ellis’s desk leave all 20 worker seats available.

While seated, press **U**, select **Browser & games** or click your own monitor. **Inbox Dash** runs offline. Google search, Wikipedia, Scratch games and other websites need an internet connection. Opening the panel alone loads no websites. **Esc** returns from a game or embedded page to the start page. Press **Esc** there to return to your desk.

On Mac, the desk browser uses a separate, temporary session for public HTTPS sites. It blocks pop-ups, downloads, local services and site permission requests. Some sites may require features it blocks. Use **⌘L** to focus the address bar. Returning home or hiding or minimizing the office closes the web page. In the web version, links and searches open in a new tab under your regular browser’s settings.

Press **M** or click Ellis’s desk. His controls include **Send to desk**, **Cuff**, **Whip** and **Fire**. With Manager open, **Q** targets Ellis. His desk stays accessible after firing so you can choose **Rehire**. Live and Demo track his status separately until you quit or reload. Changing the demo crew size resets Demo only. Press **Esc** to leave a text field, then **?** for keyboard help.

**Auto whip** starts on. It covers dozing characters on patrol and one automatic swing per completed or stopped break across all floors and rooms. **Lounge** shows each worker’s status and a **1 / 1** replay button after contact. If swings are on hold, check **Auto whip** and whether Ellis is paused, on desk duty, cuffed or fired. The animation cannot restart a task or contact a provider.

## Recorded speech and the private office

**Agent talk** (**B**) shows up to ten minutes of excerpts on the current floor. Claude Code SendMessage, Codex collaboration calls and compatible Gemini send_message records can identify a recipient. Public progress appears separately. The app displays a recorded send even when its delivery outcome is unknown. The speech button toggles automatic bubbles. Choose a line to replay it. A quiet worker may have no recent supported speech.

The service keeps at most 128 excerpts across rooms in memory. It skips recognized sensitive patterns and excludes prompts, hidden thoughts and command output. Filtering is imperfect. Check the visible text before sharing your screen. The game never forwards excerpts to its local language model.

Use **O** to walk to the gold office door or **I** to walk there with a selected worker. At the threshold the camera switches to a shared pixel-art interior. **C** toggles cuffs. A guest’s private chat follows the same worker key across visits. **2** takes an office photo and **3** opens the album. Open **Manager** with **M** for [commands and reports](README.md#give-ellis-an-order). Orders act only on the characters.

The speaker button controls local speech playback. The Mac app uses the built-in `say` tool with installed voices and saves the on/off preference in the local app profile. It needs no microphone. If voices are silent, check the speaker button, the system volume and the installed speech voices. Equipment audio also controls the spoken whip cue. Backgrounding the window can stop playback. Recorded coding client messages stay silent.

## Monitor and local chat

Click a worker’s screen or select a worker and press **V**. Use **Agents** at the top of the monitor to select a subagent from an open tab. The menu groups working agents, waiting agents and history. **Watch active worker** jumps from a finished run to a working agent. A subagent running in the background may have no window of its own. The monitor follows its local reports automatically.

**Live view** keeps the latest tool image on screen while new commands appear alongside it. **Activity** shows a timeline and any available public progress, file targets and numeric test or command results. **Terminal** shows the tool feed alone. **Events** works even without previews. With a compatible Codex observer, **Updates → Show public Codex updates** requests recent public commentary.

### Temporary snapshots

1. In Live mode, open a worker’s monitor with **V** and click **Snapshots**. The badge counts recent tool images. The newest appears first. When the worker has no images, the tab shows recent code edits or a **Report snapshot** made from a filtered tool report.
2. Use the preview arrows to review older pictures. Click an image to toggle actual size. Choose **Follow latest** to pick up new images automatically. **Agents** changes workers without leaving the tab.
3. Check **Clears at** for the expiry time. Pinning an image does not extend its lifetime.

Sweatshop keeps up to 64 tool reports, 16 tool images and 16 code edits per worker in memory for up to ten minutes from each report. All workers share a limit of 256 visual previews and 32 MiB, so older previews can disappear sooner. Scans can repopulate the feed from recent coding client records after a restart. Expiry leaves those originals untouched. The office database and photo album exclude monitor snapshots. Sweatshop filters text and omits raw terminal output. Images can show anything the tool returned. Review the monitor for sensitive details before sharing it.

### Optional window capture

Agent snapshots need no screen sharing permission. Sweatshop captures a window only when you choose one. Review any system permission prompt. Full displays and audio are excluded. Window pictures and video stay in the monitor and never enter the service or photo album.

For one picture, choose **Snapshots → Snap my window**. Select the app window on your Mac or a window or tab in a compatible browser. Sharing stops after capture. The monitor labels this picture **Your window**. Use **Delete now** to clear it immediately. The app clears it automatically after ten minutes or sooner if you replace it, leave **Snapshots**, switch workers, close the monitor or hide the office.

For video, choose **Live view → Watch my window** and select a window. **Take snapshot** captures a single frame and stops playback.

Choose **Stop watching** to end the video. Changing workers or monitor tabs, closing the monitor or hiding the office also stops it. If another window fully covers Sweatshop on Mac, return within 30 seconds to resume video. To check which copy has permission, open **Office → Window sharing…**. Demo has no window video.

### Local chat

Press **T** or choose **Local chat** to talk to the selected worker’s local character. No connection setup is required. **K**, **X** and **Shift+Q** draft local messages when the cursor is outside the text field. Press **Enter** for a reply or **Shift+Enter** for a new line. The trash button clears this worker’s conversation. Each window keeps up to 40 messages per conversation in memory, with separate conversations for Live and Demo. Reloading the window or quitting clears them. Hiding the window keeps the conversation available.

Press **G** or select **Public chat** for announcements. Choose **All rooms** or **This room** before you post. Up to three characters reply per announcement. Click a speaker’s name to see the bubble again. The public feed holds the latest 100 messages per mode. Its trash button clears all public messages for that mode, including messages for other rooms.

The Apple Silicon build includes [Qwen 2.5 1.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) and [llama.cpp](https://github.com/ggml-org/llama.cpp/releases/tag/b13792). The model adds about 1.12 GB. It runs on demand without a download, API key or Apple Intelligence setting change. A sparkle beside a reply indicates local generation. Scripted characters handle common activity questions and step in if generation fails. Browser mode uses scripted replies.

Local chat never calls a coding provider or sends the conversation to the office service. Replies can mention the latest reported status or rank. A reply cannot approve an action, queue a prompt, stop a real worker or change its task. Use the original coding client for those actions.

## Inventory and photos

The [three inventory slots](README.md#use-the-three-inventory-slots) work in Live and Demo. Use **1** for the whip, **2** for the camera and **3** for the album. Press **Q** to swing. In first person, aim at a nearby worker. The effect stays in the office and cannot send a command or change a ranking.

With the camera out, use **R** to switch lenses, **P** to pose and **Space** to take a photo. **Esc** cancels a timer before putting the camera away. Photos come from the office renderer alone. Taking a photo requires no webcam or screen sharing permissions and excludes **Watch my window** video. Review desk screens for names and project details before sharing.

The desktop app keeps the album in the profile’s `Photos` folder, normally `~/.agent-hq/Photos/`. Open a photo and click **Show in Finder** to locate the JPEG. Photos survive a restart. Back up the folder before deleting the profile. The development browser keeps its own album in IndexedDB for the current origin. Use **Download** to keep a copy if you change ports or clear browser storage.

## Optional coding client connections

The app never signs in for you. Use your own provider CLI and existing project permissions. The verification tools are separate, temporary test installations. They do not make Claude Code or Gemini CLI available globally.

### Codex

For recently observed local threads, choose **Connect → Codex → Connect observer**. The observer attaches to an existing local control socket. It sees the compatible server's loaded threads and eligible local records updated within its two-minute scan window. If the server is unavailable, you can use hooks independently. Disconnect the observer using the same screen.

By default the observer can report across local projects. To limit it to one exact working folder, quit first and set `AGENT_HQ_OBSERVER_PROJECT` to that folder when launching the app. For example, from the original checkout this runs a scoped observer when you enable it in **Connect**.

```sh
AGENT_HQ_OBSERVER_PROJECT="$PWD" "release/Sweatshop-darwin-arm64/Sweatshop.app/Contents/MacOS/Sweatshop"
```

The folder setting filters automatic discovery across all three providers and limits the optional Codex observer for this launch. It can exclude workers in other worktrees. It does not remove old history or restrict installed hooks. If you enable the observer for one folder and then launch with another folder or no folder specified, it stays off until you reconnect. Only the approved folder’s fingerprint is kept in preferences.

For tool, approval and subagent events, choose **Review hooks**. Read the proposed command, target file and backup path. After approval, review the hooks in Codex and complete its trust workflow. Open a new session. **Test relay** checks the command transport even before a provider is connected.

An IDE such as Antigravity can supply activity if its client runs the local hooks or shares compatible records with this server. Separate cloud or isolated environments may report nothing. Starting an unrelated second server cannot expose the first server’s running sessions. [Codex integration details](docs/CODEX.md) cover the protocol and limitations.

### Claude Code

Choose **Connect → Claude → Review hooks**. Review the proposed changes and the commands in Claude Code's `/hooks` interface. Start a new local Claude Code session, ask for a small read-only task, then inspect the room. A Claude web conversation does not emit local CLI events. Agent identifiers are used when supplied. An unidentifiable tool call stays with the reporting session.

### Gemini CLI

Choose **Connect → Gemini → Review hooks** for sessions, turns and tools. If local recordings lack delegated workers, choose **Review telemetry** once hooks are installed. Review the local endpoint settings and decide whether to enable them. Sweatshop refuses to overwrite existing telemetry settings. Environment-level telemetry overrides in the CLI's shell can also affect delivery.

Gemini's optional collector listens locally and accepts OTLP HTTP JSON. The configuration turns prompt logging and traces off. The provider can transmit other metadata, including account identifiers, to this local endpoint. Sweatshop reads selected worker fields and discards unrelated log bodies, metrics, traces and identifiers. The collector does not forward them. For a separate desk through telemetry, a worker must report `gemini_cli.agent.start` or `gemini_cli.agent.finish` with an ID. These workers are observable. Use the original client for direct child messages.

Use a project you trust, review Gemini's own prompts and start a fresh session. Verify ordinary session events first. Delegate to an available subagent and look for its lifecycle reports under **Servers**. A provider trust prompt must be resolved in that provider.

## Configuration and privacy

| Provider | Default user file | Environment override |
| --- | --- | --- |
| Codex | `~/.codex/hooks.json` | `CODEX_HOME` |
| Claude Code | `~/.claude/settings.json` | `CLAUDE_CONFIG_DIR` |
| Gemini CLI | `~/.gemini/settings.json` | Uses the launch user's home |

Hook configurations are user-scoped and can report events across your local projects. The project selector filters display. It does not restrict collection. Shared settings must be regular JSON objects. Invalid JSON, ambiguous hook structures, symlink files or changes after preview can block updates. Existing files get a timestamped `.agent-hq-….bak` backup alongside the original. Keep these backups private because they can contain other settings. No credentials are required by Sweatshop.

**Remove** in each provider's connection panel prepares a review of the Sweatshop command entries to remove. Review and confirm, then restart the provider. Remove telemetry before changing its settings by hand. If the app moved, choose **Review update** to refresh its path. Before deleting the app, remove the hooks while its executable is still available. If restoring a backup manually, compare it to the latest file first to preserve intervening edits.

Data is stored under `~/.agent-hq` by default. `AGENT_HQ_HOME` selects an alternate app data location. Keep that directory private. The live database contains IDs, a project folder name and path fingerprint, role, seat, appearance, event types, tool categories, timing and outcomes. The default retention period is 30 days. **Connect** can change the period to 1–365 days and immediately purge expired event history and inactive workers. There is no online Sweatshop account.

The desktop profile’s `game.json` stores only opaque IDs for closed tabs (separate for Live and Demo) and Live breaks that already had a swing. Demo breaks stay in memory. The browser saves these preferences in local storage for its current origin, so a port change can reset them.

The browser client uses an authenticated local link. Do not share it. Run only one service per data directory so hook commands reach the intended instance. The app never grants a shell to its frontend. The source still includes authenticated agent control integrations for explicit developer tests. The office chat UI never invokes them.

## Source builds

Install Node 24 with npm. In the original project on this Mac, the verified project-local Node distribution is available under `.local/node`. The portable source ZIP omits runtimes and installed dependencies. The first install needs network access or a populated cache.

```sh
export PATH="$PWD/.local/node/bin:$PATH"
npm ci
node node_modules/electron/install.js
npm run desktop
```

For a browser window, run `npm start` and open the private link printed in that terminal. Use Ctrl+C to shut down the server. The development browser and Electron hooks point to different runtimes. Review an update if switching installations. Pick one permanent runtime for normal use.

To include the local model in a fresh Apple Silicon build, run `npm run setup:offline` before building. The command downloads the pinned runtime and model into `.local`, then verifies both SHA-256 hashes. Use `npm run setup:offline -- --verify` to check them without downloading. Source builds without these files can use Apple’s on-device model when available or scripted replies.

Build a fresh desktop bundle and archive with `npm run package`. The command replaces the generated package for the target platform. Use a Mac for the local macOS signing step. On a Windows build host, use `npm run package -- --platform=win32 --arch=x64`. Windows has not been verified.

## Troubleshooting

- **Empty office** — Select **All projects** and click **Live**. Check the paths above for a recent local session and confirm the app can read it. The green Live dot indicates a connection to the office service. If records are unavailable, try the optional hooks and check **Servers** after starting a fresh session.
- **Unknown** — The latest state is uncertain or a working agent has gone two minutes without a fresh report. Recent external Codex metadata may only show a start or an ending. **Disconnected** can result from a lost source or 15 minutes without evidence.
- **Empty Terminal** — Check **Events** for recent reports. The client may have provided only a tool name, the preview may have expired, or the command may have been filtered. A report can arrive after a tool has already returned.
- **I only see my windows** — Cancel the window picker and choose **Agents** in the monitor. Background agents appear there even when they share a terminal.
- **Only activity or a report snapshot appears** — The worker may have no recent supported tool images. Sweatshop reads images embedded in tool results and never opens project files to build previews. For a picture of an open editor or terminal, choose **Snapshots → Snap my window**.
- **The window picker is empty** — Restore minimized windows from the Dock first. On macOS 15 or newer, Sweatshop tries Apple’s picker if its own list is empty or it lacks saved access. Select the app window and confirm sharing for this session. Some older Macs require enabling Sweatshop in **Privacy & Security → Screen & System Audio Recording** and reopening it.
- **Chat shortcuts type letters** — Leave the text field before using **G**, **T**, **K**, **X** or **Shift+Q**. Inside the chat field, these keys type normally.
- **Missing photo** — Check that the shutter says “Saved to album”. Open the same app profile and press **3**. The album skips damaged or externally modified files.
- **No 3D** — The 3D views require WebGL 2. The 2D office remains usable and is the lighter default.
- **Gemini worker missing** — Check for a local Gemini CLI child record. For telemetry, check the optional collector, CLI trust and the latest worker report in **Servers**. A turn hook by itself does not identify a Gemini subagent.

## Official references

[Codex hooks](https://learn.chatgpt.com/docs/hooks) · [Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Gemini CLI hooks](https://geminicli.com/docs/hooks/reference/) · [Gemini agent telemetry](https://geminicli.com/docs/cli/telemetry/#agent-runs) · [Gemini trusted folders](https://geminicli.com/docs/cli/trusted-folders/)
