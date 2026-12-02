# C05 工作文件的 PDF 预览

在右侧文件树打开 PDF 时，平台核对所选 Node、路径和版本，工作台取得完整文件后才加载阅读器。沿用固定版 DSH 的画布、可选文字层、缩放和逐页绘制组件。工作台随前端发行匹配的 PDF.js 6.3.289、Worker、字体、字符映射和图像解码器。[打开环境文件](../../../../../docs/teams/environment-files.md) · [文件读取](../../../../../packages/teloa/workbench/src/client/files/file-reader.ts) · [阅读器](../../../../../packages/teloa/workbench/src/client/files/pdf/PdfBody.tsx)

## 界面对照

使用同一份两页合成 PDF，在固定版 `dsh-v0.2.1-rc.2` 的原组件和登录后的独立工作台各打开一次。以下截图取第一页，包含 PDF 自身绘制的色块、标题和页面边缘。[界面来源](../../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)

| 视口            | 原 PDF 阅读器                                                 | 工作台中的阅读器                                               |
| --------------- | ------------------------------------------------------------- | -------------------------------------------------------------- |
| 桌面 1366 × 900 | [原第一页](skeleton-screens/original-pdf-preview-desktop.png) | [当前第一页](skeleton-screens/current-pdf-preview-desktop.png) |
| 窄屏 390 × 844  | [原第一页](skeleton-screens/original-pdf-preview-narrow.png)  | [当前第一页](skeleton-screens/current-pdf-preview-narrow.png)  |

## Firefox 与配对 Node

- 首次打开文件树时未请求 PDF 阅读器。点开报告后，Firefox 加载专用脚本并启动模块 Worker。两页可读，第一页的画布有预期的颜色，可以选中标题文字。测试期间 HTTP 请求均在本部署内。
- 将第一份报告放大到 150%，另开第二份报告，第二份默认适应宽度。点回第一个文件标签时恢复 150%。
- 损坏文件显示失败原因，点「重试」会新建渲染 Worker。文件超过可完整预览的大小时有下载入口，部分内容不进入 PDF 渲染器。
- 解除原 Node 配对后，报告正文从工作台收起。阅读和缩放没有发起 Agent 对话。[浏览器验收](../../../../../tests/community/working-pdf-preview.test.mjs)

工作台构建、类型检查和页面来源检查通过。实际文件树、源码和 PDF 三个测试文件合计 4/4 通过，取消和跳过均为 0。PDF 的第三方许可随对应版本的前端制品分发。[构建时收集的资源和许可证](../../../../../scripts/architecture/workbench-pdf.mjs)

## 阅读时的页面可见性

2026-11-30，在旧构建打开两页合成 PDF，等第一页标题可见后监测 24 个浏览器帧。该期间重新挂载了 44 次页面可见性观察。文件面板每次收到当前页都写一份新的显示状态，新的回调又使 PDF 重新开始观察已经可见的页面。

文件面板现以环境和原文件路径定位显示状态，为同一文件提供稳定回调，重复报告同一页时沿用原状态。保留原本的逐页渲染、页签缩放及撤销配对后的收起规则。浏览器用例在页面稳定后检验观察次数，并保留画布、可选文字和页签恢复断言。[文件显示状态](../../../../../packages/teloa/workbench/src/client/files/FilePanels.tsx) · [回归用例](../../../../../tests/community/working-pdf-preview.test.mjs)

## Ubuntu 页签超时复查

2026-11-30，Ubuntu arm64 的 `f71fa554` 整轮在从超限文件切回已打开的报告时超时。使用同一份冻结构建，串行执行原用例及临时页签切换验证，两项均通过，零跳过，用时 52.7 秒。后者在 1366 和 390 像素之间交替改宽，八次从超限文件切回该报告。每次报告对应页签均被选中，第一页的文字可读，原 150% 缩放仍在。最后解除原 Node 配对，报告正文收起。复查未复现超时，保留整轮和首次专项的失败回执。[整轮与专项记录](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#f71fa554-的独立-ubuntu-整轮)

## macOS 同位置超时复查

2026-12-01，`d23a687b` 的 macOS 整轮也在切回报告后等待第一页文字超时。使用原构建和原限时，在同一动作临时记录指针、被选页签和已绘制文字。三次独立运行均通过，零跳过，分别用时 26.5、32.8 和 26.5 秒。每次按下和松开均落在报告页签，五个页签均保留，报告页签被选中，第一页和第二页都有文字。原失败缺少同类事件记录，超时原因仍待定位。[macOS 整轮](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#d23a687b-的-macos-整轮) · [原测试](../../../../../tests/community/working-pdf-preview.test.mjs)

## 两处切回报告的诊断

2026-12-01，独立 Ubuntu 的 `d23a687b` 整轮通过该用例。随后使用同版发行工作台复验，另一次在从第二份 PDF 切回报告时等待第一页文字超时。390 像素视口下，报告页签最初完全在滚动区外。macOS 单独复验滚动到原页签、点选后读取报告，1/1 通过，用时 27.8 秒。[Ubuntu 整轮](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#d23a687b-的独立-ubuntu-整轮)

测试现在在从第二份和超限 PDF 切回报告的两处均捕获超时现场。记录实际点击落在页签或关闭按钮、当前选中的页签、各页的隐藏标记与宽度、文字长度、Worker 数量及错误。两处都核对原 150% 缩放。单独在夹具中遮住文字层时，报告仍显示为选中，诊断记录到两页已生成的文字和存活的 Worker，测试按预期失败。清除故障注入后，以同一测试在 macOS 通过 1/1，独立 Ubuntu 连续通过 3/3，均无跳过。自然超时的原因仍待定位。[真实预览及诊断](../../../../../tests/community/working-pdf-preview.test.mjs)

## 点击落在页签的关闭按钮

2026-12-01，在独立 Ubuntu 交替使用 1366 和 390 像素的宽度，分别从超限和第二份 PDF 切回报告。原测试第六次切换超时。诊断记录到点击实际落在 `report.pdf` 页签内的关闭按钮，报告页签随即消失。第二份 PDF 仍被选中，其两页文字和 Worker 可用。此前整轮的同类超时缺少点击现场。

现行测试点击可见的报告标题，并核对该页签是否选中。分别在桌面从第二份 PDF 切回，在窄屏从超限 PDF 切回，都检查第一页文字与原 150% 缩放，解除原 Node 配对后仍检查正文收起。标准用例和各八次切回的补测在 macOS、独立 Ubuntu 各通过 2/2，零跳过，用时 70.3 秒和 61.2 秒。变动限于用例。[标准用例](../../../../../tests/community/working-pdf-preview.test.mjs)
