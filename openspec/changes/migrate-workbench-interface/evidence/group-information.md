# C07 协作群说明与公告

从原 `SavedGroupForm` 取群名称、群说明和群公告三个字段，与当前工作台使用相同中文和数据取样。建群时可填写说明，公告在群建好后维护。原目录匹配群名、公告或群编号，详情在讨论区上方展示可展开的公告。[原表单](../../../../packages/client/ui-workbench/src/client/SavedCollaborationPage.tsx) · [原目录匹配](../../../../packages/client/ui-workbench/src/client/saved-collaboration-state.ts) · [工作台入口](../../../../packages/teloa/workbench/src/client/groups/DiscussionGroups.tsx)

| Firefox 视口 | 原表单字段                                                          | 新表单字段                                                           |
| ------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1366 × 900   | [桌面原图](skeleton-screens/original-group-information-desktop.png) | [桌面迁入图](skeleton-screens/current-group-information-desktop.png) |
| 390 × 844    | [窄屏原图](skeleton-screens/original-group-information-narrow.png)  | [窄屏迁入图](skeleton-screens/current-group-information-narrow.png)  |

2026-11-25，四个测试文件在真实 Firefox、平台及 PostgreSQL 联验 6/6 通过，耗时 138.1 秒。两台独立登录的浏览器会话分别建群、编辑、搜索和查看员工范围。群被搜到时保留原编号。本人清空公告后，另一台设备移除全文。成员退出、访客读取、以员工视角变更和过时群版本均被拒，重试沿用原回执。修改群设置未产生群消息或任务。[功能用例](../../../../tests/community/group-information.test.mjs) · [成员和消息权限](../../../../tests/community/discussion-groups.test.mjs)

在独立检出 `1d2dde25` 的结构 115 上实际建群和改名，随后运行新版平台迁移到结构 116，重复迁移一次。原群名称、成员、历史开关及版本保留，新增字段为空。用新版处理原来的两份请求，均取回原回执。工作台类型检查及社区版构建通过。[追加迁移](../../../../packages/teloa/platform/src/domains/storage/migrations.ts) · [群说明与公告](../../../../docs/architecture/modules/c4-conversations-and-groups.md#群说明与公告)
