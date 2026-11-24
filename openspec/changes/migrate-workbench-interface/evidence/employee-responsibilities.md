# T06 员工待交接工作

基准 `61192a3b` 的 `TeamPage.tsx` 在 `RetirementForm` 中将未完成工作和负责的计划分成两组。当前从员工详情展开「查看待交接的工作」，可以在改变员工状态前依次打开每项任务、计划。员工参与过的全部工作仍可从档案的「工作」页查看。[T06 迁移范围](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t06)

| 操作                                             | 验收结果                                                                                                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本人打开甲团队员工的交接清单                     | 任务按指定团队、员工和当前承办人过滤，排除已由本人接手及已完成、已取消的任务。先过滤再计算总数与分页。缺少团队或员工的专用查询返回 400，未登录返回 401。 |
| 从窄屏员工页打开任务、计划，再后退               | 详情对应清单选中的实际编号。返回后原员工的清单仍展开。另一团队采用同一模板的员工有独立的查询结果。                                                       |
| 本人接手任务，另一次核对将计划转交给同团队接任人 | 接手的任务从原员工待交接清单移出，原参与历史可查。同一计划从原员工清单移到接任人清单，交接前的任务仍由原承办人负责。暂停的计划也会列出。                 |

`GET /api/work/tasks` 的 `assignment=outstanding` 需要同时给出 `team` 与 `employee`。计划继续从 `GET /api/work/plans` 按已有团队和实际负责人读取。[员工页与归属测试](../../../../tests/community/employee-activity.test.mjs) · [计划交接测试](../../../../tests/community/plan-handoffs.test.mjs)

在 1366 和 390 像素的 Firefox 视口，分别截取基准的退役表单和当前员工的交接清单。前者包含退役确认，后者的任务和计划可直接打开办理。这两组截图用于核对相同的工作和计划，完整退役操作另行验收。[原版桌面](skeleton-screens/original-employee-responsibilities-desktop.png) · [当前桌面](skeleton-screens/current-employee-responsibilities-desktop.png) · [原版窄屏](skeleton-screens/original-employee-responsibilities-narrow.png) · [当前窄屏](skeleton-screens/current-employee-responsibilities-narrow.png)

本次两个专项测试文件共 3 项通过。扩大到员工档案、名册和工作目录后，8 项中 7 项通过；返回分页计划后恢复第 51 行的场景出现一次超时，另列入工作目录回归。
