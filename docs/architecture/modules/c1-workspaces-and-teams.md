# C1 工作空间和业务团队

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A3](../foundation/a3-data-and-storage.md)、[A4](../foundation/a4-identity-and-tenancy.md)、[B0](../core/b0-domain-model.md)、[B1](../core/b1-resource-versioning.md)。

## 范围

通用团队、未加入团队的资源、团队的子模块、导入导出、归档和删除、「看看示例」的示例团队；代码里的 `scope`、`space`、`industry` 收拢成 `team`

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.1–2.3、2.19、6.2、7.6 第 3 条。

## 待讨论问题

团队和工作空间的表结构；`scope` 怎么迁；删团队时清掉哪些；示例团队怎么和真实数据分开、一键删干净
