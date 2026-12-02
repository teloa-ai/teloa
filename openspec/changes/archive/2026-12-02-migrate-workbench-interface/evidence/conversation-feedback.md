# 会话里的手动反馈

基准工作台在 DSH 公开的反馈位置打开 Teloa 自己的表单。按下回复的赞或踩只打开表单，发送的是其中手写的内容。独立工作台沿用了该表单、固定版回复操作条的两个图标与样式。是否展示入口和产品版本从已登录部署读取。原注册 `61192a3b:packages/client/ui-workbench/src/client/TeloaFeedbackIntegration.ts` · [固定版消息操作](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-message-feedback/src/client) · [迁入的操作](../../../../../packages/teloa/workbench/src/client/conversation/MessageFeedbackActions.tsx) · [部署设置](../../../../../docs/deployment/community-install.md#开始办理工作)

| Firefox 视口 | 原表单                                                              | 同一段合成输入在真实社区工作台的表单                               |
| ------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1366 像素    | [桌面](skeleton-screens/original-conversation-feedback-desktop.png) | [桌面](skeleton-screens/current-conversation-feedback-desktop.png) |
| 390 像素     | [窄屏](skeleton-screens/original-conversation-feedback-narrow.png)  | [窄屏](skeleton-screens/current-conversation-feedback-narrow.png)  |

桌面裁图均为 480 × 572，窄屏均为 358 × 582。原样本直接渲染基准组件，新样本从正式对话回复进入。两者使用相同中文、浅色与输入。图片中可核对表单布局、披露文字和按钮。

在两种视口中，从已由 Node 完成的回复打开表单、编辑并关闭，再切另一段对话。两份草稿各自保留。一次提交失败后，由本人点击重试，两次使用相同的请求编号与内容。第二次回执到达时正在查看另一段对话，回到原对话才能看到收讫编号。关闭已收讫表单后可起一份新稿。会话正文和消息数量保持原值。

浏览器在本机截获测试请求，核对了目标地址与实际载荷。只有类别、手写说明、可选邮箱、部署版本和请求编号；请求未携带 Cookie 或来源页。另一套关闭手动反馈的临时部署可查看历史、下载本地诊断和打开关于页，相关表单入口均已收起。[正式平台与 Firefox 用例](../../../../../tests/community/conversation-feedback.test.mjs)

2026-11-25，验收时从输入框提交单独的 `/feedback`，开启时打开这段对话原有的反馈草稿，关闭时保留输入并提示；两者都没有新增聊天消息。pnpm 启动环境与 Compose 展开配置均能把关闭选择交给平台。

反馈、消息操作、显示设置、诊断和工作台词条五个文件串行联验通过 9/9，用时 2 分 28 秒。先前一轮并行联验中，设置页初次导航等待网页的 `load` 事件超时，该轮为 8/9。社区构建、协议及两端类型检查和 C02 源码清册均通过。
