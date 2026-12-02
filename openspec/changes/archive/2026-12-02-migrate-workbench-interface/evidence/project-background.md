# 项目上下文抽屉与简报

T02 从项目详情的书本图标进入。对照 `61192a3b` 的 `ProjectContextPanel.tsx`，取样同一份未保存草稿与另一窗口已保存的正文。两组均为浅色、中文，截图只截抽屉。原版挂载原组件，新版由已登录的 Firefox 从独立工作台打开。[项目页迁移要求](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02) · [新版组件](../../../../../packages/teloa/workbench/src/client/projects/ProjectBackgroundPanel.tsx)

| 视口            | 原版抽屉                                                                   | 独立工作台                                                                  |
| --------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 桌面 1366 × 860 | [草稿与当前简报](skeleton-screens/original-project-background-desktop.png) | [两标签页并发编辑](skeleton-screens/current-project-background-desktop.png) |
| 窄屏 390 × 844  | [窄屏草稿](skeleton-screens/original-project-background-narrow.png)        | [核对、丢弃和保存](skeleton-screens/current-project-background-narrow.png)  |

第一张标签页编辑后刷新，第二张标签页从同一项目保存了不同内容。第一张能同时读到两份内容，显式采用当前版本后才能保存。测试让平台提交成功、浏览器丢失响应，再刷新后按原请求号找回第 2 版。切换到另一个项目，此前的草稿不会出现。归档后仍可查看原回执。[双窗口与数据库用例](../../../../../tests/community/project-background.test.mjs)

项目成员在新一轮员工对话和任务中收到简报原文、项目号及版号。退出项目的员工、无项目的员工对话及其他项目继续按各自的成员关系取资料。清空简报后，后续工作省略该段。原抽屉的规则另见[项目规则](project-rules.md)。[已保存记忆与依据](project-context-memory.md)单独验收。[员工任务与项目资料](../../../../../tests/community/project-material-execution.test.mjs) · [使用说明](../../../../../docs/teams/projects.md#项目简报)

2026-11-25，项目简报、既有项目资料执行、目录与草稿恢复四份测试共 7/7 通过，耗时 108.4 秒。调整草稿操作区布局后，用最终工作台构建再跑两个简报用例，2/2 通过，耗时 30.6 秒。两次均无跳过或取消。

## 单独记录项目不做的事项

2026-11-30，按[已定项目简报字段](../../../../../docs/product/concepts/project-management.md#项目简报扩充)在项目编辑中加入「不做什么」。Firefox 在原项目保留草稿，同时另一设备修改同一字段，合并前必须独立选择保留哪一版。丢失成功响应后按原请求回查。只更新其他字段的调用继续保留已保存的值，提供空字符串可清空这栏。[项目编辑、回执和明确清空](../../../../../tests/community/project-editor-recovery.test.mjs)

运行真实团队 Node 的合成用例，同一员工在有约束和无约束的两个项目中分别对话，从实际输入核对其各自的项目内容。任务从原项目领取约束，同时按任务自己的验收标准交付。归档后继续收尾时沿用原任务简报，从已归档项目省略当前约束。[成员对话](../../../../../tests/community/project-background.test.mjs) · [经 Temporal 和团队 Node 办理](../../../../../tests/community/project-tasks.test.mjs)

修复前，创建项目接口收到新字段时返回 HTTP 422。实施后用 `pnpm build:community-native` 重建，串行运行 `project-background`、`project-editor-recovery`、`project-rules` 和 `project-tasks`，macOS 与独立 Ubuntu arm64 各 8/8 通过，无失败、跳过及取消。平台和工作台类型检查均通过。

另在独立 PostgreSQL 中用 `25b77fe3` 建立修订 136 的数据库和一条合成项目，执行新增的修订 137 并再次启动迁移。项目标题、范围、验收标准和修订仍为原值，新字段为空，迁移编号只增加一次。[迁移入口](../../../../../packages/teloa/platform/src/domains/storage/migrations.ts)

## 简报查询返回另一项目

2026-12-01，打开甲项目并保留未提交的简报草稿。刷新后，在浏览器把甲项目的简报读取替换为乙项目的真实响应。旧构建显示乙项目的简报，新加的断言失败。

工作台先核对响应中的项目编号，再显示简报和编辑表单。编号不同时保留抽屉和本地草稿，提示重读。从同一抽屉刷新后，原草稿仍可继续编辑。用例随后覆盖两处并发修改、显式重用最新版本、回包丢失后找回第 2 版，以及在窄屏切到乙项目时只显示乙的简报。[两项目浏览器用例](../../../../../tests/community/project-background.test.mjs)

macOS 与独立 Ubuntu arm64 串行运行 `project-background`、`project-rules`、`project-context-memory`、`project-conversation-directory`、`project-materials` 和 `project-members`。各通过 11/11，零失败、取消和跳过，用时 210.5 秒和 206.4 秒。Ubuntu 运行前核对了 699 个工作台文件和六份用例的 SHA-256。工作台类型检查和构建通过。

## 编辑草稿时查看项目记忆

2026-12-01，核对 `61192a3b` 中 `ProjectContextPanel.tsx` 的规则与记忆操作。用 `e4a7e02d` 构建复现：项目已有未保存简报时，「添加记忆」仍可操作。新版恢复原交互。写简报或规则期间可以读已保存的简报、规则、记忆与依据，项目记忆的新增、修订、分享和撤回入口暂时停用。保存或丢弃草稿后，可继续修改记忆。顶部桌面及窄屏截图均取自修正后的抽屉。回归用例核对并发编辑后添加入口停用，按原请求找回保存回执后恢复使用。[项目上下文组件](../../../../../packages/teloa/workbench/src/client/projects/ProjectBackgroundPanel.tsx) · [草稿和回执用例](../../../../../tests/community/project-background.test.mjs)

macOS 与独立 Ubuntu arm64 串行运行 `project-background`、`project-rules`、`project-context-memory` 和 `project-memory-sharing-browser`。各通过 9/9，零失败、取消及跳过，用时 100.6 秒和 90.8 秒。Ubuntu 运行前核对了 701 个工作台文件和四份用例的 SHA-256。工作台构建和类型检查均通过。
