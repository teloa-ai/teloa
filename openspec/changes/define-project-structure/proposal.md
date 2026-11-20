# Proposal

**2026-11-20 平台模块装配。** 平台后端统一用上游 Cordis，DSH 引擎升级由 Teloa Node 适配。[现行设计](../../../docs/architecture/foundation/a1-platform-host.md)

**2026-11-19 首版引擎接入。** 用户确认 DSH 继续由 Teloa Node 直接接入，首版不引入 OAR。重写适配包的名称见 [A6 命名](../../../docs/architecture/foundation/a6-rewrite-package-boundaries.md#dsh-适配器的包名)。[A1-D07](../../../docs/architecture/foundation/a1-oar-runtime-review.md#首版决定a1-d07)

**2026-11-18 后续决议。** A6-D02 的前端 DSH 直连职责由[平台工作台](../../../docs/architecture/entrypoints/d1-workbench-architecture.md)替代；四份[开工前设计](../../../docs/architecture-design.md#开工前的四份设计)提供跨模块契约。旧部件符合新设计、经过审查和测试可作为唯一实现复用。下文保留当时的确认来源。

**Teloa Node 后续更新（2026-11-17）：** 用户已确认[节点架构](../../../docs/architecture/foundation/a2-teloa-node/overview.md)，平台与 Node 分离替代 A2-D02 同进程要求，DSH 适配职责继续有效；节点身份、凭据、团队任务与数据职责见[独立决策记录](../archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录)。容器节能与带前端扩展跨端接入留到后续讨论。下文原确认与验证保留为历史，不表示这些运行能力已实现，也不扩大本活动变更的实施授权。

**后续范围更新（2026-11-17）：** 用户确认本次按新设计重新开发，不兼容旧 Teloa 逻辑、不承接旧数据或旧运行服务，重构完成时清除被替代的旧代码；见 [A7 重构边界](../../../docs/architecture/foundation/a7-reconstruction-boundary.md)及[新决策记录](../archive/2026-11-17-define-a7-reconstruction-boundary/design.md#决策记录)。下文保留原确认时间和来源；渐进改名仅适用于中间过程，旧数据迁移不再是本次重构任务。A7 的首次交付、版本组合及后续升级六项原则已于同日确认，见 [A7 总览](../../../docs/architecture/foundation/a7-release-and-upgrades.md)及[定稿记录](../archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录)；具体实施与 DSH 适配仍需设计验证，历史验证不代表本轮运行验证。

**A8 后续确认（2026-11-17）：** 社区与企业代码边界六项原则已确认，见 [A8](../../../docs/architecture/foundation/a8-edition-boundaries.md)及[本轮记录](../archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录)。企业功能、许可及版本间数据转换仍延后；B0 已定产品和架构直接沿用，只核对新增的重要决定。下文保留原讨论时点和来源，当前各议题状态以正式文档为准。

**B0/B1 后续确认（2026-11-17）：** B0 已沿用既有依据完成原则收口；B1 四项方向已确认，初期按需实施，第 2、3 项只有用户提出明确需求后才开发。见 [B1 实施边界](../../../docs/architecture/core/b1-resource-versioning.md#初期开发边界)及[本轮记录](../archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录)。本次仅同步文档，历史确认与验证不改写。

## Why

Teloa 即将按已定产品边界逐项重构，需要明确工程组织方式和模块职责，并让 DSH 的迭代影响集中在适配边界。用户已确认 A6 六项工程原则及 A1 执行引擎原则，要求先定职责、边界和验证要求，具体实现随功能补充；讨论文档按议题和文件夹拆分，便于持续查阅。

## What Changes

- 将上述组织方式记入架构 A6 的已定结论，保留选项、建议理由及用户确认来源。
- 将“业务契约稳定、DSH 差异集中适配、验证后随 Teloa 发布”及相关职责边界分别记入 A1、A6，具体接口随功能设计，版本渠道由本轮 A1-D04 补齐，迁移策略由关联议题继续确定。
- 将架构讨论按地基、平台核心、业务模块和入口分类，每个议题独立文件；原架构文档改为总览，历史快照、产品映射、技术取舍与决议索引分别存放，更新引用并核对内容完整性。
- 将包与职责、依赖边界、启动与插件、检查与测试、接口与文案、重构推进六项规范记入 A6-D04，A6 在原则层面定稿。
- 明确边界内实现细节由开发自行决定；仅影响产品行为、权限与数据归属、职责边界或重大架构取舍的事项需要用户确认，替代预先逐项确认全部包名、目录和工具的安排。
- 同步产品议题索引及开发入口的状态，避免后续会话重复讨论已定原则，或误把设计定稿当作代码重构已完成。
- 补齐 A1 创造模式、自定义平台扩展、Host/Client 分工、前端入口及受控热加载原则；另列接入现状与公开依据，区分设计目标和已验证能力。
- 将 A1 的主引擎支持、版本渠道、分叉策略和业务权责四项建议转为正式决议，A1 在原则层面定稿；入口推进到 A2，A2 的具体方案仍待讨论。
- 本阶段只进行设计与留档；具体代码重构需在方案明确并获得实施授权后另行安排。

## Capabilities

### New Capabilities

无。本变更用于架构设计留档，设置 `skip_specs: true`，不将目录或包的设计方案虚构为已实现产品能力。

### Modified Capabilities

无。沿用现行 `development-governance` 的决策与验证规则，不修改其要求，也不向现行规范导入未实施的架构目标。

## Impact

本阶段涉及架构总览及 `docs/architecture/` 下的议题文件、产品议题索引、文档导航、根规则、开发流程、OpenSpec 项目背景和本活动变更。文档拆分和 A6 六项规范留档已完成；本轮完成 A1 原则收口、决议与导航同步，A2 标为当前讨论；不扩展到根规则或开发流程修改。README、产品代码、运行依赖、DSH 基线和部署配置保持不变；具体目录及重构批次在对应功能变更中设计。

## 依据与范围

- 正式产品来源：`docs/product-concepts-and-boundaries.md` 的已定条款，尤其 2.1 的业务归属、2.12 的平台扩展及授权、2.17 的命名约定和 5.4 的运行模式入口；6.2 提供优先保证 DSH 默认组合的方向。
- 架构来源：[A6 工程结构](../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)、[A1 执行引擎](../../../docs/architecture/foundation/a1-execution-engine.md)，具体领域模型关联 [B0](../../../docs/architecture/core/b0-domain-model.md)；各自尚未定案的内容继续讨论。
- 确认来源：2026-11-15 用户确认组织方向、DSH 升级探索建议及按议题拆分文档；2026-11-16 用户要求给出大致方向或规范，在收到六条建议后回复“这六条就按你的建议来”。同日讨论创造模式及前端扩展后，用户要求“补齐A1”，随后对四项剩余建议明确“ok，按这四条收口然后进入A2”。逐项来源见 design.md。
- 确认范围：A6 六项工程规范、OpenSpec 流程与文档组织原则，以及 A1 的升级适配、创造模式与扩展、主引擎支持、版本渠道、分叉策略和业务权责。B0 的领域模型、数据与在途任务升级等重要事项由相应议题确定，具体执行契约随功能设计；普通实现细节不再逐项请求批准。
- 当前阶段：A6、A1 原则已定稿，本轮完成 A1 收口并转入 A2 讨论；业务代码重构与引擎升级未开始，无产品行为验证。变更保持活动状态，后续分工见 design.md，不将未实施的架构目标同步为现行能力规范。
