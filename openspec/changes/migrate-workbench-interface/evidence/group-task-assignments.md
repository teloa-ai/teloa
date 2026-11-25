# C07 从群消息交办任务

本人从消息操作里的「创建任务」进入原版任务抽屉。目标取自本人选择的一条消息，可编辑。选择承办人时可按团队筛选，候选人须在岗、仍是群成员且能看到该消息。收起窗口后可从同一条消息恢复草稿。旧入口的「仅创建，不立即执行」保留在第一步。第二步沿用 W04 的交办要求，填写名称和验收标准并确认，才产生团队任务。[C07 迁移项](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c07) · [W04 任务](../../../../docs/architecture/entrypoints/workbench-migration/work.md#w04)

| 视口            | 原版                                                           | 工作台                                                      |
| --------------- | -------------------------------------------------------------- | ----------------------------------------------------------- |
| 桌面 1366 × 900 | [建任务抽屉](skeleton-screens/original-group-task-desktop.png) | [准备交办](skeleton-screens/current-group-task-desktop.png) |
| 窄屏 390 × 844  | [建任务抽屉](skeleton-screens/original-group-task-narrow.png)  | [准备交办](skeleton-screens/current-group-task-narrow.png)  |

原版截图使用基准 `61192a3b` 的 `SavedGroupTaskForm`、翻译及样式，以合成群和员工渲染。工作台截图来自真实登录后选定原消息和员工的抽屉。两张桌面图均为 520 × 900，两张窄屏图均为 390 × 844。原页面显示旧业务范围，新页面显示承办员工的实际团队。[迁入组件](../../../../packages/teloa/workbench/src/client/groups/GroupTaskForm.tsx)

2026-11-25，八项协作群和对话交办用例通过，耗时 55 秒。使用以下命令运行，本轮 PostgreSQL 业务结构为 97。

```sh
node --test --test-concurrency=1 tests/community/group-message-tasks.test.mjs tests/community/group-message-interactions.test.mjs tests/community/discussion-groups.test.mjs tests/community/dialogue-assignments.test.mjs
```

- Firefox 从原消息选人、取消、找回草稿并打开交办确认。页面丢失已提交的响应后按原请求核对，只出现一项任务。任务详情和原消息的链接双向可达。
- 两份并发的同号请求只派活一次。真实 Worker 和团队 Node 运行这一项任务，私人助手收到零次调用。员工输入中只有指定消息、本人填写的目标和验收条件。本人验收后，群中的关联任务可读到已完成状态。
- 员工视图、另一群的消息、入群前不可见的消息、已暂停员工、过期群设置及已归档团队均经过服务端检查。归档、退群后重试已提交的原交办仍返回原任务。41 项同源任务可以翻页，另一条消息无法使用该页的游标。

「引用到任务」继续用于已有工作。群消息中的外部业务对象和自动路由，另按各自迁移项验收。[回归用例](../../../../tests/community/group-message-tasks.test.mjs) · [平台接口](../../../../packages/teloa/platform/src/domains/groups/message-tasks.ts)
