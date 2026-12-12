# dsh-persistent-mode

[![npm](https://img.shields.io/npm/v/dsh-persistent-mode)](https://www.npmjs.com/package/dsh-persistent-mode) [![license](https://img.shields.io/npm/l/dsh-persistent-mode)](LICENSE)

Persistent mode for [DeepSeek Harness](https://deepseek.com): keep an agent working toward one objective across rounds until it finishes, stops, or runs out of budget.

Inspired by Codex's persistent mode: after each turn the agent does not stop at "step done". It starts the next round by itself, makes concrete progress, and only ends when it can show the objective is achieved or it needs a decision that only you can make.

## Install

```sh
dsh plugin --profile <your-profile> add dsh-persistent-mode@0.1.0
dsh <surface>            # restart the surface to load the plugin
```

In DSH Desktop: **Settings → Plugins → Add plugin**, enter `dsh-persistent-mode`, then restart.

## Use

Ask for continuous work in your own words:

> Keep going in persistent mode until the failing tests all pass: run `pnpm test`, fix each failure, and verify.

The model opens a run with `persistent_start`. From then on:

- every idle moment queues a new `<persistent_round>` turn with the objective, round number, and remaining budget;
- the round prompt requires concrete progress and an explicit finish or stop;
- the run ends on `persistent_finish`, `persistent_stop`, budget exhaustion, three consecutive failed rounds, max tokens, or cancellation.

### Tools

| Tool | Purpose |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?)` | Open a run. Requires a direct human message in the current turn. |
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
```

## Limits

- Run state is process-local. Restarting DSH ends active runs; earlier rounds remain in session history.
- One run per session.
- Completion is model-reported. Review the evidence before trusting a finished run.
- Round and time budgets do not cap token spend or provider quota.

## Development

```sh
npm test        # node:test unit tests for the state machine
```

The plugin is a Host-only bundle: `index.js` exports `apply`, `inject`, `Config`; `cordis.patch.yml` inserts the row; `lib/state.js` holds the pure helpers.

## License

MIT
