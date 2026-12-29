# Reading a session

The GPUI panel and terminal split ask a short-lived Node reader for one JSON view. The clients own presentation and keyboard focus. The reader never starts a server or writes a task database.

1. Prefer a pinned ID or Herdr-provided harness ID. For local hc addresses resolve the current foreground process, directory, title and status with `hc get`. Standalone Codex can be resolved by one thread writer lock held by the foreground process. Daemon-backed sessions may share a process, so the fallback requires both a matching title and directory. Never trust the directory alone. A visible title is a heuristic. An ambiguous match requires manual selection.
2. Use local read-only SQLite queries. For Codex, locate an unarchived thread in `state_5.sqlite` and read at most the last MiB of its session JSONL. Only a successful tool response with the matching call ID accepts a plan. If the start of a large turn is outside the window, consult the latest turn ID in the harness index and accept only matching stamped calls and responses. An older plan outside the window is unavailable. For OpenCode see [adapter details](../adapters/opencode/README.md).
3. Replace prior steps on each accepted update. Preserve each reported status when a turn ends. Expose only display text, state, IDs, and scoped skill names. Never copy skill instructions or tool arguments to the UI.
4. Use Herdr events and sample visible working sessions after a 750–800 ms delay following each read. Idle sessions can be refreshed manually. Closing the pane stops the reader. Harness files and host settings follow their own retention policies.

Both adapters depend on version-specific local formats. Remote machines, custom storage schemes and conversation inference are out of scope. Update the adapter tests before accepting new schemas.
