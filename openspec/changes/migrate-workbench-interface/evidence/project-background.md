# 项目上下文抽屉与简报

T02 从项目详情的书本图标进入。对照 `61192a3b` 的 `ProjectContextPanel.tsx`，取样同一份未保存草稿与另一窗口已保存的正文。两组均为浅色、中文，截图只截抽屉。原版挂载原组件，新版由已登录的 Firefox 从独立工作台打开。[项目页迁移要求](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02) · [新版组件](../../../../packages/teloa/workbench/src/client/projects/ProjectBackgroundPanel.tsx)

| 视口            | 原版抽屉                                                                   | 独立工作台                                                                  |
| --------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 桌面 1366 × 860 | [草稿与当前简报](skeleton-screens/original-project-background-desktop.png) | [两标签页并发编辑](skeleton-screens/current-project-background-desktop.png) |
| 窄屏 390 × 844  | [窄屏草稿](skeleton-screens/original-project-background-narrow.png)        | [核对、丢弃和保存](skeleton-screens/current-project-background-narrow.png)  |

第一张标签页编辑后刷新，第二张标签页从同一项目保存了不同内容。第一张能同时读到两份内容，显式采用当前版本后才能保存。测试让平台提交成功、浏览器丢失响应，再刷新后按原请求号找回第 2 版。切换到另一个项目，此前的草稿不会出现。归档后仍可查看原回执。[双窗口与数据库用例](../../../../tests/community/project-background.test.mjs)

项目成员在新一轮员工对话和任务中收到简报原文、项目号及版号。退出项目的员工、无项目的员工对话及其他项目继续按各自的成员关系取资料。清空简报后，后续工作省略该段。原抽屉的规则另见[项目规则](project-rules.md)。[已保存记忆与依据](project-context-memory.md)单独验收。[员工任务与项目资料](../../../../tests/community/project-material-execution.test.mjs) · [使用说明](../../../../docs/teams/projects.md#项目简报)

2026-11-25，项目简报、既有项目资料执行、目录与草稿恢复四份测试共 7/7 通过，耗时 108.4 秒。调整草稿操作区布局后，用最终工作台构建再跑两个简报用例，2/2 通过，耗时 30.6 秒。两次均无跳过或取消。
