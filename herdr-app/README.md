# Tasks for Herdr App

The native GPUI mod targets Herdr App 0.1.21 and Node 20. It follows the local terminal in focus, including a temporary terminal shown in place of a pane. Remote addresses are never resolved on the local machine.

## Installer contract

1. Use the Herdr App home from `HERDR_APP_HOME` or `~/.config/herdr-app`. Install only `main.js`, `model.js`, `dots.svg` and `mod.json` from `herdr-app/tasks/` into `mods/tasks/`. Copy `main.js` and `mod.json` from `herdr-app/tasks-toggle/` into `mods/tasks-toggle/`. Substitute the quoted literal `"__TASKS_ROOT__"` in the panel’s main.js with `JSON.stringify(absoluteRoot)`. The root contains `bin/tasks.mjs`, the adapters and core. Herdr must find Node 20 and hc on its PATH.
2. Import `withPanel` from `herdr-app/layout.mjs` and pass a parsed copy of `layouts/main.json`. Write the result as a new personal layout such as `layouts/tasks.json`. Keep the shipped layout intact. The helper appends a hidden right block with an initial width of 340 px and a draggable range of 260–900 px. It preserves existing options and detects ID collisions.
3. Switch to that layout in Herdr or run `herdr-app do layout.switch '{"name":"tasks"}'` for the example above. Click **Tasks** at the right of the tabs or choose **Tasks: Toggle panel** in the palette. The equivalent command is `herdr-app do layout.toggle '{"id":"tasks"}'`. An optional global binding in keys.json is `"ctrl-alt-t": {"command":"layout.toggle","args":{"id":"tasks"}}`. Avoid replacing an existing binding.
4. Before removal switch to another layout. Remove only the installer-owned files and retain personal edits.

## Pi Todo

Follow the [Pi setup](../README.md#track-pi-todos) for automatic selection. The desktop reads the active Pi session from the terminal label or an explicit pin. A terminal with no mapping prompts for an ID. Use `pi:UUID` to pin from another harness. Refresh with R if the terminal has just reloaded extensions.

Click a stage header to fold or expand it in either view. Use ← to fold the current stage and → to expand it. C returns to the first unchecked todo. Completed stages show their count and a check mark. Expand a task to inspect its Todo ID and dependencies.

## Personal layouts

The installer updates an unchanged generated layout on reinstall. It leaves edited layouts and other layout names alone. To add the button to a personal layout that already has a top-level `tasks` panel, add the following entry to the root `floating` array, keeping any existing entries. This places the toggle on the right edge. Remove the entry before uninstalling.

```json
{ "id": "tasks-toggle", "content": { "mod": "tasks-toggle" }, "edge": "right", "align": "center" }
```

## Controls

Graph opens by default. Codex starts on **Latest** and keeps the most recent checklist visible across follow-up turns. Switch to **All** for earlier checklists from the same session. The progress meter counts completed steps in the selected plan. Mint cards indicate completed steps, amber highlights the current step and arrows show reported order for plain checklists. In [linked plans](../README.md#show-two-tasks-joining-into-one), adjacent independent parents immediately before their shared step appear side by side on the same page. Other dependencies use numbered references. Expand a linked task in either view to see its parent numbers. List keeps the meter and uses compact rows. Click a task to expand it. While the panel is shown, the palette also offers **Tasks: Show graph**, **Tasks: Show list** and **Tasks: Go to current task**. Use ↑, ↓, Home, End and Enter with the panel focused. G switches views, F cycles filters, C returns to the current task and R refreshes. P pins the resolved session or resumes following focus. V or **Paste ID** reads the copied session ID and pins it to the selected terminal. Esc dismisses an open filter menu, then closes the panel and releases the pin.

Each page contains at most 50 steps. Scrolling with the wheel pauses automatic tracking. Select **Go to current task** to resume. History filters cover only plans returned by the CLI. The interface cannot infer support for older plans from an empty array.

Click **Turn · Working**, press A or choose **Tasks: Toggle turn details** to inspect a single tool or command, when available. The panel shows the reported reason, duration and exit code if available. A session without a checklist shows an empty state. The graph and list display checklist steps only.

Focus, turn and status changes trigger reads. A visible panel checks again 800 ms after each read during a working turn. If Herdr has no status, a working Codex turn also triggers this timer. Covering the window pauses the timer and keeps the selected snapshot. Idle terminals rely on Herdr events or manual refresh. The mod stores no files or shared settings. Herdr can retain a hidden view in memory when toggled externally. Closing with × or Esc clears the view immediately.

## Checks

Run `node --test herdr-app/tasks.test.mjs` from the repository root. The offline suite records GPUI calls and simulates host events. Run `herdr-app check herdr-app/tasks-toggle` for the button and `herdr-app check herdr-app/tasks` for a native render with sample steps. The checker generates local type declarations and editor settings. It skips the CLI.

In a live personal layout, verify a turn in each harness, switch between terminals sharing a folder, pin and unpin, then close during a read. Check that the graph stays readable at both width limits in light and dark themes. Verify that keyboard selection survives a refresh and scrolling away pauses tracking. Check `herdr-app status` for errors.

## Show a Pi helper’s milestones in Codex

For a Codex terminal with no checklist, you can explicitly link a direct Pi child started with hc. With the Pi session extension active, set the parent terminal’s label using the full Codex session UUID, the child terminal address and its full Pi session UUID.

```sh
hc label "$parent" "tasks_from=$codex_uuid:$child:$pi_uuid"
```

The panel identifies the Pi terminal above the checklist and keeps the parent’s own turn details. A checklist in the Codex session takes precedence. A closed child, changed session, different parent or invalid label cannot supply tasks. Remove the link with `hc label "$parent" tasks_from=`. Terminal labels are local metadata and can be visible to other local clients.
