# 项目文档导航

这里保留产品设计、架构讨论和开发流程。阅读时先确认文档的状态与适用范围；“设计已定”“代码已实现”“本轮验证通过”是不同的结论。

## 从哪里开始

1. 开发前读根目录 [AGENTS.md](../AGENTS.md) 和 [开发流程](development-workflow.md)。
2. 通过 [产品定稿摘要](product-concepts-summary.md) 定位领域，再读 [产品概念与边界梳理](product-concepts-and-boundaries.md) 对应条款及决议。
3. 从[软件架构设计总览](architecture-design.md)进入对应的独立议题文件，区分“已定”和“建议”。
4. 查阅 [现行规范](../openspec/specs) 与 [活动变更](../openspec/changes)，核对决定、范围、任务和验证记录。
5. 对照当前代码和配置，确认目标与实现之间的差距，再开展工作。

## 设计依据与文档职责

| 文档                                                                                        | 职责与当前状态                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [产品概念与边界梳理](product-concepts-and-boundaries.md)                                    | 产品正式来源。以各条款及决议的“已定”为准，保留议题继续讨论；现状盘点有自己的代码基线。                                                                                                                                    |
| [产品概念与边界定稿摘要](product-concepts-summary.md)                                       | 已定产品结论的索引；不产生新决定，冲突时回到梳理原文。                                                                                                                                                                    |
| [软件架构设计总览](architecture-design.md)                                                  | 目录与状态；35 个议题按地基、平台核心、业务模块和入口归类，每项独立文件，详细结论在对应议题维护。                                                                                                                         |
| [开发流程](development-workflow.md)                                                         | 使用 OpenSpec、何时请用户决策、如何留档、验证和提交。                                                                                                                                                                     |
| [开发协作规范](../openspec/specs/development-governance/spec.md)                            | 已落地的 AI 开发协作要求与场景；不代表全部产品目标已经实现。                                                                                                                                                              |
| [变更记录](../openspec/changes)                                                             | 活动变更保存提案、增量规范、设计、任务和验证；完成后进入其中的 `archive/`。                                                                                                                                               |
| [A0 架构原则](architecture/foundation/a0-principles-and-quality.md)                         | 原则已定稿；[容量与验收](architecture/foundation/a0-capacity-and-validation.md)、[组件策略](architecture/foundation/a0-component-policy.md)独立成文。设计量级尚待实测，具体选型由后续议题确定。                           |
| [A1 执行引擎](architecture/foundation/a1-execution-engine.md)                               | 原则已定稿：升级适配、[扩展兼容](architecture/foundation/a1-extension-compatibility.md)、主引擎支持、版本渠道、分叉策略和业务权责；[接入依据](architecture/foundation/a1-dsh-integration-baseline.md)与运行验证分别记录。 |
| [A2 部署形态和运行拓扑](architecture/foundation/a2-deployment-topology.md)                  | 原则已定稿，Teloa Node 分离方案替代旧同进程要求；部署改造与平台验收待实施。                                                                                                                                               |
| [Teloa Node 架构总览](architecture/foundation/a2-teloa-node/overview.md)                    | 原则已确认，平台与节点分开、当前仅支持 DSH；容器节能和前端扩展跨端接入留到后续讨论。                                                                                                                                      |
| [Teloa Node 对齐审查](architecture/foundation/a2-teloa-node/alignment-review.md)            | 已逐项对照 A0–A8 与核心领域；同团队共享环境及 Shell 普通工具授权两项冲突已按用户最新决定对齐。                                                                                                                            |
| [Teloa Node 执行与数据](architecture/foundation/a2-teloa-node/execution-and-data.md)        | 环境、团队任务、员工协作、数据状态和版本组合；运行改造未实施。                                                                                                                                                            |
| [Teloa Node 接入与凭据](architecture/foundation/a2-teloa-node/access-and-credentials.md)    | 配对归属、平台与节点校验、平台托管或环境自管凭据、可信边界；运行改造未实施。                                                                                                                                              |
| [A3 数据和存储](architecture/foundation/a3-data-and-storage.md)                             | 七项原则已定稿；[存储现状](architecture/foundation/a3-storage-baseline.md)独立成文，数据改造与备份恢复待实施。                                                                                                            |
| [A4 身份与工作空间](architecture/foundation/a4-identity-and-tenancy.md)                     | 社区版六项原则已定稿，本地与云端统一登录；[登录与会话](architecture/foundation/a4-login-and-sessions.md)、[现状依据](architecture/foundation/a4-identity-baseline.md)分别成文，运行改造待实施；企业版暂不展开。           |
| [A5 安全底座](architecture/foundation/a5-security-foundation.md)                            | 原则已定稿；实施优先级与明确开发条件已记录，运行改造待实施；[历史与现状依据](architecture/foundation/a5-security-baseline.md)单独维护。                                                                                   |
| [A5 执行环境与设备接入](architecture/foundation/a5-execution-environments.md)               | 原则已确认，区分平台、执行目标及资源授权；设备接入与桌面能力待实施，云工作电脑和企业版细节延后。                                                                                                                          |
| [A5 远程设备方案调研](architecture/foundation/a5-remote-device-research.md)                 | 核对服务器调用个人电脑的文件、命令和桌面能力；参考 OpenClaw 思路、保留 DSH 的方向已确认，具体组件未选定。                                                                                                                 |
| [A5 扩展隔离与热加载](architecture/foundation/a5-extension-isolation.md)                    | 六项原则已确认：归属独立、复用 DSH、安装与前后端运行隔离、分开授权及受控热更新；运行改造待实施，企业版细节延后。                                                                                                          |
| [A5 密钥与凭据管理](architecture/foundation/a5-credentials-and-secrets.md)                  | 原则已确认：专门填写、加密保管、按需使用、轮换撤销和恢复；不在本次低优先级清单内，具体算法与组件随功能确定。                                                                                                              |
| [A5 网络与外部内容](architecture/foundation/a5-network-and-external-content.md)             | 原则已确认，低优先级；开发者明确指示后才实施。                                                                                                                                                                            |
| [A5 网页登录防护](architecture/foundation/a5-web-security.md)                               | 原则已确认，专项建设低优先级；沿用 A4 登录边界，开发者明确指示后才实施。                                                                                                                                                  |
| [A5 安全记录、更新与上报](architecture/foundation/a5-security-events-and-updates.md)        | 原则已确认，低优先级；日志脱敏、版本追踪、遥测主动选择，运行改造待明确指示。                                                                                                                                              |
| [A5 实施顺序与代码归属](architecture/foundation/a5-security-delivery-plan.md)               | 明确延后范围、开发触发条件和建议目录；当前只作规划，不创建占位代码。                                                                                                                                                      |
| [A7 重构交付与后续升级](architecture/foundation/a7-release-and-upgrades.md)                 | 原则已定稿；[重构边界](architecture/foundation/a7-reconstruction-boundary.md)与六项交付升级原则已确认，重构及运行验收待实施。                                                                                             |
| [A7 首次交付与验收](architecture/foundation/a7-first-delivery.md)                           | 原则已确认：干净安装、完成约定范围与旧代码清理，只承诺实测平台和组合。                                                                                                                                                    |
| [A7 发布版本组合与扩展兼容](architecture/foundation/a7-version-combinations.md)             | 核心配套发布，扩展独立版本并验证兼容；具体版本与实现待补齐。                                                                                                                                                              |
| [A7 后续升级与失败恢复](architecture/foundation/a7-upgrade-and-recovery.md)                 | 新基线后的升级路径、主动升级与维护、程序和数据分别恢复；更新工具仅在明确指示后实施。                                                                                                                                      |
| [A8 社区版与企业版代码边界](architecture/foundation/a8-edition-boundaries.md)               | 六项原则已定稿；运行改造、企业功能与商业许可待后续实施或讨论。                                                                                                                                                            |
| [A8 仓库、装配与按需扩展](architecture/foundation/a8-repository-and-composition.md)         | 公共核心与私有企业增量、单向依赖、集中装配，扩展接口按需演进。                                                                                                                                                            |
| [A8 版本身份、能力与模块信任](architecture/foundation/a8-edition-and-capabilities.md)       | 发行身份、模块可用性与主体权限分别判断，核心模块与用户扩展分类管理。                                                                                                                                                      |
| [A8 兼容组合、数据职责与验证](architecture/foundation/a8-compatibility-and-validation.md)   | 公共接口与版本组合校验，社区独立和企业组合分别验证；当前仅设计。                                                                                                                                                          |
| [B0 核心领域模型](architecture/core/b0-domain-model.md)                                     | 原则已收口，直接沿用已有决定，模型实现待开展；不新增领域规则。                                                                                                                                                            |
| [B1 资源、版本和变更](architecture/core/b1-resource-versioning.md)                          | 四项原则已定稿；初期按需实施，第 2、3 项只有用户提出明确需求后才开发。                                                                                                                                                    |
| [B1 并发编辑](architecture/core/b1-concurrent-editing.md)                                   | 核对基准、保留修改并处理冲突，随实际编辑功能落实。                                                                                                                                                                        |
| [B1 关联修改](architecture/core/b1-related-resource-changes.md)                             | 方向已确认；初期不开发，用户明确需求后才实施。                                                                                                                                                                            |
| [B1 更新与回退兼容](architecture/core/b1-update-and-rollback-compatibility.md)              | 方向已确认；初期不开发，用户明确需求后才实施。                                                                                                                                                                            |
| [B1 导入导出](architecture/core/b1-import-and-export.md)                                    | 格式版本与来源明确、区分更新与新建，随实际需求落实。                                                                                                                                                                      |
| [B2 授权和审批](architecture/core/b2-authorization-and-approval.md)                         | 五项原则已定稿，运行实现未开始；总览链接到五份独立专题。                                                                                                                                                                  |
| [B3 执行运行时](architecture/core/b3-execution-runtime.md)                                  | 当前讨论议题；沿用 Node、B2 和已有产品规则，讨论额度、暂停与恢复。                                                                                                                                                        |
| [A6 工程结构与开发规范](architecture/foundation/a6-project-structure-and-ai-development.md) | 六项工程原则已定稿，边界内实现细节随功能自主补充；确认过程见[活动设计](../openspec/changes/define-project-structure/design.md)。业务代码重构未开始，其他架构议题按各自状态推进。                                          |
| [贡献指南](../CONTRIBUTING.md)                                                              | 贡献、提交、DCO 和接口同步约定；运行命令见 [中文 README](../README.zh-CN.md)。                                                                                                                                            |
| [A6 编码质量工具](architecture/foundation/a6-code-quality-tooling.md)                       | Prettier、ESLint 的配置、命令、增量 CI 检查与旧代码渐进整理；实施验证见对应 OpenSpec 变更。                                                                                                                               |

用户的新决定需要同步到对应正式文档，并记录替代了哪条旧决定。设计冲突或未覆盖的产品行为先列选项与建议，确认后再实施依赖该决定的部分。历史实现不能自动推翻已定目标，架构建议也不能自动升级为已批准方案。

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
