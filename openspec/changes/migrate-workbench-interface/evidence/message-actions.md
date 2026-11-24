# 主聊消息的复制与时间

工作台沿用固定版 DSH 的消息操作条、时钟格式和本地午夜刷新。本人消息的时间在复制按钮之前，助手回复的时间在操作区尾部。两者均取平台已确认消息的发送时间，复制保留 Markdown 源文。选段、另存和交办沿用各自的平台入口。[固定版操作条源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-chat/src/client/chat) · [迁入代码](../../../../packages/teloa/workbench/src/client/conversation/MessageIconActions.tsx) · [许可](../../../../packages/teloa/workbench/src/client/conversation/LICENSE)

| 视口      | 固定版                                                            | 迁入版                                                             |
| --------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1366 像素 | [原操作条](skeleton-screens/original-message-actions-desktop.png) | [迁入操作条](skeleton-screens/current-message-actions-desktop.png) |
| 390 像素  | [原操作条](skeleton-screens/original-message-actions-narrow.png)  | [迁入操作条](skeleton-screens/current-message-actions-narrow.png)  |

两组截图使用相同的中文样本和 10:24 的时间。比较范围是本人和助手各一条消息的通用操作条，平台附加操作在下列正式页面测试中覆盖。两个视口中，原版和迁入版的 PNG 分别逐字节一致。

Firefox 打开六个正式工作台标签页，接收同一条流式回复。临时片段没有操作条，确认后的回复可在 390 像素宽的页面直接点击复制，得到带有加粗标记的源文。浏览器拒绝本人消息的第一次复制后，按钮仍显示「复制」。允许后再用 Enter 激活，收到原消息并显示「已复制」。侧聊取选区只读取消息正文。[六标签页与剪贴板](../../../../tests/community/workbench-chat.test.mjs) · [选段与带回](../../../../tests/community/side-chats-browser.test.mjs)
