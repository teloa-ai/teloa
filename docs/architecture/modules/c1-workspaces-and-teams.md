# C1 工作空间和业务团队

[架构总览](../../architecture-design.md) · [产品原文 2.1](../../product-concepts-and-boundaries.md#21-业务团队) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

**C1 已定稿（2026-11-19），待实施。** 工作空间、团队归属及资源生命周期沿用产品原文。用户补充确认了从示例团队开始正式工作的规则。

前置议题：[A3](../foundation/a3-data-and-storage.md)、[A4](../foundation/a4-identity-and-tenancy.md)、[B0](../core/b0-domain-model.md)、[B1](../core/b1-resource-versioning.md)。

## 工作空间、团队与资源

社区版每个部署只有一个工作空间。初始化时创建空的通用团队，可以改名，始终保留。员工只属于一个业务团队。应用、技能、资料和任务模板可以加入多个团队，团队只能使用明确加给自己的资源。单独保存的资源标「未加入团队」，加入后才在相应团队使用。[工作空间](../../product-concepts-and-boundaries.md#工作空间已定) · [通用团队](../../product-concepts-and-boundaries.md#22-通用团队) · [未加入团队的资源](../../product-concepts-and-boundaries.md#23-未加入团队的资源)

团队管理自己的员工、应用、技能、资料、业务数据及其设置、持续计划和任务模板。项目和协作群分别列为「参与的项目」「相关的群」。员工承办的任务归该员工所在团队。Teloa 助手承办的任务归对话选定的团队，未选时归通用团队。[产品 2.1](../../product-concepts-and-boundaries.md#21-业务团队) · [工作归属](../../product-concepts-and-boundaries.md#第-3-条没选团队时对话和任务算哪个团队的已定)

## 从示例团队开始正式工作（C1-D01）

「看看示例」添加一个标着「示例」的独立团队，带示例记录和看板。用户要办理真实业务时，另建正式团队，只带设置和定义，例如记录类型和看板布局。示例记录、试跑任务和报告留在示例团队。真实账号和数据源在正式团队绑定。此后仍可一键整体移除示例团队，正式团队可以继续使用自己的配置。[产品 6.2](../../product-concepts-and-boundaries.md#从示例团队开始正式工作)

## 导入导出与归档

团队导出可供导入的设置和定义，业务记录、账号和凭据留在原处。回退设置时业务记录保留。归档后团队从默认列表隐藏，可以取消归档。卸载时先处理在途工作，再归档数据。永久清除由用户单独确认，操作记录摘要按既定规则保留。[产品 2.18](../../product-concepts-and-boundaries.md#218-添加版本和状态的用词议题-4已定) · [A3 数据和存储](../foundation/a3-data-and-storage.md#已定原则)

## 已定节点关系

团队、员工和 Teloa Node 分别表示业务组织、执行身份和运行资源。团队可设置默认节点，任务开始时绑定实际节点。平台按业务权限检查访问。同团队员工可以共用执行环境，环境内的文件、会话和可访问凭据受系统权限约束。这项约定只适用于同团队共享环境。[NODE-D04](../foundation/a2-teloa-node/execution-and-data.md#团队员工与任务node-d04) · [NODE-D11](../foundation/a2-teloa-node/alignment-review.md#同团队共享环境node-d11)

新实现统一使用 `team`。工作空间和团队的表结构随模块实施设计，按 A6、A7 清理旧 `scope`、`space`、`industry` 命名和接线，旧数据不迁入新模型。[A6 工程规范](../foundation/a6-project-structure-and-ai-development.md) · [A7 重构边界](../foundation/a7-reconstruction-boundary.md)
