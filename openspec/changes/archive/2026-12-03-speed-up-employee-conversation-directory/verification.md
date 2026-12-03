# 员工会话目录验证

## 浏览器计时

2026-12-03，在同一台 Mac 上使用 Firefox、真实平台接口、PostgreSQL 16 和测试员工。前端基线为 `79b0eec4`，修复版从同一提交构建。每次从私人对话的目录点击「员工」，记录浏览器从点击事件到渲染帧中出现目标员工行的时间，接着点「对话」返回。每种情况测五次，首次在主列表可见后立即切换。慢网样本通过浏览器将员工目录的真实 HTTP 响应额外延迟 200 ms。

| 本地场景                          | 基线五次耗时（ms）      | 修复后五次耗时（ms） | 中位数变化 |
| --------------------------------- | ----------------------- | -------------------- | ---------- |
| 1 段员工会话                      | 31、39、23、12、75      | 3、4、3、5、3        | 31 → 3 ms  |
| 1,501 段员工会话，第一页 50 条    | 52、59、68、65、53      | 43、25、27、21、28   | 59 → 27 ms |
| 1 段员工会话，响应额外延迟 200 ms | 227、220、223、221、223 | 148、3、2、3、3      | 223 → 3 ms |

基线每次切换都重新请求员工第一页。修复版的十二次再次切换均直接显示已读取的列表。模拟慢网下首次点击时仍在预读，从点击到显示等了 148 ms。首屏耗时受数据量、预读进度和网络影响。本轮未测线上环境。

## 行为核对

- 浏览器暂缓未分组员工列表的真实响应。这时展开的员工分组可以先出现，来回切换继续使用在途请求，当前对话地址保持原值。
- 目录刷新收到 403 后收起旧行，重试后重新读取。另一设备归档某段员工会话后，在当前目录和已归档筛选分别核对其去向。
- 搜索、文件夹分页、手机端键盘导航、归档与恢复、项目关联的员工会话使用现有端到端用例复验。

## 实际检查

- `pnpm install --offline --frozen-lockfile`、`pnpm build:community-native` 与 `pnpm --filter @teloa/workbench typecheck` 均通过。
- `node --test --test-concurrency=1 tests/community/{conversation-directory,dialogue-folders,conversation-management,project-conversation-directory}.test.mjs` 通过 16 项，失败和跳过均为零。
- `pnpm check:quality`、`git diff --check` 和 `openspec validate speed-up-employee-conversation-directory --strict` 通过。归档后，`openspec validate --all --strict` 通过 13 项。
