# C07 从群消息交办任务

本人从消息操作里的「创建任务」进入原版任务抽屉。目标取自本人选择的一条消息，可编辑。选择承办人时可按团队筛选，候选人须在岗、仍是群成员且能看到该消息。收起窗口后可从同一条消息恢复草稿。旧入口的「仅创建，不立即执行」保留在第一步。第二步沿用 W04 的交办要求，填写名称和验收标准并确认，才产生团队任务。[C07 迁移项](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c07) · [W04 任务](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w04)

| 视口            | 原版                                                           | 工作台                                                      |
| --------------- | -------------------------------------------------------------- | ----------------------------------------------------------- |
| 桌面 1366 × 900 | [建任务抽屉](skeleton-screens/original-group-task-desktop.png) | [准备交办](skeleton-screens/current-group-task-desktop.png) |
| 窄屏 390 × 844  | [建任务抽屉](skeleton-screens/original-group-task-narrow.png)  | [准备交办](skeleton-screens/current-group-task-narrow.png)  |

原版截图使用基准 `61192a3b` 的 `SavedGroupTaskForm`、翻译及样式，以合成群和员工渲染。工作台截图来自真实登录后选定原消息和员工的抽屉。两张桌面图均为 520 × 900，两张窄屏图均为 390 × 844。原页面显示旧业务范围，新页面显示承办员工的实际团队。[迁入组件](../../../../../packages/teloa/workbench/src/client/groups/GroupTaskForm.tsx)

2026-11-25，八项协作群和对话交办用例通过，耗时 55 秒。使用以下命令运行，本轮 PostgreSQL 业务结构为 97。

```sh
node --test --test-concurrency=1 tests/community/group-message-tasks.test.mjs tests/community/group-message-interactions.test.mjs tests/community/discussion-groups.test.mjs tests/community/dialogue-assignments.test.mjs
```

- Firefox 从原消息选人、取消、找回草稿并打开交办确认。页面丢失已提交的响应后按原请求核对，只出现一项任务。任务详情和原消息的链接双向可达。
- 两份并发的同号请求只派活一次。真实 Worker 和团队 Node 运行这一项任务，私人助手收到零次调用。员工输入中只有指定消息、本人填写的目标和验收条件。本人验收后，群中的关联任务可读到已完成状态。
- 员工视图、另一群的消息、入群前不可见的消息、已暂停员工、过期群设置及已归档团队均经过服务端检查。归档、退群后重试已提交的原交办仍返回原任务。41 项同源任务可以翻页，另一条消息无法使用该页的游标。

「引用到任务」继续用于已有工作。群消息中的外部业务对象和自动路由，另按各自迁移项验收。[回归用例](../../../../../tests/community/group-message-tasks.test.mjs) · [平台接口](../../../../../packages/teloa/platform/src/domains/groups/message-tasks.ts)

## 在原群的工作概览核对任务

2026-11-27，将基准 `61192a3b` 的 `SavedGroupOverview` 页签及 `GroupLinkedWork` 任务行接到本人任务目录。目录按群编号读取 `discussion_task_sources` 中已交办的任务。读到其他群的任务时，页面提示重读；当前列表用自己的游标翻页。点任务后的「来源消息」打开交办时选中的群和消息。[迁入组件](../../../../../packages/teloa/workbench/src/client/groups/GroupWorkOverview.tsx) · [任务目录](../../../../../packages/teloa/platform/src/domains/work-directory/index.ts)

| Firefox 视口 | 基准组件及合成任务                                                | 登录后的工作台                                                   |
| ------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| 1366 × 900   | [原桌面](skeleton-screens/original-group-linked-work-desktop.png) | [新桌面](skeleton-screens/current-group-linked-work-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-group-linked-work-narrow.png)  | [新窄屏](skeleton-screens/current-group-linked-work-narrow.png)  |

实测两个同名群由同一员工参加。两个视口均能从本人视图按 Enter 打开该群派出的任务，后退、刷新后回到同一概览，也能从任务详情定位原消息。员工预览不读取本人任务目录。接口实测同群的第 41 项仍可查到，其他群无法使用上一群的游标。显式关联已有工作及从项目侧添加关联仍列在 C07 的后续范围。[接口及浏览器测试](../../../../../tests/community/group-message-tasks.test.mjs) · [项目关联待决范围](../design.md#项目与协作群的显式关联)

含群消息交办、员工视图、团队群目录和任务目录的四份测试以 `node --test --test-concurrency=1` 串行运行。首次 6/7 通过，任务目录在重新加载后等待「继续任务」超时。重跑为 7/7；接回员工档案及原页签后再跑同组，7/7 通过，耗时 161.6 秒。两种视口均按员工编号进入其团队档案，再返回「参与员工」页签。工作台类型检查和社区版生产构建通过。

## 同一创建时间的群任务跨页读取

Ubuntu 在 `278574fe` 的全量回归中，群任务用例期望按 HTTP 提交顺序倒排。核对失败日志的两组编号，各有 41 个不同任务，集合相同，30 个任务的位置不同。接口按数据库创建时间倒序，同一时刻按任务编号倒序，用原群和原消息限定游标。[群消息任务查询](../../../../../packages/teloa/platform/src/domains/groups/message-tasks.ts)

验收通过正式接口交办 41 项工作，再在测试数据库固定时间。编号最小的一项比其他 40 项晚一微秒，其余任务的相同时间横跨两页。旧断言在这组数据上会失败。现在按事先安排的时刻和编号逐项比较两页，并继续检查其他消息、群和员工不能借用该游标或扩张访问范围。[分页及权限测试](../../../../../tests/community/group-message-tasks.test.mjs)

macOS 联跑时，概览刷新等待整个页面的 load 事件超过 12 秒。复验在测试浏览器直连本地平台，刷新后核对平台回执里的原群编号及唯一任务，再从该任务返回来源消息。整份群交办用例共 4 项，macOS 4/4（111.6 秒），Ubuntu 4/4（103.3 秒）。

## 从任务来源翻阅群历史

基线 `1f40a3d6` 可从任务详情定位交办消息，但「加载后续消息」直接打开最新一页。在来源后追加 83 条合成消息，基线等不到紧随来源的第一条。修复后，工作台从页尾向后翻、从页首向前翻。平台按同一读者、群和搜索条件判断能否继续翻页。

- Firefox 在 1366 × 900 和 390 × 844 两个视口从真实任务打开来源，通过键盘依次翻出 40、40、3 条消息，逐条比对编号，翻回前页仍是原来的 40 条。
- 员工首次入群前的消息只在本人视图计入分页。按正文检索时，其他消息也不会让页面多出翻页入口。两个视图均通过正式平台接口核对。

浏览器及接口回归使用以下命令。工作台另通过 TypeScript 检查和生产构建。

```sh
node --test --test-concurrency=1 tests/community/discussion-groups.test.mjs tests/community/discussion-groups-browser.test.mjs tests/community/group-message-interactions.test.mjs tests/community/group-message-tasks.test.mjs tests/community/group-published-artifacts.test.mjs tests/community/group-reply-drafts.test.mjs
```
