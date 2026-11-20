# Proposal

## Why

现有 Node 协议可以报告一份调查结果，却没有约定对应的报告、截图或证据原件如何到达平台。重连后也缺少判断文件已收齐的依据。

## What Changes

- 为 A2 增加按单次执行授权的 HTTP 文件传输契约，规定分块续传、摘要校验、完成回执和权限失效时的处理。
- 给控制通道设置较小的整条消息上限，对齐执行接口、平台存储、成果提交和时序图。

## Capabilities

### New Capabilities

本轮交付架构文档，使用 `skip_specs: true`。

### Modified Capabilities

无。

## Impact

实施依据涉及 NODE-D05、D08、D13、A3-D02 和 C11-D02。运行代码、存储后端及部署配置的实施另行开展。
