# Proposal

## Why

用户已确认 A3 七条方向并要求整理到文档，需要将数据职责、版本与迁移、配置与凭据、检索和恢复原则变为共同设计依据。用户同时询问凭据配置管理的讨论位置，需要明确 A5 主议题及其与 A3、A4、B2、D1 的分工。

## What Changes

- 定稿 A3-D01–D07：业务主库、独立文件存储、DSH 数据边界、业务版本与数据库迁移、配置与凭据分离、检索与记忆、备份与导出清除。
- 拆出存储现状专题，保留代码基线和公开资料，避免将目标写成已实现。
- 为 A5 增加密钥与凭据管理的待讨论专题和入口；只梳理讨论范围，不决定具体安全方案或组件。
- 同步架构总览、文档导航和决议索引；核验后归档并以 DCO 提交。

## Capabilities

### New Capabilities

无。本次是文档定稿，设置 `skip_specs: true`，不增加已实现的产品能力。

### Modified Capabilities

无。沿用现行 `development-governance`，不改协作规范。

## Impact

范围为 `docs/architecture/foundation/a3-*.md`、A5 主文档与凭据专题、架构总览、文档导航、决议索引和本变更。README、产品原文、共享规则、运行代码、依赖、Compose、DSH 基线及旧变更保持原样；不运行迁移、备份恢复、服务启动、推送或部署。

## 依据与范围

- [产品概念与边界](../../../../docs/product-concepts-and-boundaries.md)：2.16 的业务记录与设置边界、2.18 的版本和清除、2.19 的操作记录、7.6 第 5/6 条的资料版本，以及产品原则 7/9/10/15。
- [A0 组件策略](../../../../docs/architecture/foundation/a0-component-policy.md)、[A1 引擎边界](../../../../docs/architecture/foundation/a1-execution-engine.md)、[A2 部署原则](../../../../docs/architecture/foundation/a2-deployment-topology.md)与 [A6](../../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)继续有效。
- 确认来源：2026-11-16，用户原话“ok，A3 就按这七条来，整理到文档里”，对应上一轮七项建议；随后询问密钥与凭据配置管理在哪个议题讨论。
- A3 原则没有阻塞待决项；A5 的主密钥来源、安全填写、使用和轮换方案仍待讨论，新增专题不代表批准这些选型。
