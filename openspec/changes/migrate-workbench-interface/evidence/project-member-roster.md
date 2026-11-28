# T02 项目成员面板

固定基准 `61192a3b` 的 `ProjectEmployees.tsx` 在项目页提供搜索、添加、移出和重新添加。新版保留原面板样式和这些操作，员工旁增加所属团队，当前成员可从本行进入项目对话。原图来自基准组件，新图来自已登录的工作台；均使用两名同名员工，一人仍在项目，另一人已移出。[迁移要求](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02) · [当前组件](../../../../packages/teloa/workbench/src/client/projects/ProjectEmployees.tsx)

| 视口            | 原版                                                           | 独立工作台                                                      |
| --------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| 桌面 1366 × 900 | [原面板](skeleton-screens/original-project-roster-desktop.png) | [实际项目](skeleton-screens/current-project-roster-desktop.png) |
| 窄屏 390 × 844  | [原面板](skeleton-screens/original-project-roster-narrow.png)  | [键盘操作](skeleton-screens/current-project-roster-narrow.png)  |

2026-11-27，Firefox 从一个空项目搜索不同团队的两名员工，选择负责人后确认添加。平台已保存但浏览器丢失回执。刷新后核对时，测试先返回另一项目的编号，页面保留待核对事项。收到原项目、版号及参数摘要后名单恢复，始终只发出一次添加请求。

本人移出负责人后，项目交回本人，原成员关系终止。用键盘重新添加同一员工得到新的成员关系编号，负责人仍由本人担任。另一项目的名单为空；旧版翻页游标失效，移出记录不能用作项目访问授权。平台从本次结构升级起保存明确发生的移出事实，先前没有记录的成员变动无法回补。[平台与 Firefox 用例](../../../../tests/community/project-roster.test.mjs) · [员工退役时的项目编辑](project-directory.md#员工退役期间编辑原项目)

另一次移出请求在抵达平台前被中断。「核对原请求」只读取回执，名单仍保留两人。另一窗口归档项目后，本人按原请求号重试得到版本冲突，页面读回归档状态并收起修改按钮。最终名单和成员关系与归档时一致。

运行 `pnpm build:community-native` 后，单独运行 `node --test tests/community/project-roster.test.mjs`，1/1 通过并取得上面的新版截图。七份相关项目回归共 9 项，8 项通过。余下一项在暂扣团队目录响应、刷新项目列表时等待项目卡片超时，沿用同一构建单独复跑，1/1 通过。原来替换负责人、核对草稿和从团队返回同一项目的步骤均在复跑中完成。[目录回归](../../../../tests/community/project-directory-browser.test.mjs)

## 后台刷新时用键盘重新添加

在另一窗口新建项目时，已打开的项目也会刷新名单。独立回归中，按 Enter 后原员工仍未重新加入。延后返回当前项目同一版的名单，可以复现「重新添加」在这次读取期间被禁用。修正后，焦点留在选中的员工，Enter 提交一次，平台按当前项目和原版号核对，返回 200 和新的成员关系。切换项目或版号后须读到对应名单，归档和版本冲突继续由平台判定。[版本化名单](../../../../packages/teloa/platform/src/domains/projects/roster.ts) · [Firefox 操作](../../../../tests/community/project-roster.test.mjs)

## 本人管理项目与员工读取资料

2026-11-27，在同一真实项目中核对本人和员工视角。本人可以读项目目录、详情和候选成员并编辑项目。切到员工视角，这三个管理查询、新建及编辑都返回 403，项目数量和版号保持原值。尚未登录时三个读取请求均返回 401。另在项目资料入口核对员工能打开明确分享的固定版本，移出项目后该入口收回读权。项目目录、固定版资料和项目任务三项串行 3/3 通过，用时 95.6 秒。[身份与项目任务](../../../../tests/community/project-tasks.test.mjs) · [按成员关系读取资料](../../../../tests/community/project-materials.test.mjs)

工作台类型检查和生产构建通过。首次串行联验中，成员关系和名单操作通过，项目目录用例等候编辑后标题超时，结果 2/3。用同一构建重跑该目录用例和名单用例，2/2 通过，用时 74.8 秒。
