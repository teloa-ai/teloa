# Proposal

## Why

用户已确认 B2 的五项授权与审批原则，要求整理定稿并进入 B3。当前产品 2.13 仍保存未定讨论材料，B2 及相关导航仍标为讨论中，需要同步正式结论，避免后续开发继续采用旧候选规则。

## What Changes

- 将 B2 整理为总览及五份专题：资源修改授权、工具审批、助手代批、批准有效性、必要记录，形成 B2-D01–D05。
- 同步产品 2.13、3.4、摘要、决议、导航及相关架构引用；保留 Node 同团队共享环境和 Shell 普通工具授权的最终边界。
- 将 B3 标为当前讨论议题，承接已定授权、执行与恢复边界；本轮不批准新的 B3 方案。
- 记录真实用户确认、文档校验和归档，完成 DCO 签署提交。

## Capabilities

### New Capabilities

无。本轮只定稿目标设计，未实现产品能力；使用 `skip_specs: true`，不创建产品增量规范。

### Modified Capabilities

无。已核对当前规范目录仅有 `development-governance`，其协作要求不变。

## Impact

依据为[产品概念与边界](../../../../docs/product-concepts-and-boundaries.md) 2.12、2.13、2.16、3.4、7.6，[B2](../../../../docs/architecture/core/b2-authorization-and-approval.md)、[Node 对齐结论](../../../../docs/architecture/foundation/a2-teloa-node/alignment-review.md)及本次用户对五条建议的明确确认。仅修改相关文档和本次 OpenSpec 记录。

不改 README、运行代码、依赖、部署、DSH 基线和生成的 Skills；不展开企业版、容器节能、带前端扩展跨端接入。不扩大 A5 低优先级专项及 B1 第 2、3 项的开发授权。实施、运行测试和 B3 新决策均不在本次范围；当前文档定稿没有依赖新的用户决定。
