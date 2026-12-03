# 项目文档导航

## 从哪里开始

- 在本机用 pnpm 或 Docker Compose 启动，获取首次登录码并准备团队容器，见[在本机启动社区版](deployment/local-startup.md)。
- 让助手连接 Compose 宿主机或另一台电脑，见[从工作台配对一台电脑](deployment/pair-a-computer.md)。
- 将社区版 Compose 安装恢复到独立环境，见[备份与恢复](deployment/backup-and-recovery.md)。
- 核对当前运行的工作台、平台、Node、Temporal 及数据库结构，见[查看一次安装的版本组合](deployment/release-versions.md)。
- 登录后的「工作台 → 总览」可续办任务、打开最近对话和查看自动化。直接在首页发送问题会进入个人助手主聊。「一起处理」打开当前待办。[首页与待办的操作样本](../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/skeleton-pages.md)
- 从市场导入团队、绑定本团队的账号或授予员工工具权限，见[团队准备操作说明](teams/team-preparation.md)。
- 从工作台或私人助手回复起草资源，核对记录字段、看板和依赖，再采用到指定团队，见[起草并采用团队资源](teams/resource-drafts.md)。
- 调整正式团队的字段名称、视图筛选和看板卡片，见[修改一个团队的台账和看板](teams/team-display-settings.md)。
- 在「需要你」核对员工的工具申请、设置代批条件和收回委托，见[让私人助手代批](teams/delegated-approvals.md)。
- 在「设置 → 个人资料」调整助手与员工使用的[称呼、时区、工作语言和工作时间](teams/personal-settings.md)。
- 界面语言、主题、字体和「关于」入口见[设置工作台的外观和语言](teams/workbench-display.md)。
- 在对话输入框选择业务团队、电脑或容器，再选实际目录，见[为对话选择团队和项目目录](teams/conversation-environments.md)。也可以[查看会话轮次、轨迹与统计](teams/conversation-environments.md#查看轮次轨迹和统计)，或[管理归档对话](teams/conversation-environments.md#重命名归档恢复和删除对话)。
- 在其他页面继续问个人助手、保留或交接输入草稿，见[使用助手小窗](teams/assistant-quick-chat.md)。
- 从对话右侧打开所选机器上的文件、预览或下载固定版本，见[浏览所选环境的文件](teams/environment-files.md)。从助手回复可[查看本轮改动](teams/environment-files.md#查看一轮对话改了哪些文件)。
- 在对话所选的电脑或容器中打开[手动终端](teams/environment-terminals.md)。从消息、文件或终端输出选段提问，见[找回私人侧聊并分享选段](teams/side-chats.md)。
- 从团队进入项目、调整负责人或直接交办任务，见[项目成员、负责人和交办任务](teams/projects.md)。
- 交给另一团队复核并从原记录查看成果，见[跨团队交接](teams/cross-team-handoffs.md)。
- 创建跨团队协作群、核对员工可见的历史和撤回附件，见[使用协作群](teams/group-discussions.md)。
- 在「资料」找回最近阅读、整理收藏与文件夹、固定版本或调整团队检索范围，见[资料版本与团队使用](teams/material-editions.md)。员工、项目和私人助手的记忆入口见[查看和纠正记忆](teams/scoped-memory.md)。
- 选择一版报告、业务记录或对话文件给特定团队或项目，见[成果发布与撤回](teams/artifact-publications.md)。

- 看平台、Teloa Node 和数据分别在哪里，从[整体架构图](architecture/diagrams/index.md#整体架构)开始。对话、审批、交接等流程可按问题查[UML 时序图](architecture/diagrams/index.md#按问题找图)。
- 对照[本机 pnpm 与 Compose](architecture/foundation/a2-deployment-topology.md#两种平台启动方式a2-d08)、[对话里的环境与项目工作区](architecture/entrypoints/d1-conversation-environment.md)及[侧聊的保存和带回](architecture/entrypoints/d1-side-chats.md)。
- 迁移原工作台时，从[逐页清单](architecture/entrypoints/workbench-migration/index.md)定位组件、平台接口和验收，再查[全量迁移任务](../openspec/changes/archive/2026-12-02-migrate-workbench-interface/tasks.md)。
- 安排重构顺序，从[社区版整体计划](architecture/foundation/a7-refactor-plan/index.md)查每批后端模块、对接页面、前置条件和通过标准。
- 查一个产品概念或业务规则，先读[定稿摘要](product-concepts-summary.md)，再到[产品设计目录](product-concepts-and-boundaries.md)打开对应的原文章节。
- 设计或实现模块时，从[软件架构总览](architecture-design.md)进入相应议题。跨模块工作先对齐[四份开工设计](architecture-design.md#开工前的四份设计)，再查[实施条件与术语](architecture/implementation-conditions.md)。
- 开发与验收按[开发流程](development-workflow.md)和[项目协作规则](../AGENTS.md)留档。产品目标、已经实现的行为和实际验证结果分别记录。

模型提供商与密钥设置、对话模型选择、调用记录及每日简报投递见[平台辅助模型和每日简报](teams/auxiliary-models.md)。

## 设计依据与文档职责

| 要找的内容         | 入口及文件归属                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 产品定义和使用流程 | [产品设计目录](product-concepts-and-boundaries.md)是正式入口。`product/concepts/` 放概念与边界，`product/` 下的专题解释[用户入口](product/user-workflows.md)、[重构](product/reconstruction.md)和[社区版开箱](product/community-edition.md)。                                                                                                            |
| 产品决定及由来     | [产品复核](product/review/work-scenarios.md)保存在 `product/review/`，逐项解释验收、交接和归属。`product/decisions/` 保留[初始决议](product/decisions/product-baseline.md)和[后续决定](product/decisions/architecture-alignment.md)。                                                                                                                    |
| 架构设计           | `architecture/foundation/` 放 [A 层地基](architecture-design.md#地基)，`core/` 放 [B 层平台核心](architecture-design.md#平台核心)，`modules/` 放 [C 层业务模块](architecture-design.md#业务模块)，`entrypoints/` 放 [D 层用户与系统入口](architecture-design.md#入口)。                                                                                  |
| 产品如何落到架构   | [产品与架构对照](architecture/product-mapping.md)、[技术取舍](architecture/product-tradeoffs.md)和[架构决议](architecture/decisions.md)分别回答由谁负责、取舍如何定、决定来自哪里。                                                                                                                                                                      |
| 业务团队包         | [12 类资源](architecture/modules/c10-distribution/team-package-resources.md)及[导入与分享](architecture/modules/c10-distribution/file-import-and-sharing.md)是平台通用规则。各团队的设计在 `teams/<team>/`，安全运营分别定义[告警分诊与调查单](teams/security-operations/triage.md)和[补证与看板](teams/security-operations/evidence-and-dashboard.md)。 |
| 开工与交付         | [工程规范](architecture/foundation/a6-project-structure-and-ai-development.md)与[质量工具](architecture/foundation/a6-code-quality-tooling.md)。先过[工程骨架](architecture/foundation/a7-skeleton-milestone.md)，再验[安全运营](architecture/foundation/a7-first-delivery.md)。[旧部件复用](architecture/foundation/a7-reconstruction-boundary.md)      |

## 架构逐项讨论与历史查询

核对旧实现时，先看有日期与提交号的[产品用词盘点](product/history/terminology-baseline.md)和[历史架构快照](architecture/baseline-snapshot.md)。2026-11-15 移出的旧技术说明、验收报告和业务包旧方案保存在 Git 历史中。

当前实施范围见[活动变更](../openspec/changes)。已经归档的讨论、确认与测试证据保存在[OpenSpec 归档](../openspec/changes/archive)，现行协作要求见[正式规范](../openspec/specs)。

## 维护约定

- 产品条款在对应专题修改，同时更新摘要和受影响的决议。保留产品总入口与已有章节书签，现行文档尽量直接链接到条款。
- 架构按议题分类，较长的专题继续拆分。业务包特有的规则写入团队目录，平台议题记录可复用的能力与边界。
- 文件和目录使用小写英文名和连字符。新增、迁移或改标题后，同时核对本地链接、标题锚点和导航可达性。
- README、外部文档站与市场资料各自维护。README 的旧规划及早期链接按既有约定留待单独同步。
