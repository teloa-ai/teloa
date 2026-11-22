# 工程骨架开工核对

## 依据与范围

2026-11-20 的工程骨架审查使用本分支当时的提交 `d29cfd69`。骨架使用干净的默认 Compose、一个登录用户、一个助手私有环境和一个可按操作编号查回的测试目标。范围以 [A7-D10](../../../docs/architecture/foundation/a7-skeleton-milestone.md) 为准。产品归属和交办语义见[团队、对话与工作](../../../docs/product/concepts/teams-and-work.md)。

| 对照的决定                                   | 骨架如何衔接                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台独立启动与真实 DSH 对话                  | 分两步验。先在平台制品中不安装 DSH、没有在线 Node 时登录和读历史。再把真实 DSH 接到助手 Node，验证网页经平台收到回复。平台后端用上游 Cordis，工作台用平台 React 入口。[A1 宿主](../../../docs/architecture/foundation/a1-platform-host.md) · [A6 新包边界](../../../docs/architecture/foundation/a6-rewrite-package-boundaries.md)                        |
| 本机 pnpm 与默认 Compose、团队归属与执行地点 | 两种启动方式均已定。骨架的真实端到端证据取自 Compose。未选业务团队时，助手承办的任务归通用团队，执行仍用助手私有容器。记录实际就绪的团队环境数。创建空通用团队本身不要求启动员工。[A2 默认环境](../../../docs/architecture/foundation/a2-teloa-node/default-environments.md)                                                                              |
| 普通对话与后台任务                           | 第一次发消息只需对话和执行。用户随后在同一对话明确交办，才建立任务及其后台执行，绑定一个逻辑 Workflow。对话号、任务号、执行号和 Temporal Run 号各自保留。[B0 编号与状态](../../../docs/architecture/core/b0-domain-contract.md) · [B3 编排](../../../docs/architecture/core/b3-execution/temporal-orchestration.md)                                       |
| 环境内完全访问与本人批准                     | 选用一个已授予助手且配置为「每次确认」的平台工具。本次登记由用户本人审批。助手提出请求，平台核验本人决定，实际调用执行前再核对账号、环境及参数。DSH 的本地工具预设不签发这份批准。[B2 工具审批](../../../docs/architecture/core/b2-authorization/tool-approval.md) · [批准有效性](../../../docs/architecture/core/b2-authorization/approval-lifecycle.md) |
| 断线、流程进度与业务事实                     | 平台业务库存可见消息和审批，Node 保留执行登记和 DSH 原生会话，Temporal 保存编排进度。写入后缺回执时沿原操作查询。「待核对」说明证据尚缺，沿用 B0 现有业务状态。[A1 执行接口](../../../docs/architecture/foundation/a1-execution-contract.md) · [B3 恢复](../../../docs/architecture/core/b3-execution/recovery-and-retries.md)                            |
| 离线 CI 与工程里程碑                         | 模拟 Node 走同一协议，负责可重复的断线和乱序。真实组合另走一遍有本人批准的链路并测量资源。两类证据在验收表分别登记。[B8 模拟 Node](../../../docs/architecture/core/b8-evaluation/simulated-node.md) · [验收标准](acceptance.md)                                                                                                                           |

## 当前工程

当前分支的 `pnpm-workspace.yaml` 尚未登记新包路径。旧 CLI 经 DSH Web 宿主加载工作台，现有 Compose 也没有目标 Temporal 与助手 Node 的完整组合。后续从新包入口验收。选用的旧部件按新契约审查、迁入并测试。旧数据迁移和兼容接线不在本次重写范围。[A7 重构边界](../../../docs/architecture/foundation/a7-reconstruction-boundary.md)

平台独立启动、登录及离线读取已确认消息按本变更 [SK-02](acceptance.md#sk-02) 验收。

## 验证安排及风险

- 第一批接入导入限制、模拟 Node 和一个合成登记目标。目标独立记录收到的写入请求、实际写入和按操作编号的查询，三者分别可数。即使目标自身去重，也能发现平台或 Node 偷偷重发了写入。
- 真实验收共用一个对话和同一次后台执行。在目标可查到写入、平台尚未收到结果的位置断开 Node，恢复后只读回原结果。另行制造结果不可知的情况，检查用户能看到原因，且没有自动重做。故障注入点、测试身份和模拟端仅接入测试入口。
- 平台把批准和待发通知放入同一业务事务。第一份 Workflow 随附可在 CI 重放的脱敏历史。恢复验证对照目标侧事实与业务库，避免把 Temporal 已受理、Activity 重试或 Node 已接单当作操作成功。[B3 历史保留](../../../docs/architecture/core/b3-execution/history-retention.md) · [Node 协议](../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md)
- 真实模型的可用性和默认组合的内存开销要靠实测。真实资源不足或无法接入模型时记录未测项目，保留模拟结果并单列真实验收状态。终端、侧聊、团队包和其他部署矩阵各自按既定范围验收。[D1 工作台](../../../docs/architecture/entrypoints/d1-workbench-architecture.md) · [A7 首次交付](../../../docs/architecture/foundation/a7-first-delivery.md)

## 决策记录

| 日期、确认人                       | 问题与确认范围                                                                                 | 可追溯来源                                                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-20，用户                   | 安全运营之前先做内部工程骨架。第一批提供模拟端和依赖限制，真实组合须走完批准及重连并实测内存。 | 用户确认「这些建议也采纳一下」。[A7、B8、A6 确认记录](../archive/2026-11-20-align-skeleton-milestone-and-team-imports/design.md#决策记录) |
| 2026-11-20，用户确认边界并委托命名 | 适配器采用已定新包名。沿用已定的控制通道和超限参数规则，避免旧包混入或仅按预览批准。           | [Node 与工作台评审决定](../archive/2026-11-20-clarify-node-trust-and-workbench-protocols/design.md#决策记录)                              |
| 2026-11-20，用户                   | 本轮只整理实施任务和验收标准。下游接口字段、测试脚本放置和测量工具由实施者在已定契约内选择。   | 本轮原话「已经定过的直接沿用，暂缓的先不展开」「先不改代码」。                                                                            |
| 2026-11-22，用户                   | 工作台取材和页面验收以当前工作区为准。                                                         | 本次对话「以当前这个为标准」。[D1 前端迁移基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)         |

2026-11-22 用户确认真实 DSH 骨架验收使用「已配置的 DeepSeek 官方端点，按固定版 DSH 的默认模型验收」。真实模型测试只发送合成对话，凭据由验收环境提供。该选择适用于本次验收，产品的模型配置沿用 B6。

审查结论为当前范围内没有需要用户再拍板的冲突。A6 的包名泛称已改为指向适配器的正式决定。后续出现影响授权、业务状态或副作用语义的新选择时，按开发流程记录并向用户确认。
