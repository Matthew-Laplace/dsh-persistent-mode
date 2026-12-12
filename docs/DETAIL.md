# Persistent mode

[English](#persistent-mode) | 中文见下文。

Persistent mode keeps one agent working on one objective across many turns. When a run is active, the plugin queues a continuation turn every time the agent becomes idle, until the model calls `persistent_finish`, calls `persistent_stop`, or the run reaches its round or wall-clock budget.

## Turn it on

Ask the agent to keep working, for example:

> 用持续模式把这个仓库的测试全部修绿：跑 `pnpm test`，逐个修复，直到全部通过。

The model calls `persistent_start` with the objective. It is only accepted when the current turn contains a direct human message.

## Tools

| Tool | What it does |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?)` | Opens a run and records the budget. |
| `persistent_status()` | Reports status, round progress, and remaining budget. |
| `persistent_finish(summary)` | Ends the run as achieved, with evidence. |
| `persistent_stop(reason)` | Ends the run early and hands the decision back to the user. |

## Stop conditions

- The model calls `persistent_finish` or `persistent_stop`.
- The round cap or wall-clock budget is reached.
- Three consecutive failed rounds pause the run.
- A round ends on max tokens or is cancelled.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `defaultMaxRounds` | 50 | Round cap when a start call omits `max_rounds`. |
| `defaultMaxMinutes` | 120 | Wall-clock cap when a start call omits `max_minutes`. |
| `maxConsecutiveErrors` | 3 | Failed rounds in a row before the run pauses. |

## Limits

- The run state is process-local: restarting DSH ends active runs. Previous rounds stay in the session history, so work is not lost.
- One run per session; starting another requires stopping the current one.
- The plugin does not evaluate completion. The model must call `persistent_finish` with evidence, and the user should review that evidence.
- Budgets are not quota controls: they do not stop token or provider spending.

---

# 持续模式（中文）

持续模式让一个智能体围绕同一个目标持续工作很多轮。开启后，每当智能体空闲，插件就自动排队下一轮继续推进，直到模型调用 `persistent_finish`、`persistent_stop`，或用完轮次/时间预算。

## 使用

直接对智能体说清楚目标，例如：

> 用持续模式把这个仓库的测试全部修绿：跑 `pnpm test`，逐个修复，直到全部通过。

模型会自动调用 `persistent_start`。该工具只接受当前回合里有真人消息的调用。

## 工具

| 工具 | 作用 |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?)` | 开启一次持续运行并记录预算。 |
| `persistent_status()` | 查看状态、轮次进度和剩余预算。 |
| `persistent_finish(summary)` | 目标达成并附证据后结束。 |
| `persistent_stop(reason)` | 提前结束，把决定交回给你。 |

## 停止条件

- 模型调用 `persistent_finish` / `persistent_stop`；
- 达到轮次上限或时间预算；
- 连续三轮失败自动暂停；
- 某一轮因 max tokens 或取消而结束。

## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `defaultMaxRounds` | 50 | 未指定 `max_rounds` 时的轮次上限。 |
| `defaultMaxMinutes` | 120 | 未指定 `max_minutes` 时的时长上限。 |
| `maxConsecutiveErrors` | 3 | 连续失败多少轮后暂停。 |

## 限制

- 运行状态保存在进程内：重启 DSH 会结束正在进行的运行；此前各轮仍在会话历史里，成果不会丢。
- 每个会话同时只能有一个运行。
- 插件不判断目标是否真的完成，必须由模型带证据调用 `persistent_finish`，你也应该复核这些证据。
- 预算不是配额控制，不限制 token 或供应商计费。
