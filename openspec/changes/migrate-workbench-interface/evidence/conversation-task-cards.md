# 主聊中的原任务卡与长参数审批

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
