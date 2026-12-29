# Trace a change

1. Start with a synthetic example in [tests](../../tests). For a bug, show it fails first.
2. Follow the event from [adapters](../../adapters) through [core](../../core) into [App](../../herdr-app) and [TUI](../../herdr-tui). Keep client-specific layout in the client.
3. Test the changed boundary. For a new outcome, check both renderers and preserve individual step states on turn-only events. For session work, test simultaneous terminals in one directory, late events and reconnects. Show task skills only for explicit links.
4. Run `npm test`, exercise affected integrations and refresh documentation. Record exact commands and results in the [PR template](../../.github/pull_request_template.md).
