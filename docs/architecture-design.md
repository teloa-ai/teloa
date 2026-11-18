# 软件架构设计总览

状态：逐项讨论中。每个议题独立成文，按地基、平台核心、业务模块和入口归类；本文件只保留阅读约定、目录和进度。文档入口见[项目导航](index.md)。

## 阅读约定

- 产品依据以[产品概念与边界](product-concepts-and-boundaries.md)的已定条款为准，[定稿摘要](product-concepts-summary.md)用于定位；架构讨论不自动改变产品结论。
- 每项议题分别记录已定结论、候选建议、待决事项及确认来源。“设计已定”“代码已实现”“本轮验证通过”分别判断。
- 原现状盘点迁入[历史实现快照](architecture/baseline-snapshot.md)，保留代码基线和日期。旧技术说明与验收报告从 Git 查询，不作为新架构的默认定案。
- 详细方案和讨论写在对应议题文件；议题内出现可独立讨论的专题时，建立以议题编号开头的英文专题文件或专题目录并互相链接，避免重新堆成大文档。
- 各项确认汇总到[决议索引](architecture/decisions.md)，过程依据与验证留在对应 [OpenSpec 变更](../openspec/changes)。具体流程见[开发流程](development-workflow.md)。

## 当前进度

A0 已于 2026-11-16 在原则层面定稿，确定质量取舍、恢复边界、技术栈方向、组件策略与验收方式；设计量级不等于已经验证的容量。详见 [A0 原则](architecture/foundation/a0-principles-and-quality.md)、[容量与验收](architecture/foundation/a0-capacity-and-validation.md)及[组件策略](architecture/foundation/a0-component-policy.md)，确认来源见 [A0 决策记录](../openspec/changes/archive/2026-11-16-finalize-a0-architecture-principles/design.md#决策记录)。

A1 已于 2026-11-16 在原则层面定稿：沿用升级适配与[扩展兼容](architecture/foundation/a1-extension-compatibility.md)，补充 DSH 主引擎支持、正式版优先且允许经验证的候选版、暂不维护长期分叉，以及 Teloa 业务与 DSH 执行的权责。确认见 [A1-D01–D06](../openspec/changes/define-project-structure/design.md#决策记录)；[接入现状](architecture/foundation/a1-dsh-integration-baseline.md)保留静态证据，设计定稿不代表代码已实现或升级验证通过。

A2 已于 2026-11-16 在原则层面定稿：本地与云端采用单机 Compose 标准组合，确认进程、平台目标、网络访问、可选增强及企业互通边界。详见 [A2 原则与拓扑](architecture/foundation/a2-deployment-topology.md)、[部署现状](architecture/foundation/a2-deployment-baseline.md)和[确认记录](../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录)。同日补充 A2-D07，将平台部署与[执行环境](architecture/foundation/a5-execution-environments.md)分开；部署改造和目标平台验收尚未完成。

A3 已于 2026-11-16 在原则层面定稿：业务主库、文件、DSH 数据、版本与迁移、配置与凭据、检索与记忆、备份导出清除按七条方向推进。详见 [A3 原则](architecture/foundation/a3-data-and-storage.md)、[存储现状](architecture/foundation/a3-storage-baseline.md)和[确认记录](../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录)。运行改造与恢复验收尚未完成；[密钥与凭据管理](architecture/foundation/a5-credentials-and-secrets.md)已在 A5 定稿，具体实现随获授权功能补齐。

A4 已于 2026-11-16 在社区版原则层面定稿：一用户一工作空间、本地与云端统一登录、执行身份、数据访问、服务端校验和操作追溯按六条方向推进。详见 [A4 原则](architecture/foundation/a4-identity-and-tenancy.md)、[登录与会话](architecture/foundation/a4-login-and-sessions.md)、[现状依据](architecture/foundation/a4-identity-baseline.md)及[确认记录](../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录)。运行改造待实施，企业版暂不展开。

A5 已于 2026-11-16 在原则层面定稿（A5-D01–D17），执行环境、设备接入、扩展隔离及四项安全方向均已确认。网络与外部内容、网页登录防护、安全记录和更新上报为低优先级，仅在开发者明确指示时实施；当前只[预留职责与代码归属](architecture/foundation/a5-security-delivery-plan.md)，凭据管理不在该清单内。运行改造、云工作电脑及企业版细节延后。见[A5 状态](architecture/foundation/a5-security-foundation.md)与[本次确认](../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录)。

A6 已于 2026-11-16 在原则层面定稿，确定包与职责、依赖边界、启动与插件、检查与测试、接口与文案、重构推进六项规范。边界内实现细节随功能补充，不再逐项请求批准；具体执行语义随功能设计，其他架构议题继续分别讨论。业务代码重构未开始。确认记录见 [define-project-structure](../openspec/changes/define-project-structure/design.md)。

A7 已于 2026-11-17 在原则层面定稿（A7-D01–D09）：本次重构不承接旧系统并清除旧代码；首次交付、版本组合、扩展兼容、新基线升级路径、主动升级与失败恢复按六条方向推进。详见 [A7 总览](architecture/foundation/a7-release-and-upgrades.md)和[确认记录](../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录)。运行改造和验收仍待实施，A5 的显式开发条件不变。

A8 已于 2026-11-17 在代码边界原则层面定稿（A8-D01–D06）：公共核心与私有企业增量仓库、集中装配、按需扩展、版本与能力及权限分开、扩展信任分类和组合验证。见 [A8 总览](architecture/foundation/a8-edition-boundaries.md)及[确认记录](../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录)。企业功能、许可和版本间数据转换延后，运行改造未实施。

B0 已于 2026-11-17 在原则层面收口，直接沿用已定产品与架构，模型实现待开展；B1 四项方向已定稿。B1 第 2、3 项仅保留设计，用户提出明确需求后才开发，见 [B1 实施边界](architecture/core/b1-resource-versioning.md#初期开发边界)及[本轮记录](../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录)。

2026-11-17 [Teloa Node 架构](architecture/foundation/a2-teloa-node/overview.md)已确认（NODE-D01–D10），用平台与 Node 分离替代 A2-D02 的同进程要求；[执行与数据](architecture/foundation/a2-teloa-node/execution-and-data.md)、[接入与凭据](architecture/foundation/a2-teloa-node/access-and-credentials.md)分别成文。当前只支持 DSH，运行改造未实施；容器节能与带前端扩展跨端接入为后续讨论。B2/B3 已承接节点边界；后续 B2、B3 定稿见下文。本轮[既有设计对齐审查](architecture/foundation/a2-teloa-node/alignment-review.md)已按用户最新决定形成 NODE-D11、D12：同团队共享环境内不承诺员工相互隔离，Shell 按普通工具授权，不分析内部命令脚本，也不在此层做网络访问控制。

## 讨论顺序

2026-11-17 [B2 授权和审批](architecture/core/b2-authorization-and-approval.md)五项原则已定稿，按资源授权、工具审批、助手代批、批准有效性和必要记录拆分专题；产品 2.13、3.4 与摘要已同步，运行实现未开始。

2026-11-18 [B3 执行运行时](architecture/core/b3-execution-runtime.md) 已确认采用 Temporal，并按任务执行、业务状态、并发排队、额度限制、暂停与恢复、故障接续六项原则定稿；总览链接到七份短专题。A0/A2/A3/A6/A7 与 Node 已同步，具体实现和运行验证后续再做，见[确认记录](../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录)。

A0–A8 与 B0–B3 已在各自范围内完成原则收口，后续可讨论 B4；已定内容直接沿用，具体实现按 A6 随功能设计。企业版功能、组织、成员、多租户、互通和许可细节继续延后。设计定稿不代表实现或验收完成，不自动授权合并、升级、发布，也不解除 A5 专项及 B1 第 2、3 项的明确开发条件。

## 地基

| 编号 | 议题                                                                                         | 前置议题             | 状态                                           |
| ---- | -------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------- |
| A0   | [架构原则、质量目标和容量假设](architecture/foundation/a0-principles-and-quality.md)         | —                    | 原则已定稿；容量目标待实测，具体选型分议题推进 |
| A1   | [执行引擎：和 DSH、Cordis 的关系](architecture/foundation/a1-execution-engine.md)            | A0                   | 原则已定稿；接口与运行验证随功能补齐           |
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
| B0   | [核心领域模型、可见范围和状态](architecture/core/b0-domain-model.md)                | A3、A4     | 原则已收口；沿用已定依据，实现待开展            |
| B1   | [资源、版本和变更](architecture/core/b1-resource-versioning.md)                     | A3、A4、B0 | 原则已定稿；第 2、3 项待用户明确需求才开发      |
| B2   | [授权和审批](architecture/core/b2-authorization-and-approval.md)                    | A4、A5、B1 | 五项原则已定稿；运行实现未开始                  |
| B3   | [执行运行时：任务执行、额度、暂停和恢复](architecture/core/b3-execution-runtime.md) | A1、A3、B2 | Temporal 与六项原则已定；实现和运行验证后续再做 |
| B4   | [上下文、资料检索和记忆](architecture/core/b4-context-and-memory.md)                | A3、B1、B6 | 待讨论                                          |
| B5   | [事件、调度和通知](architecture/core/b5-events-scheduling-and-notifications.md)     | A3、B3     | 待讨论                                          |
| B6   | [模型接入](architecture/core/b6-model-integration.md)                               | A1         | 待讨论                                          |
| B7   | [可观测性和操作记录](architecture/core/b7-observability-and-audit.md)               | A3、A4     | 待讨论                                          |
| B8   | [提示词、评测和 AI 质量](architecture/core/b8-prompts-and-evaluation.md)            | A6、B6     | 待讨论                                          |

## 业务模块

| 编号 | 议题                                                                                  | 前置议题       | 状态   |
| ---- | ------------------------------------------------------------------------------------- | -------------- | ------ |
| C1   | [工作空间和业务团队](architecture/modules/c1-workspaces-and-teams.md)                 | A3、A4、B0、B1 | 待排期 |
| C2   | [员工和员工模板](architecture/modules/c2-employees-and-templates.md)                  | B1、B2         | 待排期 |
| C3   | [Teloa 助手](architecture/modules/c3-teloa-assistant.md)                              | B2、B4、B5     | 待排期 |
| C4   | [对话和协作群](architecture/modules/c4-conversations-and-groups.md)                   | B3、B4         | 待排期 |
| C5   | [任务、验收和交接](architecture/modules/c5-tasks-and-handoffs.md)                     | B2、B3、B8     | 待排期 |
| C6   | [项目](architecture/modules/c6-projects.md)                                           | B2、B3、B4     | 待排期 |
| C7   | [持续计划和任务模板](architecture/modules/c7-plans-and-task-templates.md)             | B3、B5         | 待排期 |
| C8   | [业务数据](architecture/modules/c8-business-data.md)                                  | A3、B1、B2     | 待排期 |
| C9   | [应用、技能和平台扩展](architecture/modules/c9-applications-skills-and-extensions.md) | A5、B1、B2     | 待排期 |
| C10  | [市场和分发](architecture/modules/c10-marketplace-and-distribution.md)                | A5、B1         | 待排期 |
| C11  | [资料、记忆和成果](architecture/modules/c11-knowledge-memory-and-deliverables.md)     | A3、B1、B4     | 待排期 |

## 入口

| 编号 | 议题                                                                                         | 前置议题 | 状态   |
| ---- | -------------------------------------------------------------------------------------------- | -------- | ------ |
| D1   | [网页工作台](architecture/entrypoints/d1-web-workbench.md)                                   | A1、A6   | 待排期 |
| D2   | [IM 渠道（产品议题 15）](architecture/entrypoints/d2-im-channels.md)                         | A4、B5   | 待排期 |
| D3   | [语音和硬件设备（议题 12 的一部分）](architecture/entrypoints/d3-voice-and-devices.md)       | B6       | 待排期 |
| D4   | [员工各自的电脑（议题 12 的一部分）](architecture/entrypoints/d4-employee-environments.md)   | A2、A5   | 待排期 |
| D5   | [对外接口和 SDK](architecture/entrypoints/d5-api-and-sdk.md)                                 | A4、B3   | 待排期 |
| D6   | [本地和云端互通（企业版，预留）](architecture/entrypoints/d6-deployment-interoperability.md) | A2、A4   | 待排期 |

## 配套索引

- [历史实现快照](architecture/baseline-snapshot.md)：讨论前的代码基线与风险盘点。
- [产品与架构对照](architecture/product-mapping.md)：每项产品结论由哪些议题承接。
- [技术与产品取舍](architecture/product-tradeoffs.md)：需要结合技术限制继续讨论的问题。
- [架构决议索引](architecture/decisions.md)：确认来源、范围与后续替代关系。
