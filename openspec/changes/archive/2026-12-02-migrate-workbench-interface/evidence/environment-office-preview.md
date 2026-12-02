# C05 工作文件的 Office 预览

在对话的文件树中打开 Word 或 PowerPoint，使用所选 Teloa Node 本地的转换器。工作台沿用固定版 DSH 的 Office 加载、错误、重试、字体提示和 PDF 阅读控件。原文件的下载始终固定到打开时的版本。[支持的操作](../../../../../docs/teams/environment-files.md) · [Office 阅读器](../../../../../packages/teloa/workbench/src/client/files/office/OfficeBody.tsx)

| 页面条件        | 固定版 DSH                                                             | 独立工作台                                                        |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 桌面 1366 × 900 | [原 Office 组件](skeleton-screens/original-office-preview-desktop.png) | [当前工作台](skeleton-screens/current-office-preview-desktop.png) |
| 窄屏 390 × 844  | [原 Office 组件](skeleton-screens/original-office-preview-narrow.png)  | [当前工作台](skeleton-screens/current-office-preview-narrow.png)  |

四张图使用同一页合成 Word 报告。第一组的页面区域为 414 × 535 像素，第二组为 365 × 472 像素。原组件样本直接取得预先在 Node 转换的 PDF，当前样本从工作台文件树选取原始 DOCX，经过已配对 Node 实际转换、分块校验和浏览器绘制。

Firefox 实测能读取 Word 和 PowerPoint 正文、查看缺失字体、用 Escape 返回原按钮、下载逐字节相同的原始 Word 文件。替换已打开的文件后，旧下载和旧预览请求均返回 409。损坏文档换成新版本后可以在原位置重试。解除配对会收起打开的内容。另用固定版 DSH 自带的两份 Office 97–2003 合成文件核对 DOC 与 PPT 正文。[旧格式样本及许可](../../../../../tests/community/fixtures/office/LICENSE)[浏览器及监听 Node 用例](../../../../../tests/community/working-office-preview.test.mjs)

平台只转发带配对签名的分块。文件版本、转出 PDF 的摘要、该 PDF 缺失字体的清单分别核对。旧 Node 仍支持原文件下载。平台主动连接时也能从监听 Node 读取同一 PDF，超过转换输入上限时返回 413。两种方向均不需要启动 Agent。[工作文件契约](../../2026-12-02-integrate-community-backend/specs/environment-capability-binding/spec.md#scenario-预览所选环境中的-office-文件)

2026-11-25，Office、PDF、Excel、HTML 及分块读文件联验 9/9 通过，耗时 1 分 23 秒。另用仓库的 `deploy/community/Node.Dockerfile` 构建正式 Node 镜像，在禁用网络的 Linux arm64 容器里直接调用镜像自带的适配器。DOC 和 PPT 分别生成 10,911 和 13,846 字节的 PDF。此处验证的是镜像里的转换能力，完整安装回归另行记录。[正式安装记录](../../2026-12-02-integrate-community-backend/verification/release-versions.md)

## Ubuntu 的转换响应诊断

用 `eca63fac` 的 701 个已核对工作台产物复验，监听 Node 的 Office 源文件和签名分块读取通过。浏览器在常规 100 秒总限时内未完成整组操作。另只延长观测时限并记录各步，在约 9 秒内拿到第一份 Word 的 200 响应，读到正文和字体信息。下一份 `slides.pptx` 在原有 87 秒响应观察窗内没有返回匹配的响应。保留两次失败，继续区分实际发出的文件请求与 Node 转换用时。[虚拟机内存与整轮记录](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#eca63fac-的冻结构建与整轮准备)

在相同构建加上浏览器取消和服务端响应观测，第一次在约 58 秒内完成四种有效格式、损坏文件重试和撤销配对。随后保留常规总限时复验两次，第一次约 66 秒通过，第二次在等待 PPTX 响应时取消。失败的读取已进入平台，约 12 秒后服务端观察到响应尚未完成而连接关闭，Firefox 记录 `NS_ERROR_ABORT`。同一次读取未观察到 Office 组件调用 `AbortController.abort()`。可确定浏览器没有收到这次转换响应，连接被关闭的原因仍未确认。原无诊断用例的超时也保留。

### 同一个文件重试一次传输

Firefox 回环直连也发生了转换响应前的连接中断。当时原 PPT 标签仍然选中，页面显示无法预览及重试入口。另在未含此次修复的正式包中人为关闭第一次传输，能从原标签手动重试并读到同一 Node 和源版本的正文。

现为尚未被用户取消的 Office 读取，在浏览器获取 HTTP 响应前遇到传输错误时，以原 URL 和原中止信号重试一次。两次请求使用同一环境、源版本和分块范围，平台继续逐次核对读权。已收到的 HTTP 错误会原样交付给原有错误处理，损坏文件仍需按原流程操作。浏览器回归主动中断第一次 DOCX 请求并核对两次请求的版本一致，继续校验 DOC、DOCX、PPT、PPTX、损坏文件重试、原件下载及撤销配对。Ubuntu 用逐文件核对的工作台产物执行原有 100 秒单项期限，两项 Office 用例 2/2 通过，浏览器用例约 80 秒，含监听 Node 的整组约 107 秒。[文件读取](../../../../../packages/teloa/workbench/src/client/files/file-reader.ts) · [浏览器及签名分块用例](../../../../../tests/community/working-office-preview.test.mjs)

macOS 文件专项串行运行 12 项，Office 浏览器和监听 Node 两项均通过，HTML、图片、文件树和 PDF 均通过。整组 11 项通过、1 项失败，退出码 1。失败用例的监听 Node 方向在 HTTPS 交换多段提示和回复时超过 30 秒，主动连接方向通过。相同构建单独重跑 TLS 用例 1/1 通过，用时约 38 秒，覆盖两种连接方向。原整组失败保留。

## 分步核对转换和渲染

2026-11-30，Ubuntu 整组诊断捕获 `draft.docx` 修复后的浏览器重试。所选 Node 用 11.4 秒完成并返回 200，浏览器随后启动 PDF Worker。原来一个 14 秒的正文等待同时包含了转换和渲染，失败时已经找到隐藏的文字层，采集诊断时正文已经可见。

验收现先核对所选 Node、文件名以及转换结果，再沿用 14 秒等待可见正文。场景分别要求正常转换返回 200、损坏文件返回 422；还保留原文件下载的固定版、旧格式文字、字体提示和解除配对断言。业务上的转换期限沿用现有协议。[转换期限](../../../../../packages/teloa/protocol/src/node/working-files.ts) · [浏览器用例](../../../../../tests/community/working-office-preview.test.mjs)

## 整例期限与单次转换

2026-12-01，`2062c129` 在独立 Ubuntu 的整轮中，浏览器 Office 用例达到整例 100 秒而停止，配对监听方向的签名文件测试通过。在相同构建的诊断副本保留原时限和断言，环境准备耗时约 45 秒，第 73 秒才开始第一次转换请求。整例第 100 秒取消，清理期间观察到这次请求的 HTTP 503。该回执的来源仍待核对。`7e81277a` 在 macOS 原用例通过 2/2，浏览器项耗时约 94 秒。

浏览器用例的总时限现在包含冷启动以及六次有独立期限的转换和页面等待。每次转换仍等待协议时限加 12 秒的测试容差，可见正文及页面交互仍按 14 秒等待。HTTP 状态、版本、字体、原件、复原及撤权断言照原用例执行。[用例](../../../../../tests/community/working-office-preview.test.mjs) · [整轮结果](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#ubuntu-完整结果)

把该测试换入同一 Ubuntu 冻结构建后，首次 DOCX 转换请求在 87 秒内仍未观察到浏览器响应。该结果由单次转换等待报出，保留为实际失败。整例期限调整解决了提前取消，当前仍需定位第一个转换响应未到达的原因。

在用于干净安装复验的另一台 Ubuntu 26.04.1 arm64，用 `7e81277a` 的独立构建和调整后的测试运行两项。Firefox 用例约 84.1 秒通过，监听 Node 的签名分块用例约 19.4 秒通过。合计 2/2，零失败、取消或跳过，用时 110.1 秒。两项分别保留断流后同版重试、六次转换检查、原件下载、撤权，以及监听方向的源版本和摘要检查。该机开跑前可用内存约 6.6 GiB，没有交换区。原回归虚拟机的失败仍保留。[独立安装环境](../../2026-12-02-integrate-community-backend/verification/release-7e81277a.md#正式安装与仓库检查)
