# Proposal

## Why

用户已接受本地部署依赖 Docker，确认 A2 六项方向，并补充跨设备访问允许 HTTP，需要将候选方案收敛为后续开发共同遵循的部署原则。明确目标与当前实现差距，避免重复讨论已定边界，或将架构确认当作跨平台部署已验收。

## What Changes

- 定稿 A2：单机 Compose 标准组合、主进程与独立服务分工、平台支持目标、受保护的远程访问、按需增强和企业版互通预留。
- 将现状、历史限制及公开资料移入独立专题，主文档保留原则、目标拓扑和后续分工。
- 记录 A2-D01–D06 的选项、理由与确认来源；保留用户后续允许 HTTP 的替代决定，同步架构总览、导航、决议索引和相关技术取舍条目。
- 验证文档内容、链接、格式与 OpenSpec 结构，完成定稿记录的归档和带 DCO 的提交。

## Capabilities

### New Capabilities

无。本变更只整理架构设计，设置 `skip_specs: true`；不将部署目标写成已实现的产品规范。

### Modified Capabilities

无。沿用现行 `development-governance`，不改变其要求。

## Impact

范围为 `docs/architecture/foundation/a2-*.md`、架构与文档入口、决议索引、`docs/architecture/product-tradeoffs.md` 的相关条目和本变更。README、产品原文、共享规则、运行代码、依赖、Compose、DSH 基线和旧变更保持不变；本轮不构建镜像、不安装服务、不部署或做运行验收。

## 依据与范围

- 产品依据：[产品概念与边界](../../../../docs/product-concepts-and-boundaries.md)的 1.5、6.2、7.6 第 10 条：本地与云端部署、单人多设备访问、云端登录和企业版跨部署互通。
- 架构依据：[A0](../../../../docs/architecture/foundation/a0-principles-and-quality.md)、[A1](../../../../docs/architecture/foundation/a1-execution-engine.md)、[A6](../../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)。普通实现细节随功能补齐。
- 确认来源：2026-11-16 用户回复“可以接受本地部署也依赖 Docker，A2 就按你的建议来”，对应上一轮六项建议；随后明确“跨设备访问可以用http”，替代强制 HTTPS 的要求，登录要求保留。具体边界见 design.md。
- 当前范围无待确认的原则性选择。存储、身份、安全、升级与运行恢复由相应议题继续设计，不扩展为本轮实施任务。
