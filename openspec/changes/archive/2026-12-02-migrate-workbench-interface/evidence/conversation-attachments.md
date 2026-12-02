# 主聊的附件草稿与已发文件

输入框沿用固定版 DSH 的附件条、文件卡、图片缩略图、拖放提示和原图预览。工作台负责保存浏览器选择的文件，按本人登录会话、标签页和对话找回草稿。点发送后才开始向平台上传。已确认的文件可从原消息下载，图片可直接打开原图。[固定版 UI 源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-attachment/src) · [工作台实现](../../../../../packages/teloa/workbench/src/client/conversation/attachments/) · [上游许可](../../../../../packages/teloa/workbench/src/client/conversation/LICENSE)

| 视口      | 固定版附件条                                                   | 迁入版附件条                                                  |
| --------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 像素 | [原版](skeleton-screens/original-chat-draft-files-desktop.png) | [迁入](skeleton-screens/current-chat-draft-files-desktop.png) |
| 390 像素  | [原版](skeleton-screens/original-chat-draft-files-narrow.png)  | [迁入](skeleton-screens/current-chat-draft-files-narrow.png)  |

两套视口各放入三个相同的中文文件卡。每套视口的原版与迁入版 PNG 分别完全一致。截图只覆盖输入框附件条。

## 浏览器操作

Firefox 在 390 像素宽的正式工作台给员工对话选入文本文件，切换对话、返回并刷新。输入框找回原文与文件，在此期间浏览器的上传请求数为零。随后拦下已经受理的发送回执，刷新后按原请求号取回消息。文件草稿和已送文本从输入框清除，历史中只有本人消息和一条员工回复。员工 Node 断开后，仍能从原消息下载同一份正文。

另一个私人对话只发一张图片。发送前后都可从缩略图打开原图、按 Escape 返回，并能下载原始文件。平台保存的本人消息没有额外填入的正文。[窄屏发送、回执恢复和图片](../../../../../tests/community/conversation-attachments-browser.test.mjs) · [接收方 DSH 与上传边界](../../2026-12-02-integrate-community-backend/verification/conversation-attachments.md)

同一测试还在平台收到消息前中断一次发送。本人移除原附件、修改正文再点发送，页面先列出原文件并按原请求号核对。本人选择「保留当前草稿」后仍可编辑，此时平台的消息数与中断前相同。本人再次点发送才发布修改后的正文。

首次在窄屏检查时，电脑环境的首次提示遮住了行内核对按钮。现沿用工作台原输入框的弹层，测试在首次提示仍展开时用指针完成核对。三份关联测试文件单独复验全部通过，覆盖分块、固定版 DSH、私人侧聊及环境文件树。较早的一轮 15 项联验中有两项超时，另一项在测试库初始化时连接中断，保留该轮结果。

## 草稿图片在窗口变化时打开原图

2026-11-25 在 Firefox 的 390 像素宽工作台按住草稿缩略图，再将窗口调宽。按钮左边从 26 像素移至 456 像素，原先松手后没有打开原图。更新后按下时记住所选图片，松开时用当前草稿中的附件编号打开它。按 Esc 关闭后仍可从原对话发送，平台取回同一份图片。[附件的浏览器用例](../../../../../tests/community/conversation-attachments-browser.test.mjs)

与快捷键联跑，两个文件共 6/6 通过，耗时 1 分 58 秒。覆盖丢失文字消息回执后的附件恢复，以及工作台切换执行环境时的键盘输入。[环境切换](workbench-shortcuts.md#切换环境时按终端快捷键)

## 已发图片按原比例预览

2026-11-29，Firefox 在 390 像素宽的工作台发送一张 960 × 120 的合成 PNG。原先从历史消息重读时，图片显示成 240 × 240 的居中方块。固定版 DSH 会将同一张图显示为 240 × 60，并保留左侧。新版从浏览器已解码的图片读取实际宽高，沿用原预览尺寸和裁切位置。平台交付的文件仍按字节数和摘要校验。

macOS 与独立 Ubuntu 的 Firefox 均核对了发送后及刷新后的原图尺寸、按钮实际尺寸和裁切位置。点击可查看原图，Escape 返回原消息。macOS 的附件浏览器与上传用例合计 4/4 通过，Ubuntu 浏览器用例 1/1 通过。工作台类型检查、生产构建及 C02 源码核对通过。[浏览器用例](../../../../../tests/community/conversation-attachments-browser.test.mjs) · [固定版预览组件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-attachment/src/MessageImage.tsx)
