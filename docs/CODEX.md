# Codex in Agent HQ

Agent HQ has two independent ways to receive local Codex activity. A command hook can report tool events from the actual client. The optional App Server observer can read thread metadata from an existing local server. Neither route grants access to a separate IDE's private runtime.

## Choosing a connection

| Available signal | What the office can show | What the connection can do |
| --- | --- | --- |
| Trusted local hooks | Session and child lifecycle, supported tool categories, permission requests and reported endings | Return a queued user message at an eligible hook in the same session |
| Loaded thread with runtime evidence | Live state, hierarchy, and current turn when reported | Request steering or an interrupt for a verified active turn after confirmation |
| Recently recorded thread from another client | Reported creation, parent link, timestamped turn starts and endings | No direct steering. A supported queue may accept a follow-up. |
| No supported signal | No worker for that session | Open the original client to check which integrations it supports |

The same thread may have multiple sources. A more specific hook report can give a worker an activity such as editing when general thread metadata says only that it is active.

## Hooks

Check the configuration preview in Agent HQ before installing. Local Codex looks for `hooks.json` under `CODEX_HOME` or the default `~/.codex`. Review the hook commands and trust them in Codex if prompted. Start a new session after installing and use the connection test. The test checks the relay route. A real task is necessary to check that the client itself invokes the hooks. Cloud-orchestrated sessions and managed workspaces can have different hook rules. See [OpenAI's hook guide](https://learn.chatgpt.com/docs/hooks).

An IDE such as Antigravity is visible only if its Codex integration invokes these local hooks, shares the connected server, or exposes recent records through that server. An empty room is expected when none of these conditions holds.

## App Server

The observer launches exactly `codex app-server proxy` as a subprocess without a shell. The proxy connects to the current Codex control socket. It carries a WebSocket handshake and frames over standard input and output. Agent HQ uses the `ws` client with a custom local stream for this transport. It never starts a daemon, opens a TCP listener for Codex, resumes a thread, requests an approval, or reads private Codex database files.

The server connection uses the methods in the [official App Server reference](https://learn.chatgpt.com/docs/app-server) and the [OpenAI protocol repository](https://github.com/openai/codex/tree/rust-v0.179.0/codex-rs/app-server). The tested CLI was 0.179.0. This optional transport depends on CLI version and platform. Check support locally with the following commands.

```sh
codex --version
codex app-server proxy --help
codex app-server generate-json-schema --out .local/schema
```

The observer connects, calls `initialize`, sends `initialized`, and pages through `thread/loaded/list`. It also queries `thread/list` for metadata updated in the previous two minutes, checking at most five pages of 100 records each. It uses `thread/read` with `includeTurns: false` when needed. Spawned agents are grouped by `parentThreadId` or the parent in `source.subAgent.thread_spawn`. Their individual `sessionId` values can differ even within one team. Ancestor lookups are bounded. Internal review and compaction records are excluded.

The observer checks for changes about every 3.5 seconds, with a faster refresh for relevant notifications. It asks `thread/turns/list` for the latest turn with `itemsView: "notLoaded"`. It ignores embedded thread previews, titles, error bodies and message contents. The stored project fields contain a folder name and a digest of the path. Commands and prompts are excluded from the event stream. A short task can be missed if the client provides neither a hook nor a visible record, multiple turns complete between polls, or the server is unavailable through the recent-record window.

**Unknown is deliberate.** An external client can write a record that looks interrupted while still running. Agent HQ requires a reported completion timestamp before accepting a recorded terminal turn. It never infers live tool activity from the age of a record. A lost connection disables controls and marks previously loaded, unfinished workers disconnected. Retries back off to 30 seconds.

## Prompt and interrupt safeguards

Direct controls need a loaded thread, active runtime state, and an in-progress turn ID. Immediately before sending, the observer rereads the loaded set, thread and turn. It checks the same turn ID and connection, then calls `turn/steer` with `expectedTurnId` or `turn/interrupt` with `turnId`. Requests are never automatically replayed. If a call times out, inspect the source session before retrying. The source client keeps its own permissions and may decline a request. An accepted steer indicates receipt by Codex and cannot guarantee a faster response.

When an eligible worker on the verified 0.179.0 server has a known turn and no active steer path, the UI can offer a Codex queue submission. This uses the experimental `thread/queue/add` schema generated by `codex app-server generate-json-schema --experimental`. HQ checks the project, parent and turn, sends the confirmed text once and requires a matching submission ID. The server may retain queued input until the thread is reopened. HQ never forces a resume. The local protocol check uses a separate disposable profile and a provider pointed at an unused loopback port.

When you choose **Show public Codex updates** on a connected worker's monitor, HQ requests the latest 24 items of the current turn with output and image deferral. It accepts up to three visible `agentMessage` entries explicitly tagged `commentary`. The view refreshes every eight seconds while open. Unknown phases, user messages, tool results, moderated entries and reasoning are excluded. The adapter omits fenced code and masks several common credential patterns. Public commentary can still contain private project details. The text stays out of snapshots, activity history and SQLite. Closing the monitor clears its view.

Session prompts are explicit instructions to the original agent. Its own provider may retain them under that client's settings. Agent HQ does not store their text in its activity database.

## Verify on your machine

1. Open Agent HQ in live mode and enable the Codex connection you want to check. Keep the original IDE open.
2. In a fresh Codex session, ask it to launch two read-only workers to inspect two separate project documents and report when finished. Allow any necessary actions in that client.
3. Check for one project room, distinct child desks, and the expected parent. Inspect the workers while active, then check recorded completion or the actual reported ending.
4. Open a separate root session in the same folder. It should receive a separate room. Restart Agent HQ and check the history.
5. For a direct-control test, use a disposable active task on the same server and confirm a short instruction in the worker panel. Check the source client. A read-only session should never offer direct steering.

For repeatable, isolated tests that do not affect real agents, run `node --test test/codex.test.mjs` after installing the project dependencies. The suite scripts protocol replies in memory. The [integration report](reports/02.md) lists observations made against a real server.
