# T02 项目对话目录与新建对话

从项目详情可以打开某一段成员对话，也可以保留原来的方式，从成员名下回到最近一次对话。目录读取当前工作空间、本人和项目号已经绑定的对话。项目同名、成员同名时分别按原编号进入。本人有权查看的历史对话在成员退出后仍然可查。[T02 迁移范围](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02)

## 新建与恢复

原组件取自 `61192a3b` 的 `ProjectRuntimePanel.tsx`。迁入项目对话区的标题、行布局、工具栏和新建抽屉，保留先写工作说明、自动拟定主题、手工改名和准备到输入框的交互。对话框增加「成员」，用所属团队区分同名员工。记忆选择明确针对项目记忆。员工在自己获准的团队环境中工作，项目目标及获准资料仍按当前权限提供。

| Firefox 视口 | 原项目页的新建抽屉                                           | 新平台的新建抽屉                                            |
| ------------ | ------------------------------------------------------------ | ----------------------------------------------------------- |
| 1280 × 880   | [原桌面](skeleton-screens/original-project-chat-desktop.png) | [新桌面](skeleton-screens/current-project-chat-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-project-chat-narrow.png)  | [新窄屏](skeleton-screens/current-project-chat-narrow.png)  |

原组件使用合成的项目数据。新工作台使用两个团队、两个同名项目与实际 PostgreSQL。在 Firefox 填写「本次工作」、改标题、选择成员并跳过项目记忆，让服务器提交成功后丢失回执。刷新项目页重新核对，同一请求找回原对话。工作说明回到了输入框，当时平台没有保存任何已发送消息。再用同一请求号改变记忆选项，平台返回 409。

## 成员、历史与模型输入

- 同一项目的两段对话用每页一条的游标分别取回。换项目重用游标返回 400；本人未绑定到项目的员工私聊不出现。模拟员工身份查询本人目录时返回 403。
- Firefox 从「已归档」打开原对话，使用浏览器返回项目时保留「已归档」。成员被移出后，本人能重开既有对话；再次向该员工新建项目对话返回 403。
- 两段对话分别启用和跳过项目记忆。通过真实配对的团队 Node、合成模型回复检查实际输入。启用时含项目约定；跳过时仍含项目目标，输入中查不到该约定。私人的「关于你」未进入成员对话。

2026-11-24，独立构建和工作台类型检查通过。新用例、项目目录、对话归档及员工对话四个文件联跑 7/7 通过，无跳过，包含固定版 DSH 的现有员工资料工具。最初的浏览器用例曾向错误的历史地址请求消息，平台返回 404。改用正式的消息接口后核实了首次发送前消息数为零。

[浏览器、签名执行和固定请求测试](../../../../tests/community/project-conversation-directory.test.mjs) · [日常使用](../../../../docs/teams/projects.md#项目对话) · [已有对话加入项目的待确认范围](../design.md)

## 第二页读取失败时留在原项目

2026-11-30，在 Firefox 打开有两个活跃对话的项目。每页从平台取回一个真实对话。第二页返回 503 时，修复前第一页的对话链接也从目录消失。工作台现在保留已经读到的链接，在原列表显示失败，并使用该页的游标重试。收到 403 时清除已取得的对话链接。[项目对话目录用例](../../../../tests/community/project-conversation-directory.test.mjs) · [目录显示](../../../../packages/teloa/workbench/src/client/projects/ProjectConversations.tsx)

macOS 重建后串行运行项目对话目录、项目目录、成果和成员名册四个测试，4/4 通过，零跳过，耗时 123 秒。重试返回的两个链接指向原来的对话编号，并再次验证丢失回执后的草稿找回和项目记忆选择。

### 第二页重试期间刷新第一页

2026-11-30，Ubuntu 候选 `7ca3ab0e` 的整轮第 297 项重试后只见到一个对话链接。同一构建单独复跑通过。随后在 Firefox 让第二页明确返回 503，触发后台刷新并暂扣真实的第一页响应，再于原项目用 Enter 重试。修复前，macOS 与独立 Ubuntu 都只重读了第一页，等待第二个链接超时。

重试保留本人已请求的读取范围。后台刷新正在进行时，从第一页重新核对并使用该次读取返回的游标，直到取到用户请求的页面。浏览器检查两条链接指向原对话，下一次读取遇到 403 时清空已显示的链接。测试继续核对草稿回执和员工身份。[浏览器回归](../../../../tests/community/project-conversation-directory.test.mjs) · [分页读取](../../../../packages/teloa/workbench/src/client/work/directory-data.ts)

macOS 和独立 Ubuntu arm64 重建工作台，用 `node --test --test-concurrency=1` 串行运行 `project-conversation-directory`、`project-directory-browser`、`project-outputs`、`project-roster`、`work-directory`、`conversation-overview`、`material-usage` 七份社区测试。两端均通过 7/7，零跳过，分别用时约 156 秒和 133 秒。工作台类型、仓库质量和 OpenSpec 严格检查通过。
