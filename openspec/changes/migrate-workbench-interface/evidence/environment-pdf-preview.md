# C05 工作文件的 PDF 预览

在右侧文件树打开 PDF 时，平台核对所选 Node、路径和版本，工作台取得完整文件后才加载阅读器。沿用固定版 DSH 的画布、可选文字层、缩放和逐页绘制组件。工作台随前端发行匹配的 PDF.js 6.3.289、Worker、字体、字符映射和图像解码器。[打开环境文件](../../../../docs/teams/environment-files.md) · [文件读取](../../../../packages/teloa/workbench/src/client/files/file-reader.ts) · [阅读器](../../../../packages/teloa/workbench/src/client/files/pdf/PdfBody.tsx)

## 界面对照

使用同一份两页合成 PDF，在固定版 `dsh-v0.2.1-rc.2` 的原组件和登录后的独立工作台各打开一次。以下截图取第一页，包含 PDF 自身绘制的色块、标题和页面边缘。[界面来源](../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)

| 视口            | 原 PDF 阅读器                                                 | 工作台中的阅读器                                               |
| --------------- | ------------------------------------------------------------- | -------------------------------------------------------------- |
| 桌面 1366 × 900 | [原第一页](skeleton-screens/original-pdf-preview-desktop.png) | [当前第一页](skeleton-screens/current-pdf-preview-desktop.png) |
| 窄屏 390 × 844  | [原第一页](skeleton-screens/original-pdf-preview-narrow.png)  | [当前第一页](skeleton-screens/current-pdf-preview-narrow.png)  |

## Firefox 与配对 Node

- 首次打开文件树时未请求 PDF 阅读器。点开报告后，Firefox 加载专用脚本并启动模块 Worker。两页可读，第一页的画布有预期的颜色，可以选中标题文字。测试期间 HTTP 请求均在本部署内。
- 将第一份报告放大到 150%，另开第二份报告，第二份默认适应宽度。点回第一个文件标签时恢复 150%。
- 损坏文件显示失败原因，点「重试」会新建渲染 Worker。文件超过可完整预览的大小时有下载入口，部分内容不进入 PDF 渲染器。
- 解除原 Node 配对后，报告正文从工作台收起。阅读和缩放没有发起 Agent 对话。[浏览器验收](../../../../tests/community/working-pdf-preview.test.mjs)

工作台构建、类型检查和页面来源检查通过。实际文件树、源码和 PDF 三个测试文件合计 4/4 通过，取消和跳过均为 0。PDF 的第三方许可随对应版本的前端制品分发。[构建时收集的资源和许可证](../../../../scripts/architecture/workbench-pdf.mjs)
