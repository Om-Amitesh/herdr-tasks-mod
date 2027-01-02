# Herdr Tasks

Follow Pi, Codex and OpenCode checklists alongside your terminal. Follow focus, pin a session, and switch between a list and a connected graph. This is a local preview. Both native clients were exercised on macOS. Linux coverage is limited to the offline suite.

![Herdr Tasks graph in a right panel beside Codex](docs/images/desktop-graph.png)

The desktop screenshots use a real Codex CLI and synthetic local responses. [View the compact list in a light theme](docs/images/desktop-list.png).

**No checklist?** Pi and Codex can still show turn status and reported token usage. Herdr Tasks leaves the checklist area empty until the agent supplies steps.

| Source | What the panel can read |
| --- | --- |
| Pi 1.12.0 | [Pi Todo](#track-pi-todos) stages, dependencies, session branches, usage and tool previews. |
| Codex CLI 0.180.0 | Session checklists and current turn activity. Native `update_plan` calls take priority over explicitly marked progress messages. In a fresh test profile the tool required `codex -c tools.update_plan.enabled=true`. This setting applies to that launch. Tool availability and actual use vary by model. |
| OpenCode 2.5.1 | Completed experimental `todowrite` calls. The tool is disabled by default. See [protocol limits](adapters/opencode/README.md). |

## Install from a checkout

Use Node.js 20.11+ and the SQLite CLI with JSON support. Install at least one harness and one client. Start Herdr App once to create its main layout. Make sure the client can find the tools on PATH. Optional `lsof` improves session matching for standalone Codex. No npm packages or model keys are required by the mod.

```sh
./install.sh
```

This detects the desktop layout and the Herdr TUI executable. Use `./install.sh --app` or `./install.sh --tui` to add just one client. Re-run to update the installed clients. The installer writes a small runtime and an ownership receipt under `$XDG_DATA_HOME/herdr-tasks` (default `~/.local/share/herdr-tasks`). It leaves shipped layouts and key bindings alone.

**Herdr App 0.1.21** requires hc. Switch to the **tasks** layout, then click **Tasks** at the right end of the tab strip to open or close the panel. The panel starts hidden. Layouts without a supported tab strip get a floating button on the right edge. The palette command **Tasks: Toggle panel** still works.

If you installed an earlier version, run `./install.sh --app` again and switch back to **tasks**. The installer preserves [personal layout edits](herdr-app/README.md#personal-layouts). You can also open the panel from a terminal while it is hidden.

```sh
herdr-app do layout.switch '{"name":"tasks"}'
herdr-app do layout.toggle '{"id":"tasks"}'
```

**Herdr TUI 0.9.5** supports a right split. Run this inside a Herdr workspace.

```sh
herdr plugin action invoke herdr.tasks.open
```

Close Tasks panes and switch back to the original desktop layout before removal. Keep the TUI server running for unlinking. From this checkout run `./uninstall.sh`. Modified personal layouts are preserved. If you edit installed code, back up your changes and restore the installed version before upgrading or uninstalling.

## Track Pi todos

1. Enable Pi’s [Todo extension](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/extensions/todo.ts) from its examples in `~/.pi/agent/extensions/todo.ts`. Check that `/todos` is available. This extension supplies the checklist.
2. Run `./install.sh --pi` to install Tasks with the optional [Pi session extension](integrations/pi/herdr-tasks.js). This requires at least one Herdr client. Add `--app` or `--tui` to target one client. The session extension lives in `~/.pi/agent/extensions/herdr-tasks.js`. It sends the Pi session ID, process ID and branch position to the local terminal. It leaves Todo and Pi settings unchanged. Reinstalls retain the choice. Uninstall removes the managed extension.
3. Start Pi inside Herdr or use `/reload` in an existing Pi session. Open Tasks and ask Pi to maintain a list with its `todo` tool. The mod reads the saved checklist. It never asks Pi to generate tasks or parses ordinary chat.

For a long plan, ask Pi to prefix related tasks with the same stage name and add dependencies by step number. For example, give Pi these titles when asking it to create five todos.

```text
[Build] Desktop UI
[Build] CLI reader
[Verify] Test both clients [after 1,2]
[Verify] Check small screens [after 3]
[Release] Publish package [after 3,4]
```

Click a stage in the desktop List or Graph to fold it. Both clients count consecutive tasks with the same stage label. **Up next** marks the first unchecked item. The turn indicator separately shows whether Pi is working. A toggle can reopen a task. Clearing the list in Pi clears the view. Plain titles work without these annotations.

After a session switch, Tasks waits if Herdr and Pi report different sessions. This prevents an old checklist or branch from appearing in the new session. If the reports stay out of sync, pin the desired session explicitly.

For manual pinning, paste `pi:` followed by the full session UUID. The Herdr TUI can also use the path from its built-in Pi integration. Without a live branch report, manual lookup shows the last saved branch. Ephemeral sessions have no persistent checklist. See [Pi reader limits](adapters/pi/README.md).

## Follow Codex without a plan

Focus a local Codex terminal or pin its session ID. Herdr Tasks reads session checklists and current turn activity, including when you open the panel mid-turn. No extra server, hook or planning flag is required for activity. If automatic matching is ambiguous, select the session explicitly.

- **Turn** shows the execution state. A completed turn can still have an unfinished checklist.
- **Turn details** can show one recognized tool or command during a working or waiting turn. The preview uses known words such as `git status` or `npm test`. “Returned” means the tool responded. Only an explicit status establishes success or failure.
- **Last response** shows the latest reported token count for a single response, when available. It is neither a session total nor a progress estimate.

Click the turn status or press A on desktop to see a reported reason, exit code and duration when available. In the TUI press Enter. The reader only uses explicit descriptions and justifications. It filters common sensitive patterns and omits arbitrary arguments and output. Treat the panel as private because an explanation or checklist may still contain sensitive text.

Filters apply to checklists. With a checklist the desktop opens in Graph with a progress bar, connected steps and a **Go to current task** button. Select List for compact rows. Tool events never become task cards.

## Show two tasks joining into one

Add an explicit dependency to the end of a step in a native plan or a marked checklist. For example, the third step below needs both checks.

```text
**Herdr Tasks**

- [x] Check desktop
- [x] Check TUI
- [>] Verify both clients [after 1,2]
- [ ] Review PR [after 3]
```

Number steps from 1 within each checklist. Use distinct earlier numbers and update them if you reorder tasks. With links, Graph shows only the dependencies you specify. The desktop pairs adjacent independent parents directly above their shared step. Other links use numbered references. In the TUI press G to see parent numbers. Plain plans keep their ordered view. Links describe the work and never change a task’s status.

## Publish a checklist from Codex

Ask the agent to maintain a native plan. When the tool is unavailable, ask it to send a standalone progress message in this exact format, repeating the full checklist whenever a step changes.

```text
**Herdr Tasks**

- [x] Prepare test data
- [>] Verify both clients
- [ ] Review the results
```

Use `[x]` for completed steps, `[>]` for at most one current step and `[ ]` for pending steps. Keep each label on one line, at most 240 characters. Leave out sensitive information. The heading, blank line and bullets are required. The heading and list are visible Codex progress messages. The mod draws inside Herdr and never writes into the Codex input box. Only a completed assistant commentary event with a matching turn ID qualifies. User prompts, ordinary messages, tool output and final answers cannot set steps.

An acknowledged native plan takes priority within its turn. An accepted empty plan clears the displayed session history. A follow-up without a checklist keeps the previous list visible. This fallback requires the agent to send the marked message. Installation leaves Codex settings unchanged.

## Read a plan

Codex opens on **Latest**, the most recent checklist for this session, even after another question or a restart. Earlier lists remain available under **Finished**, **Interrupted** or **All**. The reader keeps up to 32 lists and 2,000 steps, newest first. Consecutive lists with identical step names in the same order update in place. A turn without a plan updates only turn details.

OpenCode opens on **Active**, which also includes waiting plans. F cycles through the available filters. G changes views, arrows move between steps, Enter expands details, C returns to current, R refreshes, and P pins or unpins. Desktop also supports clicking nodes. Plain plans show reported order. Linked plans show explicit dependencies. The Interrupted filter also includes incomplete turns. A turn that ends with unfinished steps is labeled Incomplete and preserves those steps.

If automatic matching fails, copy a session ID and use **Paste ID** on desktop or press S and enter it in the terminal. Explicit IDs are preferable when titles collide. The panel only reads local sessions. The CLI can check a known ID without opening the UI.

```sh
node bin/tasks.mjs read --terminal t7
node bin/tasks.mjs read --source codex --session "$CODEX_THREAD_ID"
```

Replace the example terminal address with one from `hc ls --table`. Never post raw output from a private session. The panel reads bounded harness data in memory and keeps no task files. A skill belongs under **Session skills** unless the harness provides a reliable step link. The tested harnesses do not guarantee that link. Codex history comes from the session file. OpenCode supplies its current checklist.

## Development

Run `npm test` from the checkout. See [architecture](docs/architecture.md), [testing](docs/testing.md), [desktop controls](herdr-app/README.md), [TUI controls](herdr-tui/README.md), [contribution rules](CONTRIBUTING.md) and [security reporting](SECURITY.md).

[MIT license](LICENSE)
