# C05 工作文件的表格预览

在所选 Node 的文件树打开工作簿，经与下载相同的环境、路径和版本校验取回文件。固定版 DSH 的 ExcelBody、工作表转换、只读样式和两份 FortuneSheet 补丁已迁入工作台。浏览器按需加载组件，在独立 Worker 解析完整字节。当前文件上限沿用工作文件预览，工作表面积及解析超时沿用固定版本。[工作文件说明](../../../../docs/teams/environment-files.md) · [预览入口](../../../../packages/teloa/workbench/src/client/files/WorkingFilePreview.tsx) · [解析器](../../../../packages/teloa/workbench/src/client/files/excel/parse.ts)

## 同一份双工作表样稿

在固定版 `dsh-v0.2.1-rc.2` 的原组件和登录后的工作台打开同一份合成 XLSX，选择第一张工作表的 A1。第一列是文字，B2 含公式，文件为它保存了数值 17。

| 工作台视口      | 原组件                                                      | 独立工作台                                                   |
| --------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| 桌面 1366 × 900 | [原表格](skeleton-screens/original-spreadsheet-desktop.png) | [当前表格](skeleton-screens/current-spreadsheet-desktop.png) |
| 窄屏 390 × 844  | [原表格](skeleton-screens/original-spreadsheet-narrow.png)  | [当前表格](skeleton-screens/current-spreadsheet-narrow.png)  |

## 从文件树核对的行为

- 在 XLSX 的画布读取保存值 17，点击 B2 后公式栏显示原公式 `2+3`，切换到第二张工作表后读到该表独有的文字。公式栏只读，表格提示公式展示的限制。
- 二进制 XLS 能打开原工作表。CSV 的前导零、引号包住的逗号和原始换行都保留；切换纯文本后再从另一标签页返回，仍是原文件的纯文本。带 BOM 的 UTF-16 TSV 也能显示为表格。
- 损坏的 XLSX 提示重试，重试会创建新的解析 Worker。超出表格面积的 CSV 提示超限；超出完整预览大小的文件保留下载入口。解除 Node 配对后，原标签页收起工作表。
- 整个浏览器用例没有向部署以外的地址发送 HTTP 请求，没有写工作文件或启动 Agent。构建清单覆盖主页面和 Worker 的实际输入，工作台资产中包含第三方许可。[Firefox 与真实 Node](../../../../tests/community/working-spreadsheet.test.mjs) · [构建输入](../../../../scripts/architecture/workbench.vite.mjs) · [许可文件](../../../../scripts/architecture/workbench-spreadsheet.mjs)

## 运行记录

2026-11-25 运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{working-spreadsheet,working-pdf-preview,working-source-preview,working-files-browser}.test.mjs`，4 个文件共 5/5 通过，耗时 2 分 6 秒。单独打包的平台登录 1/1 通过；`pnpm test:node-protocol` 在没有模型凭据和 DSH 的环境通过 5/5。[平台发行包](../../../../tests/community/workbench-login.test.mjs) · [Node 协议的离线验收](../../../../tests/community/run-node-offline.mjs)

用 `deploy/community/Platform.Dockerfile` 构建平台镜像。以 `--network none` 启动一次性检查容器，核对表格与 PDF 的分包、解析 Worker、工作台构建输入清单及双方的许可证。平台的运行包与构建输入均通过 DSH 依赖检查。
