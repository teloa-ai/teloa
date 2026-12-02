# C02 消息中的员工姓名

基线 `61192a3b` 在已发送的消息里，将确认过的员工引用显示为带对话图标的姓名标签。原控件使用固定版 DSH 的 `ui-primitives/src/user-text.tsx` 和配套样式，姓名可以随正文一起选择和复制。独立工作台保留了同一呈现和 MIT 许可。原控件 `61192a3b:packages/client/ui-workbench/src/client/EmployeeMentionReference.tsx` · [独立控件](../../../../../packages/teloa/workbench/src/client/conversation/references/EmployeeMentionReference.tsx) · [迁入的 DSH 源码](../../../../../packages/teloa/workbench/src/client/conversation/primitives/user-text.tsx) · [许可](../../../../../packages/teloa/workbench/src/client/conversation/LICENSE)

2026-11-26，使用合成员工在 Firefox 对照原版和迁入控件。下表每对截图的标签、正文和基线位置逐像素相同，取样区域均为 320 × 39 像素。

| 视口宽度  | 原控件                                                      | 迁入控件                                                   |
| --------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| 1366 像素 | [桌面](skeleton-screens/original-employee-mention-1366.png) | [桌面](skeleton-screens/current-employee-mention-1366.png) |
| 390 像素  | [窄屏](skeleton-screens/original-employee-mention-390.png)  | [窄屏](skeleton-screens/current-employee-mention-390.png)  |

同一团队、同一员工、同一版本的可见目录姓名优先。目录已换版时可显示当前读者仍有权查看的原消息姓名。换到其他团队、员工或消息，或撤回可见姓名后，标签及悬停提示都只显示「@AI 员工」。手写的「@同事」保留原文。点击标签后浏览器没有发起网络请求。[Firefox 用例](../../../../../tests/community/employee-mention-reference.test.mjs)

与手动接续控件联跑两个测试文件，5/5 通过。工作台生产构建、类型检查和注册清单都已核对。此处登记为「仅迁源码」。正式对话中的引用数据和发送对象仍待确认。[待确认的接收人](../design.md#私人主聊中的员工提及)

2026-12-02，私人主聊提及的接收范围已确认，实际消息交付待实施与验收。本页的实测覆盖控件。[确认记录](../design.md#私人主聊中的员工提及)

## 已确认回复下的员工署名

原工作台在已保存的答复下显示当轮实际参与员工的名字。流式文字尚无正式消息号时，署名留空。迁入控件只接收当前读者可见的署名，核对对话号、执行号和答复号；换到其他答复、本人消息，或收回署名后，名字随即消失。此处登记为「仅迁源码」。私人主聊里提及员工后由谁答复，仍按上方的待确认事项处理。原控件 `61192a3b:packages/client/ui-workbench/src/client/EmployeeMentionReplyLabel.tsx` · [迁入控件](../../../../../packages/teloa/workbench/src/client/conversation/references/EmployeeMentionReplyLabel.tsx)

2026-11-26，Firefox 使用同一段合成答复和员工姓名，在两种视口对照原控件与迁入控件，320 × 88 像素的样本逐像素相同。分别切换三个编号、消息作者、流式状态、可见姓名和空姓名，七种情形均收起署名；恢复原回执后再次显示。浏览器对外请求数为零。[浏览器用例](../../../../../tests/community/employee-mention-reference.test.mjs)

| 视口宽度  | 原控件                                                    | 迁入控件                                                 |
| --------- | --------------------------------------------------------- | -------------------------------------------------------- |
| 1366 像素 | [桌面](skeleton-screens/original-employee-reply-1366.png) | [桌面](skeleton-screens/current-employee-reply-1366.png) |
| 390 像素  | [窄屏](skeleton-screens/original-employee-reply-390.png)  | [窄屏](skeleton-screens/current-employee-reply-390.png)  |
