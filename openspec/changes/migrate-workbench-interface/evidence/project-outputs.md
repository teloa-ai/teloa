# T02 项目里的工作成果

项目详情沿用基准 `61192a3b` 中 `ProjectWorkspace.tsx` 的成果栏、数量及可打开的标题。项目任务的报告交给任务阅读器，发布给项目的独立副本交给成果阅读器。本人可在副本详情核对接收方并确认撤回。原组件里用于移除手工关联的叉号只适用于那种关联。[项目操作](../../../../docs/teams/projects.md#查看项目的工作成果) · [工作台组件](../../../../packages/teloa/workbench/src/client/projects/ProjectOutputs.tsx)

| 视口            | 原工作台                                                                | 独立工作台                                                             |
| --------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 桌面 1366 × 860 | [来源区分与版号](skeleton-screens/original-project-outputs-desktop.png) | [报告与发布副本](skeleton-screens/current-project-outputs-desktop.png) |
| 窄屏 390 × 844  | [成果列表](skeleton-screens/original-project-outputs-narrow.png)        | [实际项目列表](skeleton-screens/current-project-outputs-narrow.png)    |

原图在固定基准的 `ProjectDetailView` 中分别放入一条任务产物和一条直接关联。新图取自 PostgreSQL 与 Firefox，两个条目分别来自接收项目自己的任务和来源项目的一次明确发布。两个版本的截图使用相同的两个标题。读取大型发布清单时，数量后面的「+」表示还有副本可继续加载。

2026-11-27，来源项目的一份第 1 版报告手动发布给另一个项目，随后退回修订。本人从来源项目按 Enter 打开了原任务第 2 版；从接收项目打开了当时发布的第 1 版。另一客户端撤回这份副本后再进接收项目，能看到撤回记录，正文收起。来源项目仍有自己的两项报告。任务成果的分页游标用于另一项目或已被替代的版本时返回 409，员工视角和未登录读取分别返回 403 和 401。[项目报告接口](../../../../packages/teloa/platform/src/domains/deliveries/project-reports.ts) · [固定版本、浏览器返回与撤回](../../../../tests/community/project-outputs.test.mjs)

工作台类型检查和社区版构建通过。项目成果用例单跑 1/1 通过；最终布局与项目发布规则、直接交办、成果副本四份测试合验 5/5 通过，耗时 103.7 秒，零跳过、零取消。
