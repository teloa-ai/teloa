# Proposal

## Why

D1 原先为每个对话打开 SSE。浏览器使用 HTTP/1.1 访问工作台时，同源标签页共用有限的连接，多个对话的长连接可以使发送消息、办理审批等普通请求排队。

## What Changes

- 修订 D1 的浏览器接口，让多个对话和「需要你」共用工作台事件流，同一登录的多个标签页通过 `BroadcastChannel` 共享连接。
- 写清交接、断线补读、权限变化和共享不可用时的读取方式，同步 B5 和网页对话时序图。

## Capabilities

### New Capabilities

本次交付架构文档，使用 `skip_specs: true`。

### Modified Capabilities

无。

## Impact

影响 D1 网页和平台的目标契约。A2 的跨设备 HTTP 访问、B0 的可见范围检查和 B5 的待办清单是设计依据。重构工作台的运行实现和集成验收另行开展。
