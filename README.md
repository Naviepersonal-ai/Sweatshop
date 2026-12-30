# Sweatshop 1.10.4

Walk around an office of coding agents on your Mac. Each root session gets its own room tab, even when two sessions use the same provider and project. Workers keep their desk, name, outfit and activity history between launches. Each floor has 20 workstations. A 21st worker opens a second floor.

On this Mac, open `~/Applications/Sweatshop.app` or search for **Sweatshop** in Spotlight. For a fresh install from source, follow the [build instructions](INSTALLATION.md) and move the packaged app to its permanent location. It starts in Live mode. Choose **Demo** to see a simulated crew immediately. Click the demo badge to choose 1, 10, 16, 20, 25 or 50 workers. This does not launch AI processes.

[Watch the original 1.0 demo](release/Office-tour.mp4) · [3D overview](release/Overview.png) · [First person](release/Walkthrough.png) · [Installation](INSTALLATION.md) · [Tests](TESTING.md) · [Architecture](ARCHITECTURE.md)

The source ZIP includes the preview, documentation and source files. Build the app and Mac ZIP with `npm run package` if you only have the sources.

![Two Claude workers exchanging messages from an isolated test recording](release/Agent-talk.png)

[View the full leaderboard](release/Leaderboard.png) · Screenshots use isolated test recordings.

## Your desk

Click **Your desk** in Crew, press **H** or click your desk at the bottom right of the 2D floor. Ellis’s desk is at the bottom left. Both are extra desks, so all 20 worker seats remain available.

From your chair, click a worker to open their monitor or the bell to summon them. You can also open **My office**, make an announcement or check on Ellis. Press **H** again or click **Stand up** to leave.

### Browser & games

[Executive desk](release/Executive-desk.png) · [Browser home](release/Executive-browser.png) · [Inbox Dash](release/Inbox-Dash.png)

Press **H** to sit down. Then press **U**, choose **Browser & games** or click your own monitor. From the start page, search Google, enter a public HTTPS address, open Wikipedia or choose **Scratch** for web games.

**Inbox Dash** runs offline. You have 45 seconds to catch gold mail and dodge pink bugs. Move the mailbot with **←/→**, **A/D** or the pointer. Press **Space** to pause or **R** to restart.

Opening the panel loads no websites. Searches go to Google when you submit them. The Mac app opens websites in a separate, sandboxed browser. Returning home closes the page. Pop-ups, downloads, device access, local servers and WebSockets are blocked. Some games and sign-in flows rely on these features. The web version opens them in a new tab. Inside the panel, **Esc** returns to the start page. Press **Esc** there to return to your desk.

[Break patrol](release/Break-patrol.png) · [Summon closed tabs](release/Summon-tabs.png)

![Your desk and the floor monitors](release/Your-desk.png)

## Your throne room

Select a worker or walk up to their desk and press **I**. You both walk to the gold door. **Esc** cancels the trip. To walk there alone, use **O**, click **My office** or walk through the door yourself. Look on the right side of the pixel floor or along the back wall in 3D. The camera moves inside once you reach the entrance. You can invite one worker at a time from any room, ask for a status report or take a photo with **2**.

In private chat, try “get out” or “back to work” to send your guest back to the floor. “You’re fired” removes the character from the floor until you select **Rehire** in Crew or ask Ellis to rehire them. **C** toggles cuffs on a selected character. **Esc** leaves a text field first, then returns you to the floor. Cuffs and dismissals reset when you quit and leave provider sessions and scores unchanged.

![The throne room with one visiting worker](release/Throne-room.png)

## Give Ellis an order

Press **M**, click **Manager** or click Ellis’s desk. The buttons under his portrait act on Ellis. **Send to desk** pauses his rounds until you choose **Resume**. **Cuff** pauses him until you choose **Uncuff**. Click **Whip** or press **Q** with the panel open to swing at Ellis. You can also equip the whip with **1** and click him on the floor.

**Fire** or `fire Ellis` cancels his orders and removes him from the floor. His desk stays available. Open it and choose **Rehire** or type `rehire Ellis`. His status applies across rooms in the current mode. Live and Demo keep separate states. Reloading or quitting resets both. Changing the demo crew size resets Demo only.

To give Ellis an order about a worker, pick someone from the list or type a name or desk number on the current floor. **Reports** opens the activity dashboard. Type `help` for example orders. Press **Esc** to leave the chat field before using shortcuts.

| Example | What happens |
| --- | --- |
| `inspect desk 1` | Ellis walks over and reports the current status on arrival. |
| `who’s blocked?` or `who’s leading?` | Ellis checks the reported activity on this floor. |
| `summon desk 2` | You and the worker walk to your office. |
| `cuff desk 3` or `uncuff desk 3` | The selected character puts on or takes off cuffs. |
| `pause patrol` or `resume patrol` | Stop or resume rounds. You can still issue a specific order while paused. |
| `let desk 1 sleep` | The character dozes off in the game. |
| `auto whip off` or `auto whip on` | Disable or enable automatic wake-ups and Lounge swings. |
| `whip desk 1` | Ellis walks to that desk and swings on arrival. |
| `fire desk 2` or `rehire desk 2` | Remove or return a character. |

**Auto whip** starts on. Ellis wakes dozing characters as he patrols the visible floor. Demo workers can doze off on their own. In Live, use **Nap** or a sleep command. A new route replaces the previous one.

Ellis also swings once per worker for each **completed** or **stopped** break, across every room and floor, even with the tab closed. A completion followed by a stop for the same task counts once. A short cutaway shows contact. In **Lounge**, click **1 / 1** beside a worker for a silent replay. Waiting for a tool, waiting for approval and quiet sessions never count as breaks.

Automatic swings wait while Ellis is paused, on desk duty, cuffed or fired, or while **Auto whip** is off. Once he’s back on patrol with it enabled, he catches up on workers still on break. These animations leave provider tasks, messages and scores unchanged.

![Ellis talking to the player after a desk visit](release/Manager.png)

## Hear the characters

The speaker button at the top mutes or restores voices. The Mac app assigns a stable voice and pace to each character using installed voices. Characters can share a voice. Click a private reply to hear it again. The game speaks local replies, greetings and the “Get back to work!” line on contact. It leaves recorded provider messages silent. Browser playback depends on an available local speech engine. The equipment sound switch also mutes the contact line.

## See what workers are saying

Choose **Agent talk** or press **B**. **Messages** shows recorded sends to teammates. **Updates** shows visible assistant progress excerpts. **All** also includes clearly labeled in-game reactions and manager reports. Click a line to replay its bubble. Use the speech button to mute automatic bubbles. Long replies page above the speaker.

Live reads supported local records from Claude Code, Codex and Gemini CLI. A recorded send does not confirm delivery. Some clients omit speech entirely. The feed can contain project details, so check before sharing. Demo uses scripted exchanges. Public and private chats stay separate from recorded speech.

## Use the three inventory slots

1. **Whip** — Press **1** and click a worker, or press **Q** to swing. In 2D, your character walks into reach. In first person, walk close and aim at the worker. The whip snaps on contact and the character flinches. This animation leaves real tasks, scores and messages alone.
2. **Camera** — Press **2** to frame the office. Press **R** for a selfie, **P** to change poses and **Space** to shoot. Choose Relax, Peace, Flex or Wave. Try the guide grid, selfie zoom and a 3- or 10-second timer. **Esc** cancels a countdown or puts the camera away.
3. **Album** — Press **3** to see photos from Live and Demo. Open a picture and use the arrow keys to browse. Choose **Show in Finder** to locate the JPEG or confirm **Move to Trash** to remove it.

![First-person camera in selfie mode with the Peace pose](release/Selfie.png)

[2D inventory](release/Inventory.png) · [Whip in first person](release/Whip.png) · [Character reactions](release/Reaction.png) · [2D selfie](release/Pixel-selfie.png) · [Photo album](release/Photo-album.png)

The Mac app stores pictures in `~/.agent-hq/Photos/`. The camera uses the game scene only. It excludes the interface, chat and terminal panels and never turns on the webcam. Check the in-game desk screens for names, project labels and activity before sharing a photo.

## See who’s working

Click **Live** to scan immediately, even if the tab is already selected. While Live is visible, Sweatshop checks local Claude Code, Codex and Gemini CLI records about every three seconds. An existing session can appear without restarting it or installing hooks. The scanner reads recent activity from local files and leaves provider settings alone. Sessions that only exist in a browser, the cloud or Antigravity’s own storage need a compatible local source.

The first scan selects the busiest open room. Each room tab shows working agents / total workers. Click a worker to see their latest reported tool and event history. Use **V** to open the monitor. A quiet worker may still be computing, so after two minutes without a fresh work report the office stops counting them as active.

When more than five rooms match the project filter, click the **×** on a tab to close it. Closed rooms still count toward the threshold, so you can keep closing tabs until one remains. Activity, rankings and **All rooms** announcements continue in the background. Choose **Summon** to reopen one tab or **Summon all** to restore every tab in this mode. Visiting a worker in a closed room also reopens its tab.

Open **Leaderboard** for all rooms. It ranks currently working agents by distinct tool calls observed in the last ten minutes. The highest positive count wins the gold crown. Tied leaders share it. Waiting, finished and unreported workers earn no crown. This measures tool activity only. A long calculation may achieve more than many short calls, and providers can report different amounts of detail.

## Watch a worker’s monitor

[Worker activity](release/Worker-activity.png) · [Code edits](release/Worker-edit.png) · [Tool screenshot](release/Worker-image.png)

Click a worker’s screen or select them and press **V**. **Live view** opens beside the tool feed. In Live mode the office checks local records about once a second while the monitor is visible.

Choose **Agents** in the top bar of the monitor to switch between individual workers in the open tabs. **Working now** appears first. If this run has ended, **Watch active worker** jumps to a working desk, preferring the same room. Background subagents can share one terminal or run without any window. Each agent’s reports work without screen sharing.

- **Agent activity** shows the most recent available command or file, public progress, a timeline, and reported test counts, exit codes and timings. A newer report with a hidden preview is labeled separately.
- **Live view** keeps the latest tool image visible as new commands arrive in the feed. A code edit shows a requested change that can still fail. After an edit, a new command returns the display to activity. **Last preview** reopens the previous visual.
- **Terminal** gives filtered commands and file targets more room. Scroll up to pause automatic scrolling, then click **Jump to latest** to catch up.

**Events** shows the worker’s recent activity, including tool and approval reports. On a compatible Codex connection, **Updates → Show public Codex updates** displays recent public commentary on request.

The monitor is read-only. Reports come from local records and can contain sensitive text or images. Review them before sharing your screen.

### See temporary snapshots

In Live mode, press **V** on a worker and choose **Snapshots**. The newest image returned by that worker’s tools appears automatically. Use the preview arrows to pin an older picture, click the picture to see it at actual size and choose **Follow latest** to resume. Switch workers with **Agents** to browse another worker’s snapshots.

If the worker has no recent images, the tab shows available code edits or **Report snapshot** cards drawn from filtered tool reports. These work for background agents without a desktop window. Sweatshop never captures your Mac screen automatically.

**Clears at** shows when the temporary copy expires, ten minutes after the original report. The app keeps up to 16 tool images and 16 edits per worker in memory. Older previews can drop out sooner under the shared memory limit. Snapshots stay out of the photo album. The original coding client records are untouched.

### Watch your own window

For a single picture, choose **Snapshots → Snap my window** and select a window. Sharing stops after one frame. If you’re already watching a window in **Live view**, click **Take snapshot** to freeze one frame and stop the video. Click **Delete now** to clear the picture. It also clears when you leave the tab, switch workers, close or hide the monitor, replace the picture or reach ten minutes.

For optional local video, choose **Live view → Watch my window**. On macOS 15 or newer, Sweatshop can ask Apple to share a single window for this session when the app lacks saved access. Select the window in the macOS picker and confirm sharing. If Sweatshop already has access, filter its list by window title or click **Refresh** after restoring a minimized window. Supported browsers can also offer a single tab. The video stays local, with no audio or recording. Click **Stop watching** to end the stream. Switching workers, leaving **Live view** or hiding the office also stops it. Demo uses simulated activity and has no window picker.

## Announce to the crew

Click **Public chat** or press **G**. Choose **All rooms** to reach the entire office, including rooms hidden by the project filter, or **This room** for one root session across all its floors. Type a message and press **Enter**. Try “We need an office mascot. Which animal gets your vote?”

Up to three characters take turns replying. Speakers rotate, starting with workers on the visible floor. A speech bubble follows each speaker in 2D and 3D. Click a speaker’s name in the chat to revisit their desk and replay their reply. Posting a new announcement stops any remaining replies to the previous one.

![A public announcement with replies from sample workers](release/Public-chat.png)

## Talk to one worker

Select a worker and press **T** or choose **Local chat** on their monitor. Try “What would you name a robot cat?” and follow up with “Why that name?” Each worker has a separate conversation. **Enter** posts locally. **Shift+Enter** adds a line.

The Apple Silicon package includes the Qwen 2.5 1.5B Instruct model. A sparkle marks a reply generated on this Mac. Characters can make things up. Check the monitor and leaderboard for work evidence. Common status and rank questions use reported data. Scripted responses cover the browser, missing models and generation failures.

Chat never sends instructions to Claude, Codex or Gemini. It cannot change a task or speed up a model. Live and Demo have separate conversations. The trash button clears the selected conversation, or the whole public feed for the current mode. Reloading the window or quitting clears them all.

[Private chat](release/Private-chat.png) · [Monitor preview](release/Monitor.png) · Screenshots use isolated test recordings.

## Optional connections

1. Choose **Live → Connect**. For a quick Codex check, choose **Connect observer** and review the scope. Keep your usual CLI or IDE open. A compatible existing Codex server can report loaded threads and recent recorded activity.
2. For lifecycle and tool reporting, select the provider, choose **Review hooks**, inspect the changes and approve only the commands you trust. Review trust in the coding client as well. **Test relay** checks the local transport. Start a fresh coding session to check the full connection.
3. If Gemini CLI leaves out separate subagent records, review the optional local telemetry connection. Ordinary Gemini hooks identify the session and tools. Claude Code and Codex use native agent IDs when supplied.
4. Choose the room tab and click a worker or approach the desk and press **E**. Click the pencil to edit the worker or swap desks. **V** opens a monitor with event history. An eligible Codex monitor can show recent public commentary on request.

The desktop window can stay hidden in the menu bar while you work. Use **Quit Sweatshop** when you want the local service to stop. Sweatshop never launches a team for you. Use the original provider to start and authorize work. [Provider setup and data handling](INSTALLATION.md) explains coverage in other IDEs.

## Controls

| Key or action | Effect |
| --- | --- |
| WASD or arrow keys | Walk in 2D or first person. Pan the 3D overview. |
| Shift | Sprint |
| Click the 2D floor | Walk through the aisles |
| Drag in first person | Look around |
| Left or right drag in 3D overview | Pan or rotate the camera |
| Scroll | Zoom |
| E | Inspect a worker |
| V or click a worker’s screen | Open the worker monitor. Press V again to close it. |
| H | Sit at your desk or stand up |
| U or click your monitor while seated | Open Browser & games |
| Alt+R (Option+R on Mac) | Focus the room tabs. Use ←/→ or Home/End to move, Enter to visit, Delete to close, Tab for other controls and Esc to leave. |
| O | Walk to My office or return to the floor |
| I | Summon the selected or nearby worker |
| C | Cuff or uncuff a worker, or Ellis if Manager is open with no worker selected |
| M | Open or close Manager |
| B | Open Agent talk |
| G | Make a public announcement |
| T | Talk to one worker |
| Enter / Shift+Enter in chat | Post locally / insert a new line |
| F | Enter first person or return to the previous view |
| Tab / Esc | Toggle the crew / dismiss an interaction |
| K | Draft `good job` in local chat |
| X | Draft `lock the fuck in` in local chat |
| 1 / 2 / 3 | Equip whip / use camera / open album |
| Q | Equip and swing the whip. When Manager is open, target Ellis. |
| R / P with camera | Switch lens / change selfie pose |
| Space | Swing the equipped whip or press the shutter |
| Shift+Q | Draft a local pep talk |
| ? | Open keyboard help |

Select a worker first or stand by their desk if the crew panel is hidden. The open monitor keeps its own target. Press **K**, **X** or **Shift+Q** outside a text field to fill the local chat box. Edit the draft before pressing **Enter**.

The **Meeting** room shows parents, blockers and current evidence. **Manager → Reports** groups sessions by project and summarizes historical outcomes, observed durations and tools. **Servers** shows connections, memory, uptime and the latest report per provider. **Lounge** lists completed and stopped workers. Select one to revisit its desk.

## Development

Use Node 24, npm and Google Chrome for browser verification. The standalone build includes its own runtime. From the project folder on this Mac, `export PATH="$PWD/.local/node/bin:$PATH"` selects the project-local Node distribution if needed.

```sh
npm ci
node node_modules/electron/install.js
npm run setup:offline  # Optional on Apple Silicon. Downloads about 1.14 GB for local AI.
npm run desktop
```

`npm start` prints a private browser link. `npm run check` builds the web client and runs the Node tests. `npm run qa` exercises the browser. `npm run qa:workview`, `npm run qa:share` and `npm run qa:browser` cover worker previews, window sharing and the desk browser. `npm run package` builds the desktop bundle and ZIP. See [TESTING.md](TESTING.md) for the full suite and live acceptance procedure.

Read the [architecture guide](ARCHITECTURE.md) for details of the event pipeline, data model, app boundaries and desktop packaging. The [build log](PROGRESS.md) links the engineering and verification work.

Sweatshop uses original office art and characters. The room design draws inspiration from [xQc’s AI management video](https://www.youtube.com/watch?v=tfPjY-g26sI). Local fonts and icons are packaged with their third-party notices. No reference video or game assets are included.
