# OpenCode 2.5.1

The adapter reads the local OpenCode database with Node 20 and the SQLite CLI
(`sqlite3` with JSON support, tested on 3.54.0). It opens
`$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db`
in read-only mode. Each call makes a fresh query. It starts no server, installs
no plugin and keeps no state between calls.

## Use

From the source checkout, run the CLI with a local Herdr terminal ID, or supply an explicit
OpenCode session ID. Replace the example IDs with yours.

```sh
node bin/tasks.mjs read --terminal t7
node bin/tasks.mjs read --source opencode --session ses_EXAMPLE
```

For a direct import, pass the exact session ID to `read({session})`. If needed,
first call `await resolveSession({title, cwd})` with a confirmed OpenCode
terminal's OSC title and absolute working directory. It returns an ID or null.
An explicit pin or current session ID is preferable. Launch arguments such as
`-s` can go stale when the user switches sessions inside the TUI.

* The database has no Herdr ID or PID mapping. A directory alone is ambiguous.
* The TUI emitted OSC 0 with `OC | Luna Sample Session` in a standalone test.
  It shortens titles over 40 UTF-16 units to 37 units plus an ellipsis.
  Generic `OpenCode`, missing titles and multiple matching titles give no match.
  The resolver compares the rendered title in the same directory across
  unarchived root sessions. Plugin views can share the prefix. A title match
  is a fallback and cannot establish identity for remote servers.
* The live API returned substring matches for `GET /api/session?search=Sample`.
  Its response includes IDs and titles. Exact matching requires filtering
  results and checking for duplicates across pages.

## Coverage

The installed 2.5.1 server's `/openapi.json` exposed no `todo.updated` event or
dedicated checklist route. A session todo GET returned 404. The experimental
`todowrite` tool is off by default. The adapter leaves settings unchanged.
A session with no reported checklist can legitimately return an empty plan list.

The TUI uses the last completed `todowrite` tool's `state.input.todos` in
message and part order before a staged revert. The adapter reads split
`session_part` rows and inline assistant content, preserving order and
cancellations. A successful empty write clears the plan. Pending and failed
tool calls leave the previous snapshot intact. There are no step IDs, edges
or plan history. The session ID identifies the one current checklist.

* All completed means finished. A terminal mix of completed and cancelled
  steps means cancelled. Unfinished work uses the latest session idle
  outcome for failure or interruption. An idle success or a blocked terminal
  leaves it waiting. Session outcomes can reflect later turns.
* Explicit skill activations appear as loaded. Calls to the skill tool appear
  as invoked using the reported name or skill ID. Neither signal links to an
  individual task. No skill body, tool output or conversation is returned.
* Reads cover 128 recent assistant messages and up to 32 session skill signals.
  A full window without a checklist returns waiting. The adapter rejects
  unknown versions, invalid checklists and lists over 1,000 tasks as unsupported.
  A missing session or inaccessible database returns disconnected. SQL output
  is limited to 4 MiB and each command has a 1.5 second timeout.

## Verification

Run `node --test adapters/opencode/index.test.mjs` from the repository root.
The offline suite creates and removes synthetic SQLite fixtures.

For protocol verification, an isolated local 2.5.1 server accepted synthetic
assistant tool calls through `POST /api/experimental/session/import`.
The message API, SQLite adapter and CLI returned the expected checklist.
A separate `POST /api/experimental/session/{sessionID}/skill` with
`resume: false` produced a real skill activation. No model was called.
Split live tool rows are covered by synthetic tests. Model-generated writes
and streaming updates remain unverified.
