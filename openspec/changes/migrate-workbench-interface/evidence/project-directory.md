# T01 项目目录和任务进度

原页面取自本仓库 `61192a3b` 的 `ProjectOverviewPage` 和 `ProjectCard`。页头、工具栏、卡片和移动端单列布局沿用原组件与样式。新版保留工作空间搜索，并在卡片列出实际参与团队。成员来自不同团队时，打开同一张卡片会进入同一个项目。[逐页范围](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t01)

| Firefox 视口 | 原版                                                                  | 新工作台                                                     |
| ------------ | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1360 × 900   | [原桌面目录](skeleton-screens/original-project-directory-desktop.png) | [新桌面目录](skeleton-screens/project-directory-desktop.png) |
| 390 × 844    | [原窄屏目录](skeleton-screens/original-project-directory-narrow.png)  | [新窄屏目录](skeleton-screens/project-directory-narrow.png)  |

原组件使用两个同名项目的合成数据，新页面连到实际平台和 PostgreSQL。图中截取同一页的目录区域。参与团队、排序和搜索框里的文字取自各自页面，两种宽度都能直接打开两张卡片。

- 在两个标签页编辑同一项目，后保存的一页显示实际新版本，同时保留已填写的目标。由成员所在团队进入后，拿到同一项目编号。直接从该项目向员工交办任务，目录显示一项任务，另一同名项目仍是零项。[目录、成员、编辑与直接交办](../../../../tests/community/project-directory-browser.test.mjs)
- 按参与团队、项目状态和关键词筛选，开详情再返回，刷新后仍能看到原筛选。实际归档和恢复其中一个同名项目，另一个保持办理中。筛选无结果时可重置。窄屏实测目录没有横向溢出。[浏览器验收](../../../../tests/community/project-directory-browser.test.mjs)
- 用真实配对的团队 Node 提交一份合成报告。待本人验收时，卡片显示已完成 0/1、需要你 1。本人验收后显示已完成 1/1、需要你 0。计数使用任务目录已有的可见范围和待办记录。[报告与卡片计数](../../../../tests/community/project-tasks.test.mjs) · [目录读取](../../../../packages/teloa/platform/src/domains/projects/store.ts)

2026-11-25，社区版构建和工作台类型检查通过。项目目录、成员和实际交办三个用例 3/3 通过；成品目录、项目对话及固定版资料的 Firefox 联跑 3/3 通过，两轮均执行了项目目录用例。原版新建项目表单收起或重载后的草稿、创建回执的恢复另行核对。
