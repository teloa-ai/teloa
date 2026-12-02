# 软件架构设计总览

本页索引各架构议题、已确认范围和实施条件。架构按地基、平台核心、业务模块和入口归类。项目其他文档见[文档导航](index.md)。

[整体架构图与 UML 时序图](architecture/diagrams/index.md)按一次请求经过哪些组件组织。部署图、领域关系图和首个安全运营团队的业务时序也可从这里找到。

## 阅读约定

- 产品依据以[产品概念与边界](product-concepts-and-boundaries.md)的已定条款为准，[定稿摘要](product-concepts-summary.md)用于定位；架构讨论不自动改变产品结论。
- 每项议题分别记录已定结论、候选建议、待决事项及确认来源。“设计已定”“代码已实现”“本轮验证通过”分别判断。
- 原现状盘点迁入[历史实现快照](architecture/baseline-snapshot.md)，保留代码基线和日期。旧技术说明与验收报告从 Git 查询，不作为新架构的默认定案。
- 详细方案和讨论写在对应议题文件；议题内出现可独立讨论的专题时，建立以议题编号开头的英文专题文件或专题目录并互相链接，避免重新堆成大文档。
- 各项确认汇总到[决议索引](architecture/decisions.md)，过程依据与验证留在对应 [OpenSpec 变更](../openspec/changes)。具体流程见[开发流程](development-workflow.md)。

## 当前进度

A0–A8、B0–B8、C1–C11 已按所列范围定稿。D1 网页工作台、D3 网页语音输入和 D5 对外长任务交付已定。D2 的 IM 对接、D4 员工电脑，以及 D3 的通话与硬件配对暂缓。D6 跨部署互通按企业版预留。先通过[骨架工程验收](architecture/foundation/a7-skeleton-milestone.md)，首个可用里程碑为[安全运营闭环](architecture/foundation/a7-first-delivery.md)。[实施条件](architecture/implementation-conditions.md)与[决议索引](architecture/decisions.md)分别记录何时实施和决定来源。

[社区版重构总计划](architecture/foundation/a7-refactor-plan/index.md)列出各批依赖。下表记录设计结论与启动条件。实际交付进度分别见[已归档的工程骨架验收](../openspec/changes/archive/2026-11-25-establish-execution-skeleton/verification.md)、[后端与安全运营闭环](../openspec/changes/archive/2026-12-02-integrate-community-backend/tasks.md)和[工作台逐页验收](../openspec/changes/archive/2026-12-02-migrate-workbench-interface/tasks.md)。

<a id="讨论顺序"></a>

## 跨模块阅读

设计或改动业务团队时，从 [C1 团队归属](architecture/modules/c1-workspaces-and-teams.md) 与 [C10 的 12 类资源](architecture/modules/c10-distribution/team-package-resources.md)进入。团队规则由业务包定义，平台的通用数据能力见 [C8](architecture/modules/c8-business-data.md)。跨模块实现同时核对下列四份契约。

## 开工前的四份设计

| 设计                                                                             | 开工时用来对齐什么                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [B0 领域关系、编号和状态](architecture/core/b0-domain-contract.md)               | 业务对象、执行身份、八种任务状态和服务端可见范围检查。     |
| [A1 Teloa 执行接口](architecture/foundation/a1-execution-contract.md)            | 开始、查询、取消、申请与处理审批，进度和终态。             |
| [A2 平台与 Node 协议](architecture/foundation/a2-teloa-node/node-protocol.md)    | 配对认证、去重与连续回执、断线补发、文件传输以及结果核对。 |
| [D1 平台工作台与可见对话](architecture/entrypoints/d1-workbench-architecture.md) | 独立工作台、环境面板与侧聊、共享 SSE 和离线历史。          |

## 地基

| 编号 | 议题                                                                                         | 前置议题             | 设计状态                                 |
| ---- | -------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------- |
| A0   | [架构原则、质量目标和容量假设](architecture/foundation/a0-principles-and-quality.md)         | —                    | 设计量级、容量实测方法与组件选用原则已定 |
| A1   | [执行引擎：和 DSH、Cordis 的关系](architecture/foundation/a1-execution-engine.md)            | A0                   | 平台宿主、执行接口与引擎升级边界已定     |
| A2   | [部署形态和运行拓扑](architecture/foundation/a2-deployment-topology.md)                      | A0、A1               | 本机 pnpm、Compose 及环境归属已定        |
| A3   | [数据和存储](architecture/foundation/a3-data-and-storage.md)                                 | A0、A1、A2           | 存储、备份恢复与升级边界已定             |
| A4   | [身份与工作空间（社区版）](architecture/foundation/a4-identity-and-tenancy.md)               | A0、A2、A3           | 原则已定稿                               |
| A5   | [安全底座](architecture/foundation/a5-security-foundation.md)                                | A1、A2、A3、A4       | 原则已定，低优先级专项待明确开发指示     |
| A6   | [工程结构和 AI 开发规范](architecture/foundation/a6-project-structure-and-ai-development.md) | A1（引擎与组装边界） | 职责分包、依赖方向与质量工具已定         |
| A7   | [重构交付与后续升级](architecture/foundation/a7-release-and-upgrades.md)                     | A3、A4、A6           | 重构范围、里程碑与发行要求已定           |
| A8   | [社区版和企业版的代码边界](architecture/foundation/a8-edition-boundaries.md)                 | A1、A4、A6           | 社区版代码边界已定，企业版细节延后       |

## 平台核心

| 编号 | 议题                                                                                | 前置议题   | 设计状态                                |
| ---- | ----------------------------------------------------------------------------------- | ---------- | --------------------------------------- |
| B0   | [核心领域模型、可见范围和状态](architecture/core/b0-domain-model.md)                | A3、A4     | 领域关系、状态与授权入口已定            |
| B1   | [资源、版本和变更](architecture/core/b1-resource-versioning.md)                     | A3、A4、B0 | 原则已定，第 2、3 项按明确需求启动      |
| B2   | [授权和审批](architecture/core/b2-authorization-and-approval.md)                    | A4、A5、B1 | 授权、审批与接管规则已定                |
| B3   | [执行运行时：任务执行、额度、暂停和恢复](architecture/core/b3-execution-runtime.md) | A1、A3、B2 | Temporal 编排与历史保留规则已定         |
| B4   | [上下文、资料检索和记忆](architecture/core/b4-context-and-memory.md)                | A3、B1、B6 | 上下文、检索及记忆边界已定              |
| B5   | [事件、调度和通知](architecture/core/b5-events-scheduling-and-notifications.md)     | A3、B3     | 事件触发、补数据与补动作规则已定        |
| B6   | [模型接入](architecture/core/b6-model-integration.md)                               | A1、A2、B3 | Agent 与平台辅助模型的调用边界已定      |
| B7   | [可观测性和操作记录](architecture/core/b7-observability-and-audit.md)               | A3、A4     | 操作记录、运行诊断与 Agent 观察边界已定 |
| B8   | [提示词、评测和 AI 质量](architecture/core/b8-prompts-and-evaluation.md)            | A6、B6     | 评测范围与验收要求已定                  |

## 业务模块

| 编号 | 议题                                                                                  | 前置议题       | 设计状态                           |
| ---- | ------------------------------------------------------------------------------------- | -------------- | ---------------------------------- |
| C1   | [工作空间和业务团队](architecture/modules/c1-workspaces-and-teams.md)                 | A3、A4、B0、B1 | 团队归属、示例与归档后接活规则已定 |
| C2   | [员工和员工模板](architecture/modules/c2-employees-and-templates.md)                  | B1、B2         | 员工与模板规则已定                 |
| C3   | [Teloa 助手](architecture/modules/c3-teloa-assistant.md)                              | B2、B4、B5     | 助手职责与授权已定                 |
| C4   | [对话和协作群](architecture/modules/c4-conversations-and-groups.md)                   | B3、B4         | 对话归属与群历史已定               |
| C5   | [任务、验收和交接](architecture/modules/c5-tasks-and-handoffs.md)                     | B2、B3、B8     | 交接、定稿验收与独立复核规则已定   |
| C6   | [项目](architecture/modules/c6-projects.md)                                           | B2、B3、B4     | 项目协作与验收已定                 |
| C7   | [持续计划和任务模板](architecture/modules/c7-plans-and-task-templates.md)             | B3、B5         | 触发与生效规则已定                 |
| C8   | [业务数据](architecture/modules/c8-business-data.md)                                  | A3、B1、B2、B5 | 职责与存储原则已定                 |
| C9   | [应用、技能和平台扩展](architecture/modules/c9-applications-skills-and-extensions.md) | A5、B1、B2     | 三项能力使用原则已定               |
| C10  | [市场和分发](architecture/modules/c10-marketplace-and-distribution.md)                | A5、B1         | 首版分发范围已定                   |
| C11  | [资料、记忆和成果](architecture/modules/c11-knowledge-memory-and-deliverables.md)     | A3、B1、B4     | 资料来源、保留与定稿发布规则已定   |

## 入口

| 编号 | 议题                                                                                         | 前置议题 | 设计状态                         |
| ---- | -------------------------------------------------------------------------------------------- | -------- | -------------------------------- |
| D1   | [网页工作台](architecture/entrypoints/d1-web-workbench.md)                                   | A1、A6   | 网页工作台、项目工作区及侧聊已定 |
| D2   | [IM 渠道（产品议题 15）](architecture/entrypoints/d2-im-channels.md)                         | A4、B5   | 用户明确需要时再启动             |
| D3   | [语音和硬件设备（议题 12 的一部分）](architecture/entrypoints/d3-voice-and-devices.md)       | B6       | 网页输入已定，其余暂缓           |
| D4   | [员工各自的电脑（议题 12 的一部分）](architecture/entrypoints/d4-employee-environments.md)   | A2、A5   | 暂缓，用户明确需要时再讨论和开发 |
| D5   | [对外接口和 SDK](architecture/entrypoints/d5-api-and-sdk.md)                                 | A4、B3   | 长任务交付已定稿                 |
| D6   | [本地和云端互通（企业版，预留）](architecture/entrypoints/d6-deployment-interoperability.md) | A2、A4   | 企业版预留，有明确需求时再讨论   |

## 配套索引

- [历史实现快照](architecture/baseline-snapshot.md)：讨论前的代码基线与风险盘点。
- [产品与架构对照](architecture/product-mapping.md)：每项产品结论由哪些议题承接。
- [技术与产品取舍](architecture/product-tradeoffs.md)：按原问题追溯已定方向、按需事项与待测指标。
- [架构决议索引](architecture/decisions.md)：确认来源、范围与后续替代关系。
