# 软件架构设计总览

状态：逐项讨论中。每个议题独立成文，按地基、平台核心、业务模块和入口归类；本文件只保留阅读约定、目录和进度。文档入口见[项目导航](index.md)。

## 阅读约定

- 产品依据以[产品概念与边界](product-concepts-and-boundaries.md)的已定条款为准，[定稿摘要](product-concepts-summary.md)用于定位；架构讨论不自动改变产品结论。
- 每项议题分别记录已定结论、候选建议、待决事项及确认来源。“设计已定”“代码已实现”“本轮验证通过”分别判断。
- 原现状盘点迁入[历史实现快照](architecture/baseline-snapshot.md)，保留代码基线和日期。旧技术说明与验收报告从 Git 查询，不作为新架构的默认定案。
- 详细方案和讨论写在对应议题文件；议题内出现可独立讨论的专题时，建立以议题编号开头的英文专题文件或专题目录并互相链接，避免重新堆成大文档。
- 各项确认汇总到[决议索引](architecture/decisions.md)，过程依据与验证留在对应 [OpenSpec 变更](../openspec/changes)。具体流程见[开发流程](development-workflow.md)。

## 当前进度

A0–A8、B0–B8、[C4 对话和协作群](architecture/modules/c4-conversations-and-groups.md)、[C5 交接与验收](architecture/modules/c5-tasks-and-handoffs.md)、[C7 持续计划](architecture/modules/c7-plans-and-task-templates.md)、[C8 业务数据](architecture/modules/c8-business-data.md)和 [C11 资料、记忆和成果](architecture/modules/c11-knowledge-memory-and-deliverables.md)已按各议题确认的范围定稿。[D3 网页语音输入](architecture/entrypoints/d3-voice-and-devices.md)已定，语音通话和硬件配对暂缓。[D1 网页工作台](architecture/entrypoints/d1-web-workbench.md)的入口与首批验收范围、[D5 对外长任务交付](architecture/entrypoints/d5-api-and-sdk.md)均已定稿。首个可用里程碑是[安全运营闭环](architecture/foundation/a7-first-delivery.md)。实施时点和统一术语见[架构实施条件](architecture/implementation-conditions.md)，历史确认按[决议索引](architecture/decisions.md)查阅。

## 讨论顺序

C8、C5、C7、C4 和 C11 在 B5 之后分别完成讨论。平台核心议题已讨论至 [B8 提示词、评测和 AI 质量](architecture/core/b8-prompts-and-evaluation.md)，其余议题的进度见下表。

## 开工前的四份设计

| 设计                                                                             | 开工时用来对齐什么                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [B0 领域关系、编号和状态](architecture/core/b0-domain-contract.md)               | 业务对象、执行身份、八种任务状态和服务端可见范围检查。     |
| [A1 Teloa 执行接口](architecture/foundation/a1-execution-contract.md)            | 开始、查询、取消、申请与处理审批，进度和终态。             |
| [A2 平台与 Node 协议](architecture/foundation/a2-teloa-node/node-protocol.md)    | 配对认证、稳定指令号、去重、连续回执、断线补发与结果核对。 |
| [D1 平台工作台与可见对话](architecture/entrypoints/d1-workbench-architecture.md) | 独立 React 工作台、HTTP/SSE、离线历史和官方入口分工。      |

## 地基

| 编号 | 议题                                                                                         | 前置议题             | 状态                                           |
| ---- | -------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------- |
| A0   | [架构原则、质量目标和容量假设](architecture/foundation/a0-principles-and-quality.md)         | —                    | 原则已定稿；容量目标待实测，具体选型分议题推进 |
| A1   | [执行引擎：和 DSH、Cordis 的关系](architecture/foundation/a1-execution-engine.md)            | A0                   | 原则及执行接口已定                             |
| A2   | [部署形态和运行拓扑](architecture/foundation/a2-deployment-topology.md)                      | A0、A1               | 原则已定稿；Node 架构已补充，运行改造待实施    |
| A3   | [数据和存储](architecture/foundation/a3-data-and-storage.md)                                 | A0、A1、A2           | 原则已定稿；存储改造、迁移与恢复验收待实施     |
| A4   | [身份与工作空间（社区版）](architecture/foundation/a4-identity-and-tenancy.md)               | A0、A2、A3           | 原则已定稿                                     |
| A5   | [安全底座](architecture/foundation/a5-security-foundation.md)                                | A1、A2、A3、A4       | 原则已定稿；低优先级专项待明确开发指示         |
| A6   | [工程结构和 AI 开发规范](architecture/foundation/a6-project-structure-and-ai-development.md) | A1（引擎与组装边界） | 原则已定稿；实现细节随功能补充，代码重构未开始 |
| A7   | [重构交付与后续升级](architecture/foundation/a7-release-and-upgrades.md)                     | A3、A4、A6           | 原则已定稿；重构、发行与升级改造及验收待实施   |
| A8   | [社区版和企业版的代码边界](architecture/foundation/a8-edition-boundaries.md)                 | A1、A4、A6           | 原则已定稿；运行改造与企业功能细节延后         |

## 平台核心

| 编号 | 议题                                                                                | 前置议题   | 状态                                            |
| ---- | ----------------------------------------------------------------------------------- | ---------- | ----------------------------------------------- |
| B0   | [核心领域模型、可见范围和状态](architecture/core/b0-domain-model.md)                | A3、A4     | 领域关系、状态与授权入口已定                    |
| B1   | [资源、版本和变更](architecture/core/b1-resource-versioning.md)                     | A3、A4、B0 | 原则已定稿；第 2、3 项待用户明确需求才开发      |
| B2   | [授权和审批](architecture/core/b2-authorization-and-approval.md)                    | A4、A5、B1 | 五项原则已定稿；运行实现未开始                  |
| B3   | [执行运行时：任务执行、额度、暂停和恢复](architecture/core/b3-execution-runtime.md) | A1、A3、B2 | Temporal 与六项原则已定；实现和运行验证后续再做 |
| B4   | [上下文、资料检索和记忆](architecture/core/b4-context-and-memory.md)                | A3、B1、B6 | 四项方向已定，实现与效果验证后续进行            |
| B5   | [事件、调度和通知](architecture/core/b5-events-scheduling-and-notifications.md)     | A3、B3     | 五项方向已定，运行验证后续进行                  |
| B6   | [模型接入](architecture/core/b6-model-integration.md)                               | A1、A2、B3 | 四项方向已定，待实施验证                        |
| B7   | [可观测性和操作记录](architecture/core/b7-observability-and-audit.md)               | A3、A4     | 三项方向与 Agent 观察边界已定，待实施验证       |
| B8   | [提示词、评测和 AI 质量](architecture/core/b8-prompts-and-evaluation.md)            | A6、B6     | 四项方向已定，实施与评测后续进行                |

## 业务模块

| 编号 | 议题                                                                                  | 前置议题       | 状态                         |
| ---- | ------------------------------------------------------------------------------------- | -------------- | ---------------------------- |
| C1   | [工作空间和业务团队](architecture/modules/c1-workspaces-and-teams.md)                 | A3、A4、B0、B1 | 待排期                       |
| C2   | [员工和员工模板](architecture/modules/c2-employees-and-templates.md)                  | B1、B2         | 待排期                       |
| C3   | [Teloa 助手](architecture/modules/c3-teloa-assistant.md)                              | B2、B4、B5     | 待排期                       |
| C4   | [对话和协作群](architecture/modules/c4-conversations-and-groups.md)                   | B3、B4         | 对话归属与群历史已定，待实施 |
| C5   | [任务、验收和交接](architecture/modules/c5-tasks-and-handoffs.md)                     | B2、B3、B8     | 交接与验收原则已定，待实施   |
| C6   | [项目](architecture/modules/c6-projects.md)                                           | B2、B3、B4     | 待排期                       |
| C7   | [持续计划和任务模板](architecture/modules/c7-plans-and-task-templates.md)             | B3、B5         | 触发与生效规则已定，待实施   |
| C8   | [业务数据](architecture/modules/c8-business-data.md)                                  | A3、B1、B2、B5 | 职责与存储原则已定，待实施   |
| C9   | [应用、技能和平台扩展](architecture/modules/c9-applications-skills-and-extensions.md) | A5、B1、B2     | 待排期                       |
| C10  | [市场和分发](architecture/modules/c10-marketplace-and-distribution.md)                | A5、B1         | 待排期                       |
| C11  | [资料、记忆和成果](architecture/modules/c11-knowledge-memory-and-deliverables.md)     | A3、B1、B4     | 来源、保留与复核已定，待实施 |

## 入口

| 编号 | 议题                                                                                         | 前置议题 | 状态                     |
| ---- | -------------------------------------------------------------------------------------------- | -------- | ------------------------ |
| D1   | [网页工作台](architecture/entrypoints/d1-web-workbench.md)                                   | A1、A6   | 设计已定，运行验收待实施 |
| D2   | [IM 渠道（产品议题 15）](architecture/entrypoints/d2-im-channels.md)                         | A4、B5   | 用户明确需要时再启动     |
| D3   | [语音和硬件设备（议题 12 的一部分）](architecture/entrypoints/d3-voice-and-devices.md)       | B6       | 网页输入已定，其余暂缓   |
| D4   | [员工各自的电脑（议题 12 的一部分）](architecture/entrypoints/d4-employee-environments.md)   | A2、A5   | 待排期                   |
| D5   | [对外接口和 SDK](architecture/entrypoints/d5-api-and-sdk.md)                                 | A4、B3   | 长任务交付已定稿         |
| D6   | [本地和云端互通（企业版，预留）](architecture/entrypoints/d6-deployment-interoperability.md) | A2、A4   | 待排期                   |

## 配套索引

- [历史实现快照](architecture/baseline-snapshot.md)：讨论前的代码基线与风险盘点。
- [产品与架构对照](architecture/product-mapping.md)：每项产品结论由哪些议题承接。
- [技术与产品取舍](architecture/product-tradeoffs.md)：需要结合技术限制继续讨论的问题。
- [架构决议索引](architecture/decisions.md)：确认来源、范围与后续替代关系。
