# B3 执行运行时：任务执行、额度、暂停和恢复

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md) · [执行与验收时序图](../diagrams/task-execution.md)

Temporal 选型、六项运行原则和流程历史的保留边界均已定稿，运行验证留待实施。

前置依据：[A1 引擎](../foundation/a1-execution-engine.md)、[A3 存储](../foundation/a3-data-and-storage.md)、[Teloa Node](../foundation/a2-teloa-node/overview.md)、[B2 授权与审批](b2-authorization-and-approval.md)。旧代码和历史验收只作背景，不约束本次重构兼容。

## 已定方向与专题

| 决议   | 方向                                                               | 独立专题                                                    |
| ------ | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| B3-D01 | 采用 Temporal 持久编排；平台定业务规则，Node/DSH 实际执行          | [Temporal 编排边界](b3-execution/temporal-orchestration.md) |
| B3-D02 | 区分任务、多次执行记录和 DSH 会话，重连不产生重复执行              | [任务、执行与会话](b3-execution/task-executions.md)         |
| B3-D03 | 平台统一推进任务业务状态，结合实际执行与验收判断                   | [任务状态](b3-execution/task-state.md)                      |
| B3-D04 | 平台和 Node 均有并发上限，同一会话串行，资源不足时有序排队         | [并发与排队](b3-execution/concurrency-and-queues.md)        |
| B3-D05 | 平台统一核算工作与总额度，运行和重试有边界，无法计量的费用明确说明 | [额度与运行限制](b3-execution/quotas-and-limits.md)         |
| B3-D06 | 暂停阻止新后台工作并请求安全停止在途工作，恢复由用户明确触发       | [暂停与恢复工作](b3-execution/pause-and-resume.md)          |
| B3-D07 | 中断后先核对，只自动重试确定安全的步骤，未知外部结果不盲目重跑     | [故障恢复与重试](b3-execution/recovery-and-retries.md)      |
| B3-D08 | 业务事实以业务库为准。关闭的 Run 默认保留 30 天历史，用于排障      | [业务记录与流程历史保留](b3-execution/history-retention.md) |

D01–D07 由用户于 2026-11-18 确认。原话：“ok，那就采用 Temporal，B3 其余部分按你前面六条建议来，先整理到文档里，具体实现和验证后续再做，企业版细节先不展开。”D02–D07 对应当时的六条建议。D08 是 2026-11-20 对历史保留期和灾后接续的补充。[选型确认](../../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) · [补充决议](../decisions/2026-11-19-to-20.md#2026-11-20)

## 直接沿用的产品与地基

- [产品原文](../../product-concepts-and-boundaries.md)的任务八种状态、三种验收方式、交接与回流、由我接手、派出时固定版本、额度及自动提额规则继续有效。执行结束不等于验收通过；用户普通对话不受后台工作额度限制。
- 助手绑定私有环境，每个团队有独立默认环境。同团队员工可共用。任务绑定实际执行主体、Node 和环境，其他归属的环境不能充当故障备用目标。[NODE-D14](../foundation/a2-teloa-node/default-environments.md)
- 沿用 B2 的工具授权、直接执行/每次确认、单独委托代批及审批失效规则。恢复后核对当前有效授权；Shell 按普通工具授权，不分析内部命令脚本或在本层做网络访问控制。
- [A7 升级与恢复](../foundation/a7-upgrade-and-recovery.md)允许维护窗口，先妥善处理在途工作；程序回退、数据恢复和任务接续分别判断。本次重构不接续旧系统任务。

## 后续分工与实施边界

执行接口、标识映射和 Node 消息已列入[开工前的四份设计](../../architecture-design.md#开工前的四份设计)。首批实现验证状态同步、在途恢复和资源消耗。

| 所属议题                                                                                              | 继续处理的内容                                                               |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [B5 事件与调度](b5-events-scheduling-and-notifications.md)                                            | 持续计划的触发、错过时间点如何处理、事件与通知；沿用本议题已定编排与暂停原则 |
| [C5 任务与交接](../modules/c5-tasks-and-handoffs.md)、[B8 提示词与评测](b8-prompts-and-evaluation.md) | 验收标准的具体表达、自检、交接与评测；不重议已经确认的验收责任               |
| 对应实施变更                                                                                          | Temporal 接入、可信 Worker、Node 协议、状态与消费记录、启动停止及恢复验证    |

其他能力的范围与实施时点见[实施条件](../implementation-conditions.md)。
