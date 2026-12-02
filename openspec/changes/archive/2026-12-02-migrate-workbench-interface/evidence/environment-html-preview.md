# C05 工作文件的静态 HTML 预览

在文件树中打开 HTML，独立工作台取回所选 Node 上该版本的完整字节。阅读器迁自固定版 DSH 的 `HtmlBody` 静态分支和 `basic-document.ts`。DOMPurify 沿用固定版的 3.4.16，解析后在独立的沙箱 iframe 内显示。用户可以切换至源代码或纯文本。[静态阅读组件](../../../../../packages/teloa/workbench/src/client/files/html/HtmlBody.tsx) · [文档处理](../../../../../packages/teloa/workbench/src/client/files/html/basic-document.ts) · [随包许可](../../../../../packages/teloa/workbench/public/assets/dompurify-3.4.16-license.txt)

| 工作台视口      | 原组件                                                        | 独立工作台                                                     |
| --------------- | ------------------------------------------------------------- | -------------------------------------------------------------- |
| 桌面 1366 × 900 | [原静态文档](skeleton-screens/original-file-html-desktop.png) | [当前静态文档](skeleton-screens/current-file-html-desktop.png) |
| 窄屏 390 × 844  | [原静态文档](skeleton-screens/original-file-html-narrow.png)  | [当前静态文档](skeleton-screens/current-file-html-narrow.png)  |

两组截图使用相同的合成交接表。原组件挂在固定版 DSH 的基础主题中，独立工作台沿用自己的页面底色。桌面文档区域均为 438 × 745 像素，窄屏均为 389 × 689。浏览器实际测得标题为内嵌样式指定的 26 像素，可用表格语义读到「已签收」。

Firefox 从正式文件入口下载同一版，逐字核对包含 CRLF 的原文。切到纯文本再返回仍保留所选模式。异常 UTF-8 文件提示错误，更换原文件后可重新读取。文件过大时保留下载入口，解除配对会关闭已打开的正文。本次没有读取样稿引用的相邻样式文件，浏览器外部请求和 Agent 执行均为零。[真实 Node 与工作台用例](../../../../../tests/community/working-html-preview.test.mjs)

2026-11-25，静态 HTML、图片、代码和文件树 4 个测试文件合计 5/5 通过，耗时 1 分 7 秒。本次取样为原组件的默认静态模式。原版开发者开关下可运行脚本的交互预览尚未迁入正式入口。

## 自动滚动时回到原标签

冻结候选 `46ef030b` 在 macOS 和 Ubuntu 均出现同一现象。打开过大的 HTML 后，点击回到原 `report.html` 标签，超过 12 秒仍看不到原纯文本。按同一顺序快速往返两个标签，前 16 次成功重读，第 17 次的鼠标按下、放开和点击都落在刚显现的关闭按钮上。原标签从工作台消失，平台没有收到该次文件读取。

在同一冻结构建中只关闭标签栏的自动滚动动画，连续 18 次都正确回到原标签。核对了 18 次原文件读取、17 次大文件回读和纯文本原文。正式修复让栏宽不足时自动一次定位到所选标签，保留手动关闭、拖拽和每个标签的查看状态。常规 HTML 回归加入 8 次往返，逐次核对选中标签和原纯文本。[定位样式](../../../../../packages/teloa/workbench/src/client/files/dockkit/components/dockkit.module.css) · [真实浏览器回归](../../../../../tests/community/working-html-preview.test.mjs)

macOS 构建后串行复验 HTML、图片、文件树、Office、PDF 和终端，共 9/9 通过，零失败、跳过或取消，用时 202 秒。独立 Ubuntu 逐文件核对 701 个工作台产物后，HTML 和图片分别通过 1/1。Ubuntu 的 Office 专项在补齐独立目录的工作台依赖后重新运行，Firefox 在等待第一次转换响应时关闭页面，当前组合的 Office 独立复验仍待完成。[整轮历史](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#46ef030b-的独立-ubuntu-整轮结果)
