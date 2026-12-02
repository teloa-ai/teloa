# 归档团队的接单条件预览

T07 从当前团队的「恢复团队」进入。核对步骤见[团队使用说明](../../../../../docs/teams/team-preparation.md#归档与恢复团队)。平台按同一份数据库快照读取启停设置，并在这次请求中查看绑定的 Node 是否在线。[平台查询](../../../../../packages/teloa/platform/src/domains/team-access/resume-preview.ts) · [界面组件](../../../../../packages/teloa/workbench/src/client/business/TeamWorkResume.tsx)

| 样本            | 基准 `61192a3b` 的组件                                        | 独立工作台                                                           |
| --------------- | ------------------------------------------------------------- | -------------------------------------------------------------------- |
| 桌面 1280 × 880 | [恢复接单](skeleton-screens/original-team-resume-desktop.png) | [本人核对团队条件](skeleton-screens/current-team-resume-desktop.png) |
| 窄屏 390 × 844  | [恢复接单](skeleton-screens/original-team-resume-narrow.png)  | [本人核对团队条件](skeleton-screens/current-team-resume-narrow.png)  |

原组件单独挂载，使用合成的暂停员工、计划和环境离线提示。新版从已登录的工作台打开两支不同的归档团队。在第一支团队断开已配对的 Node 后，平台上的一项周期采集保留启用状态，另一项明确等待原 Node，还有一项未启用。第二支团队显示自己的零条采集。本人可以从缺少准备条件的资源打开名册，或在原团队打开配置历史。

恢复前查看、取消和切换团队只产生读取。本人确认后只办理所选团队的一次恢复。工作空间的后台暂停、原来的采集设置和原任务数均可回查。启用的计划恢复后按原规则接新活，归档期间的历史告警留给本人选择补办。[两支团队的只读预览](../../../../../tests/community/team-resume-preview.test.mjs) · [在途任务、采集游标及历史补办](../../../../../tests/community/team-archive.test.mjs)

2026-11-25，使用 PostgreSQL、Firefox 和实际配对的测试 Node 联验上述两个文件及[归档清理影响](../../../../../tests/community/team-purge-preview.test.mjs)，5/5 通过，耗时 160.7 秒，无跳过或取消。工作台构建和类型检查、T07 构建来源及 7 项 OpenSpec 严格校验通过。
