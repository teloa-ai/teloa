# W07 按时间范围预览遗漏的事项

在计划详情打开「遗漏与补跑」，按设备时区填写起止时间和最多预览条数。重新设定条件会清除本次勾选。确认前可打开任一候选项的来源记录，浏览器返回后仍使用上次预览的时间范围和上限。[工作台面板](../../../../packages/teloa/workbench/src/client/work/PlanActivityRange.tsx) · [平台查询](../../../../packages/teloa/platform/src/domains/plans/index.ts)

| 视口       | 原组件                                                       | 新工作台                                                    |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| 1360 × 900 | [原桌面](skeleton-screens/original-plan-history-desktop.png) | [现桌面](skeleton-screens/current-plan-history-desktop.png) |
| 390 × 844  | [原窄屏](skeleton-screens/original-plan-history-narrow.png)  | [现窄屏](skeleton-screens/current-plan-history-narrow.png)  |

原图取自当前仓库基准 `61192a3b` 的 `PlanCatchupPanel` 和原样式，以虚构的历史事件渲染。新图取自登录后的 Firefox，两个视口均可读完表单和结果。原组件还列有批次共用额度，此次对照仅覆盖事件预览、选取、来源与回执。

2026-11-25 在临时 PostgreSQL 和实际工作台运行 `node --test tests/community/work-directory.test.mjs`，1 项通过。另验计划交接和团队归档，5 项通过。[浏览器及数据库断言](../../../../tests/community/work-directory.test.mjs)

| 操作                                                  | 实际结果                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 在上海时区把起止都设为 1 月 4 日 17:00，最多预览 1 条 | 服务端收到 UTC 09:00，包含恰好落在两端的事件，排除了次日事件。预览后团队任务为零。分页读取两条历史得到不同的来源事实。 |
| 提交颠倒的时间范围、超出上限的数量、员工视角的查询    | 平台分别返回 400、400、403。改条件后要再次预览才能选择。                                                               |
| 勾选一项并确认，平台受理后中断网页响应                | 刷新后核对原确认，数据库只有一项对应任务。打开来源记录能读回固定版本，返回原计划能看到相同的预览条件。                 |

## 多条历史事项沿用已有额度

2026-11-26 用 PostgreSQL 和 Firefox 复验。桌面和窄屏都保留原界面的四个批次上限控件，四项均留空且不可编辑。可编辑的预览条数只控制显示多少项。确认补办只提交计划、来源事实、动作和请求编号。[桌面](skeleton-screens/current-plan-history-budgets-desktop.png) · [窄屏](skeleton-screens/current-plan-history-budgets-narrow.png)

同一计划下的两条历史事项各建一项任务。计划给新任务的默认轮次为零，两项都等待，实际发出的模型请求为零。另行提交批次额度参数得到 422。重试已受理的请求返回原任务，计划和本人额度的配置版本均未改变。

运行 `node --test --test-concurrency=1 tests/community/record-assignments.test.mjs tests/community/work-directory.test.mjs tests/community/work-quotas.test.mjs`，3 项通过。三项分别覆盖业务记录派活、工作台预览与丢失回执后的核对，以及任务、计划和本人额度在模型调用前的检查。[业务记录](../../../../tests/community/record-assignments.test.mjs) · [工作台](../../../../tests/community/work-directory.test.mjs) · [额度检查](../../../../tests/community/work-quotas.test.mjs)

## 从任务查到实际限制

打开「需要你」的额度事项会显示该轮受哪一级额度限制。直接从任务详情或原业务记录打开「工作额度」，可以看到最近一轮仍在等待的原因。下拉框选择要查看或修改的额度范围，提示始终指向平台记录的限制来源。

2026-11-26，在 Firefox 先让一项工作等待自身的轮次额度，再切到本人总额度查看，提示仍指向原任务。另一项任务等计划额度时，直接打开任务详情能看到计划限制。计划恢复后，已打开的页面收起提示。同一组用例还从「需要你」查到本人总额度，逐步比对实际模型调用数。运行 `work-quotas`、`work-resources`、`record-assignments` 和 `work-directory` 四个社区测试文件，4/4 通过，耗时 1 分 47 秒。[Firefox 操作和额度检查](../../../../tests/community/work-quotas.test.mjs) · [按用量预留和结算](../../../../tests/community/work-resources.test.mjs)

## 从来源消息核对额度等待

沿用原 `BudgetTurnErrorView` 的状态点、限制来源和原因。在员工消息上交办后，来源消息的任务卡和任务详情都显示该轮当前受哪项额度限制。队列放行后，两处收起提示。用户可在任务的「工作额度」中查看或调整，原任务会在额度放开后继续。[状态提示](../../../../packages/teloa/workbench/src/client/work/QuotaWaitNotice.tsx) · [任务来源](../../../../packages/teloa/platform/src/domains/assignments/message-cards.ts)

2026-11-26，在 390 像素宽的中文对话和 1366 像素宽的法语任务页分别登录。先把任务的轮次设为零，两个页面都看到任务额度。再把本人总轮次设为零，已打开的两页都转为显示本人总额度。只提高任务额度时，配对 Node 收到的模型请求为零。本人额度放开后，原轮次执行一次、生成一份报告，两处提示同时消失。以员工身份读取本人消息的任务卡返回 403。[来源对话与任务详情联验](../../../../tests/community/dialogue-task-quota.test.mjs)

串行运行 `dialogue-task-quota`、`work-quotas`、`work-resources` 三个社区测试文件，3/3 通过，耗时 109.1 秒。另两项覆盖计划额度和多级用量预留、结算。

## 核对原确认时只读取补办回执

原按钮会再次提交派活。若第一次请求从未送达，仅核对结果就会创建任务。现在每次核对都按原团队、请求号和完整参数摘要读取平台回执。暂未收到时，本人可以继续核对，或明确选择「重新提交原请求」。一批有多项时，只保留尚未核实的项。

2026-11-28，Ubuntu 构建后联跑业务派活与工作目录，2/2 通过。Firefox 中首次确认在到达平台前中断。一次身份不符的回执没有开放重提，随后真实的空回执仍对应零任务。本人重提后平台已保存任务，再次丢失响应。核对找到了原任务，两次发送使用完全相同的参数，核对期间没有派活。员工视角查回执返回 403，查询已接收请求时换摘要返回 409，其他团队查不到该回执。[浏览器与接口断言](../../../../tests/community/work-directory.test.mjs)

macOS 的首次运行在登录前等待页面加载时超时。改为核实工作台收到的登录态后，复跑通过上述补办断言，随后在打开来源记录时超时。本轮未计作 macOS 整项通过。
