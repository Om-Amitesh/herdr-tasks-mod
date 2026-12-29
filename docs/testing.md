# Verification

Run `npm test` and `node .github/check-docs.mjs` in a Git checkout with Node 20+ and sqlite3. Run `herdr-app check herdr-app/tasks` for the native sample render. This creates ignored editor files. See [desktop](../herdr-app/README.md) and [TUI](../herdr-tui/README.md) for live checks.

Use a disposable HOME, HERDR_APP_HOME and XDG directories for installation tests. Unset inherited Herdr socket and pane variables and use an isolated server. Test both clients and each client independently, reinstall, remove and compare existing settings. Confirm a conflicting file blocks installation. Do not use a real session for screenshots.

Before publishing, follow the [release checklist](../.agents/workflows/release.md). Record blocked tests separately from passes.

For Codex without a plan, run `node tests/protocol/codex.mjs --activity`. Open both clients mid-turn against synthetic records. Check that tool events, the latest timestamp and last-response tokens are visible, no checklist appears, and a failed command leaves the turn working. End the turn, then switch sessions. Verify activity clears, desktop sampling pauses when covered and the next visible read refreshes the snapshot.

## Tasks panel verification

The 74-test suite passed in the checkout and the extracted npm package on macOS. A synthetic six-step checklist rendered with two completed steps in the desktop graph, compact list and TUI. A separate synthetic Codex session displayed a connected graph of recent actions and a local timestamp without a progress meter. The compact list put the latest action first. The desktop checks covered both themes and widths of 260 and 340 px.

A separate local Codex App Server 0.180.0 check used a synthetic provider and enabled the plan tool. The server emitted `turn/plan/updated`. During the same turn the CLI reader returned the corresponding completed, in-progress and pending steps from the local rollout.

For marked checklists, exercise both renderers with a synthetic assistant commentary item. Verify that unrelated text stays private, a later marked update replaces the full list and an acknowledged native plan takes priority in either order. Start a follow-up without a checklist and confirm **Latest** still shows the previous steps. Check older finished and interrupted lists, an explicit clear, a record crossing a chunk boundary, a new reader process and switching between sessions that share a directory.

Exercise command previews with synthetic arguments and outputs that must stay hidden. Click the newest and an earlier action in both graph and list order. Confirm that only the selected action reveals its own explanation, duration and exit code. Test Enter in the TUI and A on desktop. Verify that missing explanations stay unavailable.

## Earlier preview evidence

The original 48-test suite passed on macOS arm64 and Linux Alpine with Node 20 and 22. The Linux runs used disposable containers. They did not run the native Herdr clients. The [Codex probe](../tests/protocol/README.md) is a separate opt-in check.

- Herdr App 0.1.21 and hc 0.1.23 rendered seven ordered steps from an interactive Codex 0.180.0 session with a local synthetic Responses endpoint. The test used `--no-daemon` and explicitly enabled the plan tool. Switching views, narrowing the panel to 260 px, changing appearance and interrupting the turn preserved the expected information. See [graph](images/desktop-graph.png) and [list](images/desktop-list.png).
- Four concurrent daemon-backed CLI sessions in one checkout resolved to distinct IDs using titles and working directories. A title collision requires a pin. The offline integration suite checks ambiguity, session switching, both renderers and absence of new task files.
- Herdr TUI 0.9.5 protocol 22 loaded the installed plugin in an isolated server. Independent QA exercised the two adapters with synthetic data, the split pane, filters, graph, details, pinning, upgrades and removal. Four observations with a 1,000-step fixture ranged from 502 to 834 ms. This is a spot check, not a latency guarantee.
- OpenCode 2.5.1 verification used the real local API with fixture imports and a skill activation. See [coverage](../adapters/opencode/README.md#coverage). Model-generated todo calls, a full reconnect matrix, sustained resource measurements, hosted CI and human review remain open before release.
