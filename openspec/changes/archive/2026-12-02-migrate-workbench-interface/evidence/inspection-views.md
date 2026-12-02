# 会话浏览器提示和右栏详情

从当前基准 `61192a3b` 迁入了输入框上沿的浏览器停止提示、状态读取器和右栏的「报告／依据」切换。两处均可单独渲染，数据和对象由调用方按当前会话提供。当前发行仍从对话菜单下载已同步的执行摘要，完整观察面板的接入条件见 B7。原提示 `61192a3b:packages/client/ui-workbench/src/client/SessionBrowserStopNotice.tsx` · 原右栏 `61192a3b:packages/client/ui-workbench/src/client/SidebarRightTabBody.tsx` · [迁入源码](../../../../../packages/teloa/workbench/src/client/conversation/inspection/) · [B7 观察边界](../../../../../docs/architecture/core/b7-observability/agent-observability.md)

## 2026-11-24 验收

用合成状态渲染独立组件。在 Firefox 中，尚无读取资格时调用数为零。授予读取后可看到「关闭结果未确认」，点「重新检查」能显示失败或暂停状态。收回资格后提示收起。连续通知只合并为一次后续读取，卸载或撤权前发出的旧结果被丢弃。浏览器用例和五项读取器用例均通过。[操作与状态](../../../../../tests/community/inspection-views.test.mjs) · [迟到结果和读失败](../../../../../tests/community/optional-settings/browser-stop-cases.ts)

同一个右栏里，可用键盘切到当前对象的依据。换对象后先显示新对象报告，有权查看的依据消失时切回报告，目标不可用时显示原状态提示。两组组件与基准使用相同中文、浅色、状态和视口；逐像素对比相同。组件用例中的网络请求和 WebSocket 连接均为零。

| 组件           | 桌面（1366 像素宽）                                                                                                    | 窄屏（390 像素宽）                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 浏览器停止提示 | [基准](skeleton-screens/original-browser-stop-desktop.png) · [迁入](skeleton-screens/current-browser-stop-desktop.png) | [基准](skeleton-screens/original-browser-stop-narrow.png) · [迁入](skeleton-screens/current-browser-stop-narrow.png) |
| 右栏详情       | [基准](skeleton-screens/original-detail-tab-desktop.png) · [迁入](skeleton-screens/current-detail-tab-desktop.png)     | [基准](skeleton-screens/original-detail-tab-narrow.png) · [迁入](skeleton-screens/current-detail-tab-narrow.png)     |

## 右栏页签标题

任务、员工和业务空间在原右栏分别注册正文与标题。标题优先显示该页签当前可读的对象名。当对象名称失去可读性时，页签立即回到开页时的通用标题。新版沿用原来的单个 `span`，由调用方提供当前对象的名称和订阅。原组件 `61192a3b:packages/client/ui-workbench/src/client/SidebarRightTabTitle.tsx` · [迁入组件](../../../../../packages/teloa/workbench/src/client/conversation/inspection/SidebarRightTabTitle.tsx)

2026-11-25，在 1366 和 390 像素宽的 Firefox 中并排运行基准与迁入组件。每个视口核对十个连续状态，包含切换三类对象、改名、更新其他页签及失去名称。两边每一步的标题 DOM 均相同。独立工作台的正式会话仍可打开[已接入的工作概览](conversation-work-overview.md)，原通用页签的标题和正文保存在条件组件中。[浏览器回归](../../../../../tests/community/inspection-views.test.mjs)

## 在原对话核对任务

基准 `61192a3b` 的 `WorkbenchFrame.tsx` 把选定任务交给原右栏的详情页。2026-11-27，在新版工作概览中打开「记录」仍会离开对话，直接读取该对话的任务详情也返回 404。接回原页签后，工作概览保留展开位置，任务详情复用任务目录已有的表单与权限检查。[概览入口](../../../../../packages/teloa/workbench/src/client/conversation/overview/ConversationOverview.tsx) · [任务页签](../../../../../packages/teloa/workbench/src/client/conversation/inspection/TaskInspection.tsx)

平台先核对当前对话与该任务的来源，再一起读取任务和最近一版报告的编号。用两支团队、两段对话和两版报告验证，换一段本人也能打开的对话读取原任务返回 404，改用员工身份返回 403。团队 Node 下线后，Firefox 仍能在 1440 像素宽的工作台查看任务并读到第二版引用的依据。该业务记录还有另一份摘录，原报告没有引用，页签只列出引用的一份。[平台读取](../../../../../packages/teloa/platform/src/domains/work-directory/conversation-overview.ts) · [浏览器与接口用例](../../../../../tests/community/conversation-overview.test.mjs)

键盘打开、关闭后焦点回到原「记录」按钮。切到另一项工作时复用任务页签，再打开另一段对话时收起原任务。即使收到另一段对话的有效响应，页面也会显示重试，直到取得本对话的数据。390 像素宽时按原布局收起概览。

任务页签内点「下载原件」取得的字节与提交的摘录相同，SHA-256 与第二版报告引用一致。概览、检查视图、任务卡、交互终端和工作文件五份测试串行运行，14 项全部通过，用时 3 分 6 秒。构建、三个包的类型检查和原注册清单均通过。

## 对话里的三个对象页签

基准 `sidebar-right-tabs.ts` 的 `TELOA_RAIL_KINDS` 将任务、员工和业务空间交给 `index.ts:980` 及 `index.ts:989` 两处注册显示正文与标题。新版可从任务的「记录」、对话标题中的员工、消息中的业务记录打开对应对象。每个标题跟随当前可读对象，关闭后回到发起查看的入口。[任务及依据](#在原对话核对任务) · [员工档案](employee-profiles.md#从对话标题打开档案) · [团队与业务记录](record-conversation-input.md#从消息在原对话核对业务记录)
