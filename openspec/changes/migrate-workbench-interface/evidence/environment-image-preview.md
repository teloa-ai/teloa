# C05 工作文件的图片预览

桌面和窄屏使用固定版 DSH 的图片排版和缩放控件。在文件树打开图片时，工作台从原 Node 读取所选版本的完整字节，浏览器负责解码。PDF 和图片共用缩放控件的翻译，各标签分别记住自己的显示比例和纵向位置。[文件预览入口](../../../../packages/teloa/workbench/src/client/files/WorkingFilePreview.tsx) · [图片组件](../../../../packages/teloa/workbench/src/client/files/image/ImageBody.tsx) · [工作文件说明](../../../../docs/teams/environment-files.md)

## 同一张图在两种窗口的显示

用固定版 DSH 的原图片组件和已登录的独立工作台打开同一张 960 × 560 合成 PNG。截图保留了完整阅读面板以及面板底部的缩放控件。

| 工作台视口      | 原组件                                                         | 独立工作台                                                      |
| --------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| 桌面 1366 × 900 | [原图片面板](skeleton-screens/original-file-image-desktop.png) | [当前图片面板](skeleton-screens/current-file-image-desktop.png) |
| 窄屏 390 × 844  | [原图片面板](skeleton-screens/original-file-image-narrow.png)  | [当前图片面板](skeleton-screens/current-file-image-narrow.png)  |

## 从文件树核对的行为

- 浏览器测得 PNG 原始宽度为 960 像素。适宽时按面板收缩，选 150% 后显示宽度为 1440 像素。切到另一个文件再返回，仍是 150%，纵向滚动位置也保留。
- 160 × 90 的 SVG 初次打开按原尺寸显示，切到纯文本后逐字比对源文件。损坏的图片显示错误，在 Node 替换文件并点「重新读取」后恢复。超过完整预览上限时显示提示。
- 在图片打开时解除配对，工作台收起正文，浏览器释放本次创建的全部图片 URL。用例记录的外部 HTTP 请求和 Agent 执行均为零。[Firefox 与真实 Node 的用例](../../../../tests/community/working-image-preview.test.mjs)

2026-11-25 联跑图片、PDF、表格、代码和文件浏览器的 5 个测试文件，共 6/6 通过，耗时 1 分 51 秒。

## 页头变化时打开文件栏

2026-11-26，Firefox 按住「文件浏览器」时，由另一连接暂停后台工作。状态出现在页头，按钮移出按下时的位置。原实现在指针原地松开后没有打开面板。修正后，同一操作打开文件栏；主动把指针移开再松手可以取消，回车和空格仍能关闭和打开。[真实手势与图片预览](../../../../tests/community/working-image-preview.test.mjs)

联跑文件树、图片、PDF 与交互终端四个测试文件，共 6/6 通过，用时 63.5 秒，跳过和取消均为零。这次也在六个 Firefox 标签页中保持了一条共享对话流，并在终端输出暂停时完成批准。工作台类型检查与正式构建通过。
