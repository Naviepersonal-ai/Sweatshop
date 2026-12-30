# Sweatshop architecture

An **office** represents one root session. The office follows the session across camera changes and keeps its own desk assignments. Two Codex sessions in one repository get two tabs, as do a Claude Code session and a Gemini CLI session. A child belongs to its root's tab even if the child uses a different working directory. The project selector filters these tabs.

`web/tabs.js` partitions rooms into open and closed tabs for each mode. The **×** and **Delete** controls require more than five matching rooms including closed tabs, and at least two visible tabs. **Summon** and direct worker links reopen rooms. Discovery continues and the full snapshot still drives rankings, announcements and the Lounge.

This document describes the component boundaries and integration rules. [The shared contract](docs/contract.md) defines the data shapes. [Verification results](TESTING.md) distinguish tested connections from provider-dependent behavior.

## Live discovery and ranking

While Live is visible, an authenticated client triggers a scan at startup, on selection and roughly every three seconds. With a monitor visible the interval drops to about one second. Overlapping requests share the same scan. Each adapter reduces local records to approved event fields. Activity keeps its observed timestamps. A later scan can recover from an unavailable provider independently. The monitor reads the selected worker’s feed separately from the office snapshot.

The local_events table records which event IDs came from disk and which were also reported directly. The leaderboard uses the higher of the two counts of distinct tool starts for each worker in the last ten minutes. This conservative rule prevents overlapping sources from adding the same work twice, although complementary partial sources can undercount. The score uses all retained events in the window, independently of the 24 entries on the Events tab. A crown requires a positive score and a working state reported less than two minutes ago. Tied leaders share the award.

## System boundary

```mermaid
flowchart TB
    IDE["Editor or terminal"] --> CLIs["Codex, Claude Code, Gemini CLI"]
    CLIs -->|local recordings| Files["Read-only session scanners"]
    Files -->|sanitized evidence| Hub
    CLIs -->|supported hooks| Relay["Local relay"]
    IDE --> Codex["Existing Codex App Server"]
    Codex -->|observations| Adapter["Codex adapter"]
    IDE --> Telemetry["Optional Gemini OTLP HTTP collector"]
    Telemetry -->|agent start and finish| Hub
    Relay -->|metadata| Hub["Node event hub"]
    Adapter --> Hub
    Hub <--> DB[("Local SQLite")]
    Hub --> API["Loopback HTTP and SSE"]
    API --> Live["Live snapshot"]
    Live --> View["Office and inspector"]
    Demo["Isolated demo data"] --> View
    Files -->|filtered details| Feed["Temporary monitor feed"]
    Relay -->|filtered details| Feed
    Feed --> API
    View -->|request selected feed| API
    View <--> Chat["Local character conversations"]
    Chat <-->|Desktop IPC| Model["On-device model"]
    Dev["Authenticated development client"] -->|confirmed action| API
    API -->|confirmed hook context| Relay
    API -->|supported controls| Adapter
    Adapter -->|confirmed request| Codex
```

The local service owns connection state, validation, storage and provider calls. The renderer consumes a snapshot, renders the walkable 2D office or Three.js view and requests specific actions. It needs no shell or file API. Switching to demo changes the renderer's data source. Demo actions stay inside that renderer.

An installed CLI, a registered hook, an observed event and a writable thread are four separate facts. A second App Server cannot stand in for the server that owns a running thread. Use the existing connection when available. A provider that reports only a session can show a session employee. Tool calls alone cannot establish child identities.

## Ownership and interfaces

```mermaid
flowchart TB
    Lead["Integration lead"] --> A["01 Architecture and contracts"]
    A --> C["02 Codex adapter"]
    A --> H["03 Event hub"]
    A --> S["08 Persistence and analytics"]
    C --> H
    H <--> S
    Lead --> App["Local service and 2D client"]
    H --> App
    App --> UI["07 Interface and inspector"]
    App --> Scene["04 Office geometry"]
    Scene --> People["05 Characters and animation"]
    Scene --> Walk["06 Cameras and interaction"]
    App --> Shell["09 Desktop shell"]
    UI --> QA["10 Integration tests"]
    People --> QA
    Walk --> QA
    Shell --> QA
```

Arrows indicate dependencies between work areas. The [role reports](docs/reports/) record individual assignments and checks.

| Area | Responsibility | Keep out |
| --- | --- | --- |
| `server/` | Provider adapters, relay, connection setup, state transitions, SQLite, HTTP and SSE | Browser rendering and arbitrary commands from the renderer |
| `web/` | View state, demo, controls, office, inspection and animation | Provider configuration files and database access |
| `desktop/` | Electron lifecycle, native window, menu and tray | Tool execution from page scripts |
| `scripts/` | Bundle the client and package the desktop app | Provider credentials and user-specific paths in builds |
| `test/` | Fixtures, isolated state, integration and regression checks | Editing the user's provider settings |
| `docs/` | Data contract and role reports | Secrets, raw event captures and transcripts |

Node 24 provides the service runtime, SQLite driver and test runner. The web build bundles Three.js with esbuild. Electron packages the client and service together. The project manifest and lockfile are the version authority. Keep transient caches and local validation artifacts outside the shipped tree.

## From evidence to a desk

```mermaid
flowchart TD
    Source["Provider notification or hook"] --> Project["Select supported metadata"]
    Project --> Valid{"Valid identity, state and event?"}
    Valid -->|no| Drop["Discard unsafe or unsupported input"]
    Valid -->|yes| Seen{"Duplicate?"}
    Seen -->|yes| Skip["Leave counters and current state alone"]
    Seen -->|no| Resolve["Resolve root, employee and desk"]
    Resolve --> Persist["Record evidence and update current state if fresh"]
    Persist --> Commit["Commit SQLite transaction"]
    Commit --> Publish["Signal a change over SSE"]
    Publish --> Paint["Fetch snapshot and update seats and inspector"]
```

1. Translate provider-specific events near their source. Keep IDs, timestamps, event kind, supported state and safe labels. Never copy a full hook body into a database row, application log or view.
2. Scope employee identity to `provider:session:id`. IDs exclude colons so the key remains unambiguous. The root uses its own session ID as `id`. Resolve a parent relative to the same provider and root. Avoid joins on display name, folder name or seat number.
3. Reuse the persisted desk for an existing employee. Within one room, `floor = Math.floor(seat / 20)` and `desk = seat % 20`. Both indices start at zero. The UI can label them from one. The 21st occupant takes desk 1 of floor 2. Changing a search filter must leave assignments intact.
4. Signal changes after the write. A reconnect can replace the old model in one operation. A transient connection failure cannot establish that a task succeeded.

The event hub in `server/events.mjs` separates provider normalization (`normalizeHook`) from validation of common events (`sanitizeEvent`). Use `EventHub.ingest` for live data, `subscribe` for client streams, `sweep` for stale sessions and `close` at shutdown. Stable event identifiers let the service recognize retries. A fresh timestamp without an upstream identifier can make two otherwise identical events indistinguishable from separate calls.

## Agent lifecycle

```mermaid
stateDiagram-v2
    [*] --> unknown
    unknown --> starting : start observed
    unknown --> active : activity observed
    starting --> active : activity observed
    state active {
        working --> editing
        working --> running
        working --> testing
        editing --> working
        running --> working
        testing --> working
        working --> approval
        working --> waiting
        approval --> working
        waiting --> working
    }
    active --> completed : completion reported
    active --> stopped : stop reported
    active --> failed : failure reported
    active --> disconnected : stale
    disconnected --> active : new report
    completed --> active : next task
    stopped --> active : resumed task
    failed --> active : retry
```

The diagram shows common transitions. A reported edit, command or test can move a working agent into a more specific state. A follow-up report can return it to working. A late observer may first see any supported state, including a terminal event. `active` groups related states for this diagram and never appears on the wire. A tool finishing does not prove task completion. A pause does not prove an approval request. Missing information stays unknown.

Animation consumes observed state. Walking to a seat, turning to face a monitor and idle poses are presentation choices. They never produce events, increase counters or imply progress percentages.

## Worker monitor

`server/monitor.mjs` matches starts and returns by worker and call reference. Its in-memory feed keeps up to 64 rows per worker for ten minutes across at most 200 workers. The relay can supply filtered tool previews. Local scanners can enrich matching rows with additional details. These details stay separate from the serialized event, SQLite, application logs and office snapshots.

- `server/preview.mjs` extracts filtered commands, file targets and up to 60 lines of a supported source edit from tool inputs. An edit describes a request. It can be partial or fail. The extractor never opens the named file or evaluates a command.
- `server/tool-images.mjs` checks inline PNG, JPEG and WebP images from matching tool results. It keeps the last valid image from each supported result, limits each image to 2 MiB and checks dimensions. It never follows a link or opens a file. Images can contain sensitive details.
- `server/result-stats.mjs` reduces recognized shell results to reported exit codes, durations and test counts. It omits ambiguous test summaries and raw output.
- `server/frames.mjs` stages images and edits in a separate 16 MiB pool until the event and call match. The office pool holds up to 16 tool images and 16 edits per worker, capped at 256 entries and 32 MiB overall. An image keeps its own tool and phase labels so it remains available when a burst of commands evicts its row. Edits require a matching row. Timers release staged and accepted payloads ten minutes after the original report, and reads enforce the same deadline. A bounded set of worker keys and hashed call references suppresses replayed images. Expiry never modifies the provider’s original records.

`web/main.js` passes the open rooms’ workers into the monitor. It rechecks the selected worker key against the current list before changing desks. Switching workers closes video and discards the old monitor session. The **Agents** menu needs no desktop capture permission.

`web/monitor.js` requests rows and preview metadata for the open worker. `web/workview.js` requests a single preview by worker key and frame ID and discards stale responses when the selection changes. **Live view** keeps the latest tool image visible alongside newer commands. After a code edit, a later command returns the display to activity. **Follow latest** resumes automatic selection after a pinned preview. `web/activity-screen.js` draws the timeline, numeric results and recent public progress or files. Only paired reports get a time span. The optional **Updates** request filters Codex commentary by worker, turn, item type, phase and display permissions. No reasoning fields are presented or stored.

### Temporary snapshots

**Snapshots** follows the selected worker’s tool images independently of the command feed. When no images are available, it shows up to 16 recent edits or report cards. `web/report-still.js` draws each **Report snapshot** on demand using worker labels, the filtered tool preview, timestamps, phase and approved numeric results. A renderer timer removes expired previews even while a worker is idle or the feed is offline. Pinning a preview never extends its deadline.

**Snap my window** starts a user-selected stream for a single frame. **Take snapshot** uses an existing stream. Both stop sharing after capture. `web/window-still.js` checks for one playing window or tab track and draws it to a canvas at up to 1920 × 1080. The renderer retains one such picture for up to ten minutes from capture. It clears the canvas on **Delete now**, replacement, tab or worker change, monitor close or document hide. The picture stays out of the service, photo bridge, album and model.

### Window video

`web/share.js` attaches one video track from a user-selected window or browser tab to a muted local video element. It rejects whole screens, extra tracks and audio. Leaving **Live view**, hiding the office or switching workers releases the stream, including a late picker result. When an overlapping window covers the desktop app, the renderer checks native visibility, disables the video track and allows 30 seconds to return. A hidden browser tab stops sharing immediately. No video goes to the service, model or photo bridge. Demo omits the picker.

On macOS, `desktop/preload.cjs` signals a trusted click in the focused office. `desktop/share.cjs` verifies the visible office, main frame, origin and video request before opening an isolated modal sheet. The sheet stays open if the system permission prompt takes focus. Its sandboxed preload receives titles only and renders them as text. A trusted click in the focused sheet returns the original index and list revision. Refresh invalidates previous results. The main process holds the source IDs and grants one window for one display-media request. The office only receives video and a short status code. Neither renderer can supply its own capture ID.

On macOS 15 and later, the packaged app uses Apple’s per-session picker when the saved screen grant is unavailable or the approved list has no windows. Electron 45 can report an entire display as a window. Before enabling its system picker, `native/WindowPicker.m` sets and verifies the single-window restriction in ScreenCaptureKit, excludes Sweatshop and prevents changing the selection. The addon handles no frames. Electron streams the selected window directly into the worker monitor. A missing or invalid native configuration disables the system route. A restricted permission state prevents sharing. The office keeps updating from the worker feed throughout selection.

## Local data model

The following diagram describes logical relationships in the snapshot and event history. A project is a grouping key, and a parent link may refer to an employee whose events have yet to arrive. The storage implementation determines physical tables and indexes.

```mermaid
erDiagram
    direction LR
    PROJECT o|--o{ ROOM : groups
    ROOM ||--o{ EMPLOYEE : seats
    EMPLOYEE o|--o{ EMPLOYEE : delegates
    EMPLOYEE ||--o{ EVENT : reports
    PROJECT {
        string projectKey PK
        string project
    }
    ROOM {
        string id PK
        string provider
        string session
        string projectKey FK
        int lastAt
    }
    EMPLOYEE {
        string key PK
        string room FK
        string id
        string parent
        int seat
        string name
        string department
        string color
        int look
        string state
        int startedAt
        int lastAt
        int completed
    }
    EVENT {
        string employeeKey FK
        string eventId
        string turnKey
        int at
        string kind
        string state
        string tool
    }
```

Timestamps are Unix milliseconds. Recent history is newest first. Persist user customization against the employee key. A seat swap must keep both employees unique within the room. Apply retention to stored history and describe any resulting limits when presenting historical totals. Elapsed time between observations may include waits. It cannot establish CPU time or token usage.

## Frontend and backend communication

```mermaid
sequenceDiagram
    actor Operator
    participant View as Office
    participant Local as Loopback service
    participant Live as Connected provider
    participant Model as Local character model
    View->>Local: GET /api/events with authorization
    Local-->>View: Initial change event
    View->>Local: GET /api/snapshot
    Local-->>View: Current snapshot
    Live-->>Local: Supported event
    Local-->>View: Change event after commit
    View->>Local: GET /api/snapshot
    Local-->>View: Updated snapshot
    Operator->>View: Open a worker’s monitor
    View->>Local: POST /api/monitor with worker key
    Local-->>View: Filtered tool reports and preview metadata
    opt Selected edit or image
        View->>Local: POST /api/monitor with worker key and frame ID
        Local-->>View: Matching preview or null
    end
    Operator->>View: Type in local chat
    opt On-device generation
        View->>Model: Send scoped character context via native bridge
        Model-->>View: Return plain text or unavailable
    end
    View->>View: Resolve reply and anchor bubble to the desk
    View-->>Operator: Display character reply
    opt Stream reconnect
        View->>Local: Reopen stream and refresh snapshot
        Local-->>View: Replace stale snapshot
    end
```

An authenticated fetch reads server-sent events (SSE) on `GET /api/events`. A change signals the client to read `GET /api/snapshot`. A heartbeat maintains the connection without reporting employee activity. Writes use separate, narrow HTTP actions. Check the request origin and authorization at the service boundary. Keep provider trust and permission decisions in the provider. The hook installer must show the proposed changes, preserve unrelated entries, back up an existing file and remove only its own hooks.

## Character conversations

The renderer keeps bounded histories for individual desks and a separate public log for each mode. One announcement selects up to three speakers from the intended audience, preferring the visible floor. A newer announcement cancels outstanding reactions. Clearing a chat or leaving a mode invalidates pending results. Bubbles use full worker keys and follow projected head positions in both renderers.

The isolated desktop preload exposes character status, reply, cancellation, local voice playback, bounded photo and game preference APIs and the existing menu. The main process checks the sender and frame. The Apple Silicon package launches one local llama.cpp completion at a time using a fixed executable, fixed offline parameters and a pipe. It releases the process after the reply. The helper receives bounded character fields and scoped conversation context. No provider prompt, raw command, live control capability or private transcript enters a public request. The web service has no chat endpoint.

The Qwen model is verified before signing the package. A source build without Qwen can use the system’s on-device Foundation Models helper. Scripted dialogue covers unavailable models and specific activity questions. Chat never changes reported events or ranking.

## Local endpoints and message lifetime

The server binds an ephemeral IPv4 loopback port. An application token travels to the renderer in the initial URL fragment and is removed from the location bar. The browser stores it in session storage and authenticates subsequent requests with a bearer header. The relay has a separate token and can only call the bridge. Both tokens rotate when the service restarts. The optional Gemini collector uses its own loopback port and private path, persisted for CLI compatibility.

| Interface | Purpose |
| --- | --- |
| GET /api/events, /api/snapshot | Change notifications and the current metadata model |
| GET /api/speech | Recorded teammate sends and public activity excerpts, ordered by timestamp |
| GET /api/setup, /api/analytics | Provider detection and local summaries |
| POST /api/preview, /api/apply | Prepare a two-minute single-use review, recheck file contents, back up and apply |
| POST /api/probe, /api/observe | Check the relay or enable and disconnect the existing Codex observer |
| POST /api/customize, /api/theme, /api/retention | Persist preferences and apply confirmed history changes |
| POST /api/discover | Read recent local session reports |
| POST /api/monitor | Read one worker’s rows and preview metadata with `{key}` or one matching preview with `{key, frame}` |
| POST /api/action | Development integrations only. Confirmed single-target send, interrupt or pending-hook cancellation |
| POST /api/updates | Fetch selected Codex commentary while its monitor is open |
| POST /bridge | Ingest one normalized hook or respond to a probe |

The office never calls the action endpoint. Separate development clients must confirm an action before the service revalidates the delivery path. The Codex adapter binds direct and queue actions to the turn revision reviewed by the user. The hook outbox holds one message per worker in memory for up to 180 seconds. A matching eligible event consumes the message once. The provider's hook response includes additional context, never a permission decision. A relay acknowledgment does not establish that the agent acted on the message. An explicit Codex queue submission is retained by Codex under its own policies.

SQLite schema version 2 adds an optional digest of a Codex turn ID. If a hook and server report the same outcome for that turn, replay prefers the hook timestamp for counting and duration. Raw records from either transport are excluded from the database. The event hub retains 4,096 scoped IDs in memory, and SQLite enforces uniqueness across restarts. A subscriber receives the latest 24 events per worker with each snapshot.

## Desktop deployment

```mermaid
flowchart TB
    Source["Web sources and Three.js"] --> Build["npm run build"]
    Build --> Assets["Bundled local assets"]
    Assets --> Pack["npm run package"]
    Main["Electron main process"] --> Pack
    Server["Node service modules"] --> Pack
    Pack --> App["Platform-specific application"]
    App --> Window["Desktop window"]
    App --> Local["Loopback service"]
    Window <-->|HTTP and SSE| Local
    Local <--> Data[("Per-user data")]
    Local <-->|approved configuration| Tools["Separately installed provider tools"]
```

The standalone window and the development browser client share the service boundary. The desktop build must leave mutable data outside the application bundle. Preserve the path used by installed hook commands when upgrading, or review and reinstall those hooks. Moving or deleting an app while a configuration still points at it can interrupt observation.

`web/preferences.js` derives opaque 16-digit hexadecimal IDs locally. The `officeGame` bridge in `desktop/game.cjs` accepts only up to 512 closed room IDs per mode and up to 8,192 Live break IDs. It saves these to the profile’s `game.json` across loopback port changes. Browser builds use origin-scoped local storage. Demo break tracking stays in memory.

### Desk browser

`web/desk-browser.js` opens from the player’s desk. Its start page and the **Inbox Dash** game in `web/arcade.js` run locally. `web/desk-address.js` parses submitted searches and public HTTPS addresses. The web build opens sites in a separate tab. On desktop, `desktop/browser.cjs` uses a sandboxed Electron `WebContentsView` with its own session and no office preload or IPC access. It confines navigation to public HTTPS sites and blocks local services, downloads, pop-ups and site permissions. Remote content stays outside the office renderer.

## Speech and manager visits

`server/speech.mjs` holds recent outward-facing assistant text and supported teammate message calls. The scanner links a candidate to a raw event in a WeakMap and publishes only after scope and identity checks. The authenticated `GET /api/speech` returns `{messages: [{id, key, at, kind, to, text}]}`. Each `message` describes an attempted send. An `update` has no recipient. The feed retains 128 excerpts of at most 240 characters for up to ten minutes. It skips recognized sensitive patterns. Speech never goes into SQLite, snapshots or local model prompts.

`web/chatter.js` keeps the replay list scoped to the current floor. `web/office-chat.js` owns local conversations and `web/personality.js` keeps individual reactions and styles. The speech overlay follows projected head coordinates and pages long text without drawing on the camera canvas. `web/patrol.js` picks desk visits and rotates animation variants. Ellis has no service identity or leaderboard entry.

`web/executive.js` keeps a single guest by key inside the canvas scene drawn by `web/palace.js`. The private audience shares that character’s direct conversation in the same mode. The room can save a clean `palace` JPEG through the regular album bridge. The 2D and 3D scenes own the door, collision-aware arrival and return. The interior opens only on the arrival callback.


`web/orders.js` recognizes game instructions in player input. `web/main.js` and `web/manager.js` dispatch them before ordinary character generation. Character state is overlaid on a copy of a worker keyed by mode and full identity. A desk inspection or patrol strike uses a specific route and worker key. Replacing the order cancels the pending patrol swing. Only the matching contact callback wakes a character after a swing. Local dozing is independent of provider state.

`web/breaks.js` tracks **completed** and **stopped** workers across the active mode’s full snapshot, independently of dozing on the visible floor. A worker key and `startedAt` identify one break even when the same task reports both outcomes. Automatic swings pause when Ellis is on desk duty, paused, cuffed or fired, or when **Auto whip** is off. A worker who leaves the break or is dismissed loses any pending swing.

`web/lounge.js` starts eligible swings together and shows the newest arrival in a cutaway. Only a still-pending match at contact marks a break as handled. Patrol skips automatic wake-ups for workers on the break sheet, including workers who joined it during a patrol swing. The **1 / 1** button silently replays the animation without triggering another contact. The entire effect stays local and leaves provider state and scores unchanged.

`web/desk.js` builds the player’s floor monitor from existing workers. The [two extra desks](docs/scene.md#player-and-manager-desks) consume no worker seats. The Manager panel routes actions on Ellis through `self()` separately from orders about the selected worker. Live and Demo keep independent manager state. Firing Ellis cancels his route, swing and pending reply, preserves chat history and leaves his desk available for rehiring.

`web/voice.js` queues game dialogue for visible windows. The Mac bridge in `desktop/voice.cjs` accepts a numeric seed, bounded plain speech and a supported language. It supplies fixed arguments to the installed speech engine and sends text through standard input. The browser fallback selects local voices only. The native preference file stores only the enabled flag.

## Inventory and camera

`web/inventory.js` controls three slots, viewfinder settings, the shutter countdown and equipment sounds. The active office renderer animates the whip and reports a hit with the seat and worker key. The inventory checks that the same worker still occupies the seat. A swing produces no agent events, changes to scores or provider actions.

A player targeting Ellis uses `whip(-1)`. The inventory reserves this index for him. On confirmed `impact(-1, supervisor.key)`, `manager.hit()` records a local reaction and shows its bubble without a second voice cue. A patrol strike by Ellis takes the separate `managerImpact(seat, key)` path and requires a matching visit.

`web/props2d.js` and `web/props3d.js` implement the held items and poses. The camera renders the game scene directly, omitting controls, chat and the monitor panel. Desk textures inside the scene can have visible project details. Changing views cancels an outstanding timer and invalidates pending frame captures.

`web/photos.js` uses the sandboxed preload API in Electron or IndexedDB during browser development. The desktop photo store validates dimensions and content, re-encodes the image, creates a private JPEG under the profile and verifies the saved bytes on subsequent access. The gallery requests thumbnails in pages and loads a full-size frame on demand.

## Integration checks

- Replay one lifecycle event twice and ensure it contributes at most one completion. Deliver an older activity event and check that current state stays current.
- Use identical session IDs across providers and identical child IDs in different roots. Check isolation across rooms, history, control requests and preferences.
- Connect after the start event, then disconnect and reconnect. Verify the last known history survives restart and an unobserved child never appears.
- Exercise 20, 21 and 50 occupants. Check floor boundaries, movement and stable selection after filtering, seat changes and camera switches.
- Switch modes with a draft open. A demo target must never reach the live service. Verify that no chat text appears in HTTP requests and each worker sees only its own local conversation.
- Use temporary configuration files for setup, refusal, backup and removal. Validate separately with a real provider before claiming live coverage.
