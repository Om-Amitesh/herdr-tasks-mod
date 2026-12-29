# Contributing to Herdr Tasks

After independent QA and the initial release push, every change goes through a PR, including docs and CI. Never push directly to main. Start from current main on a feature branch and keep unrelated work separate.

## Local checks

Use Git, Node.js 20 or 22 with npm, and the SQLite 3 CLI on macOS or Linux. See the [README](README.md) for tested client and harness versions. Run `npm test` from the repository root for the offline suite. No dependency installation, accounts, tokens or live sessions are needed. Run `node .github/check-docs.mjs` for relative Markdown links and manually check examples, commands and external links.

- Describe the problem, reproduction and affected clients. For bugs, reproduce the failure in a test before fixing it. Add tests beside the code or in [tests](tests) for cross-client scenarios. Run affected integration, formatting, lint and build checks where available.
- Construct fixtures from fictional events. Replace IDs and paths consistently. Remove prompts, credentials, skill bodies, arguments, tool output and conversations. Never save real task data or activity in the mod.
- Update affected usage, setup, compatibility, architecture, testing and agent guides on the same branch. Record paths or explain why docs are unaffected. Follow [SECURITY.md](SECURITY.md) for private reports.

## Archify

Run preflight on **every PR**, including documentation. No AI agent is required. Use the [Archify v3.5.0 source](https://github.com/tt-a1i/archify/tree/e34325a0509413d9e69b4c7a51ad7d79e6f28ab8) with sibling archify and archify-pr directories. From the project root, point CLI at the wrapper and replace origin/main if targeting another branch.

```sh
CLI=/path/to/archify-pr/bin/archify-pr.mjs
git fetch origin main
target=origin/main
git merge-base "$target" HEAD
git rev-parse HEAD
git diff --find-renames "$target"...HEAD
node "$CLI" pr preflight --repo-root . --base "$target" --head HEAD --json
```

Check success, counts, materiality and policy. Copy full baseSha (merge base) and headSha into the [PR template](.github/pull_request_template.md). For behavior, data flow, interface, architecture or storage changes, include a diagram even for a one-line diff or when Archify makes no offer.

```sh
pack=$(mktemp -d)
node "$CLI" pr preflight --repo-root . --base "$target" --head HEAD --init "$pack" --json
node "$CLI" --review-guide
```

Follow the printed guide to complete the draft title, summary and views with pinned file and line references. Then run locally.

```sh
node "$CLI" pr validate "$pack/pr-pack.json" --repo-root . --json
node "$CLI" pr build "$pack/pr-pack.json" --repo-root . --out-dir "$pack/out" --json
```

Inspect and redact outputs. Include the approved diagram manually in the PR. Never auto-publish or commit the pack.

## Review

Replace every placeholder on one line. Use `npm test passed` followed by additional commands and results. For `behavior`, include changed tests and enter `validated and built` followed by the HTTPS diagram URL. For docs or tests alone with no flow to illustrate, use `no-flow` and `exempt because` followed by the reason. Mark visible changes with `yes` and a sanitized screenshot URL, otherwise use `no` and `none`.

Refresh evidence after each push or target change. CI reruns preflight and checks revisions, fields and paths. **A human other than the author must verify the evidence and approve the current head.** Block merging on missing evidence, failed checks or unresolved findings. Require CI, fresh review and resolved conversations in branch protection where available.

## Manual checks

Keep live checks separate. Record versions, results and blockers for each applicable combination.

- In both clients with each harness, update, reorder and remove steps. Exercise all filters, waiting, success, interruption, cancellation, failure and unavailable history. Verify explicit skill links, session-only loads and missing signals.
- Switch, pin and resume concurrent sessions sharing a directory. Restart mid-plan and check fresh lookup or waiting. Verify no stale updates or mod-owned task files across reconnects.
- Check both views, themes, keyboard, narrow panes, long labels and empty states. Verify stable focus, scroll and return to current. Draw branches only for explicit edges.
- With 1,000 steps, measure memory, idle CPU and update latency. Investigate sustained idle work or updates over one second. Check that closing stops subscriptions.
