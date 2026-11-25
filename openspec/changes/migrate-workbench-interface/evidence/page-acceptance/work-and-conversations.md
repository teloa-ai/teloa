# 工作与对话的逐页验收记录

桌面和窄屏的日常工作见[无障碍实测](../daily-work-accessibility.md)。群内消息办理、私人草稿和主动向群分享分别核对。 下列每行指向原页面要求，并列出已覆盖的操作或相应测试。前后截图的视口和取样范围以所链接的记录为准。

## 工作

- [W01 外壳与搜索](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w01)。从搜索打开可见对象、返回原筛选与滚动位置，撤权后重开原链接。 [搜索的两种视口](../workspace-search.md) · [六项导航](../team-directory.md)
- [W02 首页与首次使用](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w02)。首页首问进入本人主聊，断网示例与另建空团队分别取数。 [引导与起草](../first-work.md) · [离线开箱](../../../../../tests/community/team-example.test.mjs)
- [W03 需要你](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w03)。在两个标签页办理同一工具申请，按原参数核对决定，从人员交接待办回到任务。 [来源抽屉](../skeleton-pages.md) · [任务交接](../../../../../tests/community/task-succession.test.mjs) · [审阅员工的本地台账更正](../record-change-review.md)
- [W04 任务目录](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w04)。按团队筛选、交办并打开原任务，返回保留目录位置。 [目录往返](../work-directory-navigation.md) · [交办与丢回执](../../../../../tests/community/dialogue-assignments.test.mjs)
- [W05 任务详情](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w05)。退回、修订和验收固定版本，已定稿后独立复核可从原任务找到两份决定。 [跨团队复核](../../../../../tests/community/final-report-review.test.mjs) · [刷新中的原报告](../workbench-interrupted-actions.md)
- [W06 持续计划](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w06)。比较实际调度时间、暂停状态和负责员工交接，已派出的工作保留原承办人。 [下次触发](../plan-schedule-summary.md) · [交接与原任务](../plan-handoffs.md)
- [W07 计划历史与补办](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w07)。从跳过列表选择要补的事项，区分补数据与再次派活，核对重复请求和归档期间回调。 [补办操作](../../../../../tests/community/work-directory.test.mjs) · [归档与恢复](../../../../../tests/community/team-archive.test.mjs)
- [W08 API 交办](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w08)。本人核对可交付版本，调用方重取旧稿、补工作并重投回调。调用方可选模型仍待决定。 [外部回执](../../../integrate-community-backend/verification/external-employee-work.md) · [本人验收入口](../../../../../tests/community/external-employee-browser.test.mjs)
- [W09 从页面起草](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w09)。从首页助手打开资源草稿，编辑冲突保留输入，按原请求找回已采用的资源。 [草稿与接收端](../../../integrate-community-backend/verification/resource-authoring.md) · [页面与回执](../../../../../tests/community/resource-drafts-browser.test.mjs)

## 对话

- [C01 对话目录](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c01)。按消息搜到原对话，员工对话与项目成员对话各有自己的历史，目录改名、归档和分组可跨设备回读。 [目录和消息位置](../conversation-directory.md) · [员工及项目入口](../../../integrate-community-backend/verification/employee-dialogues.md)
- [C02 主聊与输入框](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c02)。六个标签页共用事件流，掉线后从平台读已确认正文，切换对话可找回草稿。已确认的消息可复制原文并显示发送时间。带附件并提及员工的组合仍须单独联验。 [主聊源界面](../skeleton-pages.md) · [复制与时间](../message-actions.md) · [原输入框附件与发送回执](../conversation-attachments.md) · [切换草稿](../../../../../tests/community/conversation-drafts.test.mjs) · [停止生成与断线核对](../conversation-stop.md)
- [C03 工具卡与审批](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c03)。从原抽屉核对参数、目标及账号，另一标签页可读决定。超长参数可展开核对全文，主聊的任务卡可打开原任务并返回来源消息。右栏可回看原任务的各版报告、执行文件和已引用资料。持续计划卡和标题时钟按已确认采用的团队实例取数。[原消息与持续计划](../conversation-plan-cards.md) · [工作概览](../conversation-work-overview.md) · [主聊原任务与长参数](../conversation-task-cards.md) [工具卡原件](../skeleton-pages.md) · [决定与动作回执](../../../integrate-community-backend/verification/delegated-tool-approvals.md)
- [C04 团队、环境和工作目录](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c04)。在两台目标选同名目录，切换后按原目标核对已接受的执行。 [两个标签页选目录](../../../../../tests/community/conversation-environments-browser.test.mjs) · [执行实际绑定](../../../../../tests/community/conversation-environments.test.mjs)
- [C05 文件树与终端](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c05)。展开原文件树、预览和下载固定版本，同时让慢终端和六个工作台标签页共存。 [文件预览](../../../../../tests/community/working-files-browser.test.mjs) · [文件树刷新与暂停](../environment-file-tree.md) · [源码预览与选段](../environment-source-preview.md) · [PDF 阅读与缩放](../environment-pdf-preview.md) · [Excel 与分隔文本表格](../environment-spreadsheet-preview.md) · [图片适宽与原尺寸](../environment-image-preview.md) · [慢终端与批准](../../../../../tests/community/interactive-terminal-browser.test.mjs)
- [C06 小窗与私人侧聊](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c06)。在另一页续写原主聊，关闭侧聊后找回。群消息只交付选段给私人助手，主动带回才在群里可见。 [小窗与原主聊](../../../../../tests/community/assistant-quick-chat.test.mjs) · [跨团队群选段](../../../../../tests/community/group-side-chat.test.mjs)
- [C07 协作群](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c07)。跨团队建群，用入群时间核对历史，撤回后从原资料入口重新查权。 [两端群历史](../../../../../tests/community/discussion-groups-browser.test.mjs) · [选段和附件权限](../../../../../tests/community/discussion-groups.test.mjs)
- [C08 录音、来源和诊断](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c08)。录音形成可改草稿，Node 离线后仍能读取获准的诊断。员工回复可打开当次工具交付的原资料。 [网页录音](../../../../../tests/community/web-voice-browser.test.mjs) · [诊断下载](../conversation-diagnostics.md) · [原回复来源](../dialogue-material-sources.md)
- [C09 本人草拟回复](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c09)。两端核对私稿的编辑、退回与确认发送，群里只产生一条本人最终发出的消息。 [草稿与两端界面](../group-reply-drafts.md) · [群内回执](../../../../../tests/community/group-reply-drafts.test.mjs)
