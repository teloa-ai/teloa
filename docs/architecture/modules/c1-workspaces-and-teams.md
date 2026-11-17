# C1 工作空间和业务团队

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A3](../foundation/a3-data-and-storage.md)、[A4](../foundation/a4-identity-and-tenancy.md)、[B0](../core/b0-domain-model.md)、[B1](../core/b1-resource-versioning.md)。

## 范围

通用团队、未加入团队的资源、团队的子模块、导入导出、归档和删除、「看看示例」的示例团队；代码里的 `scope`、`space`、`industry` 收拢成 `team`

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.1–2.3、2.19、6.2、7.6 第 3 条。

## 已定节点关系

按 [NODE-D04](../foundation/a2-teloa-node/execution-and-data.md#团队员工与任务node-d04)，团队、员工和 Teloa Node 分别表示业务组织、执行身份和运行资源，不固定一一对应。团队可设置默认节点，任务开始绑定实际节点；平台业务权限不因共用 Node 自动共享；按 [NODE-D11](../foundation/a2-teloa-node/alignment-review.md#同团队共享环境node-d11)，同团队员工可共用执行环境，环境内文件、会话与可访问凭据不承诺按员工隔离。这不自动允许跨团队共用可读写环境。其余团队领域设计继续按本议题推进。

## 待讨论问题

团队和工作空间的新模型与表结构；按 A6/A7 清理旧 `scope` 命名和接线，不迁旧数据；删团队时清掉哪些；示例团队怎么和真实数据分开、一键删干净
