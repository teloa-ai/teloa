# 从业务台账带入固定版本的记录

原工作台在记录详情和对话输入框之间保留一次本人确认。新工作台沿用这套操作。台账准备入口在平台核对团队与固定版本，对话输入框用 DSH 原版 Lexical 引用节点和 React 标签显示名称。原始来源分别是当前迁移基线 `61192a3b` 的 `WorkbenchFrame` 和固定版 DSH 的 `ReferenceChip`。[B01 台账](../../../../docs/architecture/entrypoints/workbench-migration/business.md#b01) · [C02 主聊](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c02) · [使用说明](../../../../docs/teams/record-views-and-evidence.md)

| 用户看到的内容                 | 对照截图                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一条合成设备记录的名称与版本 | [原版引用标签](skeleton-screens/original-record-conversation-chip.png) · [新工作台引用标签](skeleton-screens/current-record-conversation-chip.png) |
| 当前选择及三个处理入口         | [390 像素视口中的确认栏](skeleton-screens/current-record-conversation-preparation.png)                                                             |

## 验收场景

- 同一请求重试及两个请求同时选择「最近对话」只打开一份。本人选「在新会话处理」可另建对话。准备和带入草稿均不会派发执行。
- 团队、类型、记录、版本及来源事实必须指向同一份可读记录。在对话里切换团队后，原确认入口和发送入口都会重新核对。另一端改成第 2 版后，原引用仍显示第 1 版的名称。
- Firefox 核对已有文字、已有附件和等待核验时编辑草稿三种情况。清空后再次编辑、再删空也需要重新确认。刷新可恢复引用。手动发送后故意丢弃响应，重新打开对话只读到一条本人消息和一次执行。Node 的这次输入只含固定引用，点击消息标签能回查原版。[接口与浏览器用例](../../../../tests/community/record-conversations.test.mjs) · [准备与发送前的核对](../../../../packages/teloa/platform/src/domains/records/conversation-references.ts)

2026-11-25，从平台、协议和工作台重新构建后运行记录对话、记录关联、草稿、附件浏览器四个测试文件。7 项全部通过，跳过和取消均为 0，用时 2 分 2 秒。工作台 TypeScript 检查通过。标签对照使用同一条合成记录及固定版 DSH 的浅色主题。
