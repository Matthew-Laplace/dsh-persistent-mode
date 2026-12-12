# dsh-persistent-mode

[![npm](https://img.shields.io/npm/v/dsh-persistent-mode)](https://www.npmjs.com/package/dsh-persistent-mode) [![license](https://img.shields.io/npm/l/dsh-persistent-mode)](LICENSE)

Keep a [DeepSeek Harness](https://deepseek.com) lead working toward one objective across turns. The lead can run read-only specialists in parallel, wait for an external job, and request an independent review before reporting the evidence.

Inspired by Codex persistent mode. Runs use DSH Host tools and the local `spawn` provider.

## Install

For the team version, use the tarball or pack the GitHub checkout with `npm pack --ignore-scripts`. The original npm version 0.1.0 only supports solo rounds. Tested with DSH 0.2.2-rc.5.

```sh
dsh plugin --profile desktop add ./dsh-persistent-mode-0.2.0.tgz
dsh --profile desktop --dump-config
```

Replace `desktop` with your target profile. Check for `persistent-mode`, restart that surface and start a new session. To uninstall, run `dsh plugin --profile desktop remove dsh-persistent-mode` and restart.

## Use

Ask for continuous work in your own words:

> Keep going in persistent mode until the failing tests all pass: run `pnpm test`, fix each failure, and verify.

For a team run, specify the division of work and the evidence you expect.

> Use persistent mode with three worker attempts. Run two specialists in parallel to check the parser and test fixtures. As lead, reproduce the bug, make the fix and run the tests. Ask a fresh reviewer to check the changed files for regressions, then report the evidence and any remaining risks.

The model opens a run with `persistent_start`. From then on:

- an idle lead with an empty inbox receives a new `<persistent_round>` with the objective, round and remaining budget;
- the round prompt requires concrete progress and an explicit finish or stop;
- the run ends on `persistent_finish`, `persistent_stop`, budget exhaustion, three consecutive failed rounds, max tokens, or cancellation.

### Tools

| Tool | Purpose |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?, max_agents?)` | Open a run on a human turn. Omit `max_agents` for solo mode. |
| `persistent_team(tasks)` | Run a batch of `{role, task}` assignments. Return ordered reports, failures and denied tools. |
| `persistent_wait(seconds, reason)` | Wait in the current call until the timer or new input. Check the job again after waking. |
| `persistent_pause(reason)` / `persistent_resume()` | Suspend automatic rounds and resume on a human turn. Elapsed time keeps counting. |
| `persistent_status()` | Read status, round progress, remaining budget. |
| `persistent_finish(summary)` | End as achieved, with evidence. |
| `persistent_stop(reason)` | End early and hand the decision back. |

### Configuration

```yaml
- id: persistent-mode
  name: dsh-persistent-mode
  config:
    defaultMaxRounds: 50
    defaultMaxMinutes: 120
    maxConsecutiveErrors: 3
    maxParallelAgents: 4
```

## Limits

- Teams require the local `spawn` backend and a visible `subagent` tool. During a plugin-managed assignment a DSH guard allows only `read`, `read_image`, `glob` and `grep`. The lead owns changes, test execution and verification. This guard covers these workers only, within DSH tool dispatch.
- `max_agents` counts attempts across all batches, including failed starts. The runtime may have less capacity. Check `needs_attention` and each report before using a result. Request a reviewer as a separate batch after edits. [See tool examples](docs/DETAIL.md).
- Run state is process-local. Restarting DSH ends active runs; earlier rounds remain in session history.
- One run per session.
- Completion is model-reported. Review the evidence before trusting a finished run.
- Round and time budgets do not cap token spend or provider quota.

## Development

```sh
npm test                  # dependency-free unit tests
node test/host.mjs        # installed DSH CLI, isolated profile and scripted loopback model
```

The plugin is a Host-only bundle: `index.js` exports `apply`, `inject`, `Config`; `cordis.patch.yml` inserts the row; `lib/state.js` holds the pure helpers.

## License

MIT
