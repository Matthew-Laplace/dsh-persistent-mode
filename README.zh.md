# dsh-persistent-mode

[![npm](https://img.shields.io/npm/v/dsh-persistent-mode)](https://www.npmjs.com/package/dsh-persistent-mode) [![license](https://img.shields.io/npm/l/dsh-persistent-mode)](LICENSE)

在 [DeepSeek Harness](https://deepseek.com) 中持续推进一个目标。主智能体可以并行派出只读子智能体、等待外部作业、邀请独立复核，最后汇总证据。

设计参考 Codex 的持续模式，使用 DSH 原生 Host 工具和本地 `spawn` 服务。

## 安装

多智能体版可直接安装压缩包，也可以在 GitHub 源码根目录运行 `npm pack --ignore-scripts` 生成。npm 初版 0.1.0 仅支持单智能体续跑。本版在 DSH 0.2.2-rc.5 上验证。

```sh
dsh plugin --profile desktop add ./dsh-persistent-mode-0.2.0.tgz
dsh --profile desktop --dump-config
```

把 `desktop` 换成目标配置名。确认配置中出现 `persistent-mode` 后，重启对应客户端并新开会话。卸载时执行 `dsh plugin --profile desktop remove dsh-persistent-mode` 并重启。

## 使用

用自己的话说清楚要持续做什么：

> 用持续模式把失败的测试全部修绿：跑 `pnpm test`，逐个修复并验证。

需要多人协作时，可以直接指定分工和验收条件。

> 开启持续模式，共允许派出三次子智能体。先让两名只读分析员并行检查解析器和测试数据。主智能体复现问题、修复并运行测试，再派一名独立审查员复核修改过的文件。汇总测试证据及遗留风险。

模型会调用 `persistent_start` 开启运行。之后：

- 主智能体空闲且收件箱为空时，自动加入一轮 `<persistent_round>`，带上目标、轮次和剩余预算；
- 每轮要求做出具体进展，并显式结束或停下；
- 运行在 `persistent_finish`、`persistent_stop`、预算耗尽、连续三轮失败、max tokens 或取消时结束。

### 工具

| 工具 | 作用 |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?, max_agents?)` | 当前回合有真人消息时开启，省略 `max_agents` 默认单智能体。 |
| `persistent_team(tasks)` | 并行处理一组 `{role, task}`，按提交顺序返回报告、失败状态和被拦截的工具名。 |
| `persistent_wait(seconds, reason)` | 在当前工具调用中等待计时结束或新消息，醒来后再查作业状态。 |
| `persistent_pause(reason)` / `persistent_resume()` | 暂停续跑，在真人消息所在回合恢复。暂停期间仍计时。 |
| `persistent_status()` | 查看状态、轮次进度和剩余预算。 |
| `persistent_finish(summary)` | 目标达成并附证据后结束。 |
| `persistent_stop(reason)` | 提前结束，把决定交回给你。 |

### 配置

```yaml
- id: persistent-mode
  name: dsh-persistent-mode
  config:
    defaultMaxRounds: 50
    defaultMaxMinutes: 120
    maxConsecutiveErrors: 3
    maxParallelAgents: 4
```

## 限制

- 协作需要本地 `spawn` 和当前作用域可用的 `subagent` 工具。插件在 DSH 工具分发时只允许本批子智能体调用 `read`、`read_image`、`glob`、`grep`。主智能体负责写入、跑测试和验收。限制仅覆盖插件派出的本次任务。
- `max_agents` 为各批累计派工次数，启动失败也计入。实际并发还受宿主容量约束。检查 `needs_attention` 及逐项报告后再采纳结果。修改完成后可另派一批独立审查员。[查看调用示例](docs/DETAIL.md)。
- 运行状态在进程内。重启 DSH 会结束正在进行的运行；此前各轮仍在会话历史里。
- 每个会话同时只能有一个运行。
- 「完成」由模型声明，请复核它给出的证据。
- 轮次与时间预算不限制 token 消耗或供应商配额。

## 开发

```sh
npm test                  # 无第三方依赖的单元测试
node test/host.mjs        # 需要本机 DSH CLI，使用隔离配置和本地模拟模型
```

插件是纯 Host bundle：`index.js` 导出 `apply` / `inject` / `Config`；`cordis.patch.yml` 插入插件行；`lib/state.js` 放纯函数。

## 许可证

MIT
