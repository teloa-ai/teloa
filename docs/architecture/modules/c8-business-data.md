# C8 业务数据

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A3](../foundation/a3-data-and-storage.md)、[B1](../core/b1-resource-versioning.md)、[B2](../core/b2-authorization-and-approval.md)。

## 范围

记录类型、业务记录和版本、数据源和同步、业务视图、业务动作、看板、业务修改、看板 SQL

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.16。

## 待讨论问题

业务记录怎么存、员工提交修改到用户采用的流程如何衔接。采用权沿用 B2-D01：初期仍由用户采用，不新增 AI 自动采用；保留产品 2.16 已有的授权直接录入与同步路径。
