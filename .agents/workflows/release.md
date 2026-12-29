# Release checks

Before the initial push, have independent QA follow the [README](../../README.md) with the actual package. Run [CI](../../.github/workflows/ci.yml), the [offline tests](../../tests) and the [manual checklist](../../CONTRIBUTING.md#manual-checks). Repeat on each release candidate.

Record versions, outcomes and sanitized evidence. Inspect package contents for private paths, settings and review artifacts. Test clean install, repeat install, upgrade and removal with one harness and both. Verify existing settings survive.

Block release on outstanding findings. Fix and retest, document unsupported combinations and include tested versions, screenshots and setup steps in release notes. Astra coordinates publication separately. Never push, tag or publish automatically.
