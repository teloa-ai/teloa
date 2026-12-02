# 从业务台账带入固定版本的记录

原工作台在记录详情和对话输入框之间保留一次本人确认。新工作台沿用这套操作。台账准备入口在平台核对团队与固定版本，对话输入框用 DSH 原版 Lexical 引用节点和 React 标签显示名称。原始来源分别是当前迁移基线 `61192a3b` 的 `WorkbenchFrame` 和固定版 DSH 的 `ReferenceChip`。[B01 台账](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b01) · [C02 主聊](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c02) · [使用说明](../../../../../docs/teams/record-views-and-evidence.md)

| 用户看到的内容                 | 对照截图                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一条合成设备记录的名称与版本 | [原版引用标签](skeleton-screens/original-record-conversation-chip.png) · [新工作台引用标签](skeleton-screens/current-record-conversation-chip.png) |
| 当前选择及三个处理入口         | [390 像素视口中的确认栏](skeleton-screens/current-record-conversation-preparation.png)                                                             |

## 验收场景

- 同一请求重试及两个请求同时选择「最近对话」只打开一份。本人选「在新会话处理」可另建对话。准备和带入草稿均不会派发执行。
- 团队、类型、记录、版本及来源事实必须指向同一份可读记录。在对话里切换团队后，原确认入口和发送入口都会重新核对。另一端改成第 2 版后，原引用仍显示第 1 版的名称。
- Firefox 核对已有文字、已有附件和等待核验时编辑草稿三种情况。清空后再次编辑、再删空也需要重新确认。刷新可恢复引用。手动发送后故意丢弃响应，重新打开对话只读到一条本人消息和一次执行。Node 的这次输入只含固定引用，点击消息标签能回查原版。[接口与浏览器用例](../../../../../tests/community/record-conversations.test.mjs) · [准备与发送前的核对](../../../../../packages/teloa/platform/src/domains/records/conversation-references.ts)

2026-11-25，从平台、协议和工作台重新构建后运行记录对话、记录关联、草稿、附件浏览器四个测试文件。7 项全部通过，跳过和取消均为 0，用时 2 分 2 秒。工作台 TypeScript 检查通过。标签对照使用同一条合成记录及固定版 DSH 的浅色主题。

## 原稿已占用时另开对话

Firefox 在平台返回记录标题前按下「在新会话处理」，收到标题后再松开。在 1366 像素宽的页面上，按钮向下移动约 28 像素，松开时指针落在面板上，平台没有收到新建请求。现在，读取期间显示「正在读取记录…」，读取结束后才能选择另开对话。取消仍可立即使用。平台在新建时再次核对记录的读权。[工作台准备面板](../../../../../packages/teloa/workbench/src/client/conversation/references/RecordPreparation.tsx)

验收时暂扣首次读取，核对原草稿和读取提示，再放行真实记录。点击后，浏览器按平台新建回执中的对话编号打开，并保留团队、类型、记录、版本及来源事实。工作台生产构建、类型检查通过。记录对话用例 2/2 通过，耗时 20 秒。记录关联和本地记录的相邻回归 6/6 通过，耗时 49 秒。[新建回执与原稿](../../../../../tests/community/record-conversations.test.mjs) · [固定版本的关联](../../../../../tests/community/record-reference-fields.test.mjs) · [本地记录](../../../../../tests/community/local-business-records.test.mjs)

## 从消息在原对话核对业务记录

基准 `61192a3b` 的 `WorkbenchFrame` 在对话右侧打开业务对象。「返回业务」留在该页签。迁移时在 `c48b7e99` 复现了点击消息引用后整页离开对话的问题。新版从消息引用进入固定版本，从员工档案或对话上的团队名进入该团队的业务页。页签内沿用独立业务页的台账、看板和来源配置。[团队业务页](../../../../../packages/teloa/workbench/src/client/business/BusinessPage.tsx) · [两种打开方式](../../../../../packages/teloa/workbench/src/client/business/route.ts)

Firefox 用同一团队里两条真实创建的合成设备记录核对。把另一台设备的版本响应交给原链接时，页面提示重试。收到选定版本后显示原名称，返回台账、按键关闭页签后，焦点回到消息引用。即使团队 Node 已下线，本人仍可从员工档案进团队并返回原先打开的「能力」页。桌面和窄屏均核对了返回后的键盘焦点与对话地址。[消息中的固定版本](../../../../../tests/community/record-conversations.test.mjs) · [员工档案中的团队入口](../../../../../tests/community/employee-profiles.test.mjs)

在 390 像素宽的真页面取样时，聊天输入框盖住了记录下半部。修正后，右栏独占聊天区域，在页签下部点击也由记录接收。关闭后原输入框和引用重新可用。测试另把第二台设备的真实证据清单交给第一条记录，页面提示重试，取得本版清单后才显示记录。记录对话两项通过，用时 29.4 秒。工作文件与员工档案四项通过，用时 83.2 秒。此前的六份看板、任务、员工和台账相邻测试共 11 项通过。各组跳过和取消均为零。[修正后的手机视图](skeleton-screens/current-chat-business-record-narrow.png) · [记录页的范围核对](../../../../../packages/teloa/workbench/src/client/business/BusinessLedger.tsx)

## 空证据清单和报告读取身份

2026-11-27，在 `b9bd47c6` 先用两条设备记录复现。第二条记录的空清单没有标明来源，收到它的第一条记录照常显示。修正后的平台经过读取授权才返回清单，带上团队、记录、固定版本和读取身份。工作台也核对每个文件的归属。[清单契约](../../../../../packages/teloa/protocol/src/records/workbench.ts) · [平台授权与空清单](../../../../../packages/teloa/platform/tests/record-facts.test.ts)

Firefox 从原对话打开记录，分别收到另一条记录的空清单、有附件的清单，以及外层标识正确但附件属于另一条记录的响应。三次都可重试，重试取得原版空清单后能打开原记录。另一用例由本人接手报告并填写正文，用同一版本真实的员工清单替换本人的清单，页面提示重试。取回本人的清单后选择原证据，第二版报告保留刚填写的文字和该证据的完整摘要。[对话中的记录](../../../../../tests/community/record-conversations.test.mjs) · [退回、修订和验收](../../../../../tests/community/record-delivery.test.mjs)

平台记录、记录对话、报告交付、补证看板四份测试串行运行，6/6 通过，用时 87.6 秒，零取消、零跳过。

## 记录版本或历史的响应不完整

2026-11-28，从原消息打开固定版记录，让平台返回 HTTP 200 和 `{ "isCurrent": true }`。修复前，页签一直等待缺失的记录，无法点「重试」。工作台现在先按共享契约读取固定版事实和历史页，再核对工作空间、团队、记录、版本及事实编号。历史中的条目集合格式错误时也显示重试入口。

使用 Firefox 直连本机平台，在同一条消息上依次恢复读取。缺少事实、返回其他记录、历史条目格式错误以及三种不属于原记录的证据响应均未展示为原文。恢复正常响应后可打开原固定版本，关闭右栏后焦点回到原消息引用。记录对话和报告交付两份测试在 macOS 3/3 通过（46 秒），独立 Ubuntu 3/3 通过（33 秒）。另用实际 DSH、合成模型和 Temporal 验证员工提交记录后，历史响应通过同一契约，作者、原任务和执行轮次可逐项核对，macOS 1/1 通过（70 秒）。[记录与历史契约](../../../../../packages/teloa/protocol/src/records/facts.ts) · [记录对话](../../../../../tests/community/record-conversations.test.mjs) · [员工录入](../../../../../tests/community/employee-record-execution.test.mjs)

## 窄屏记录正文的可操作区域

2026-11-30，Ubuntu 的 `431c815b` 整轮中，原消息引用打开固定记录后，面板下部未通过点击位置检查。在 `1f13adbb` 的 macOS 和独立 Ubuntu 构建均可复现。390 × 844 视口中，页签留给正文的高度是 647 像素，正文实际被内容撑到约 1,288 像素，下部测试位置落在视口外。

让页签正文在已分配的高度内布局，并只在右栏展开时遮住窄屏对话。macOS 和独立 Ubuntu 的原用例均通过。测试覆盖打开固定版本、点击正文下部、退回台账、键盘关闭页签，以及原输入框和消息焦点恢复。[窄屏回归](../../../../../tests/community/record-conversations.test.mjs)

两端分别重新构建工作台，串行运行记录对话、文件预览、快捷键、员工档案、交互终端和对话概览六份用例，各 14/14 通过，零跳过。固定版 DSH 源码及 53 行迁移截图的严格清册检查通过。[逐页清册](source-inventory.md#按页查实际验收)
