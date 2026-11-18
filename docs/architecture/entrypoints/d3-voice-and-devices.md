# D3 语音和硬件设备（议题 12 的一部分）

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：待排期，先保留范围和待回答问题；地基及平台核心明确后展开。

前置议题：[B6](../core/b6-model-integration.md)。

## 范围

本地识别、播报、语音通话、小智设备、设备配对（`device-gateway`、`xiaozhi-mcp`、`realtime-voice`）

## 产品依据

[产品概念与边界](../../product-concepts-and-boundaries.md)：5.4、6.2。

网页采集与播放归浏览器，入口身份与对话关联归平台。识别计算和设备路径仍按本议题讨论。[官方入口分工](d1-workbench-architecture.md#官方能力放在哪里)

## 待讨论问题

做成平台扩展还是内置；部署在云端时识别模型放在哪儿
