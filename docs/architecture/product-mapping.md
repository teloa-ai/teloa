# 产品结论与架构议题对照

[架构总览](../architecture-design.md) · [产品定稿摘要](../product-concepts-summary.md)

按定稿摘要的章节对照，确认每条已定的结论都有模块承接。B0 已沿用已有对象、关系、归属与状态完成原则收口，不重复请求产品确认。B1 四项方向已定，第 2、3 项仅在用户提出明确需求后开发，见 [B1 实施边界](core/b1-resource-versioning.md#初期开发边界)；具体未决行为按对应议题处理：

| 定稿摘要                                 | 主要落在                                                                                                                                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 产品原则                               | A0，作为全局约束；各条再分别落到 A4、A5、B1、B2、B3、B5                                                                                                                                                    |
| 2 版本和部署                             | A2、A4、A5、A8（代码边界已定，企业功能延后）、D6                                                                                                                                                           |
| 3 工作空间和业务团队                     | A4、B0、B1、[C1 团队归属与示例团队](modules/c1-workspaces-and-teams.md)                                                                                                                                    |
| 4 谁在干活                               | A4（主体模型）、[C2 员工和模板](modules/c2-employees-and-templates.md)、[C3 私人助手](modules/c3-teloa-assistant.md)、[C6 项目负责人](modules/c6-projects.md)                                              |
| 5 工作怎么组织                           | B0（状态）、[C4 群历史](modules/c4-conversations-and-groups.md)、C5、[C6 项目协作](modules/c6-projects.md)、[C7 触发与生效](modules/c7-plans-and-task-templates.md)                                        |
| 6 验收、交接和接手                       | B2、B3、[C5 交接、回流与线上验收](modules/c5-tasks-and-handoffs.md)、[B8 开发评测](core/b8-evaluation/evidence-and-acceptance.md)                                                                          |
| 7 能力：技能、应用、扩展、渠道、对外接口 | C9、B2、A5、D2、[D5 对外长任务交付](entrypoints/d5-api-and-sdk.md)                                                                                                                                         |
| 8 资料、记忆和成果                       | A3、B1、B4、[C11 资料来源、保留与复核](modules/c11-knowledge-memory-and-deliverables.md)                                                                                                                   |
| 9 业务数据                               | [C8 团队职责、记录存储与看板](modules/c8-business-data.md)，沿用 A3、B1、B2、B5                                                                                                                            |
| 10 额度、「需要你」、通知和记录          | B3、B5、B7                                                                                                                                                                                                 |
| 11 用词：添加、版本和状态                | A6（代码名和用词检查）、B1、D1                                                                                                                                                                             |
| 12 使用决策图和导航                      | [C3 派活与搭团队](modules/c3-teloa-assistant.md)、[D1 网页工作台](entrypoints/d1-web-workbench.md)                                                                                                         |
| 13 开箱内容、市场和要加的功能            | [C1 示例团队](modules/c1-workspaces-and-teams.md)、[C3 搭团队](modules/c3-teloa-assistant.md)、C10、[D1 首批验收](entrypoints/d1-web-workbench.md)、[D3 网页语音输入](entrypoints/d3-voice-and-devices.md) |
| 14 保留议题与当前状态                    | 3 → A7（原则已定）；8 → A6；9 → A4（地基部分）；10、13 → B2（五项原则已定）；12 → D3、D4；15 → D2                                                                                                          |
| 15 要做的改动在哪里                      | 4.1 的重构边界与清理 → A7/A6；新实现的产品目标 → 对应业务议题；4.2 的功能改动分别落到 C1–C11 和 D1；术语表同步到文档站和禁词测试 → A6                                                                      |

Teloa Node 是 A2 主导的跨议题专题，见[节点总览](foundation/a2-teloa-node/overview.md)。执行职责由 A1/A2/A6 承接，数据与恢复由 A3/B3 承接，身份、凭据与授权由 A4/A5/B2 承接，团队协作由 C1/C4 承接，模型与可选能力由 B4/B6/C9 承接，版本组合由 A7 承接。D1/C9 的带前端扩展跨端接入和容器节能机制均仅留后续讨论；现有业务对象和企业版边界不变。

2026-11-18 [B3](core/b3-execution-runtime.md) 已采用 Temporal，并定稿任务执行、业务状态、并发排队、额度限制、暂停与恢复及故障接续原则，承接摘要第 5、6、9、10、13 节。A0/A2/A3/A6/A7 已同步组件、部署、数据、职责与版本恢复要求。[B5](core/b5-events-scheduling-and-notifications.md) 已确认调度、通知与补数的边界。C5 已明确交接可见范围、补证、成果定稿和验收责任，线上验收标准的具体写法随 C5 实施确定。开发评测归 B8。

产品 2.5 的可见对话对应 [D1 工作台](entrypoints/d1-workbench-architecture.md)与[B0 领域授权](core/b0-domain-contract.md)。4.1 的旧部件复用及 6.2 的安全运营里程碑归 [A7](foundation/a7-first-delivery.md)。[B4](core/b4-context-and-memory.md) 已确定按任务加载、授权检索、记忆撤回及可选 Hindsight 的边界。
