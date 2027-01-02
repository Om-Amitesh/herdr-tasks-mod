# Tasks for Herdr TUI

Tested with Herdr 0.9.5 (socket protocol 22) and Node 20.11.0. The plugin uses a normal resizable split. It starts only when opened. Node and the shared CLI's SQLite dependency must be on the Herdr server's PATH.

## Installation

Use the project installer. For manual packaging, stage the following plugin files together in a permanent directory.

- `herdr-plugin.toml`
- `tasks/open.mjs`, `tasks/pane.mjs`, `tasks/host.mjs`, `tasks/view.mjs`

Replace `__TASKS_ROOT__` inside the quoted TOML argument with the TOML-escaped absolute path of the installed project containing `bin/tasks.mjs`, `adapters/` and `core/`. Keep the project and staged plugin in place. Linking registers a local plugin for the user across sessions. Review the files before linking.

```sh
herdr plugin link /absolute/path/to/staged/herdr-tui
herdr plugin action invoke herdr.tasks.open
```

The **Open Tasks** workspace action runs the equivalent of this command.

```sh
herdr plugin pane open --plugin herdr.tasks --entrypoint tasks --direction right
```

For a shortcut, choose a free key in Herdr's config.toml and reload the config with `herdr server reload-config`. See [Herdr's plugin documentation](https://herdr.dev/tui/docs/plugins/).

```toml
[[keys.command]]
key = "prefix+l"
type = "plugin_action"
command = "herdr.tasks.open"
description = "Open Tasks"
```

Close open Tasks panes before upgrading or removing the plugin. To unregister it, run `herdr plugin unlink herdr.tasks`.

## Controls

| Key | Action |
| --- | --- |
| ↑ ↓ or k j | Select a step or scroll its details |
| Home, End, Page Up, Page Down | Jump or page through the view |
| Enter, Esc | Toggle details or leave details |
| c | Resume following the current step |
| f | Cycle Active, Finished, Interrupted and All (plus Latest for Codex and Pi) |
| g | Switch between list and ordered graph |
| [ or ] | Select and pin the previous or next terminal |
| s | Enter a session ID on the selected terminal, then Enter to pin or Esc to cancel |
| p | Pin or resume following the last focused terminal |
| r | Refresh the selected terminal |
| q or Ctrl+C | Close Tasks |

The first header line shows the Herdr pane and available session identity. For manual selection use a Codex UUID, OpenCode `ses_…` ID, or `pi:UUID` for Pi. A bare UUID in a Pi terminal also selects Pi; use the prefix when selecting Pi from another terminal. Pi path references must be absolute. Manual pins select a session independently of the foreground path. Codex and Pi start on **Latest**. Codex keeps the last checklist visible across turns. Use F to reach older checklists under **Finished**, **Interrupted** or **All**. An empty filter does not establish that the session has no older history. For [linked tasks](../README.md#show-two-tasks-joining-into-one), Graph shows the step and its parents as `#3 ← #1, #2`. Enter shows all parent numbers, including any clipped in a narrow pane. Plain plans follow reported order. At 18 columns and 10 rows or larger, a bar tracks completed steps in the selected plan. Enter shows linked skills separately from session skills. Pi Todo snapshots show stage labels, Todo IDs in details, and explicit dependencies in Graph and details. The first pending todo is marked **Up next**. See [Pi setup](../README.md#track-pi-todos) for the session extension. The pane can also use Herdr’s built-in Pi integration. The reader uses a reported branch position only when it belongs to the selected session.

For Codex, the turn state, local time of the latest action and optional last-response token count appear in the header when space permits. Press Enter to see a single command preview with reported timing, exit code and any available explanation. Only checklists appear in the list and graph.

The pane reads Herdr's launch context and listens to focus, lifecycle and status events on the local socket. It resolves the terminal ID, foreground PID and available session metadata before invoking the CLI. It refreshes after events and 750 ms after a read while Herdr reports working or its status is unknown and the Codex or Pi turn is working. If a harness changes without emitting a Herdr event while idle, press r. The plugin keeps its selection and display in memory until the pane exits.

## Verification

Run `node --test herdr-tui/tasks/*.test.mjs` from the project root. For a native smoke test open Tasks next to a local agent, verify the pane ID, enter a known session ID, then switch focus between two terminals. Check pinning, unpinning, graph selection, detail scrolling, refresh and exit. Test each harness separately. Synthetic records verify rendering and CLI integration independently of live harness telemetry.
