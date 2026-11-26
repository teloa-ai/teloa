# C02 继续未完成的工作

基线 `61192a3b` 的输入框右侧有一个播放形按钮。DSH 确认原会话保留了可接续的历史前缀时，本人可以点它继续。打开页面、加载历史和重新连接只会查询状态。按钮沿用原图标、尺寸、键盘焦点及恢复提示。[原控件](../../../../packages/client/ui-workbench/src/client/SessionContinuationButton.tsx) · [迁入控件](../../../../packages/teloa/workbench/src/client/conversation/continuation/SessionContinuationButton.tsx)

2026-11-26，用固定的会话编号、历史摘要和一个未发送的草稿，在两种 Firefox 视口独立渲染原组件和迁入组件。按 Enter 后待回执期间按钮禁用。回执未确认时保留错误提示，第二次由本人点击后沿用原摘要，草稿原文保留。两组各自宽 320、高 104 像素的控件取样逐像素相同。

| 视口宽度  | 原组件                                                         | 迁入组件                                                      |
| --------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 像素 | [桌面](skeleton-screens/original-manual-continuation-1366.png) | [桌面](skeleton-screens/current-manual-continuation-1366.png) |
| 390 像素  | [窄屏](skeleton-screens/original-manual-continuation-390.png)  | [窄屏](skeleton-screens/current-manual-continuation-390.png)  |

会话正在运行、有待确认的输入或存在阻塞时，控件隐藏。切换会话归属后，先前的查询或接续回执不能替换新会话的检查点。对话离线再恢复也须重新核对。[状态与浏览器用例](../../../../tests/community/session-continuation.test.mjs)

与右栏、浏览器关闭状态一起运行两个测试文件，10/10 通过，跳过和取消均为零。工作台生产构建和 TypeScript 检查通过。接续控件在独立页面验证，页面没有对外发送请求。

此项登记为「仅迁源码」。正式接入要由当前 Teloa Node 证实具体会话的可用检查点，并从同一原会话取回接续回执。现有工作台的消息发送核对和停止生成分别使用自己的回执。[消息发送核对](prompt-rejection.md) · [停止生成](conversation-stop.md)
