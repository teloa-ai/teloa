# B7 可观测性和操作记录

[架构总览](../../architecture-design.md) · [产品 7.3 操作记录](../../product/review/workspace-and-activity.md#73-第-4-个词操作记录已定保留实施优先级低) · [本轮确认记录](../../../openspec/changes/archive/2026-11-18-finalize-b7-observability/design.md#决策记录)

**架构方向已定（2026-11-18）。** 用户从平台操作记录查业务结果，部署者从平台和 Teloa Node 的运行诊断查故障，Agent 每轮的执行轨迹与上下文观察优先复用 DSH 和 `dsh-context`。

| 决议                                                                   | 定稿方向                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [B7-D01 平台操作记录](b7-observability/operation-records.md)           | 从审批、执行和外部回执汇成可追溯的只读时间线，保留实际结果与必要摘要。           |
| [B7-D02 平台和 Node 运行诊断](b7-observability/runtime-diagnostics.md) | 用执行编号关联两端的结构化日志，分别报告平台、Node 和模型请求的状态。            |
| [B7-D03 技术日志和诊断导出](b7-observability/logs-and-exports.md)      | 技术日志按时间或容量轮转，用户在自己的部署内按范围生成脱敏诊断包。               |
| [B7-D04 Agent 可观测性](b7-observability/agent-observability.md)       | 执行轨迹优先复用 DSH，上下文分析优先复用 `dsh-context`。平台关联执行与原生会话。 |

原则层面已收口。统一操作记录沿用产品的低优先级，安全记录和外部上报等专项按 A5 的条件实施。完整插件面板接入新工作台留待后续讨论。具体实现和运行验证随相应变更开展。[实施条件](../implementation-conditions.md)
