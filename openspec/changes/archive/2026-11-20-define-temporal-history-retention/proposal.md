# Proposal

## Why

B3 和 A3 要求持久保存流程历史，却没有写明关闭后的清理时间。若审批或实际执行结果只留在 Temporal，保留期过去后，用户就无法查证当时发生了什么。

## What Changes

- 定稿业务记录的权威来源及 Teloa 社区版业务 Namespace 的 30 天保留期，写清关闭与在途两类 Run 的区别。
- 对齐 B2 的审批、B7 的操作记录、A3 与 A7 的一致备份和 B3 的恢复核对规则，同步相关架构图。

## Capabilities

### New Capabilities

本次交付架构文档，使用 `skip_specs: true`。

### Modified Capabilities

无。

## Impact

后续 Temporal 接入须验证关闭历史清理后仍能查询业务事实，以及在途流程能从一致恢复点接续。本次只调整设计与确认记录。
