# C05 工作文件的表格预览

在所选 Node 的文件树打开工作簿，经与下载相同的环境、路径和版本校验取回文件。固定版 DSH 的 ExcelBody、工作表转换、只读样式和两份 FortuneSheet 补丁已迁入工作台。浏览器按需加载组件，在独立 Worker 解析完整字节。当前文件上限沿用工作文件预览，工作表面积及解析超时沿用固定版本。[工作文件说明](../../../../../docs/teams/environment-files.md) · [预览入口](../../../../../packages/teloa/workbench/src/client/files/WorkingFilePreview.tsx) · [解析器](../../../../../packages/teloa/workbench/src/client/files/excel/parse.ts)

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
- 整个浏览器用例没有向部署以外的地址发送 HTTP 请求，没有写工作文件或启动 Agent。构建清单覆盖主页面和 Worker 的实际输入，工作台资产中包含第三方许可。[Firefox 与真实 Node](../../../../../tests/community/working-spreadsheet.test.mjs) · [构建输入](../../../../../scripts/architecture/workbench.vite.mjs) · [许可文件](../../../../../scripts/architecture/workbench-spreadsheet.mjs)

## 运行记录

2026-11-25 运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{working-spreadsheet,working-pdf-preview,working-source-preview,working-files-browser}.test.mjs`，4 个文件共 5/5 通过，耗时 2 分 6 秒。单独打包的平台登录 1/1 通过；`pnpm test:node-protocol` 在没有模型凭据和 DSH 的环境通过 5/5。[平台发行包](../../../../../tests/community/workbench-login.test.mjs) · [Node 协议的离线验收](../../../../../tests/community/run-node-offline.mjs)

用 `deploy/community/Platform.Dockerfile` 构建平台镜像。以 `--network none` 启动一次性检查容器，核对表格与 PDF 的分包、解析 Worker、工作台构建输入清单及双方的许可证。平台的运行包与构建输入均通过 DSH 依赖检查。

## 首次绘制和工作表名称

2026-11-25，`8e7034c9` 的整轮回归在打开工作簿后读到一个可见的可编辑元素，当次断言没有记录元素名称。另在真实 Firefox 中双击工作表「Summary」，稳定复现了标签名可进入编辑状态。原来的 `allowEdit={false}` 仍允许这项手势进入 FortuneSheet 的改名处理。

新版预览在工作簿首次绘制及重建后保持编辑字段只读，并在表签接收双击前阻止改名。在原样本中切换工作表和查看公式均成功，CSV 页可重新打开原文。双击后输入字母，名称仍是「Summary」。从初始绘制到读到已保存的公式结果，未观察到可见的可编辑字段。浏览器用例还核对了零文件写入和零外部 HTTP 请求。[真实浏览器操作](../../../../../tests/community/working-spreadsheet.test.mjs) · [独立工作台的只读预览](../../../../../packages/teloa/workbench/src/client/files/excel/ExcelBody.tsx)

工作表与源文件预览两项通过，耗时 23.0 秒。对最终的浏览器测试再次独立运行，1/1 通过，耗时 15.1 秒。[整轮回归的四项差异](../../2026-12-02-integrate-community-backend/verification/community-suite.md#独立检出-8e7034c9)

## 0898908f 的发行包复验

2026-11-30，在 macOS 通过该签署提交的离线源码包构建，执行 `node --test --test-concurrency=1 tests/community/working-spreadsheet.test.mjs`。用例通过 1/1，零跳过，用时 34.3 秒。用实际配对 Node 打开多张表，预览损坏和超限样本，再从保留纯文本模式的 CSV 页签返回 XLSX。最后解除配对，原页签收起工作表。浏览器没有向外部地址发请求，也没有发出文件写入或 Agent 执行。旧候选的 Ubuntu 整轮曾在页签返回处超时，当次原因仍待定位。[旧候选的原始结果](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#912c16e9-的独立-ubuntu-整轮) · [发行包构建](../../2026-12-02-integrate-community-backend/verification/community-source-package.md#0898908f-的源码包复核)

## 按文件标题切换 CSV 和 XLSX

2026-12-01，PDF 的实测发现，点击整个页签可能落在其内部的关闭按钮。表格用例同样改为点击具体的 CSV 和 XLSX 标题。Firefox 在 macOS 和独立 Ubuntu 上各通过 1/1，零跳过，用时 34.2 秒和 32.5 秒。仍核对 CSV 保留纯文本、XLSX 读回工作表，以及解除原 Node 配对后收起正文。[PDF 的点击现场](environment-pdf-preview.md#点击落在页签的关闭按钮) · [表格用例](../../../../../tests/community/working-spreadsheet.test.mjs)

独立 Ubuntu 从 `0898908f` 归档取同一测试，使用已安装且产品文件逐项相同的 `960c338a` 构建。和桌面纯键盘操作串行联跑，2/2 通过、零跳过。表格用例本身用时 86.0 秒。
