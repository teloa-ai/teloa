# 主聊中的原任务卡与长参数审批

## 两个标签页核对同一笔批准

复验时，浏览器已经显示对话，平台的长参数记录稍后才到。在一次单独观察中，首个标签页约 19 秒后显示参数预览。原测试等待预览的 12 秒里还包含首次导航和读取工作记录的时间。

现在分别核对两个标签页首次实际收到的批准编号、待审批状态和参数摘要，再操作原面板。点「允许一次」后，核对平台返回的决定和摘要，再检查另一页是否显示已批准。测试仍扣住批准前发出的旧查询，待新的决定可见后再让旧结果到达。此用例单独通过，用时 49 秒。[跨标签页验收](../../../../tests/community/conversation-task-cards.test.mjs)

本人能从消息下的任务卡打开同一任务，再从任务详情的「来源消息」回到原句。卡片来自平台记录的交办关系或工具申请。旧版的任务卡以「已保存」表示已收到对象回执，迁入版在原位置显示任务目录里的当前状态。按钮、图标、目标摘要和窄屏换行沿用基线 `61192a3b` 中的 `ConversationObjectCard.tsx` 和配套样式。[对话任务卡](../../../../packages/teloa/workbench/src/client/conversation/DialogueTaskCards.tsx) · [平台按消息读取已关联任务](../../../../packages/teloa/platform/src/domains/assignments/message-cards.ts)

| Firefox 视口 | 原组件                                                               | 迁入组件                                                            |
| ------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1366 像素    | [原版](skeleton-screens/original-conversation-task-card-desktop.png) | [新版](skeleton-screens/current-conversation-task-card-desktop.png) |
| 390 像素     | [原版](skeleton-screens/original-conversation-task-card-narrow.png)  | [新版](skeleton-screens/current-conversation-task-card-narrow.png)  |

四张图使用相同的标题、目标和主题，取样范围为任务卡。两套组件在桌面宽 560 像素、窄屏宽 358 像素，高度也分别一致。原组件从合成任务读口获取详情，新版的正式页面另用以下操作验证。

## 操作与回执

- 从员工对话的一条回复交办任务，重复请求回到同一任务。工作流交给原员工办理，本人验收后，原消息的卡片读到已完成。Firefox 从项目成员对话提交时丢失首次回执，重试后仍只有一张卡。在 390 像素视口用键盘从卡片打开任务，再回到原消息。[交办及跨页往返](../../../../tests/community/dialogue-assignments.test.mjs)
- 两个标签页同时查看一项工具申请。参数正文超过 64 KiB。展开前显示截断提示，展开后逐项对比完整参数及最后一行，错误摘要返回 409，批准状态仍为待决定。本人从原面板选择「允许一次」，另一个标签页能读到同一项决定，刷新后从唯一的任务卡打开原任务。[长参数与跨标签页决定](../../../../tests/community/conversation-task-cards.test.mjs)
- 对同一条消息创建 65 项独立任务。按分页读到 64 项和 1 项，逐项比对原任务号。另一对话以相同消息范围查询时得到空列表。未登录请求返回 401，冒用员工身份请求返回 403。[关联、分页和可见范围](../../../../tests/community/conversation-task-cards.test.mjs)

消息任务卡、从对话交办、回复中的资料来源、六个标签页加慢终端及受托员工批准动作共五个测试文件，9/9 项通过。C03 固定源码清册、工作台类型检查与构建、质量检查和 OpenSpec 严格校验均通过。本次核对任务卡和工具批准，计划、成果及其他业务对象卡分别按其来源和实际打开的对象验收。

## 输入框里的本会话交办

基准 `61192a3b` 的 `HomeWorkRequestsDock` 默认收起，展开先显示两项，可以查看其余请求、刷新或打开原任务。新工作台保留输入框上方的列表。任务标题、经办人和状态来自平台的交办记录。用户展开已确认的任务即可查看进度，资料草稿和未提交的交办表单都不会产生列表项。[输入框控件](../../../../packages/teloa/workbench/src/client/conversation/HomeWorkRequestsDock.tsx) · [原注册及仍待核对的操作](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md)

| Firefox 视口 | 原列表                                                                 | 已登录工作台                                                          |
| ------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1366 × 900   | [原桌面](skeleton-screens/original-conversation-work-dock-desktop.png) | [新桌面](skeleton-screens/current-conversation-work-dock-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-conversation-work-dock-narrow.png)  | [新窄屏](skeleton-screens/current-conversation-work-dock-narrow.png)  |

原控件挂载 65 项合成请求。工作台使用真实平台和 PostgreSQL，在两段私人对话中分别创建 65 项和 1 项。第一段的第二页读取返回 503 时，列表提示重试。重读后，页面上的 65 个任务号与写入回执逐项相符。用键盘打开最后一项进入原任务详情，切到另一段对话只显示其单独的任务。整个浏览和核对过程没有提交工作或审批决定。[Firefox 和公开接口用例](../../../../tests/community/conversation-task-cards.test.mjs)

对照图中原请求正在等待，控件提供「停止剩余工作」。新版样本的真实状态为待本人审批，办理入口在原审批卡。两种视口下可以比较列表位置、标题、状态与展开操作。其余状态的停止与重试继续按原注册逐项验收。

列表分页读取 `GET /conversations/{id}/task-cards?scope=conversation`，每页延续原游标。消息下的卡片也可沿用原来的 `from`、`through` 范围查询。两种请求都核对登录人、工作空间和对话。混用整段对话和消息范围返回 400，指定员工身份访问返回 403。[平台查询](../../../../packages/teloa/platform/src/domains/assignments/message-cards.ts)

2026-11-26，交办列表、助手报告、员工交办和群消息交办四个测试文件共 11/11 通过。随后在最终构建中复验交办列表和员工交办，5/5 通过，用时 53 秒。点击刷新实际重读了第二页，切回原对话时列表重新收起，空对话没有发出列表请求。桌面原图与新版列表同宽 696 像素，窄屏均宽 340 像素。工作台类型检查、发行构建、C03 原注册核对和 OpenSpec 严格校验通过。

### 分页失败时从原对话恢复

2026-11-27，在原私人对话制造第二页读取失败。标签页重新可见时，平台开始重读同一页。修复前，后一条请求还在等待回执，「重试」却已消失。修复后，原提示和按钮会一直保留到整次读取成功。点「重试」后重新展开列表，65 个任务号与原交办逐个相符。切到另一对话只显示那里的任务。[分页读取](../../../../packages/teloa/workbench/src/client/conversation/use-conversation-pages.ts)

在 390 像素宽的 Firefox 中打开已离线员工的对话，同一条消息下有 65 项交办。第二页返回 503 时，原回复仍在，页面提示读取失败。用键盘重试后，第二页回到同一条消息，页面展示的全部任务号与平台记录相符。重读期间没有发送消息、交办或新建任务。[助手及员工对话用例](../../../../tests/community/conversation-task-cards.test.mjs)

### 刷新时保留一个交办列表

2026-11-27，独立检出 `377b6115` 发现同一对话刷新后出现六个「重试」或多个「展开」，最多观察到十一个。交办列表和附件恢复控件用了相同的 React 标识。修正后两者各自按登录会话和对话保留状态。

在 Firefox 中，第二页任务仍在读取时核对列表实例数，再点「重试」。读到完整 65 项后仍只有一个列表。暂停、继续工作以及恢复原请求的五项用例全部通过，用时 90.4 秒。[对话任务列表](../../../../tests/community/conversation-task-cards.test.mjs) · [交办控件](../../../../tests/community/conversation-work-controls.test.mjs)

## 从交办卡停止、继续和核对原执行

在原私人对话中展开「本会话交办」，可以逐项停止剩余工作。本人填写原因后，平台暂停对应任务。再次点「继续任务」沿用同一任务。待批准的业务工具仍从原审批卡办理。[输入框交办列表](../../../../packages/teloa/workbench/src/client/conversation/HomeWorkRequestsDock.tsx)

2026-11-26，在 390 像素宽的 Firefox 中从同一条消息交办两项工作。第一项暂停成功后截住浏览器回执。刷新原对话、核对请求后，两次传送的请求号和原因完全相同，数据库只登记一次暂停。第二项在此期间仍待办理。恢复第一项后，Node 分别领取两项工作各一次，第一项成功提交一份报告。

第二项在领取后中断。已打开的交办卡收到状态更新，点击「核对原执行」直接展开那次执行的详情。用另一任务号读取同一次执行返回 404。直接请求重试返回 409，原任务仍只有一轮。[任务号和执行号核对](../../../../tests/community/conversation-work-controls.test.mjs)

另用只支持旧能力的配对 Node 验证发出执行前的失败。本人选用的模型退避设置超出了该 Node 声明的能力。平台记录准备失败，原轮次没有领取时间。同一 Node 重新连接并声明相应能力后，本人在原卡点「重试未完成的工作」。仍是同一任务，只有新轮次领取了一次工作，提交报告第 1 版。四个测试文件共 9/9 通过，用时 151 秒。最后在发行构建中复验上述两项交办，2/2 通过，用时 36.6 秒。清空深链的执行编号返回 404，页面没有展开其他轮次。[交办与重试](../../../../tests/community/conversation-work-controls.test.mjs) · [原任务回执恢复](../../../../tests/community/task-command-recovery.test.mjs)

## 在主聊和「需要你」查看工具回执

2026-11-26，在两个已登录的 Firefox 标签页打开同一笔工具申请。本人核对长参数并批准后，另一页的原消息显示「已批准 · 尚未发出执行许可」。测试扣住该页批准前的一次真实查询，等页面显示新决定后才交还旧结果。修复前，旧结果把决定改回了「待审批」。修复后，旧结果到达时仍可看到已批准，原消息只关联一项交办。[跨页决定和迟到的查询](../../../../tests/community/conversation-task-cards.test.mjs)

另一项测试在「需要你」打开员工的申请后保持窗口打开。本地备注服务收到一次写入时，窗口显示「执行许可已发出」。随后断开 Node，窗口提示等待核对原操作。重连后使用原操作号查回同一份备注，窗口显示「已核验」及原目标回执。三处入口使用同一组批准与执行状态。另验拒绝、过期、授权改变和收到不相符的回执，三个测试文件共 6/6 通过，耗时 132.5 秒。[原服务的调用次数](../../../../tests/community/remote-mcp-actions.test.mjs) · [拒绝与过期](../../../../tests/community/work-actions.test.mjs) · [任务详情](task-process-visibility.md#任务执行批准和外部效果)

## 在交办卡阅读报告

基准 `61192a3b:packages/client/ui-workbench/src/client/HomeWorkRequestCard.tsx` 在经办人有结果时显示「查看结果」，点开后保留正文中的换行。新版在原消息卡和「本会话交办」两处共用一个阅读控件。任务列表只带回报告号、版号和验收状态。点开后，工作台从该团队、任务的固定版本接口取正文。[阅读控件](../../../../packages/teloa/workbench/src/client/conversation/AssignmentReportResult.tsx)

2026-11-27，用 1440 像素宽的 Firefox 打开员工对话。折叠时报告读数为零；按 Enter 阅读第 1 版后，另一客户端退回、提交第 2 版并验收。展开的卡片逐次显示了相应版本、正文和状态。另一项任务仍无结果入口。团队 Node 离线后刷新，让第 2 版的请求收到第 1 版的真实响应；页面提示重试，重读后仅显示第 2 版。阅读期间浏览器向报告决定接口发送零次写请求。[员工对话与报告](../../../../tests/community/conversation-overview.test.mjs)

在 390 像素宽的 Firefox 从助手交办列表核对两项工作。已交付的报告号、版号和待验收状态与平台原件相同，展开可读正文；已中断的另一项仍只能核对自己的执行。[助手交办列表](../../../../tests/community/conversation-work-controls.test.mjs)

首次联验三项中两项通过，另一项点击「展开」时被首次显示的同机权限提示挡住。复验从真实提示的摘要收起说明，再用指针操作交办卡。运行 `node --test --test-concurrency=1`，覆盖 `conversation-overview`、`conversation-work-controls`、`attention-report-browser`、`conversation-task-cards`、`record-delivery` 五份社区测试，8/8 通过，用时 168.4 秒，零跳过、零取消。协议和平台构建、工作台类型检查及生产构建也已通过。

## 用浏览器语言核对同一笔批准

2026-11-27，在日语 Firefox 里打开已登录主聊，同一笔待批准调用的读屏分组名实际显示为英文，繁体中文此前也会取到简体按钮。修正了面板的语言选择，沿用原版布局、按钮与键盘操作，通过工作台词表提供十种语言。调用名称、目标、原参数及其 SHA-256 来自同一条平台记录。[原审批控件的接入](../../../../packages/teloa/workbench/src/client/conversation/approval/WorkApproval.tsx)

十个独立的 Firefox 会话分别打开同一笔合成登记，逐一核对了分组名、「允许一次」和「拒绝」。在每个会话用 Enter 展开完整参数，都读到相同的末行与摘要；平台最后只保留原来的一笔待批准操作。与跨标签页审批、代批和发行词表检查联跑，6/6 通过，用时 146 秒。[十种语言的真实页面](../../../../tests/community/approval-languages.test.mjs) · [长参数和提交回执](../../../../tests/community/conversation-task-cards.test.mjs)

更新申请人称谓后重新构建，十种语言、员工代批与词表三项再次通过，用时 96 秒。工作台 TypeScript 检查通过。

## 从原对话、任务和「需要你」重看审批参数

2026-11-27，Firefox 复现了两个问题。已批准的申请从原对话打开时只能看到结果，读不到批准时的完整参数。「需要你」点开第一笔申请时，如果读取接口返回另一笔申请的内容，抽屉会为另一笔显示可操作的审批卡。

现在三个入口都能展开当时的完整参数及 SHA-256。任务详情核对任务号、执行号、对话号和批准号。「需要你」核对选中项的批准号及已知的任务和对话。读到与所选事项不符的回执时，只显示重读入口。用键盘重试后，测试读回原申请；再打开另一笔已拒绝的申请，能读到当时的参数，浏览器全程提交了零次决定。[原对话与任务详情](../../../../tests/community/conversation-task-cards.test.mjs) · [需要你抽屉](../../../../tests/community/approval-history-browser.test.mjs)

两个标签页核对了超过 64 KiB 的同一组参数。在 390 像素视口展开原任务，末行、全文与摘要均与提交时相符。三个相关测试文件共 5/5 项通过，用时 167 秒。另在一次性 Compose 部署中，目标已写入而助手 Node 离线时，刷新原对话仍能核对完整参数。重连后查回原回执，再次打开卡片，目标计数保持一次写入、一次查询、一条记录。被拒绝、过期或撤权的操作均为零次写入。[后台操作与断线验收](../../../../tests/community/background/acceptance.mjs)
