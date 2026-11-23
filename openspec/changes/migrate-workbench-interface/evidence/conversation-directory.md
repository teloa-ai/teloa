# C01 对话目录、消息定位和任务来源

2026-11-23。对照当前工作区的 `WorkDirectory`，迁入搜索框、清除按钮、新建入口、对话和群入口，以及带头像、标题、日期、正文命中摘录的对话行。原图是空目录，新图截取同尺寸视口中带有搜索结果的目录。工作台查询本人在当前工作空间里的可见对话。[产品 2.5](../../../../docs/product/concepts/teams-and-work.md#25-对话) · [原目录](skeleton-screens/original-conversations.png) · [新目录的正文定位](skeleton-screens/current-conversation-directory.png)

| 场景             | 可核对的结果                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 检索历史         | 两个 Node 停止后，以混合大小写及包含 `_`、`%` 的文字检索，逐页返回两段对话。每条摘录都能通过平台消息号核对原文。查询条件改变后，旧游标失效。       |
| 对话与任务       | 私人侧聊保留在原对话入口；员工办理任务时生成的内部对话保留在任务。本人从对话发起的工作仍可跳回该对话。团队任务的计划、业务记录与固定版本继续可查。 |
| 键盘、刷新与窄屏 | 快捷键打开目录并聚焦搜索框。点击正文命中项定位实际消息，同一项可以再次定位，刷新后沿用同一链接。窄屏选中结果后，收起目录并显示正文。               |
| 请求中断         | 目录查询失败可保留搜索词重试。新建请求在服务器提交后丢失回复，刷新页面再试仍打开原对话；相同请求并发创建也只发出一次目录更新。                     |

检索只使用平台已同步的内容。参见[员工单聊及项目成员入口](../../integrate-community-backend/verification/employee-dialogues.md)、[对话与群的目录分组](dialogue-folders.md)和[普通对话归档恢复](conversation-management.md)。其余业务对象入口见 [C01 逐页清单](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c01)。

运行 `pnpm test:conversation-directory` 和 `pnpm test:work-directory`，本轮两组命令各通过 2 项，覆盖目录、平台消息及任务来源。六标签页、外部员工回执和相邻操作的 7 项回归通过。用例通过真实平台 HTTP、临时 PostgreSQL 和 Firefox 执行。[目录用例](../../../../tests/community/conversation-directory.test.mjs) · [任务用例](../../../../tests/community/work-directory.test.mjs)
