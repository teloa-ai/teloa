# C4 对话和协作群

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[B3](../core/b3-execution-runtime.md)、[B4](../core/b4-context-and-memory.md)。

## 范围

对话、工作目录、跨团队的协作群、协调员工、IM 群绑定

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：2.5、2.8。

## 已定节点协作边界

按 [NODE-D04](../foundation/a2-teloa-node/execution-and-data.md#员工协作node-d04)，个人对话与员工执行共用节点接入，保留独立身份和上下文。员工及跨团队业务协作由平台传递消息、任务和成果引用，并检查权限；不通过互读其他会话目录共享上下文。这是平台组织协作的方式；[NODE-D11](../foundation/a2-teloa-node/alignment-review.md#同团队共享环境node-d11)允许同团队共享环境中的会话文件在系统权限下可接触，不再将前述协作方式描述为环境内员工隔离保证。DSH 内部子代理与业务员工协作分别处理，平台可见历史、流式消息及统一权限入口已在[工作台设计](../entrypoints/d1-workbench-architecture.md)与[领域契约](../core/b0-domain-contract.md)定义。

## 待讨论问题

群成员变化、IM 群绑定及既有产品共享边界在各入口的交互。
