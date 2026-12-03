# 恢复会话观察入口

## Why

工作台已迁入轨迹表，私人对话却没有打开它的入口。输入框底栏的三个指标共用一个插件按钮，读者无法就地核对读数。

## What Changes

在私人对话加入轨迹与统计页签，从可见消息按轮导航，分别打开三种指标详情，并为完整上下文插件提供独立按钮。

## Capabilities

### Modified Capabilities

- `workbench-page-parity` 扩展已迁入的 DSH 会话界面与真实历史读取。

## Impact

涉及工作台、本人对话读取接口及 Node 与平台之间按版本协商的只读协议。
