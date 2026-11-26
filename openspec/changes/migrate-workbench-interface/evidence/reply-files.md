# 对话回复里的交付文件

工作台按当前可见的消息范围，一次查询多轮回复的附件。平台根据本人的对话、执行和确认回复筛选已登记的文件，按稳定文件号分页。用户点文件名后才读取固定字节，阅读器复用已有的摘要核对和发布操作。[平台查询](../../../../packages/teloa/platform/src/domains/files/reply-files.ts) · [工作台文件卡](../../../../packages/teloa/workbench/src/client/artifacts/ReplyFiles.tsx)

| Firefox 视口 | 固定版工作台组件                                           | 独立工作台                                                        |
| ------------ | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| 1366 × 900   | [原文件卡](skeleton-screens/original-reply-files-1366.png) | [已交付的两个文件](skeleton-screens/current-reply-files-1366.png) |
| 390 × 844    | [原文件卡](skeleton-screens/original-reply-files-390.png)  | [窄屏文件卡](skeleton-screens/current-reply-files-390.png)        |

原组件取自 `61192a3b`，按相同可用宽度、文件名和主题单独渲染。两种宽度的列表分别为 620 × 125、388 × 125 像素，标题、图标和文件名区域相同。原组件读取 DSH 当轮成功写入的工作文件，两个打开操作都通往侧栏。这里的点击对象是已存入平台的固定文件，所以右侧按钮写「下载」。仅在 Node 工作目录里的文件由环境文件浏览器提供，原会话内的工作文件入口继续单列核对。[原组件](../../../../packages/client/ui-workbench/src/client/ProducedFileCards.tsx) · [文件交付边界](../../../../docs/architecture/foundation/a2-teloa-node/file-transfer.md)

2026-11-26，在真实平台与配对的脚本 Node 之间上传文本、二进制文件。上传完尚未登记时查询为空。先登记文件再确认回复时，已打开的阅读器保留，关闭后文件归到原回复。回复后登记的第二份文件也出现在同一张卡。另一轮回复即使提到同一文件名，也没有生成文件卡。停止 Node 后用同一账号刷新页面，在桌面和窄屏从原消息预览，下载的二进制与原字节一致。文件列表查询临时失败时可以在原处重试。[浏览器与文件交付](../../../../tests/community/artifact-publications-browser.test.mjs)

另以同名、同摘要的文件元数据检验分页。某轮的 65 份按 64 加 1 取回，另一轮同名文件只出现在自己的回复。其他对话无法借用这组消息范围，未登录、代员工读取和无效游标分别返回 401、403 和 400。与双向文件传输和发布回执合跑，6 项通过。[分页与归属](../../../../tests/community/reply-files.test.mjs)
