# C01 对话目录、消息定位和任务来源

2026-11-23。对照当前工作区的 `WorkDirectory`，迁入搜索框、清除按钮、新建入口、对话和群入口，以及带头像、标题、日期、正文命中摘录的对话行。原图是空目录，新图截取同尺寸视口中带有搜索结果的目录。工作台查询本人在当前工作空间里的可见对话。[产品 2.5](../../../../../docs/product/concepts/teams-and-work.md#25-对话) · [原目录](skeleton-screens/original-conversations.png) · [新目录的正文定位](skeleton-screens/current-conversation-directory.png)

| 场景             | 可核对的结果                                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 检索历史         | 两个 Node 停止后，以混合大小写及包含 `_`、`%` 的文字检索，逐页返回两段对话。每条摘录都能通过平台消息号核对原文。查询条件改变后，旧游标失效。       |
| 对话与任务       | 私人侧聊保留在原对话入口；员工办理任务时生成的内部对话保留在任务。本人从对话发起的工作仍可跳回该对话。团队任务的计划、业务记录与固定版本继续可查。 |
| 键盘、刷新与窄屏 | 快捷键打开目录并聚焦搜索框。点击正文命中项定位实际消息，同一项可以再次定位，刷新后沿用同一链接。窄屏选中结果后，收起目录并显示正文。               |
| 请求中断         | 目录查询失败可保留搜索词重试。新建请求在服务器提交后丢失回复，刷新页面再试仍打开原对话；相同请求并发创建也只发出一次目录更新。                     |

检索只使用平台已同步的内容。参见[员工单聊及项目成员入口](../../2026-12-02-integrate-community-backend/verification/employee-dialogues.md)、[对话与群的目录分组](dialogue-folders.md)和[普通对话归档恢复](conversation-management.md)。其余业务对象入口见 [C01 逐页清单](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c01)。

运行 `pnpm test:conversation-directory` 和 `pnpm test:work-directory`，本轮两组命令各通过 2 项，覆盖目录、平台消息及任务来源。六标签页、外部员工回执和相邻操作的 7 项回归通过。用例通过真实平台 HTTP、临时 PostgreSQL 和 Firefox 执行。[目录用例](../../../../../tests/community/conversation-directory.test.mjs) · [任务用例](../../../../../tests/community/work-directory.test.mjs)

## 正文命中和目录切换

2026-11-25，在 1366 × 900 和 390 × 844 的 Firefox 中搜索「目录验收」，命中「六月工作安排」的一条回复。原图用基准 `61192a3b` 的 `WorkDirectory`、原样式和目录读取组件加载合成对话。新图取自已登录工作台，两个 Node 都已断线。同一行的两张图截取相同尺寸的目录，时间和头像取自各自的会话。原目录组件 `61192a3b:packages/client/ui-workbench/src/client/WorkDirectory.tsx` · 原读取夹具 `61192a3b:packages/client/ui-workbench/tests/work-directory-loading.browser.test.ts`

| 视口 | 原目录                                                                 | 新工作台                                                              |
| ---- | ---------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 桌面 | [原版正文命中](skeleton-screens/original-directory-search-desktop.png) | [离线搜索结果](skeleton-screens/current-directory-search-desktop.png) |
| 窄屏 | [原版正文命中](skeleton-screens/original-directory-search-narrow.png)  | [离线搜索结果](skeleton-screens/current-directory-search-narrow.png)  |

在修复前的工作台按右方向键，「员工」仍未选中。修复后，用键盘从「对话」进入「员工」，再按 End 进入「群」，按 Home 回到原对话。反方向也能从首项绕回群，再进入员工目录。逐步核对按钮文字、选中状态、键盘焦点和原对话编号。搜索和添加入口的排列也与原组件相同。[完整操作](../../../../../tests/community/conversation-directory.test.mjs)

顺序运行目录、分组、跨团队群、员工对话和快捷键五份测试，13/13 通过，耗时 3 分 39 秒，跳过和取消均为 0。

## 筛选、刷新与返回原对话

2026-11-25，在窄屏 Firefox 从群目录按 Home 回到一段已知对话，扣住主助手会话的响应，再连续按两次左方向键。原构建回到了空目录。修正后，相同操作停在原对话的员工目录，焦点落在「员工」。随后选择「已归档」，点击「刷新工作会话」，两次读取均明确请求员工的归档列表。点「关闭会话目录」后可用键盘重新打开，原筛选和对话编号仍在。[实际操作与请求](../../../../../tests/community/conversation-directory.test.mjs)

另用两次登录重验对话改名、归档回执丢失、撤销和恢复。对话目录、归档管理、分组、群聊及快捷键五个文件顺序执行，12/12 通过，耗时 1 分 58 秒，跳过和取消均为 0。工作台类型检查和正式构建通过。[归档恢复](../../../../../tests/community/conversation-management.test.mjs) · [使用说明](../../../../../docs/teams/conversation-environments.md#整理对话和群)

## 恢复事件订阅时保留目录书签

2026-11-27，Firefox 打开带搜索词的目录书签，找到平台保存的一条回复，再通过平台释放当前事件订阅。原构建在重新核对登录和主助手对话后，把书签替换成了主助手的对话地址。修复后，即使主助手的响应迟到，浏览器仍保留原搜索地址。刷新可以重取相同结果，用键盘打开后定位到同一条消息。此时两个 Node 均已离线，整个场景只有最初生成回复时运行过一次 Agent。[订阅恢复用例](../../../../../tests/community/conversation-directory.test.mjs)

顺序运行对话目录和跨团队群的 Firefox 与接口用例，4/4 通过，耗时 1 分 31 秒。工作台类型检查和构建通过。[群聊和撤权用例](../../../../../tests/community/discussion-groups-browser.test.mjs)

## 从书签直接打开员工对话

2026-11-28。Firefox 从已登录账号打开员工对话的原链接，让平台暂缓交付私人助手主对话。修复前，页面一直等私人助手，读取员工历史超时。现在工作台先按链接读取当前账号有权查看的对话，同时查找私人助手。主对话回包后再次核对当时的地址，保留用户这期间选中的对话。

构建工作台后串行运行对话目录与队友面板用例，4/4 通过，耗时 222 秒。员工对话能先取得自己的身份和执行环境；历史消息尚未送达时输入框保持不可用。书签搜索、断线续订、多语言队友面板以及返回主聊的键盘焦点均通过原有断言。[对话目录](../../../../../tests/community/conversation-directory.test.mjs) · [员工对话与原队友面板](../../../../../tests/community/execution-team-browser.test.mjs)

## 等待重试结果时保留键盘焦点

Firefox 在原搜索暂时失败后用键盘重试，测试暂扣同一查询的响应。修复前，「重试」按钮在响应送达前就消失了。修复后，按钮及焦点保留到查询成功，随后能打开原来命中的那条消息。对话目录与凭据连接的 Ubuntu 浏览器及接口回归共 5/5 通过。[对话目录用例](../../../../../tests/community/conversation-directory.test.mjs)

## 切换对话时结束旧读取

2026-11-29，在 Firefox 打开第一段对话，暂扣平台已经算好的两份 HTTP 200 响应，一份是消息历史，另一份是该对话的工作记录。接着在同一标签页打开第二段对话。旧工作台超过 6 秒仍占用两个读取请求。对话切换后原本会忽略迟到的结果，但连接要等旧响应结束才释放。

工作台现在在切换对话、清除选择和离开组件时取消属于该选择的历史、工作记录与工具授权读取。发送消息、审批等写请求沿用原回执流程。Firefox 复验时，服务端在放行原响应前就观察到两个请求均被浏览器关闭。第二段对话显示自己的已确认回复，返回第一段后读回原回复。两段共执行两次，切换往返没有再次调用 Agent。macOS 与 Ubuntu arm64 各通过一次。[对话目录与延迟响应](../../../../../tests/community/conversation-directory.test.mjs)
