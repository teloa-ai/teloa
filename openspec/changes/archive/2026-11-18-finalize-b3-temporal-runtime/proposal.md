# Proposal

## Why

用户于 2026-11-18 明确采用 Temporal，并确认 B3 前述六项运行时原则，要求先整理文档、将具体实现与验证留到后续。需要把 B3 从讨论状态更新为原则定稿，并同步 A0 的候选表述及受影响的部署、数据、工程和升级边界。

## What Changes

- 形成 Temporal 选型 B3-D01，以及任务与执行记录、业务状态、并发排队、额度限制、暂停恢复、异常接续六项原则 B3-D02–D07。
- B3 总览链接到七份独立专题；产品、摘要、导航、决议及相关地基与后续模块只同步必要结论和引用。
- 明确平台可信侧的编排 Worker、Temporal 流程状态、平台业务数据和 Node/DSH 执行职责；沿用已有授权、验收、任务版本及环境边界。
- 完成文档一致性检查、OpenSpec 归档和 DCO 提交，记录本轮未做运行实现与运行验证。

## Capabilities

### New Capabilities

无。本轮仅交付目标设计，使用 `skip_specs: true`；不创建代表运行能力已经完成的产品增量规范。

### Modified Capabilities

无。当前现行规范仅有 `development-governance`，其协作规则不变。

## Impact

依据为[产品原文](../../../../docs/product-concepts-and-boundaries.md) 2.16、5.3、7.6，[B2](../../../../docs/architecture/core/b2-authorization-and-approval.md)、[Teloa Node](../../../../docs/architecture/foundation/a2-teloa-node/overview.md)、A0/A2/A3/A6/A7 已定原则，以及用户本次明确确认。仅修改正式设计与本次 OpenSpec 文档。

不安装 Temporal、不改运行代码、依赖或 Compose，不选定版本、物理进程数量、端口和存储部署参数，不开展概念验证、故障演练或性能测试。README、DSH 基线、生成的 Skills 不动；企业版、容器节能、前端扩展跨端接入及 A5/B1 已有延后条件保留。B3 原则定稿没有依赖新的用户决定，后续细节按所属议题和实施变更处理。
