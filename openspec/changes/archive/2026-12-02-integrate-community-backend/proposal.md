# 社区版后端分批重构与整体验收

## Why

工程骨架已有 13 项实施任务，工作台已有 53 项逐页验收。两份计划之间还缺少执行顺序，例如市场准备好一个团队后，采集端用哪个身份入库，计划何时能对记录派活，报告怎样成为看板可以下钻的证据。这些交接决定哪批可以并行，以及何时能交付首个可用的安全运营团队。[A7 首次交付](../../../../docs/architecture/foundation/a7-first-delivery.md)

## What Changes

- 建立[社区版重构总计划](../../../../docs/architecture/foundation/a7-refactor-plan/index.md)，列出每批的前置交付、后端模块、前端接点、通过条件及后继。骨架、首个可用闭环、正式社区版分别验收。
- 为团队准备、业务记录、任务交付、协作上下文和执行环境五处跨模块行为编写增量规范。各领域通过平台的 Cordis 公开服务协作，DSH 通过 Node 适配，业务包提供场景定义。
- 通过引用衔接[骨架任务](../2026-11-25-establish-execution-skeleton/tasks.md)和[前端迁移任务](../2026-12-02-migrate-workbench-interface/tasks.md)，分别保留原进度和证据。现有架构决定及[暂缓条件](../../../../docs/architecture/implementation-conditions.md)继续适用。

## Capabilities

### New Capabilities

- `team-resource-provisioning` 规定从目录或文件准备独立团队、绑定调用身份和恢复同一次准备的条件。
- `business-record-tracking` 规定来源覆盖、记录版本、证据和看板明细如何对应到团队及查看者。
- `versioned-work-delivery` 规定事件或明确交办如何产生本轮工作，以及任务验收、交接和对外交付的版本如何核对。
- `collaboration-context` 规定助手、群、项目、资料和记忆如何使用有归属、有来源的上下文。
- `environment-capability-binding` 规定对话中的环境选择如何约束文件、终端、侧聊和扩展工具的实际目标。

### Modified Capabilities

无。现行开发协作规范以及骨架、前端各自的增量规范继续由原处维护。

## Impact

后续实施涉及共享契约、独立平台及持久层、Temporal Worker、Teloa Node 与 DSH 适配、团队包、SDK、工作台和发行组合。此次按用户授权交付架构文档和 OpenSpec 计划。具体模块文件名、API 字段和部署组合随对应批次实现和验证。
