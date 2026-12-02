# 从会话或执行下载诊断

## 本轮执行中的临时队友

2026-11-28，用已协商队友清单能力的配对 Node 发出一条清单更新和本轮结束事件。断开 Node 后从原执行导出，旧版把已确认的清单事件记为 `unknown`，给完整的记录加上了 `unknownRecord`。修复后记录按原顺序列出 `executionTeam`。副本只含事件类型、编号与序号，队友名、任务标题及描述中的测试文字均未出现。另从 Firefox 的原对话菜单下载并读取了含这类事件的副本。真正未知的历史事件、超量和断线中的执行仍按原规则说明。

协议和工作台构建通过。串行运行 `node --test --test-concurrency=1 tests/community/diagnostic-copy.test.mjs tests/community/execution-team-protocol.test.mjs`，macOS 4/4 通过（65 秒），Ubuntu 4/4 通过（39 秒），均无取消或跳过。[导出与下载](../../../../../tests/community/diagnostic-copy.test.mjs) · [队友清单的协议验收](../../../../../tests/community/execution-team-protocol.test.mjs)

## 原会话菜单

在原版 `61192a3b` 的会话页打开更多菜单，核对新工作台中的同一入口。「新建工作会话」「工作成果」「下载诊断副本」沿用原顺序。原版截图用空白私人会话，新版截图用已收到消息、Node 已离线的会话。两组各用 Firefox 打开实际工作台。[原版桌面](skeleton-screens/original-diagnostic-menu.png) · [新版桌面](skeleton-screens/current-diagnostic-menu.png) · [原版窄屏](skeleton-screens/original-diagnostic-menu-mobile.png) · [新版窄屏](skeleton-screens/current-diagnostic-menu-mobile.png)

## 文件里能核对什么

本人可以按会话或单次执行下载 NDJSON。在会话接口提供 `from`、`until` 时，按执行请求时间选取，包含起点、截至终点之前。首行记录平台版本、平台支持的协议版本、生成时间和范围。中间各行记录执行、Node、环境、时间和已确认的事件序号。末行记录数量、完整性和原因。单份最多包含最近 100 次执行与合计 1,200 个事件，文件内明确标出截断。原生会话编号、自由文本故障、消息、附件名和内容均排除。在页面上打开引擎详情另按该执行的权限读取。[B7 正式范围](../../../../../docs/architecture/core/b7-observability/logs-and-exports.md) · [文件格式](../../../../../packages/teloa/protocol/src/workbench/diagnostic-copy.ts) · [平台查询](../../../../../packages/teloa/platform/src/domains/diagnostics/index.ts)

## 验收

- 配对测试 Node 先发送第 2 个事件。平台生成的文件标明缺口，已确认事件数为零。补齐第 1 个事件、收到失败回执并断开 Node 后，重读可以核对全部三个事件及失败类型。自由文本错误与合成聊天正文均未进入文件。
- 在真实 PostgreSQL 中核对会话、执行及时间范围。排除其他会话的数据，拒绝访客、员工身份和私人侧聊编号。1,250 条已确认事件中只导出 1,200 条，未知事件以固定类别表示。上传附件后，诊断只登记交付事件的类型，未带出附件编号、摘要、名称或正文。
- Firefox 通过键盘打开页头最右侧的菜单，保存一份可解析的文件。桌面和窄屏均核对了短对话的输入框停在原滚动区域底部。请求在途时取消、改看另一段对话，以及服务返回了错误的会话编号，均未保存过期文件。随后重新下载，文件对应新会话。整个过程只向该部署发请求。
- 实时查看「工作成果」时，尚未登记的上传不可见。Node 确认交付后，同一面板可打开、预览并发布该版文件，关闭发布窗口后仍可阅读原件。

复测成果附件时发现服务在取消读取后偶发遗留文件句柄。现在仅校验文件时会在校验结束关闭句柄，下载从刚校验过的同一文件读取。对空文件、跨多个读取块、损坏摘要、中途取消，以及读取期间替换文件做了回归。平台用例从与正常启动相同的编译入口运行。[文件读取回归](../../../../../packages/teloa/platform/tests/record-facts.test.ts)

诊断与文件发布、传输、项目发布规则共 8 项集成测试通过。模型回执、六标签页共用事件流和独立登录工作台另做了回归。S07 的系统组件清单与完整引擎面板各自按对应验收行记录。[诊断专项](../../../../../tests/community/diagnostic-copy.test.mjs) · [工作成果浏览器用例](../../../../../tests/community/artifact-publications-browser.test.mjs) · [S07 页面清单](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s07)

## 逐轮执行结果

2026-11-26，让配对的测试 Node 先后返回限流和一段未识别的合成故障文字。先前版本的 Firefox 工作台在后一次执行后找不到第一轮的原位提示。迁入原对话失败行的状态点和样式后，两轮分别显示「已限流」和「本次执行失败」。当前执行快照和历史结果均未返回合成故障原文。[原注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md) · [新接口](../../../../../packages/teloa/platform/src/domains/conversations/turn-outcomes.ts)

另一次执行失去回执后先显示「待核对」。后续问题已获答复时，补交早先执行的结果，原提问下的待核对提示收起，最近一次执行仍指向后续问题。断开 Node，使历史结果查询返回 503，已确认的对话正文仍可见。点击「重试」只重新读取历史，消息编号与数量一致。法语界面也在原提问下显示已取消，同时保留当前待核对的执行。[执行回执与读失败恢复](../../../../../tests/community/conversation-turn-outcomes.test.mjs) · [取消和待核对](../../../../../tests/community/conversation-stop.test.mjs)

使用 PostgreSQL 登记 65 条失败和 1 条成功执行，按游标读回 64 条和 1 条，缩小消息范围后只返回范围内的提问。未登录、代员工读取、反向范围或错误游标、隐藏对话分别得到相应拒绝。执行结果、停止、环境和诊断四份测试串行通过 12/12，耗时 118.3 秒。加入迟到结果与历史读取失败的两项检查后，原浏览器和分页用例再通过 2/2，耗时 20.5 秒。

最后用同一构建串行复验上述四份测试及工作台固定词条，共 13/13 通过，耗时 69.9 秒，取消和跳过均为零。协议、平台和工作台均通过类型构建，原注册清册也从 C03 的实际构建输入找到了新的失败行。

尚在等额度的任务会在来源消息上显示当前限制，点开任务可核对同一轮。[来源与任务额度联验](plan-history-preview.md#从来源消息核对额度等待)

2026-11-27，冻结版本 `6b11351f` 的 Firefox 用例在两条失败提示均出现后读到数量为零。单独复现时，在同一标签页恢复可见后，暂扣对话结果查询的响应，两个已确认的失败提示都消失了。修正后，复查期间两条提示仍在各自的原消息下。将该查询答为 403，提示随即收起；另一次迟到的成功回执也能清除原来的「待核对」。上述操作均未重发提问。工作台构建与类型检查通过，执行结果、停止和诊断三份用例串行通过 8/8，耗时 99 秒。[受控复查与拒绝读取](../../../../../tests/community/conversation-turn-outcomes.test.mjs)

## 从其他入口查看同一次失败

2026-11-26，让配对的测试 Node 返回一段自定义故障文字。修复前，工作台可以从侧聊历史和任务执行接口读到全文。现在直接查执行、以原请求号核对已提交的问题、重新打开侧聊和查看任务详情时，都能看到失败状态。平台只附上工作台认识的原因。侧聊遇到模型限流能读到原原因码，员工未完成交付也保留相应原因码。[失败原因定义](../../../../../packages/teloa/protocol/src/workbench/turn-outcomes.ts)

另对一个已发出且失败的员工任务置入历史故障样本。任务的执行列表和工作额度接口均未返回样本文字。实际 Firefox 任务抽屉显示失败，重复查看后仍只有一次执行。串行运行 `visible-run-reasons`、`primary-model`、`conversation-turn-outcomes`、`side-chats` 和 `node-recovery` 五份社区测试，15/15 通过，耗时 97.6 秒。[新增回归用例](../../../../../tests/community/visible-run-reasons.test.mjs)

## 重读原消息的历史结果

2026-11-27，在 `03eb4ad2` 上给原对话返回另一对话的有效空页。工作台收起了读取失败提示，用户无法在原处重试。现由对话分页读取先核对每页的对话编号，再接收其中的记录。历史执行、任务卡、计划卡、回复文件和资料来源共用这一检查。[分页读取](../../../../../packages/teloa/workbench/src/client/conversation/use-conversation-pages.ts)

Firefox 在 Node 离线后先收到 503，再刷新收到属于另一对话的空页。已确认的正文仍能阅读，原处仍有重试入口。实际点击后才放行成功读取，并逐对核对了两个原提问及其各自的执行编号。页面恢复一条限流和一条失败记录，后续已完成的回复仍可见。浏览器新增消息的请求数为零。[离线重读与分页](../../../../../tests/community/conversation-turn-outcomes.test.mjs)
