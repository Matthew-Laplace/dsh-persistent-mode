# dsh-persistent-mode

[![npm](https://img.shields.io/npm/v/dsh-persistent-mode)](https://www.npmjs.com/package/dsh-persistent-mode) [![license](https://img.shields.io/npm/l/dsh-persistent-mode)](LICENSE)

给 [DeepSeek Harness](https://deepseek.com) 的持续模式插件：让智能体围绕一个目标一轮接一轮地工作，直到完成、停下，或用完预算。

受 Codex 的 Persistent mode 启发：每轮结束后不会停在「这一步做完了」，而是自己开下一轮，持续做出可验证的进展，直到能拿出证据说明目标已达成，或者需要你做一个只有你能做的决定。

## 安装

```sh
dsh plugin --profile <你的 profile> add dsh-persistent-mode@0.1.0
dsh <surface>            # 重启对应 surface 以加载插件
```

DSH 桌面版：**设置 → 插件 → 添加插件**，填 `dsh-persistent-mode`，然后重启。

## 使用

用自己的话说清楚要持续做什么：

> 用持续模式把失败的测试全部修绿：跑 `pnpm test`，逐个修复并验证。

模型会调用 `persistent_start` 开启运行。之后：

- 每次空闲都会排队一轮 `<persistent_round>`，带上目标、轮次和剩余预算；
- 每轮要求做出具体进展，并显式结束或停下；
- 运行在 `persistent_finish`、`persistent_stop`、预算耗尽、连续三轮失败、max tokens 或取消时结束。

### 工具

| 工具 | 作用 |
|---|---|
| `persistent_start(objective, max_rounds?, max_minutes?)` | 开启运行，要求当前回合有真人消息。 |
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
```

## 限制

- 运行状态在进程内。重启 DSH 会结束正在进行的运行；此前各轮仍在会话历史里。
- 每个会话同时只能有一个运行。
- 「完成」由模型声明，请复核它给出的证据。
- 轮次与时间预算不限制 token 消耗或供应商配额。

## 开发

```sh
npm test        # 用 node:test 跑状态机单测
```

插件是纯 Host bundle：`index.js` 导出 `apply` / `inject` / `Config`；`cordis.patch.yml` 插入插件行；`lib/state.js` 放纯函数。

## 许可证

MIT
