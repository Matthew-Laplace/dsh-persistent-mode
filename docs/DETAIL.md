# Persistent mode

[English](#persistent-mode) | 中文见下文。

Persistent mode keeps a lead agent working toward one objective across turns. An idle lead with no pending messages receives a continuation until the run finishes, stops, pauses or exhausts its budget.

## Turn it on

Ask the agent to keep working, for example:

> 用持续模式把这个仓库的测试全部修绿：跑 `pnpm test`，逐个修复，直到全部通过。

The model calls `persistent_start` with the objective. It is only accepted when the current turn contains a direct human message.

## Tools

| Tool | What it does |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?, max_agents?)` | Open a run. Omit the worker budget for solo work. |
| `persistent_team(tasks)` | Join parallel specialists and return reports in assignment order. |
| `persistent_wait(seconds, reason)` | Sleep within the call. Timer or pending input wakes the lead. |
| `persistent_pause(reason)` / `persistent_resume()` | Pause and resume on direct human input. The wall clock continues. |
| `persistent_status()` | Reports status, round progress, and remaining budget. |
| `persistent_finish(summary)` | Ends the run as achieved, with evidence. |
| `persistent_stop(reason)` | Ends the run early and hands the decision back to the user. |

## Team example

Ask for two parallel inspections and an independent review. The model can use the following calls, with the lead making and testing changes between batches.

```js
persistent_start({ objective: "Fix parser regressions and verify tests", max_agents: 3 })
persistent_team({ tasks: [
  { role: "parser", task: "Trace token handling in src/parser.js with line references" },
  { role: "fixtures", task: "Check test/ for missing malformed-input cases" }
] })
// Lead checks reports, edits and runs the tests.
persistent_team({ tasks: [
  { role: "reviewer", task: "Independently review src/parser.js and test/ for remaining failures" }
] })
```

The local DSH `spawn` provider starts each worker with a fresh context. Give exact paths and enough background. A DSH tool guard permits only read, read_image, grep and glob for the managed assignment. Failed launches consume attempts. Inspect `needs_attention`, individual outcomes and `denied_tools`. A completed worker may report a defect. The lead verifies the result before calling `persistent_finish`.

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
| `maxParallelAgents` | 4 | Maximum assignments per batch, subject to Host capacity. |

## Limits

- The run state is process-local: restarting DSH ends active runs. Previous rounds stay in the session history, so work is not lost.
- One run per session; starting another requires stopping the current one.
- The plugin does not evaluate completion. The model must call `persistent_finish` with evidence, and the user should review that evidence.
- Budgets are not quota controls: they do not stop token or provider spending.

---

# 持续模式（中文）

持续模式让主智能体围绕同一目标跨轮工作。主智能体空闲、收件箱为空时，插件自动排队下一轮，直到完成、停止、暂停或用完预算。

## 使用

直接对智能体说清楚目标，例如：

> 用持续模式把这个仓库的测试全部修绿：跑 `pnpm test`，逐个修复，直到全部通过。

模型会自动调用 `persistent_start`。该工具只接受当前回合里有真人消息的调用。

## 工具

| 工具 | 作用 |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?, max_agents?)` | 开启运行，省略派工次数时默认单智能体。 |
| `persistent_team(tasks)` | 并发执行一批只读任务，汇总后按提交顺序返回。 |
| `persistent_wait(seconds, reason)` | 在工具调用中等待，计时结束或收到消息时唤醒。 |
| `persistent_pause(reason)` / `persistent_resume()` | 暂停后可在有真人消息的回合恢复，时长预算继续计时。 |
| `persistent_status()` | 查看状态、轮次进度和剩余预算。 |
| `persistent_finish(summary)` | 目标达成并附证据后结束。 |
| `persistent_stop(reason)` | 提前结束，把决定交回给你。 |

## 协作方式

例如，设 `max_agents=3`，先并行派两名分析员检查源码和测试数据。主智能体核对报告、修改源码、执行测试，再用最后一次派工做独立审查。英文部分给出了调用示例。

每名子智能体由本地 `spawn` 服务启动，使用独立上下文，需在任务里提供路径和背景。插件在 DSH 工具分发时仅允许本批子智能体调用 read、read_image、grep、glob。派工失败也消耗次数。主智能体要核对 `needs_attention`、逐项结果和 `denied_tools`。审查员正常结束时仍可能报告缺陷，主智能体验证目标后再调用 `persistent_finish`。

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
| `maxParallelAgents` | 4 | 每批并行任务数上限，实际还受宿主容量限制。 |

## 限制

- 运行状态保存在进程内：重启 DSH 会结束正在进行的运行；此前各轮仍在会话历史里，成果不会丢。
- 每个会话同时只能有一个运行。
- 插件不判断目标是否真的完成，必须由模型带证据调用 `persistent_finish`，你也应该复核这些证据。
- 预算不是配额控制，不限制 token 或供应商计费。
