# D2 IM 渠道（产品议题 15）

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A4](../foundation/a4-identity-and-tenancy.md)、[B5](../core/b5-events-scheduling-and-notifications.md)。

## 范围

谁能通过 IM 说话；IM 群里别人的发言怎么处理；IM 里能做什么；通知和每日简报怎么发到 IM；要不要做邮件

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.12、7.6 第 10 条。

入口身份映射、消息接收与回复投递归平台，沿用与工作台相同的可见记录。调用引擎的部分通过 Node。[官方入口分工](d1-workbench-architecture.md#官方能力放在哪里)

## 待讨论问题

产品议题 15 还没定，和架构一起讨论；本地部署没有公网地址时，IM 的消息怎么收进来
