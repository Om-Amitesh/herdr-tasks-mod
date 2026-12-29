# Review the current head

Follow the [CLI steps](../../CONTRIBUTING.md#archify) against the target branch. Inspect both sides of renames and trace the affected code and tests. Compare the diagram with the actual event, state, failure and display paths. Check that screenshots and fixtures are synthetic.

The [gate](../../.github/pr-evidence.mjs) checks fields and revisions. Run `node --test .github/tests/pr-gates.test.mjs` for [examples](../../.github/tests/pr-gates.test.mjs). Before requiring checks, exercise draft PRs for a docs fix and complete behavior change, then omit tests, remove the diagram and push a commit without refreshing evidence. Only the complete cases should pass.

An independent human reviewer must inspect evidence, confirm the tests exercise the change, verify any exemption and approve the latest revision. Resolve findings and rerun affected checks before merging.
