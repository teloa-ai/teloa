# 对话回复里的交付文件

工作台按当前可见的消息范围，一次查询多轮回复的附件。平台根据本人的对话、执行和确认回复筛选已登记的文件，按稳定文件号分页。用户点文件名后才读取固定字节，阅读器复用已有的摘要核对和发布操作。[平台查询](../../../../../packages/teloa/platform/src/domains/files/reply-files.ts) · [工作台文件卡](../../../../../packages/teloa/workbench/src/client/artifacts/ReplyFiles.tsx)

| Firefox 视口 | 固定版工作台组件                                           | 独立工作台                                                        |
| ------------ | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| 1366 × 900   | [原文件卡](skeleton-screens/original-reply-files-1366.png) | [已交付的两个文件](skeleton-screens/current-reply-files-1366.png) |
| 390 × 844    | [原文件卡](skeleton-screens/original-reply-files-390.png)  | [窄屏文件卡](skeleton-screens/current-reply-files-390.png)        |

原组件取自 `61192a3b`，按相同可用宽度、文件名和主题单独渲染。两种宽度的列表分别为 620 × 125、388 × 125 像素，标题、图标和文件名区域相同。原组件读取 DSH 当轮成功写入的工作文件，两个打开操作都通往侧栏。这里的点击对象是已存入平台的固定文件，所以右侧按钮写「下载」。仅在 Node 工作目录里的文件由环境文件浏览器提供，原会话内的工作文件入口继续单列核对。原组件 `61192a3b:packages/client/ui-workbench/src/client/ProducedFileCards.tsx` · [文件交付边界](../../../../../docs/architecture/foundation/a2-teloa-node/file-transfer.md)

2026-11-26，在真实平台与配对的脚本 Node 之间上传文本、二进制文件。上传完尚未登记时查询为空。先登记文件再确认回复时，已打开的阅读器保留，关闭后文件归到原回复。回复后登记的第二份文件也出现在同一张卡。另一轮回复即使提到同一文件名，也没有生成文件卡。停止 Node 后用同一账号刷新页面，在桌面和窄屏从原消息预览，下载的二进制与原字节一致。文件列表查询临时失败时可以在原处重试。[浏览器与文件交付](../../../../../tests/community/artifact-publications-browser.test.mjs)

另以同名、同摘要的文件元数据检验分页。某轮的 65 份按 64 加 1 取回，另一轮同名文件只出现在自己的回复。其他对话无法借用这组消息范围，未登录、代员工读取和无效游标分别返回 401、403 和 400。与双向文件传输和发布回执合跑，6 项通过。[分页与归属](../../../../../tests/community/reply-files.test.mjs)

## 读取原环境中的工作文件

2026-11-26，固定版 DSH 在一次性项目中读取标记、写入报告、再编辑同一报告。平台只收到该报告的一个规范路径。失败的编辑、只读工具和 Shell 输出都没有增加文件卡。文件内容仍在原 Node，平台交付文件列表为空。协议另测未协商的上报、无效路径和超过 64 KiB 的已确认回复，后者经执行文件通道保留原位置。[真实工具调用](../../../../../tests/community/personal-environment-tools.test.mjs) · [事件契约](../../../../../tests/community/reply-files.test.mjs)

Firefox 从原回复打开修改过的 Markdown，读到最新内容。切到另一环境后仍能打开原文件；目录以外的文件可从卡片的「打开」进入原环境。文件位置被符号链接替换时停止读取。原 Node 离线后刷新，文件卡保留，右栏提示离线。[浏览器联验](../../../../../tests/community/reply-working-files-browser.test.mjs) · [工作台组件](../../../../../packages/teloa/workbench/src/client/artifacts/ReplyWorkingFiles.tsx)

2026-11-28，确认对话已切到另一个环境后，从旧回复打开原 Node 的 Markdown，并在原 Node 又保存了一次。修复前再次点击同一文件卡，右栏 30 秒后仍显示先前正文。修复后复用原标签，重新向原环境读取精确路径，第二次保存的标题可见，对话选择仍指向新环境。浏览器还核对了当前版下载、原 Node 离线和取消配对时的显示。串行运行 `reply-working-files-browser.test.mjs` 和 `working-files-browser.test.mjs`，macOS 通过 3/3（109 秒），Ubuntu 通过 3/3（99 秒），均无取消或跳过。[文件卡](../../../../../tests/community/reply-working-files-browser.test.mjs) · [目录与下载](../../../../../tests/community/working-files-browser.test.mjs)

用相同的合成绝对路径、主题和可用宽度单独渲染两个组件，方便复核卡片布局。两栏右侧动作在新工作台显示「打开」，目标是生成文件的原环境。[原桌面](skeleton-screens/original-working-files-1366.png) · [现桌面](skeleton-screens/current-working-files-1366.png) · [原窄屏](skeleton-screens/original-working-files-390.png) · [现窄屏](skeleton-screens/current-working-files-390.png)

### 分栏中的重读范围

2026-11-30，在 Firefox 将同一回复的两份工作文件分别打开在两栏。原 Node 更新两份文件后，只从原回复重新点开第一份。修复前，第二份的请求数由 1 增至 2。重读现在属于选中的文件页签。验收核对第一份显示新正文，第二份没有新增读取且保留先前版本。原环境、精确路径、当前对话环境选择、符号链接替换和断线的断言继续运行。[分栏回归](../../../../../tests/community/reply-working-files-browser.test.mjs) · [页签状态](../../../../../packages/teloa/workbench/src/client/files/FilePanels.tsx)

串行运行回复工作文件、环境文件、PDF 和 Office 预览的浏览器测试，macOS 和 Ubuntu 各通过 6/6，均无取消或跳过。两端均先构建工作台并完成类型检查。[环境目录](../../../../../tests/community/working-files-browser.test.mjs) · [PDF 预览](../../../../../tests/community/working-pdf-preview.test.mjs) · [Office 预览](../../../../../tests/community/working-office-preview.test.mjs)

## 导航进行中验证附件读取失败与重试

2026-11-28，独立 Linux 回归中，测试注入附件列表故障时向已经销毁的旧文档查询重试标记，Firefox 报出未捕获的导航异常。故障现在只属于重新加载后的文档，只影响该对话的附件目录读取。本人点原错误提示的重试按钮后，浏览器才从真实平台重新请求。修正后 macOS 的目标用例通过，Ubuntu 上同文件的两项浏览器用例均通过，同时核对了原件、下载和发布副本。[浏览器用例](../../../../../tests/community/artifact-publications-browser.test.mjs)

2026-11-29，Firefox 在两个操作中等到真实平台收到请求后才放行响应，分别核对文件阅读器中延迟到达的对话上下文，以及发布后延迟到达的副本清单。关闭 Node 并刷新，浏览器从平台读到第二条已确认回复。附件目录故障后，点重试收到原对话的成功响应，两份附件均属于第一条回复。将文件发布与助手报告的两个测试文件串行合跑，Firefox 直连回环地址，macOS、Ubuntu 各通过 5/5，均无取消或跳过。该结果覆盖这两份测试，全量社区回归另行记录。[文件发布](../../../../../tests/community/artifact-publications-browser.test.mjs) · [助手报告](../../../../../tests/community/assistant-report.test.mjs)
