# Proposal

## Why

用户已确认 A8 六项代码边界原则，需要替换仍处于候选状态的旧稿，明确社区公共核心与企业增量的关系。随后回到 B0，直接沿用产品与既有架构决定，只检查重要未决事项，避免重复确认。

## What Changes

- 将 A8-D01–D06 定稿，拆成仓库与装配、版本与能力、兼容与验证三个专题。
- 明确公共仓库独立可用、私有企业仓库维护增量、公开接口装配、扩展点按需补齐，以及版本身份、能力与权限分开判断。
- 沿用 A5 的扩展信任边界与 A7 的配套发布原则；记录关键企业模块失败时不得静默切换权限实现，公共与企业数据结构分别维护。
- 替代旧稿中提前按完整企业需求设计模型、穷举扩展点、按插件安装清单推断版本的建议；不将旧候选方案追认为此前已批准。
- 同步产品原文和摘要的短说明、架构总览、决议、导航、映射、相关地基分工与活动工程设计。B0 只清点既有依据和后续分工，不新增产品决议、不实现模型。

## Capabilities

### New Capabilities

无。本变更仅整理设计文档，设置 `skip_specs: true`，不创建未实现的企业能力规范。

### Modified Capabilities

无。现行 `development-governance` 继续适用，不修改主规范或生成增量规范。

## Impact

依据：[产品概念与边界](../../../../docs/product-concepts-and-boundaries.md) 1.5、2.14、4.1、7.6 第 10 条，以及 [A1](../../../../docs/architecture/foundation/a1-execution-engine.md)、[A3](../../../../docs/architecture/foundation/a3-data-and-storage.md)、[A4](../../../../docs/architecture/foundation/a4-identity-and-tenancy.md)、[A5 扩展隔离](../../../../docs/architecture/foundation/a5-extension-isolation.md)、[A6](../../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)、[A7](../../../../docs/architecture/foundation/a7-release-and-upgrades.md)。确认来源和替代关系见 design.md。

改动限于上述文档和本次 OpenSpec 记录。企业功能、许可机制、版本间数据转换、私有仓库创建、代码重构、DSH 升级均不在本轮；README、AGENTS、生成的 Skills、配置和依赖保持原样。不推送、合并、发布或部署。
