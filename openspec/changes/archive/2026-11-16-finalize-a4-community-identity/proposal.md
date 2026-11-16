# Proposal

## Why

用户已确认 A4 六条方向，特别明确本地也统一登录，并要求定稿后进入 A5。需要把社区版身份与工作空间边界留下正式依据，同时移除旧稿中提前设计企业版和默认令牌登录的候选方案。

## What Changes

- 定稿 A4-D01–D06：单用户单工作空间、统一登录、执行身份、数据访问边界、服务端校验、关键动作追溯。
- 拆出登录与会话、现状依据两个短专题；同步总览、导航、决议索引和关联取舍。
- 将 A5 切换为当前讨论，整理原则层面的待确认建议及凭据专题；沿用 A1 扩展支持、A2 HTTP 访问、A3 存储和 A4 身份边界。
- 核验文档并归档，以带 DCO 的 Conventional Commit 提交。

## Capabilities

### New Capabilities

无。本轮只定稿设计文档，设置 `skip_specs: true`，不增加已实现产品能力。

### Modified Capabilities

无。继续遵循现行 `development-governance`，不修改共享协作规范。

## Impact

范围为 A4/A5 议题及其专题、架构总览、文档导航、决议与技术取舍索引、本次变更记录。运行代码、数据库、依赖、Compose、DSH 基线、README、产品原文和摘要、共享规则及历史变更保持原样；不执行登录改造、迁移、服务启动、推送或部署。

## 依据与范围

- [产品概念与边界](../../../../docs/product-concepts-and-boundaries.md)：2.11 身份与授权区别、2.12 外部账号、2.19 操作记录、6.2 账号登录、7.3 工作空间术语、7.6 第 10 条单人部署与多设备访问。
- [A1 扩展兼容](../../../../docs/architecture/foundation/a1-extension-compatibility.md)、[A2 部署](../../../../docs/architecture/foundation/a2-deployment-topology.md)、[A3 存储](../../../../docs/architecture/foundation/a3-data-and-storage.md)、[A6 工程原则](../../../../docs/architecture/foundation/a6-project-structure-and-ai-development.md)继续有效。
- 确认人：用户；日期：2026-11-16；本次原话：“ok，A4 就按这六条来，本地也统一登录，整理定稿后进入 A5，企业版的内容先不展开。”六条对应紧前一轮建议。
- 授权止于设计留档。A4 原则无阻塞待决项；A5 的新增安全取舍仍是建议，不能据此实施。企业版组织、成员、多工作空间与多租户设计不在本轮范围。
