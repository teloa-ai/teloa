# 对话输入框中的命令菜单

基准工作台用 DSH 的加号、候选行和图标展示输入命令，用 Teloa 的浮层定位处理窄屏和重复点击。新版把可用命令交给本次对话已有的文件选择器和手动反馈表单。本人关闭部署的手动反馈后，菜单只剩文件。原始文本、已有附件和用户的输入法仍属于这份对话草稿。原定位 `61192a3b:packages/client/ui-workbench/src/client/native-composer-menu-viewport.ts` · [固定 DSH 的命令候选](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-input-trigger/src/client/MenuView.tsx) · [独立工作台](../../../../../packages/teloa/workbench/src/client/conversation/commands/use-composer-commands.tsx)

| Firefox 视口 | 基准组件                                                        | 真实工作台                                                     |
| ------------ | --------------------------------------------------------------- | -------------------------------------------------------------- |
| 1366 × 880   | [桌面](skeleton-screens/original-composer-commands-desktop.png) | [桌面](skeleton-screens/current-composer-commands-desktop.png) |
| 390 × 880    | [窄屏](skeleton-screens/original-composer-commands-narrow.png)  | [窄屏](skeleton-screens/current-composer-commands-narrow.png)  |

基准取样使用 `61192a3b` 的会话外壳样式及定位组件，并在固定版 DSH 的真实候选组件中提供同样两个选项。两个视口分别使用实际输入栏测得的位置和大小。两边的候选文案、浮层边界和截图尺寸一致。桌面裁图是 712 × 103 像素，窄屏是 356 × 103 像素。独立工作台依据当前配色给顶层菜单加底色，使底下的草稿和欢迎图形不会透过候选文字。

2026-11-26，Firefox 在两个视口分别打开菜单、再次点加号收起、用方向键选反馈、用 Enter 打开原表单，并用 Tab 从斜杠候选打开真实文件选择器。点击反馈只打开表单，草稿原文保留。主动输入的命令前缀在选择后清除，Escape 保留前缀。输入法确认键不会误选候选或多插一行。两次检查都没有增加对话消息。[操作与验收](../../../../../tests/community/conversation-feedback.test.mjs) · [手动反馈的投递边界](conversation-feedback.md)

本批落实输入菜单和上述两种操作。更多条件命令分别随其平台能力验收。[C02](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c02)

输入框与反馈、附件、灰字建议和快捷键共 10 项回归通过，用时 3 分 10 秒。复核顶层菜单底色后，再跑会话反馈三项通过，用时 47 秒。工作台类型检查和生产构建通过。

## 输入提示与发送按钮的语言

2026-11-29，用已登录的 Firefox 在 390 像素宽的首页打开输入框。旧构建在繁体中文下找不到基准工作台的「傳送訊息」按钮。首页提示、已有消息时的提示、发送、已请求中断和有多个交办对象时的选择器现使用工作台的语言设置。原版繁体中文首页提示和发送文案取自 `61192a3b:packages/client/ui-workbench/src/client/i18n/dsh-settings.ts`。

macOS 执行 `node --test tests/community/work-home.test.mjs`，2/2 通过。十种浏览器语言分别核对发送按钮的可访问名称、可见提示和输入框名称，繁体中文另与基准提示逐字核对。另一个用例从首页进入会话并实际发送。独立 Ubuntu 重新构建工作台后，运行同一十种语言用例，1/1 通过。工作台类型检查、生产构建和 C02 可达源码检查均通过。[浏览器用例](../../../../../tests/community/work-home.test.mjs)
