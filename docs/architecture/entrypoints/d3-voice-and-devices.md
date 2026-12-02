# D3 语音和硬件设备（议题 12 的一部分）

[架构总览](../../architecture-design.md) · [产品原文 6.2](../../product/community-edition.md#网页语音输入) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-d3-web-voice-input/design.md#决策记录)

**网页语音输入于 2026-11-19 定稿。** 本地转写的移动端和桌面验收见 [R08 记录](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-网页语音回到原草稿)。语音通话和硬件配对暂缓。

## 录音在哪里识别（D3-D01）

浏览器采集录音，平台将这次输入关联到发起录音的对话。默认由本部署的 Teloa Node 用本地模型识别。例如，从手机打开云端工作台时，录音默认由这套部署配套的节点转写。[D1 网页与平台的分工](d1-workbench-architecture.md#官方能力放在哪里)

模型未准备好时，网页提示用户准备模型，用户可以继续打字。只有用户明确选择第三方识别服务，才把录音发给所选服务。识别和播报各自配置。[B6 辅助能力](../core/b6-models/auxiliary-capabilities.md)

首版提供 MiniMax 作为可选识别服务。本人先在平台保存识别凭据，再在语音设置里明确选用 MiniMax。打开设置、保存凭据和检查录音条件都不发送音频。每次录音按开始时的选择办理，上传前再核对仍是同一选择和凭据版本。选择改变时让用户重新开始。切回本地后走本部署的 Node。[MiniMax 语音识别接口](https://platform.minimax.io/docs/api-reference/speech-to-text.md)

## 转写和发送（D3-D02）

转写文字先填回原对话的输入框。用户可以改正听错的编号，核对后再点发送。此时才按普通文字消息写入对话历史。用户取消或识别失败时，保留原草稿。[D1 对话消息](d1-workbench-architecture.md#浏览器接口)

## 原始录音与附件（D3-D03）

原始录音只用于本次转写。转写完成、失败或取消后，Teloa 都丢弃原音，即使用户还在编辑文字草稿。需要留证时，用户单独把录音文件作为附件提交，按该附件所在对话或任务的权限与保留规则处理。[产品 2.15 附件](../../product/concepts/knowledge-and-business-data.md#附件本地文件工作目录) · [C11 正式提交的附件](../modules/c11-knowledge-memory-and-deliverables.md#成果和附件保留多久c11-d02)
