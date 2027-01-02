# Verification

Run `npm test` and `node .github/check-docs.mjs` in a Git checkout with Node 20+ and sqlite3. Run `herdr-app check herdr-app/tasks` for the native sample render. This creates ignored editor files. See [desktop](../herdr-app/README.md) and [TUI](../herdr-tui/README.md) for live checks.

Use a disposable HOME, HERDR_APP_HOME and XDG directories for installation tests. Unset inherited Herdr socket and pane variables and use an isolated server. Test both clients and each client independently, reinstall, remove and compare existing settings. Confirm a conflicting file blocks installation. Do not use a real session for screenshots.

Before publishing, follow the [release checklist](../.agents/workflows/release.md). Record blocked tests separately from passes.

For Codex without a plan, run `node tests/protocol/codex.mjs --activity`. Open both clients mid-turn against synthetic records. Check that no action feed, task graph or progress meter appears. A failed command can leave the turn working. End the turn, then switch sessions. Verify details clear, desktop sampling pauses when covered and the next visible read refreshes the snapshot.

## Pi Todo verification

Run `node --test adapters/pi/*.test.mjs tests/integration/pi*.test.mjs`. In a disposable profile, install Todo and run `./install.sh --app --tui --pi`. Start two Pi sessions in the same directory. Use the [five-step fixture](../README.md#track-pi-todos) in one session, then toggle, reopen and clear tasks. Switch branches with `/tree`, pin the other session, unpin, restart and verify the checklist belongs to the correct session. Exercise missing and invalid files, denied lookups, usage and filtered tool previews.

Save branch B last, switch to A and start a run. Verify A before the first write and after a Todo update. Keep two processes alive in one directory while switching session IDs. A stale binding should show a waiting state. Check that the TUI retains its filter, selection and open details across leaf changes and clears old rows on a UUID change. The [CLI integration tests](../tests/integration/session.test.mjs) also cover linked Pi milestones, parent plan precedence and child disconnect.

With 1,000 growing snapshots, verify bounded memory use and the next open item. Try both views at narrow widths. Fold a stage, refresh and check original dependency numbers. Reinstall and remove the package. Confirm that personal Pi settings, Todo and the built-in Herdr integration remain intact.

## Tasks panel verification

The earlier 79-test suite passed in the checkout and the extracted npm package on macOS. A synthetic three-step checklist stayed visible while a follow-up turn worked. A separate synthetic Codex session without a checklist displayed an empty task area and a turn status. The desktop checks covered both themes and widths of 260 and 340 px.

A separate local Codex App Server 0.180.0 check used a synthetic provider and enabled the plan tool. The server emitted `turn/plan/updated`. During the same turn the CLI reader returned the corresponding completed, in-progress and pending steps from the local rollout.

Check a [two-parent graph](../README.md#show-two-tasks-joining-into-one) in both clients. In the desktop panel, verify both cards connect at 260 and 340 px, each remains selectable and an unrelated step has no arrow. Check numbered parents across page boundaries and in TUI details. Duplicate, missing, forward and self references must stay literal.

For marked checklists, exercise both renderers with a synthetic assistant commentary item. Verify that unrelated text stays private, a later marked update replaces the full list and an acknowledged native plan takes priority in either order. Start a follow-up without a checklist and confirm **Latest** still shows the previous steps. Check older finished and interrupted lists, an explicit clear, a record crossing a chunk boundary, a new reader process and switching between sessions that share a directory.

Exercise command previews with synthetic arguments and outputs that must stay hidden. Click the working turn status to inspect the current command. Test Enter in the TUI and A on desktop. Confirm the status does not expand into a list of events. Verify missing explanations stay unavailable.

## Earlier preview evidence

The original 48-test suite passed on macOS arm64 and Linux Alpine with Node 20 and 22. The Linux runs used disposable containers. They did not run the native Herdr clients. The [Codex probe](../tests/protocol/README.md) is a separate opt-in check.

- Herdr App 0.1.21 and hc 0.1.23 rendered seven ordered steps from an interactive Codex 0.180.0 session with a local synthetic Responses endpoint. The test used `--no-daemon` and explicitly enabled the plan tool. Switching views, narrowing the panel to 260 px, changing appearance and interrupting the turn preserved the expected information. See [graph](images/desktop-graph.png) and [list](images/desktop-list.png).
- Four concurrent daemon-backed CLI sessions in one checkout resolved to distinct IDs using titles and working directories. A title collision requires a pin. The offline integration suite checks ambiguity, session switching, both renderers and absence of new task files.
- Herdr TUI 0.9.5 protocol 22 loaded the installed plugin in an isolated server. Independent QA exercised the two adapters with synthetic data, the split pane, filters, graph, details, pinning, upgrades and removal. Four observations with a 1,000-step fixture ranged from 502 to 834 ms. This is a spot check, not a latency guarantee.
- OpenCode 2.5.1 verification used the real local API with fixture imports and a skill activation. See [coverage](../adapters/opencode/README.md#coverage). Model-generated todo calls, a full reconnect matrix, sustained resource measurements, hosted CI and human review remain open before release.
