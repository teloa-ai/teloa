# W03 从原待办查到报告和办理结果

「需要你」保留原决策卡的来源、依据和下一步三行。工具请求从批准记录读取实际目标。报告从对应任务和版本读取正文及证据。原图在迁移基线 `61192a3b` 的 `ContextDrawer` 中渲染 `AttentionDecisionCard`，新图取自登录后实际打开的同类待办。两组使用相同的合成设备清单。[W03 逐页要求](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w03) · [新工作台决策卡](../../../../../packages/teloa/workbench/src/client/work/AttentionDecisionCard.tsx)

| Firefox 视口 | 原决策卡                                                         | 新工作台                                                        |
| ------------ | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| 1280 × 880   | [原桌面](skeleton-screens/original-attention-report-desktop.png) | [新桌面](skeleton-screens/current-attention-report-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-attention-report-narrow.png)  | [新窄屏](skeleton-screens/current-attention-report-narrow.png)  |

从一对一对话发起任务后，报告的依据是原工作简报。浏览器从「需要你」打开第一版，在另一设备通过原链接退回，收到回执后两端都显示退回原因。提交第二版后刷新第一版链接，仍能看到原文和退回意见。只有从第二版的待办才能验收这份新稿。两次决定分别绑定第一版和第二版的报告号。报告正文中的外部图片没有发出网络请求。[双端操作和业务库回读](../../../../../tests/community/attention-report-browser.test.mjs) · [业务简报与报告验收](../../../../../docs/teams/record-views-and-evidence.md#提交与验收报告)

本人可以凭原地址查到已处理的工具申请和报告。暂停员工产生的交接提醒按当前在办工作计算，交接完毕后从清单移出。[已配对账号的待办查询](../../../../../packages/teloa/platform/src/domains/workbench-events/attention.ts) · [员工接手与回执](../../../../../tests/community/task-succession.test.mjs)

2026-11-25，六份社区验收共 11 项通过，耗时 3 分 28 秒，跳过和取消均为 0。定时计划在 Worker 重启后，仍能从另一台设备的原待办验收同一版报告。工具申请办结后重新打开原地址，可以看到当时的目标与回执，外部服务只收到一次写入。[定时计划原报告](../../../../../tests/community/scheduled-plans.test.mjs) · [工具决定和外部写入](../../../../../tests/community/delegated-approvals.test.mjs)
