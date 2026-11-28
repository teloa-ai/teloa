# T02 项目里的工作成果

项目详情沿用基准 `61192a3b` 中 `ProjectWorkspace.tsx` 的成果栏、数量及可打开的标题。项目任务的报告交给任务阅读器，发布给项目的独立副本交给成果阅读器。本人可在副本详情核对接收方并确认撤回。原组件里用于移除手工关联的叉号只适用于那种关联。[项目操作](../../../../docs/teams/projects.md#查看项目的工作成果) · [工作台组件](../../../../packages/teloa/workbench/src/client/projects/ProjectOutputs.tsx)

| 视口            | 原工作台                                                                | 独立工作台                                                             |
| --------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 桌面 1366 × 860 | [来源区分与版号](skeleton-screens/original-project-outputs-desktop.png) | [报告与发布副本](skeleton-screens/current-project-outputs-desktop.png) |
| 窄屏 390 × 844  | [成果列表](skeleton-screens/original-project-outputs-narrow.png)        | [实际项目列表](skeleton-screens/current-project-outputs-narrow.png)    |

原图在固定基准的 `ProjectDetailView` 中分别放入一条任务产物和一条直接关联。新图取自 PostgreSQL 与 Firefox，两个条目分别来自接收项目自己的任务和来源项目的一次明确发布。两个版本的截图使用相同的两个标题。

2026-11-27，来源项目的一份第 1 版报告手动发布给另一个项目，随后退回修订。本人从来源项目按 Enter 打开了原任务第 2 版；从接收项目打开了当时发布的第 1 版。另一客户端撤回这份副本后再进接收项目，能看到撤回记录，正文收起。来源项目仍有自己的两项报告。任务成果的分页游标用于另一项目或已被替代的版本时返回 409，员工视角和未登录读取分别返回 403 和 401。[项目报告接口](../../../../packages/teloa/platform/src/domains/deliveries/project-reports.ts) · [固定版本、浏览器返回与撤回](../../../../tests/community/project-outputs.test.mjs)

工作台类型检查和社区版构建通过。项目成果用例单跑 1/1 通过；最终布局与项目发布规则、直接交办、成果副本四份测试合验 5/5 通过，耗时 103.7 秒，零跳过、零取消。

## 项目进度、需要你和成果数量

项目详情与目录读取同一份任务进度。实测为来源项目交办三项工作，提交两份报告、取消另一项，详情显示「已完成 0 / 2 项」，待本人处理数与目录一致。接收项目唯一的任务验收完成，显示 100%。空项目显示「—」和「已完成 0 / 0 项」。[任务统计](../../../../packages/teloa/platform/src/domains/work-directory/index.ts) · [项目详情接口](../../../../packages/teloa/platform/src/domains/projects/store.ts)

浏览器打开接收项目时，任务报告和收到的副本各一份，概览与成果栏均显示 2。撤回副本后，概览显示 1，成果栏仍保留两条记录。随后按固定版本再发布 50 份，页面在翻页前显示 51 份可查看成果和 52 条记录。点「显示更多」可找到原撤回记录，总数保持 52。[分页及撤回实测](../../../../tests/community/project-outputs.test.mjs)

| 视口            | 原工作台                                                            | 独立工作台                                                         |
| --------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 桌面 1366 × 860 | [原项目概览](skeleton-screens/original-project-summary-desktop.png) | [现项目概览](skeleton-screens/current-project-summary-desktop.png) |
| 窄屏 390 × 844  | [原项目概览](skeleton-screens/original-project-summary-narrow.png)  | [现项目概览](skeleton-screens/current-project-summary-narrow.png)  |

工作台类型检查、社区版构建和 T02 来源检查通过。项目目录、报告、发布规则、任务与成果副本五份测试共 6/6 通过，用时 158.2 秒。将成果统计归入项目模块后重编平台，项目成果用例再跑 1/1 通过，用时 21.4 秒。

## 从「需要你」进入原任务

原项目页在任务进度下方单列待处理的工作。新版按当前用户、项目和真实待办从平台读取，链接保留任务、团队和项目编号。实测两个项目各有待验收报告。在其中一个项目上重试短暂读取失败后，只显示本项目的两项工作。用键盘进入其中一项，返回后从另一客户端依次验收，待办从两项减到零，两项任务仍可在项目中打开。另一个项目继续保留自己的待办。[浏览器与接口联验](../../../../tests/community/project-attention.test.mjs)

| 视口            | 原工作台                                                            | 独立工作台                                                               |
| --------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 桌面 1366 × 860 | [原待办栏](skeleton-screens/original-project-attention-desktop.png) | [当前项目的待办](skeleton-screens/current-project-attention-desktop.png) |
| 窄屏 390 × 844  | [原待办栏](skeleton-screens/original-project-attention-narrow.png)  | [当前项目的待办](skeleton-screens/current-project-attention-narrow.png)  |

原图采用两项手动关联任务，行尾按钮能解除关联。新图的两项任务直接从该项目交办，任务详情可回查这一来源。

待办用例单独通过，用时 29.9 秒。随后串行运行项目待办、成果、目录、项目交办和工作目录五份测试，5/5 通过，用时 141.3 秒。T02 逐页来源检查和 OpenSpec 严格校验通过。

## 刷新期间从键盘打开原报告

2026-11-28，独立 Ubuntu 整轮在按 Enter 后没能打开来源项目第 2 版报告。单独复跑曾通过。在 Firefox 让键盘焦点停在原报告链接，触发窗口重新获得焦点，再暂缓该项目报告列表的响应，修复前焦点实际离开了链接。

工作台在同一项目后台重读时保留已显示的成果链接。按 Enter 仍进入该任务的指定报告版本，正文由阅读器按当前权限读取。列表返回 403 时原报告链接和总数会收起，点「重试」取回正确结果后才恢复。翻页仅使用已核对的当前游标。另验证了切换到接收项目时只显示发布给它的固定副本，以及副本撤回后的读取。[项目成果列表](../../../../packages/teloa/workbench/src/client/projects/ProjectOutputs.tsx) · [延迟、拒绝与恢复用例](../../../../tests/community/project-outputs.test.mjs)

工作台类型检查、生产构建通过。项目待办、项目详情恢复和项目成果三份测试串行运行，macOS 3/3 通过，耗时 79 秒；独立 Ubuntu 3/3 通过，耗时 55 秒。macOS 首次联跑在等待项目进度区时超时，同一工作台构建完成后重跑了全部三项。

2026-11-28，Ubuntu 冻结候选 `1ea77b5c` 全量回归第 307 项在点「重试」时按钮已消失。复验时，先让接收项目的报告列表返回 403，再新增另一个项目以触发真实的后台刷新。平台先暂扣接收项目的成功响应；本人点击「重试」后，确认平台又收到对原项目的读取。结果到达前仍隐藏报告链接，放行后可打开接收项目的实际报告。新增项目的成果仍为空。运行 `node --test tests/community/project-outputs.test.mjs`，macOS 1/1 通过（31 秒），独立 Ubuntu 1/1 通过（29 秒）。[项目成果验收](../../../../tests/community/project-outputs.test.mjs)
