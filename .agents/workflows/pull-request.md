# Write a pull request

Start with the [PR template](../../.github/pull_request_template.md). Give the title a concrete outcome. In the first paragraph, say who benefits and what changes. Give reviewers a short way to try it. Mention limits that affect the result. Skip the commit log and omit sections that add nothing.

## Show the change

**Keep the selected task visible after filtering**

> Filtering now keeps the selected task in view on desktop and in the TUI. Select “Review sample” midway down a long list, then apply a filter that includes it. Focus should stay on that task. If the filter hides it, focus moves to the first match.

Place a synthetic screenshot next to the UI change. Introduce the approved static Archify image with one sentence about the path to follow. Embed both inline with descriptive alt text.

```md
![Review sample stays selected in the filtered list](SCREENSHOT_URL)

Both clients use the same fallback when the selected task disappears.

![Archify flow from a filter change to the new selection](DIAGRAM_URL)
```

## Keep verification easy to inspect

Run `npm test`, check affected clients and docs, and run [Archify preflight](../../CONTRIBUTING.md#archify) for every PR. For behavior changes, include changed tests and validate and build the diagram locally. Inspect images for private data. Keep generated files out of Git.

Keep the template fields in the collapsed **Verification** section with blank lines around the block. Put each field once on its own unindented line outside HTML comments. Copy the inline images’ plain HTTPS URLs into the fields. The [checker](../../.github/pr-evidence.mjs) rejects Markdown links there.

- For behavior, use `Diagram: validated and built DIAGRAM_URL`. For eligible docs or tests alone, use `Change: no-flow` and explain the exemption after `Diagram: exempt because`.
- For UI changes, use `Visible: yes` and `Screenshots: SCREENSHOT_URL`. Otherwise use `Visible: no` and `Screenshots: none`.

## Publish and follow through

Get explicit approval before pushing, uploading images or publishing. Open ready for review unless a draft was requested. If uploading with `gh pr create --attach`, read back the body and replace any local paths or Markdown links in the evidence fields with the uploaded URLs.

Check the rendered description and images. After each push or target change, rerun preflight and update the full commit IDs and evidence. Watch the latest run with `gh pr checks NUMBER --watch`. Fix failures and recheck, or report the blocker with a link. Follow the [review workflow](review.md) before merging.
