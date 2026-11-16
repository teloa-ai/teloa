# C9 应用、技能和平台扩展

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A5](../foundation/a5-security-foundation.md)、[B1](../core/b1-resource-versioning.md)、[B2](../core/b2-authorization-and-approval.md)。

## 范围

应用、连接、账号、工具和授权；MCP 动态发现；命令行应用；技能脚本；平台扩展的安装、启用、运行、停用和更新

已定前置约束见 [A1 创造模式与扩展兼容](../foundation/a1-extension-compatibility.md)：保留用户自定义平台扩展，区分安装、启用、运行和员工工具授权；热加载受控开放，不满足条件时提示重启。具体信任、权限和安装治理仍在本议题及 A5、B2 中设计。

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.12。

## 待讨论问题

按产品结论重新讨论协议与实现边界；SSH 下线
