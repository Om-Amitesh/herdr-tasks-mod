# Reading a session

The GPUI panel and terminal split ask a short-lived Node reader for one JSON view. The clients own presentation and keyboard focus. The reader never starts a server or writes a task database.

1. Prefer a pinned ID or Herdr-provided harness ID. For local hc addresses resolve the current foreground process, directory, title and status with `hc get`. Standalone Codex can be resolved by one thread writer lock held by the foreground process. Daemon-backed sessions may share a process, so the fallback requires both a matching title and directory. Never trust the directory alone. A visible title is a heuristic. An ambiguous match requires manual selection.
2. Use local read-only SQLite queries. For Codex, locate an unarchived thread in `state_5.sqlite` and read at most the last MiB of its session JSONL. Only a successful tool response with the matching call ID accepts a plan. If the start of a large turn is outside the window, consult the latest turn ID in the harness index and accept only matching stamped calls and responses. An older plan outside the window is unavailable. For OpenCode see [adapter details](../adapters/opencode/README.md).
3. Replace prior steps on each accepted update. Preserve each reported status when a turn ends. Keep turn activity separate from plan rows. The reader exposes display text, state, IDs, scoped skill names, fixed activity labels, the local time of the latest action and a numeric response token count. Never copy skill instructions or tool arguments to the UI.
4. Use Herdr events and sample visible working sessions after a 750–800 ms delay following each read. When Herdr has no status, a working Codex turn also triggers sampling. A covered desktop window retains the current snapshot and pauses polling. Idle sessions can be refreshed manually. Closing the pane stops the reader. Harness files and host settings follow their own retention policies.

Both adapters depend on version-specific local formats. Remote machines, custom storage schemes and conversation inference are out of scope. Update the adapter tests before accepting new schemas.

## Codex activity

Codex CLI 0.180.0 writes session events while the turn runs. The [App Server](https://developers.openai.com/codex/app-server/) exposes subscriptions to connected clients. Reading a thread does not subscribe to its events. The adapter leaves existing sessions alone and reads the same bounded local records as the checklist reader.

A recognized turn produces a ready snapshot with an optional `turn` summary even when `plans` is empty. A new turn clears previous activity. Tool calls and structured item results are correlated by ID in memory. A generic tool return cannot overwrite an explicit failure. Only known categories and states reach the feed. The token label reads `token_count.info.last_token_usage.total_tokens` without summing snapshots. For a truncated turn with an indexed ID, unstamped events are omitted, so the feed may be partial. Missing turn boundaries without a usable index produce a waiting state.

This is a snapshot of reported activity. Events outside the read window or absent from the rollout cannot be reconstructed. The desktop graph renders the recent actions in chronological order when Codex reports no checklist. It keeps them separate from checklist rows, filters and completion counts. The mod never derives a checklist from prompts, messages or tool calls.
