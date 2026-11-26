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

2026-11-25，社区版构建和工作台类型检查通过。项目目录、成员和实际交办三个用例 3/3 通过；成品目录、项目对话及固定版资料的 Firefox 联跑 3/3 通过，两轮均执行了项目目录用例。

## 关闭、刷新和找回原项目

原版的 `project-creation-drafts.ts` 按入口保存新建草稿，编辑草稿包含原项目版本、用户输入和是否手动改名。新版在所在标签页保存这些字段。项目总目录、甲团队和乙团队各有自己的新建草稿，编辑草稿按原项目编号定位。

Firefox 在三处分别输入，再关闭和刷新。从甲团队重新打开时，手动名称、描述末尾空格、日期和勾选的成员都能找回。截断成功的创建回包后，用原编号 GET 找回同一个项目。另一个团队的提交在发送前中断时，GET 返回 404；本人清除恢复编号后仍可打开未发送的草稿。两个场景结束时，平台共一个项目。

两页修改了同一名称和目标时，逐项选定采用的值才能继续编辑。只由对方修改的范围随新版带入，刷新后保留选定内容。编辑成功但回包丢失，再由另一标签页修改时，查询仍返回原编辑的第 2 版回执，页面打开当前第 3 版，未发出第二次编辑请求。[Firefox 与回执核对](../../../../tests/community/project-editor-recovery.test.mjs) · [公开读取入口](../../../../packages/teloa/platform/src/domains/projects/index.ts)

2026-11-25，工作台构建及类型检查通过。在实际 PostgreSQL 和 Firefox 联跑目录、创建与编辑恢复的三个用例，3/3 通过。

重新打开带团队筛选的目录时，项目结果可能先于团队名称到达。Firefox 在团队目录请求未返回时就核对了所选团队编号和项目卡片，再放行请求，核对显示名称和编号仍指向同一团队。[整轮结果与修正复验](../../integrate-community-backend/verification/community-suite.md#独立检出-00fe1c3c)
