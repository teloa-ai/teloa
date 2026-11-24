# W06 定时计划的排期和最近触发

原 `PlanScheduleSummary.tsx` 和样式取自 `61192a3b`，并已核对 Git 对象。用合成的已启用计划在独立夹具中打开原组件。新版截图取自 Firefox 中已登录的工作台，使用真实 PostgreSQL、Worker 和 Temporal Schedule。两组都在桌面和窄屏截取计划详情里的同一块面板。[原版桌面](skeleton-screens/original-plan-schedule-desktop.png) · [新版桌面](skeleton-screens/current-plan-schedule-desktop.png) · [原版窄屏](skeleton-screens/original-plan-schedule-narrow.png) · [新版窄屏](skeleton-screens/current-plan-schedule-narrow.png)

保留了自动调度标题、状态说明、排期、最近触发、跳过原因及打开已有任务的入口。新版显示计划的时区和上次核对时间，近期触发和跳过记录从业务库读取。[工作台组件](../../../../packages/teloa/workbench/src/client/work/PlanScheduleSummary.tsx) · [排期读取](../../../../packages/teloa/platform/src/domains/plan-schedules/forecast.ts)

| 实际操作                                            | 核对结果                                                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 浏览器使用洛杉矶时区，查看加德满都当地 09:30 的计划 | 页面显示 `Asia/Kathmandu` 的 09:30；HTML 中的时刻与 Temporal CLI 独立读回的首个时点相同，为 UTC 03:45。改用东京时区后，对应 UTC 00:30。 |
| 归档团队、恢复团队、暂停后台、单独暂停计划          | 归档、后台暂停和计划暂停各有对应状态，页面隐藏下次派活时间。预览期间业务库新增任务和实际触发均为零。                                    |
| 服务读取失败后重试、旧修订迟到、排期过期            | 浏览器读到 503 后可重试。旧时区的结果晚于新时区返回时，新排期仍有效。未核实或已经过去的时点不会显示为下一次触发。                       |
| 新工作台用另一个团队、访客及员工身份读同一排期      | 所属团队由平台校验。跨团队路径返回 404，访客返回 401，员工预览返回 403。                                                                |

`pnpm test:scheduled-plans` 覆盖排期查询、真实定时派活、Worker 重启、夏令时回拨及前拨。该面板展示已经保存并生效的安排，创建表单中未保存规则的预演仍单独验收。[排期测试](../../../../tests/community/plan-schedule-summary.test.mjs) · [派活和夏令时测试](../../../../tests/community/scheduled-plans.test.mjs)

2026-11-24，定时计划 5 项通过。用 `node --test --test-concurrency=2` 联跑 `team-archive`、`background-control`、`work-directory` 三个测试文件，4 项通过。Worker 的 4 份历史重放通过。工作台类型检查、`pnpm check:workbench-sources --row W06`、`pnpm check:quality` 和 OpenSpec 严格校验均通过。
