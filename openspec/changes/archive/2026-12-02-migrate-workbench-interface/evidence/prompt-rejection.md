# 输入框的拒收提示

原工作台将发送前拒收交给 `conversation.input.rejection`，用警示图标和短时浮层显示原因，位置跟随输入框。独立工作台读取平台消息接口的拒收原因，用迁入的 Toast、原图标及样式呈现。请求携带已过期的设置时，重新核对后使用新编号。设备临时离线时沿用原请求号。已保存的草稿和附件仍可使用。基准组件 `61192a3b:packages/client/ui-workbench/src/client/PromptRejectionToast.tsx` · [平台消息提交](../../../../../packages/teloa/workbench/src/client/conversation/submit-text.ts) · [现行组件](../../../../../packages/teloa/workbench/src/client/conversation/PromptRejectionToast.tsx)

| Firefox 视口 | 固定源码取样                                         | 实际工作台                                          |
| ------------ | ---------------------------------------------------- | --------------------------------------------------- |
| 1366 × 900   | [基准](skeleton-screens/original-rejection-1366.png) | [桌面](skeleton-screens/current-rejection-1366.png) |
| 390 × 844    | [基准](skeleton-screens/original-rejection-390.png)  | [窄屏](skeleton-screens/current-rejection-390.png)  |

基准取样在固定版 DSH 的 Toast 中显示同一文字、图标和真实输入框的位置。桌面和窄屏分别为 436 × 46、374 × 68 像素，两边都距视口顶部 40 像素，圆角为 16 像素。[原 DSH 控件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-primitives/src/Toast.tsx)

在发出消息后、平台读取请求前，另一个客户端修改同一对话的执行环境。两个宽度下都读到平台的 `409 context_revision_changed`，原请求号查不到回执，历史里没有这条消息。提示消失后由本人再次发送，历史各出现一条。切换对话后才送达的拒收没有在新输入框显示。

另一次让平台成功处理原请求，再中断返回浏览器的响应。工作台提示刷新原对话核对，草稿仍在。刷新时按原请求号读回成功记录，草稿清空，历史里只有一条消息。与助手小窗、附件和私人预设一起运行，7/7 通过。[浏览器与平台回执](../../../../../tests/community/prompt-rejection.test.mjs)

在干净检出的整套回归中，设备离线后刷新没有查到原请求，单独复验也能重现。修复后第一次发送返回 `503 node_offline`，输入框显示离线原因。刷新按原号查到 404，设备上线后本人点击重试使用同一编号。丢失成功回执后再刷新，仍能读回原消息，新写的草稿保留。与两种宽度的过期环境、附件上传和丢回执测试合跑，6 项通过。[原号重试与不同草稿](../../../../../tests/community/conversation-drafts.test.mjs)

## 在输入框核对原发送

基线 `61192a3b` 的 `HomeSubmissionNotice` 在浏览器断网或发送结果未知时显示输入栏，核对按钮只读已接收消息。独立工作台沿用同一位置和样式，使用当前对话与原请求号读取平台回执。收到的正文和附件编号必须与原请求一致。平台明确返回 `message_receipt_not_found` 时才允许保留当前草稿另行发送。[已接入的控件](../../../../../packages/teloa/workbench/src/client/conversation/HomeSubmissionNotice.tsx) · [操作说明](../../../../../docs/teams/conversation-environments.md)

2026-11-26，在 Firefox 窄屏中让平台收下第一条消息，再中断返回浏览器的响应。输入另一段文字并点发送，修复前没有查询原回执，修复后只发出一次查询，编辑中的新文字仍在。另一条消息在发送途中断网，查询对话失败时继续保留原请求。平台明确查不到该请求后，用户可以选用当前草稿，再自行决定发送。浏览器断网、恢复时，工作台随连接状态更新提示。[逐次请求及实际历史](../../../../../tests/community/conversation-receipt-review.test.mjs)

原图以基准控件、固定版 DSH 的输入栏样式和结果未知状态取样。新版图取自发送途中断开后的实际工作台。两次取样使用相同宽度的输入区。

| Firefox 视口 | 基准控件                                                        | 独立工作台                                                     | 提示栏尺寸 |
| ------------ | --------------------------------------------------------------- | -------------------------------------------------------------- | ---------- |
| 1366 × 900   | [原桌面](skeleton-screens/original-submission-receipt-1366.png) | [现桌面](skeleton-screens/current-submission-receipt-1366.png) | 696 × 54   |
| 390 × 844    | [原窄屏](skeleton-screens/original-submission-receipt-390.png)  | [现窄屏](skeleton-screens/current-submission-receipt-390.png)  | 340 × 80   |

第一次联跑六个相关测试文件，11 项中有一项在刷新对话后等候已确认消息时超时。同一用例单独运行通过。随后用同一份工作台构建重新联跑六个文件，11/11 通过，跳过和取消均为零。

### 两次发送相同文字

2026-11-29，在同一对话里输入与前一次相同的文字，让 Firefox 收到前一次真实执行的 HTTP 200 回执。修复前，输入框结束了这次发送，用户无法核对。现在提交成功和事后查询都要核对对话号与请求号，事后查询还核对原文及附件顺序。返回另一笔请求或另一段对话的回执时，输入框继续保留用户刚编辑的文字。用户查询到平台明确的 404 并选择「保留当前草稿」后，历史里仍只有前一次发送的消息。[协议](../../../../../packages/teloa/protocol/src/workbench/messages.ts) · [浏览器与数据库核对](../../../../../tests/community/conversation-receipt-review.test.mjs)

macOS 重建协议、平台和工作台后，消息回执、小窗、草稿、附件和拒收提示联跑 12 项，11 项通过。新增用例在桌面核对时超时，浏览器跟踪显示首次进入个人环境时展开的账号提示遮住了核对按钮。按正常操作收起提示后，重跑消息回执文件，两项均通过（74.9 秒）。此前 Ubuntu 全量回归的一次窄屏超时没有保留下同样的跟踪，其原因仍未确定。

签署提交 `047e2fa8` 在 macOS 上串行重跑上述五个测试文件，12/12 通过（301.4 秒）。独立 Ubuntu arm64 从该提交的社区源码包完成离线冻结安装和九个包的构建，用同一组测试和[默认平台的团队插件入口检查](../../../../../tests/community/team-extensions.test.mjs)复验，13/13 通过（308.1 秒），两轮均无跳过。发行包 SHA-256 为 `8058804767ff8302ab5db2936e8bdcfaa03f7687341fdd358750430fcf5d817c`。

## 资料引用失败后的原草稿

原注册 `index.ts:1158` 的 `ResourceRecovery` 属于主聊输入框。DSH 结束一轮并报资料引用错误时，旧平台按会话查询尚未进入消息历史的用户输入。本人可以翻到更早的一页、复制失败请求，或在输入框空闲时还原文字并重新选附件。搭建目录的恢复卡用来查找首次创建的业务资源草稿，另见[创建回执](builder-draft-creation.md)。

当前平台在消息受理前核对固定记录的团队和版本，拒收时保留当前对话的草稿。[固定版本的核对](record-conversation-input.md) · [原注册清单](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md)

2026-11-26，从基准迁回输入栏里的折叠面板、失败轮次、附件计数、刷新、更早记录、复制和恢复文字。Firefox 用同一份合成记录对照原控件与迁入控件。两种宽度都逐像素相同。[迁入的控件](../../../../../packages/teloa/workbench/src/client/conversation/recovery/ResourceRecovery.tsx)

| 视口宽度  | 原版                                                         | 迁入版                                                      | 面板尺寸  |
| --------- | ------------------------------------------------------------ | ----------------------------------------------------------- | --------- |
| 1366 像素 | [桌面](skeleton-screens/original-resource-recovery-1366.png) | [桌面](skeleton-screens/current-resource-recovery-1366.png) | 672 × 378 |
| 390 像素  | [窄屏](skeleton-screens/original-resource-recovery-390.png)  | [窄屏](skeleton-screens/current-resource-recovery-390.png)  | 326 × 378 |

在两种视口分别用键盘打开面板，核对更早一轮、刷新和复制结果。已有草稿或附件时，输入框保留原内容。恢复到空白输入框只带回文字，附件由本人重新添加。剪贴板拒绝写入时仍可选择原文。切换对话后，前一段对话迟到的复制结果不会显示。与继续会话和条件设置联跑 6/6 通过，工作台构建与类型检查通过。[浏览器操作](../../../../../tests/community/resource-recovery.test.mjs)

这次静态对照仅验证面板源码。后来接入的已受理消息见下节。受理前被拒收的正文能否跨设备找回，仍见[草稿归属](../design.md#资料引用被拒时的草稿)。

### 从原对话恢复已受理消息的文字

2026-11-27，在 Firefox 打开主聊后，先让一条普通消息正常完成，再给 11 条消息各附一份合成文件。每份文件在平台受理时均通过摘要核对。验收在传往 Node 时改变了其内容，Node 核验失败，11 次均未调用对话驱动。平台按原消息返回文字、发送时间、轮次和附件件数。另一次在受理前移开文件，提交返回 409，恢复列表仍为空。[已受理消息的读取接口](../../../../../packages/teloa/platform/src/domains/conversations/resource-recovery.ts) · [实际节点和浏览器](../../../../../tests/community/resource-recovery-live.test.mjs)

桌面端在已有草稿时复制了原文，清空后才可恢复。另一浏览器登录后，在原 Node 已离线的情况下看到最近 10 条，点「更早记录」能取回第一条。恢复后没有发送消息或重新带入附件。另一对话、员工代读、未登录及无效翻页编号均未取得原正文。[桌面](skeleton-screens/live-resource-recovery-desktop.png) · [窄屏](skeleton-screens/live-resource-recovery-narrow.png)

已受理消息恢复、原面板、消息附件和历史失败状态共四个测试文件，6/6 通过，用时 54.3 秒。增加复制及 Node 离线后从另一设备读取的核对后，现场景复跑 1/1 通过，用时 34.1 秒。[原输入栏的接入](../../../../../packages/teloa/workbench/src/client/conversation/recovery/ConversationResourceRecovery.tsx)

### 刷新失败记录时继续翻页

2026-11-27，冻结检出在手机端从较早记录恢复文字时超时。在原构建扣住最近十条的刷新回执，已显示的「更早记录」会禁用。修正后，用键盘翻页能读取此前未显示的第 2 轮；重新刷新会向平台复核本人已经展开的范围，随后仍可将那一条原文放回空白输入框。测试在原 Node 离线时进行，同时检查另一对话无法读到这些文字。[平台回执和浏览器操作](../../../../../tests/community/resource-recovery-live.test.mjs)

### 丢失回执后编辑草稿的浏览器时序

在冻结提交 `42973060` 的整套回归中，此用例等待原发送回执超时。用同一提交独立重跑 1/1 通过，耗时 11.5 秒。原用例以浏览器报告网络请求失败为起点，当时页面可能还在处理该结果。现在等「核对发送回执」按钮出现，再编辑草稿，并在点击发送前监听原请求的回执。消息正文、请求号、草稿和历史份数的断言均保留。与手动反馈和停止生成串行联跑，8/8 通过，耗时 95 秒。[用例](../../../../../tests/community/conversation-receipt-review.test.mjs)

### 首条历史消息到达时核对回执

2026-11-30，`9389efff` 的 macOS 全量回归第 67 项再次等不到回执。同版用原点击步骤单独重跑 8/8 通过。另用 Firefox 暂扣含有平台已接收首条消息的历史响应，在本人按住发送按钮期间放行。消息出现后，输入栏从空会话的位置移到底部。鼠标停在原处松开时，旧版丢失了点击，原回执查询超时。全量回归当次未记录按钮位移，原失败原因仍待核实。

输入框主按钮复用工作台现有的鼠标处理。周围布局变化时，静止的鼠标松开仍作用于原按钮。Firefox 复验确认，发送按钮只查询原请求号，历史仅有一份原消息，输入框保留后来编辑的草稿。[回归用例](../../../../../tests/community/conversation-receipt-review.test.mjs)

macOS 重建工作台后，使用 `node --test --test-concurrency=1` 串行复验 `conversation-receipt-review`、`conversation-stop`、`conversation-drafts`、`conversation-attachments-browser` 和 `workbench-shortcuts`，14/14 通过，用时 216.9 秒。`pnpm check:quality`、工作台类型检查及 `openspec validate --all --strict` 均通过。

独立 Ubuntu 使用相同输入栏源码重建，同组回归 14/14 通过。另按签署提交 `a8c78350` 核对输入栏与浏览器测试的文件摘要，单独运行 `conversation-receipt-review`，2/2 通过，用时 18.4 秒。

### 刷新期间用键盘翻看已受理的失败记录

2026-11-27，Firefox 的手机宽度冷启动出现了两种时序。首屏仍在刷新时，禁用状态的刷新按钮接不到焦点，Enter 作用在原来聚焦的标题上，已经展开的面板随即收起。用户翻页期间，已结束的早期执行送来状态通知，旧实现会取消已经发出的翻页请求。固定住真实平台的翻页响应、重送该执行的已存状态后，用例在旧实现中等不到响应。

现在刷新按钮在读取期间仍可聚焦，后续刷新合并处理。先完成本人正在翻的页，再从最新处复查已经打开的范围。在本机 Firefox 分别核对原组件和真实对话，2/2 通过，用时 22.2 秒。另用 35 个新建的窄屏 Firefox 页面从登录后冷启动，逐次展开、刷新、按键翻页、再次刷新，35 次均保留打开的范围。[带迟到状态通知的可重复用例](../../../../../tests/community/resource-recovery-live.test.mjs)
