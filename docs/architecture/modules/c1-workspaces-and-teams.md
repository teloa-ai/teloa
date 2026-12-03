# C1 工作空间和业务团队

[架构总览](../../architecture-design.md) · [产品原文 2.1](../../product/concepts/teams-and-work.md#21-业务团队) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

**C1 的团队归属与示例团队规则已定稿（2026-11-19）。** 从示例添加正式团队、归档后收尾与恢复接活已在社区版验证。[示例与正式团队](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/tasks.md#5-r05-首个可用的安全运营闭环) · [归档与恢复验收](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification.md#2026-11-23--r06-归档期间收尾与恢复接活)

前置议题：[A3](../foundation/a3-data-and-storage.md)、[A4](../foundation/a4-identity-and-tenancy.md)、[B0](../core/b0-domain-model.md)、[B1](../core/b1-resource-versioning.md)。

## 工作空间、团队与资源

社区版每个部署只有一个工作空间。初始化时创建空的通用团队，可以改名，始终保留。员工只属于一个业务团队。应用、技能、资料和任务模板可以加入多个团队，团队只能使用明确加给自己的资源。单独保存的资源标「未加入团队」，加入后才在相应团队使用。[工作空间](../../product/concepts/resources-and-versions.md#工作空间已定) · [通用团队](../../product/concepts/teams-and-work.md#22-通用团队) · [未加入团队的资源](../../product/concepts/teams-and-work.md#23-未加入团队的资源)

团队管理自己的员工、应用、技能、资料、业务数据及其设置、持续计划和任务模板。项目和协作群分别列为「参与的项目」「相关的群」。员工承办的任务归该员工所在团队。Teloa 助手承办的任务归对话选定的团队，未选时归通用团队。[产品 2.1](../../product/concepts/teams-and-work.md#21-业务团队) · [工作归属](../../product/review/task-acceptance.md#第-3-条没选团队时对话和任务算哪个团队的已定)

多个团队采用同一资源版本时，各自保存员工和来源绑定、应用连接的选用、视图筛选和计划设置。看板只展示查看者获准读取的团队数据。单项资源按各自的版本规则采用。整包采用按 [C10 首版导入](c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03)办理。[团队包的 12 类资源](c10-distribution/team-package-resources.md)

## 从示例团队开始正式工作（C1-D01）

创建示例团队会添加一个标着「示例」的独立团队，带示例记录和看板。用户要办理真实业务时，另建正式团队，只带设置和定义，例如记录类型和看板布局。示例记录、试跑任务和报告留在示例团队。真实账号和数据源在正式团队绑定。此后仍可一键整体移除示例团队，正式团队可以继续使用自己的配置。[产品 6.2](../../product/community-edition.md#从示例团队开始正式工作)

## 导入导出与归档

导出团队时可分享设置、定义和允许分发的资料版本。首版整包用于新建团队。重复请求续办原团队，已有团队可从其他包选取资源及依赖。回退设置时业务记录保留。归档后团队从默认列表隐藏，可以取消归档。卸载时先处理在途工作，再归档数据。永久清除由用户单独确认，操作记录摘要按既定规则保留。[C10 导入与分享](c10-distribution/file-import-and-sharing.md) · [产品 2.18](../../product/concepts/resources-and-versions.md#218-添加版本和状态的用词议题-4已定) · [A3 数据和存储](../foundation/a3-data-and-storage.md#已定原则)

## 归档期间如何接活（C1-D02）

归档正式团队后，已经受理的任务可以继续办理、补证和验收。团队暂停接新任务，已启用的告警采集和持续计划也暂停接新活。团队保留原有的启用设置和采集位置。取消归档时按原设置恢复，历史数据从上次成功位置补取，漏掉的派活或外部写入由用户按现有规则选择补办。同一批历史告警不会仅因恢复就自动派活。[B5 补数据和补动作](../core/b5-events/data-backfill.md) · [C6 项目负责人](c6-projects.md)

## 永久清除团队的数据范围

本人从已归档团队的清除预览核对目标团队、受影响数据及当前生命周期版本，再单独确认。清除只处理平台内该团队的私有数据，保留共享资源、已发布的独立副本和操作记录摘要。Node 上的原生会话及工作目录由本人另行处理。[工作文件归属](../foundation/a2-teloa-node/execution-and-data.md) · [确认记录](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/design.md#永久清除团队时的-node-数据)

团队或相关交接仍有未结束的工作时，先让工作收尾。提交时复查所核对的归档版本和影响清单，数据仍被独立工作引用时保留整批。已确认清除的记录立即退出目录，残余的私有文件和定时计划由后台继续回收。确认回执可以按原请求核对，即使团队已从目录移除或 Node 已离线。[清除及接收方复验](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/archived-team-impact.md#确认清除及核对原请求)

## 已定节点关系

任务开始时按团队归属绑定实际目标。平台按主体检查业务权限，同团队员工在获准的共享环境内可访问该环境系统权限允许的文件、会话和凭据。[默认分配](../foundation/a2-teloa-node/default-environments.md) · [任务绑定](../foundation/a2-teloa-node/execution-and-data.md#团队员工与任务node-d04) · [同团队共享](../foundation/a2-teloa-node/alignment-review.md#同团队共享环境node-d11)

新实现统一使用 `team`。工作空间和团队的表结构随模块实施设计，按 A6、A7 清理旧 `scope`、`space`、`industry` 命名和接线，旧数据不迁入新模型。[A6 工程规范](../foundation/a6-project-structure-and-ai-development.md) · [A7 重构边界](../foundation/a7-reconstruction-boundary.md)

## 手动交办时的协调员工

本人可以分别为团队选协调员工、为协作群选主持讨论的协调员工。两处各自保存，可以是不同的人。跨团队群内发起交办时，按本人所选的接收团队找经办人。[协作群的职责](../../product/concepts/teams-and-work.md#28-协作群)

已有工作来源并选定接收团队时，交办表单可预选该团队在岗、能接此项工作的协调员工。本人可以改选，确认后才产生交办。已指名的员工或计划、项目已确定的经办人优先。协调员工缺席或不符合条件时，表单留给本人选人。
