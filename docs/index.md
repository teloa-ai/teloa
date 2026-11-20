# 项目文档导航

这里保留产品设计、架构讨论和开发流程。阅读时先确认文档的状态与适用范围；“设计已定”“代码已实现”“本轮验证通过”是不同的结论。

## 从哪里开始

1. 开发前读根目录 [AGENTS.md](../AGENTS.md) 和 [开发流程](development-workflow.md)。
2. 通过 [产品定稿摘要](product-concepts-summary.md) 定位领域，再读 [产品概念与边界梳理](product-concepts-and-boundaries.md) 对应条款及决议。
3. 从[软件架构设计总览](architecture-design.md)进入对应的独立议题文件，区分“已定”和“建议”。
4. 查阅 [现行规范](../openspec/specs) 与 [活动变更](../openspec/changes)，核对决定、范围、任务和验证记录。
5. 对照当前代码和配置，确认目标与实现之间的差距，再开展工作。

## 设计依据与文档职责

| 入口                                                                                                                                               | 用途                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| [产品原文](product-concepts-and-boundaries.md) · [产品摘要](product-concepts-summary.md)                                                           | 原文保存产品条款及用户决定，摘要定位章节。   |
| [架构议题与进度](architecture-design.md) · [决议索引](architecture/decisions.md)                                                                   | 按 A、B、C、D 查找独立议题、状态和确认来源。 |
| [开工前的四份设计](architecture-design.md#开工前的四份设计) · [实施条件与术语](architecture/implementation-conditions.md)                          | 跨模块接口及触发开发的条件。                 |
| [Teloa Node](architecture/foundation/a2-teloa-node/overview.md) · [扩展隔离](architecture/foundation/a5-extension-isolation.md)                    | 节点接入、可信边界、执行环境及扩展。         |
| [A6 工程规范](architecture/foundation/a6-project-structure-and-ai-development.md) · [检查工具](architecture/foundation/a6-code-quality-tooling.md) | 工程职责、质量与验证约定。                   |
| [安全运营里程碑](architecture/foundation/a7-first-delivery.md) · [旧部件复用与清理](architecture/foundation/a7-reconstruction-boundary.md)         | 首个可用闭环及交付条件。                     |
| [业务团队包的 12 类资源](architecture/modules/c10-distribution/team-package-resources.md)                                                          | 资源的定义、团队配置及跨包采用入口。         |
| [安全运营分诊与调查单](teams/security-operations/triage.md) · [补证与看板](teams/security-operations/evidence-and-dashboard.md)                    | 新架构首个业务团队包的正式设计。             |
| [B4 上下文、资料检索和记忆](architecture/core/b4-context-and-memory.md)                                                                            | 四项定稿方向与专题入口。                     |
| [B5 事件、调度和通知](architecture/core/b5-events-scheduling-and-notifications.md)                                                                 | 五项定稿方向，含补数据与补动作的边界。       |
| [B6 模型接入](architecture/core/b6-model-integration.md)                                                                                           | 主模型、辅助能力、可配置退避与用量计量。     |
| [B7 可观测性和操作记录](architecture/core/b7-observability-and-audit.md)                                                                           | 平台操作记录、Node 诊断与 Agent 观察的分工。 |
| [B8 提示词、评测和 AI 质量](architecture/core/b8-prompts-and-evaluation.md)                                                                        | 提示词归属、核验、回归案例与发布前复测。     |
| [C1 工作空间和业务团队](architecture/modules/c1-workspaces-and-teams.md)                                                                           | 团队归属、从示例另建正式团队、导出和归档。   |
| [C2 员工和员工模板](architecture/modules/c2-employees-and-templates.md)                                                                            | 模板更新、跨团队复制与员工退役。             |
| [C3 Teloa 助手](architecture/modules/c3-teloa-assistant.md)                                                                                        | 私人记忆、代批、长期跟进与搭团队。           |
| [C4 对话和协作群](architecture/modules/c4-conversations-and-groups.md)                                                                             | 群消息历史的默认设置、开关生效与重新入群。   |
| [C5 任务、验收和交接](architecture/modules/c5-tasks-and-handoffs.md)                                                                               | 跨团队共享、补证、成果回流和验收责任。       |
| [C6 项目](architecture/modules/c6-projects.md)                                                                                                     | 成员归属、负责人跟进、直接对话和项目验收。   |
| [C7 持续计划和任务模板](architecture/modules/c7-plans-and-task-templates.md)                                                                       | 触发方式、规则生效时点与已有记录的补办。     |
| [C8 业务数据](architecture/modules/c8-business-data.md)                                                                                            | 已定的团队职责、数据源、记录存储与看板规则。 |
| [C9 应用、技能和平台扩展](architecture/modules/c9-applications-skills-and-extensions.md)                                                           | 工具变更、员工就绪条件和团队依赖。           |
| [C10 市场和分发](architecture/modules/c10-marketplace-and-distribution.md)                                                                         | 官方目录、离线浏览、本地文件导入和分享。     |
| [C11 资料、记忆和成果](architecture/modules/c11-knowledge-memory-and-deliverables.md)                                                              | 资料来源、成果保留和员工复核。               |
| [D1 网页工作台](architecture/entrypoints/d1-web-workbench.md)                                                                                      | 手机日常工作、扩展入口和首批验收范围。       |
| [D3 网页语音输入](architecture/entrypoints/d3-voice-and-devices.md)                                                                                | 录音在哪里识别、转写如何发送、原音何时丢弃。 |
| [D4 员工各自的电脑](architecture/entrypoints/d4-employee-environments.md)                                                                          | 暂缓，用户明确需要时再讨论和开发。           |
| [D5 对外接口和 SDK](architecture/entrypoints/d5-api-and-sdk.md)                                                                                    | 长任务补取、交付时点和验收前后的可见版本。   |
| [D6 本地和云端互通](architecture/entrypoints/d6-deployment-interoperability.md)                                                                    | 社区版各部署独立，企业版互通按需讨论。       |
| [开发流程](development-workflow.md) · [协作规范](../openspec/specs/development-governance/spec.md) · [变更记录](../openspec/changes)               | 讨论、确认、实施、验证和历史查询。           |

## 架构逐项讨论与历史查询

2026-11-15 按用户决定，原有文档只保留产品设计、产品摘要和架构设计；旧技术说明、业务包方案与验收、界面审阅报告从当前目录移除。历史内容可通过 Git 查询，不作为当前架构的默认方案。

架构各议题逐项讨论，确认后再编写对应设计与 OpenSpec 变更。产品文档中已经确认的结论继续有效；保留的历史背景说明不等于确认旧架构实现。后续完成的变更在 [OpenSpec 归档](../openspec/changes/archive) 保存决定和验证证据。

## 维护约定

- 新的产品决定更新产品原文及摘要；架构决定更新对应议题和决议记录。较大的专题可独立成文，再从这里和原议题链接。
- 架构讨论一项一文件，按 `architecture/foundation/`、`core/`、`modules/`、`entrypoints/` 归类；总览保留导航和进度，详细正文在议题文件中维护。历史快照、产品映射和技术取舍分别存放，不重新汇成一个长文档。
- 活动变更只写本次范围和增量，通过章节引用复用正式设计，避免复制整份产品文档。
- 验证结果放在对应变更记录中，不覆盖旧报告。外部文档站、市场仓库和内部文档由各自的同步任务更新，本目录不代表它们已经同步。
- 文档文件名统一使用英文，普通文档使用小写单词和连字符；`README.md`、`AGENTS.md` 等约定入口保留其标准名称。新增、迁移、归档时同时更新入口和引用，检查相对链接。
- 本轮按用户要求保持现有 README 原样，其版本规划和已删除文档的旧链接暂未同步；产品与架构依据从本索引进入，后续获准更新 README 时再统一处理。
