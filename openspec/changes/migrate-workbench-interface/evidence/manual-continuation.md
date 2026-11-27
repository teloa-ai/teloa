# C02 继续未完成的工作

基线 `61192a3b` 的输入框右侧有一个播放形按钮。DSH 确认原会话保留了可接续的历史前缀时，本人可以点它继续。打开页面、加载历史和重新连接只会查询状态。按钮沿用原图标、尺寸、键盘焦点及恢复提示。原控件 `61192a3b:packages/client/ui-workbench/src/client/SessionContinuationButton.tsx` · [迁入控件](../../../../packages/teloa/workbench/src/client/conversation/continuation/SessionContinuationButton.tsx)

2026-11-26，用固定的会话编号、历史摘要和一个未发送的草稿，在两种 Firefox 视口独立渲染原组件和迁入组件。按 Enter 后待回执期间按钮禁用。回执未确认时保留错误提示，第二次由本人点击后沿用原摘要，草稿原文保留。两组各自宽 320、高 104 像素的控件取样逐像素相同。

| 视口宽度  | 原组件                                                         | 迁入组件                                                      |
| --------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 像素 | [桌面](skeleton-screens/original-manual-continuation-1366.png) | [桌面](skeleton-screens/current-manual-continuation-1366.png) |
| 390 像素  | [窄屏](skeleton-screens/original-manual-continuation-390.png)  | [窄屏](skeleton-screens/current-manual-continuation-390.png)  |

会话正在运行、有待确认的输入或存在阻塞时，控件隐藏。切换会话归属后，先前的查询或接续回执不能替换新会话的检查点。对话离线再恢复也须重新核对。[状态与浏览器用例](../../../../tests/community/session-continuation.test.mjs)

与右栏、浏览器关闭状态一起运行两个测试文件，10/10 通过，跳过和取消均为零。工作台生产构建和 TypeScript 检查通过。接续控件在独立页面验证，页面没有对外发送请求。

此项登记为「仅迁源码」。正式接入要由当前 Teloa Node 证实具体会话的可用检查点，并从同一原会话取回接续回执。现有工作台的消息发送核对和停止生成分别使用自己的回执。[消息发送核对](prompt-rejection.md) · [停止生成](conversation-stop.md)

## 从原 Node 查询检查点

2026-11-27，私人主聊在选定目录用固定版 DSH 发起一次合成清单问答，模型服务在作答时返回错误。本人从 `GET /conversations/{id}/continuation` 取得原历史摘要。切走目录或断开 Node 后查询显示不可用，选回原目录、重连原 Node 后取得相同摘要。查询期间模型请求数保持不变。之后普通发言成功，旧执行的检查点失效。

Node 日志库第 4 版随原会话保存输入的序号、摘要、对应执行及工作目录。当前已验范围为标准私人主聊的失败回复，包括已确认的文件读取。对文件已有写入、工具结果缺失、本人停止、使用临时附件或启动其他执行的情况，保留原工作供核对。没有输入检查点的历史仍可阅读。[真实 DSH、工作目录与配对重连](../../../../tests/community/dsh-continuation.test.mjs) · [协议与返回内容](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#查询原会话能否接续)

原按钮的两种视口和未知回执重试仍按上文单独验证。主动接续如何登记到原提问或新消息，已请项目负责人决定。

串行运行真实引擎和配对查询、Node 协议降级、历史记忆撤回、原接续控件及无工具侧聊，17/17 通过，用时 55 秒。补充核对收件箱内的原消息后，真实 DSH 及配对查询的三项重跑全部通过，用时 21 秒。
