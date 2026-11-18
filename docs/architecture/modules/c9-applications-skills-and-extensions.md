# C9 应用、技能和平台扩展

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A5](../foundation/a5-security-foundation.md)、[B1](../core/b1-resource-versioning.md)、[B2](../core/b2-authorization-and-approval.md)。

## 范围

应用、连接、账号、工具和授权；MCP 动态发现；命令行应用；技能脚本；平台扩展的安装、启用、运行、停用和更新

已定前置约束见 [A1 创造模式与扩展兼容](../foundation/a1-extension-compatibility.md)：保留用户自定义平台扩展，区分安装、启用、运行和员工工具授权；热加载受控开放，不满足条件时提示重启。信任与隔离沿用 A5，工具授权和审批沿用已定稿的 B2；具体安装治理与适配实现在本议题继续设计。

## Teloa Node 补充

工具安装和配置关联真实工作环境，凭据默认平台托管或由用户明确选择环境变量，见[执行与数据](../foundation/a2-teloa-node/execution-and-data.md)及[接入与凭据](../foundation/a2-teloa-node/access-and-credentials.md)。安装成功不表示员工获准使用；同账号内的工具与 Node 不自动互相隔离。同团队共享范围按 [NODE-D11、D12](../foundation/a2-teloa-node/alignment-review.md)处理；Shell 按普通工具授权，不分析其内部 CLI 命令或脚本。

平台管理的脚本、CLI 与本地 MCP 按[信任范围与生命周期](../foundation/a5-execution-environments.md#工具在哪里运行)运行。第三方 DSH 前端通用桥接见[实施条件](../implementation-conditions.md)。

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.12。

## 待讨论问题

按产品结论重新讨论协议与实现边界；SSH 下线
