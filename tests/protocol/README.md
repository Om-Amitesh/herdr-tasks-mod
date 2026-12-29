# Codex CLI 0.180.0 rollout probe

Run manually from the repository root with Node 20 or 22 and the installed CLI.

```sh
node tests/protocol/codex.mjs
node tests/protocol/codex.mjs --defaults
```

The first run sets `tools.update_plan.enabled=true` for the child process.
The second leaves that option unset. Both use a fresh disposable directory
for HOME, CODEX_HOME, temporary files and working directory. A loopback
Responses server supplies one synthetic tool call and a final message.
The probe passes no credentials, prints only verification results on success
and removes the directory in a finally block. A forced kill can leave an
ignored `.probe-*` directory. Keep this check separate from `npm test`.

## Observations

In both runs the rollout under `sessions/` recorded two `response_item`
rows. Read these fields inside each row's `payload`.

1. The `function_call` has `name` equal to `update_plan`. Its `arguments`
   string preserved the supplied JSON object with `explanation` and an
   ordered `plan` array of `{step, status}`. The three supplied statuses were
   `completed`, `in_progress` and `pending`.
2. The `function_call_output` shares the request's `call_id`. Both payloads
   carry `internal_chat_message_metadata_passthrough.turn_id`, matching
   the `event_msg` payloads for `task_started` and `task_complete`.

Only the enabled run returned `Plan updated` in `output`. The default run
returned `unsupported call: update_plan` and still exited successfully.
Require the matching success result before applying a plan. Neither rollout
included an `event_msg` with payload type `plan_update`.

The enabled run's separate `exec --json` stream emitted `item.started` and
`item.completed` for a `todo_list`. Each entry contained `text` and a boolean
`completed`. Both pending and in-progress stayed false at turn end. The
default run emitted no such list.

The probe also runs the project reader against each recorded session and checks the normalized statuses. It covers the noninteractive CLI. For interactive tests see [verification](../../docs/testing.md).
