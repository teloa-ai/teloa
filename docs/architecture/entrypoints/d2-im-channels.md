# D2 IM 渠道（产品议题 15）

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

**IM 对接暂缓**（D2-D01，2026-11-18）。只有用户明确提出需要对接 IM，才展开具体设计并安排开发。[确认记录](../../../openspec/changes/archive/2026-11-18-defer-im-integration/design.md#决策记录)

前置议题：[A4](../foundation/a4-identity-and-tenancy.md)、[B5](../core/b5-events-scheduling-and-notifications.md)。

## 产品依据

产品 2.12 定义了渠道，7.6 第 10 条记录了社区版的身份边界。[产品概念与边界](../../product-concepts-and-boundaries.md)

入口身份映射、消息接收与回复投递归平台，沿用与工作台相同的可见记录。调用引擎的部分通过 Node。[官方入口分工](d1-workbench-architecture.md#官方能力放在哪里)

## 留待有需求时讨论

届时按实际请求确认渠道、谁能发出指令、如何处理群里其他人的发言、哪些操作可以在 IM 中完成，以及通知与每日简报如何投递。没有公网地址的本地部署如何接收消息、是否需要邮件，也仍是开放问题。
