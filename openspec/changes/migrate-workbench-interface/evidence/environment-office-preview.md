# C05 工作文件的 Office 预览

在对话的文件树中打开 Word 或 PowerPoint，使用所选 Teloa Node 本地的转换器。工作台沿用固定版 DSH 的 Office 加载、错误、重试、字体提示和 PDF 阅读控件。原文件的下载始终固定到打开时的版本。[支持的操作](../../../../docs/teams/environment-files.md) · [Office 阅读器](../../../../packages/teloa/workbench/src/client/files/office/OfficeBody.tsx)

| 页面条件        | 固定版 DSH                                                             | 独立工作台                                                        |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 桌面 1366 × 900 | [原 Office 组件](skeleton-screens/original-office-preview-desktop.png) | [当前工作台](skeleton-screens/current-office-preview-desktop.png) |
| 窄屏 390 × 844  | [原 Office 组件](skeleton-screens/original-office-preview-narrow.png)  | [当前工作台](skeleton-screens/current-office-preview-narrow.png)  |

四张图使用同一页合成 Word 报告。第一组的页面区域为 414 × 535 像素，第二组为 365 × 472 像素。原组件样本直接取得预先在 Node 转换的 PDF，当前样本从工作台文件树选取原始 DOCX，经过已配对 Node 实际转换、分块校验和浏览器绘制。

Firefox 实测能读取 Word 和 PowerPoint 正文、查看缺失字体、用 Escape 返回原按钮、下载逐字节相同的原始 Word 文件。替换已打开的文件后，旧下载和旧预览请求均返回 409。损坏文档换成新版本后可以在原位置重试。解除配对会收起打开的内容。另用固定版 DSH 自带的两份 Office 97–2003 合成文件核对 DOC 与 PPT 正文。[旧格式样本及许可](../../../../tests/community/fixtures/office/LICENSE)[浏览器及监听 Node 用例](../../../../tests/community/working-office-preview.test.mjs)

平台只转发带配对签名的分块。文件版本、转出 PDF 的摘要、该 PDF 缺失字体的清单分别核对。旧 Node 仍支持原文件下载。平台主动连接时也能从监听 Node 读取同一 PDF，超过转换输入上限时返回 413。两种方向均不需要启动 Agent。[工作文件契约](../../integrate-community-backend/specs/environment-capability-binding/spec.md#scenario-预览所选环境中的-office-文件)

2026-11-25，Office、PDF、Excel、HTML 及分块读文件联验 9/9 通过，耗时 1 分 23 秒。另用仓库的 `deploy/community/Node.Dockerfile` 构建正式 Node 镜像，在禁用网络的 Linux arm64 容器里直接调用镜像自带的适配器。DOC 和 PPT 分别生成 10,911 和 13,846 字节的 PDF。此处验证的是镜像里的转换能力，完整安装回归另行记录。[正式安装记录](../../integrate-community-backend/verification/release-versions.md)

## Ubuntu 的转换响应诊断

用 `eca63fac` 的 701 个已核对工作台产物复验，监听 Node 的 Office 源文件和签名分块读取通过。浏览器在常规 100 秒总限时内未完成整组操作。另只延长观测时限并记录各步，在约 9 秒内拿到第一份 Word 的 200 响应，读到正文和字体信息。下一份 `slides.pptx` 在原有 87 秒响应观察窗内没有返回匹配的响应。保留两次失败，继续区分实际发出的文件请求与 Node 转换用时。[虚拟机内存与整轮记录](../../integrate-community-backend/verification/community-suite-release-candidates.md#eca63fac-的冻结构建与整轮准备)

## 分步核对转换和渲染

2026-11-30，Ubuntu 整组诊断捕获 `draft.docx` 修复后的浏览器重试。所选 Node 用 11.4 秒完成并返回 200，浏览器随后启动 PDF Worker。原来一个 14 秒的正文等待同时包含了转换和渲染，失败时已经找到隐藏的文字层，采集诊断时正文已经可见。

验收现先核对所选 Node、文件名以及转换结果，再沿用 14 秒等待可见正文。场景分别要求正常转换返回 200、损坏文件返回 422；还保留原文件下载的固定版、旧格式文字、字体提示和解除配对断言。业务上的转换期限沿用现有协议。[转换期限](../../../../packages/teloa/protocol/src/node/working-files.ts) · [浏览器用例](../../../../tests/community/working-office-preview.test.mjs)
