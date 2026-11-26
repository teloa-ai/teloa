# 会话浏览器提示和右栏详情

从当前基准 `61192a3b` 迁入了输入框上沿的浏览器停止提示、状态读取器和右栏的「报告／依据」切换。两处均可单独渲染，数据和对象由调用方按当前会话提供。当前发行仍从对话菜单下载已同步的执行摘要，完整观察面板的接入条件见 B7。[原提示](../../../../packages/client/ui-workbench/src/client/SessionBrowserStopNotice.tsx) · [原右栏](../../../../packages/client/ui-workbench/src/client/SidebarRightTabBody.tsx) · [迁入源码](../../../../packages/teloa/workbench/src/client/conversation/inspection/) · [B7 观察边界](../../../../docs/architecture/core/b7-observability/agent-observability.md)

## 2026-11-24 验收

用合成状态渲染独立组件。在 Firefox 中，尚无读取资格时调用数为零。授予读取后可看到「关闭结果未确认」，点「重新检查」能显示失败或暂停状态。收回资格后提示收起。连续通知只合并为一次后续读取，卸载或撤权前发出的旧结果被丢弃。浏览器用例和五项读取器用例均通过。[操作与状态](../../../../tests/community/inspection-views.test.mjs) · [迟到结果和读失败](../../../../tests/community/optional-settings/browser-stop-cases.ts)

同一个右栏里，可用键盘切到当前对象的依据。换对象后先显示新对象报告，有权查看的依据消失时切回报告，目标不可用时显示原状态提示。两组组件与基准使用相同中文、浅色、状态和视口；逐像素对比相同。组件用例中的网络请求和 WebSocket 连接均为零。

| 组件           | 桌面（1366 像素宽）                                                                                                    | 窄屏（390 像素宽）                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 浏览器停止提示 | [基准](skeleton-screens/original-browser-stop-desktop.png) · [迁入](skeleton-screens/current-browser-stop-desktop.png) | [基准](skeleton-screens/original-browser-stop-narrow.png) · [迁入](skeleton-screens/current-browser-stop-narrow.png) |
| 右栏详情       | [基准](skeleton-screens/original-detail-tab-desktop.png) · [迁入](skeleton-screens/current-detail-tab-desktop.png)     | [基准](skeleton-screens/original-detail-tab-narrow.png) · [迁入](skeleton-screens/current-detail-tab-narrow.png)     |

## 右栏页签标题

任务、员工和业务空间在原右栏分别注册正文与标题。标题优先显示该页签当前可读的对象名。当对象名称失去可读性时，页签立即回到开页时的通用标题。新版沿用原来的单个 `span`，由调用方提供当前对象的名称和订阅。[原组件](../../../../packages/client/ui-workbench/src/client/SidebarRightTabTitle.tsx) · [迁入组件](../../../../packages/teloa/workbench/src/client/conversation/inspection/SidebarRightTabTitle.tsx)

2026-11-25，在 1366 和 390 像素宽的 Firefox 中并排运行基准与迁入组件。每个视口核对十个连续状态，包含切换三类对象、改名、更新其他页签及失去名称。两边每一步的标题 DOM 均相同。独立工作台的正式会话仍可打开[已接入的工作概览](conversation-work-overview.md)，原通用页签的标题和正文保存在条件组件中。[浏览器回归](../../../../tests/community/inspection-views.test.mjs)
