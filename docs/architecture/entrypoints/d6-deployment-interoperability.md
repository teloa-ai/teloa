# D6 本地和云端互通（企业版，预留）

[架构总览](../../architecture-design.md) · [产品原文 1.5](../../product-concepts-and-boundaries.md#本地和云端部署互通) · [确认记录](../../../openspec/changes/archive/2026-11-19-defer-d4-and-d6-entrypoints/design.md#决策记录)

**D6 按企业版预留（D6-D01，2026-11-19）。** 社区版各部署保持独立。本地和云端两套部署之间怎么连接、交换哪些数据，等企业版有明确需求时再讨论。

## 部署与节点的边界

社区版每个部署有自己的工作空间、团队、资料和记录。A2-D06 仅预留部署标识、数据归属和通信边界，具体标识格式与同步协议留待企业版设计。[A2 部署拓扑](../foundation/a2-deployment-topology.md#已定原则) · [A4 社区版身份与工作空间](../foundation/a4-identity-and-tenancy.md)

同一套平台可以通过已配对、获授权的远端 Teloa Node 执行任务。例如云端平台使用本地 Node 时，任务和业务记录仍归发起任务的那套平台。这条执行链路沿用 Node 的接入规则。[节点执行与数据归属](../foundation/a2-teloa-node/execution-and-data.md)
