# D1 网页工作台

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[A1](../foundation/a1-execution-engine.md)、[A6](../foundation/a6-project-structure-and-ai-development.md)。

## 范围

六个一级导航、首页「我想……」、看看示例、安全填写卡片、前端包的体积和加载、10 种语言、用词检查、手机浏览器适配、无障碍

已定前置约束见 [A1 创造模式与扩展兼容](../foundation/a1-extension-compatibility.md)：保留受支持的扩展菜单、页面和设置入口，维护公开服务与插槽的兼容，确保可见、可用且停用时能清理。入口位置、支持清单及布局由本议题继续设计。

## Teloa Node 入口补充

工作台经平台访问已授权的 Teloa Node，终端、文件与任务明确显示真实执行环境；凭据通过专门入口配置，可选择有权使用的平台凭据或指定环境变量，具体交互待本议题设计。带前端 DSH 扩展跨平台与 Node 接入为 **后续讨论，暂不展开**，不在本轮选择页面桥接方案，见[节点范围](../foundation/a2-teloa-node/overview.md#已明确暂缓node-d10)。

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：3.3、6.2。

## 待讨论问题

DSH 只加载单个 `client.js` 的限制（[技术与产品取舍第 1 条](../product-tradeoffs.md)）；首屏目标（A0）；手机浏览器要适配到什么程度
