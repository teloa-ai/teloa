# D1 网页工作台

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：平台工作台、实时对话与可见历史的[开工设计](d1-workbench-architecture.md)已定。导航与交互细节待讨论。

前置议题：[A1](../foundation/a1-execution-engine.md)、[A6](../foundation/a6-project-structure-and-ai-development.md)。

## 范围

六个一级导航、首页「我想……」、看看示例、安全填写卡片、前端包的体积和加载、10 种语言、用词检查、手机浏览器适配、无障碍

已定前置约束见 [A1 创造模式与扩展兼容](../foundation/a1-extension-compatibility.md)：保留受支持的扩展菜单、页面和设置入口，维护公开服务与插槽的兼容，确保可见、可用且停用时能清理。入口位置、支持清单及布局由本议题继续设计。

## Teloa Node 入口补充

平台托管工作台并经授权访问 Node。终端、文件与任务显示实际执行环境；凭据从专门入口配置。第三方 DSH 前端扩展的跨端桥接沿用 [NODE-D10](../foundation/a2-teloa-node/overview.md#已明确暂缓node-d10)。

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：3.3、6.2。

## 待讨论问题

按页构建后的实际首屏开销（A0）、手机浏览器适配范围、扩展入口布局与无障碍交互。
