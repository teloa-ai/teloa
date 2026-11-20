# C9 应用、技能和平台扩展

[架构总览](../../architecture-design.md) · [产品 2.12 技能、应用和扩展](../../product/concepts/skills-applications-and-approval.md#212-技能应用和扩展) · [本轮确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c9-applications-skills-extensions/design.md#决策记录)

**三项方向已定（2026-11-19），具体实现与运行验证后续进行。** C9 负责回答“这位员工现在能用哪些工具，缺什么才能用”。资源的来源、版本和分发入口见 [C10 市场和分发](c10-marketplace-and-distribution.md)。

| 决议                                                           | 定稿方向                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [C9-D01 工具清单变化](c9-capabilities/tool-catalog-changes.md) | 只处理受影响的工具。新能力单独授权，暂时离线保留原配置。               |
| [C9-D02 员工与环境就绪](c9-capabilities/employee-readiness.md) | 结合员工、账号、工具授权和实际执行环境说明能否使用，以及缺哪一项。     |
| [C9-D03 团队依赖与准备](c9-capabilities/team-dependencies.md)  | 团队包声明每项功能的必需和可选依赖，按内容、程序或扩展各自的规则准备。 |

平台内可信的原生扩展由上游 Cordis 装配。依赖 DSH API 的扩展在 Node 侧的目标环境使用 DSH 的安装、启停和受控热加载机制。员工使用扩展提供的工具仍须获得授权。第三方扩展前端的通用跨端接入留待后续讨论，SSH 沿用产品 5.4 的安排。[A1 扩展兼容](../foundation/a1-extension-compatibility.md) · [实施条件](../implementation-conditions.md) · [产品 5.4](../../product/feature-scope.md#54-要舍的已定)
