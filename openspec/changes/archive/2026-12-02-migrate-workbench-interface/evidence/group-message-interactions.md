# C07 群消息的引用回复与表情回应

本人从一条消息的「回复」进入原输入框。草稿保留所选原文，本人可以取消引用后继续编辑，也可以切到另一群后返回。发送后点击引用可定位原消息。群历史打开或关闭时，平台按读者此刻的范围决定能否返回原文编号、作者和摘录。[群历史与回复接口](../../../../../packages/teloa/platform/src/domains/groups/messages.ts)

消息下的「加表情」使用原版十二项选择器。再次点亮起的表情可撤回。当前账号、消息及目标状态随请求一起核对。同一请求的迟到重发只返回当时的回执，不会覆盖另一个设备后来做的选择。员工查看范围可以核对回应，写入入口使用本人的已登录身份。[平台回应处理](../../../../../packages/teloa/platform/src/domains/groups/reactions.ts)

| 控件       | 桌面原版 / 工作台                                                                                                              | 窄屏原版 / 工作台                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 引用预览   | [原版](skeleton-screens/original-group-quote-desktop.png) / [工作台](skeleton-screens/current-group-quote-desktop.png)         | [原版](skeleton-screens/original-group-quote-narrow.png) / [工作台](skeleton-screens/current-group-quote-narrow.png)         |
| 表情回应条 | [原版](skeleton-screens/original-group-reactions-desktop.png) / [工作台](skeleton-screens/current-group-reactions-desktop.png) | [原版](skeleton-screens/original-group-reactions-narrow.png) / [工作台](skeleton-screens/current-group-reactions-narrow.png) |

原图使用 `61192a3b` 的 `SavedComposer` 引用预览、`GroupReactionBar`、项目样式和同样的中文样本，按当前控件可用宽度截图。当前图来自正式工作台上的本人群消息。桌面为 1366 × 900，窄屏为 390 × 844。引用框两端分别为 674 × 68、340 × 68 像素。回应条截图宽度都是 74 像素，原版高 24 像素，当前截图高 25 像素。

2026-11-25，七项协作群用例全部通过，耗时 2 分 24 秒。双 Firefox 会话验证已提交回应丢失回包、另一端观察和撤回、切群保留引用草稿、取消引用保留正文、定位原文及员工视图只读。平台用例另验同号并发、后续撤回后旧请求重放、冒充员工、跨群引用和退群再入。私人起草、资料附件、员工上下文及输入框格式在同一轮复验。[新增用例](../../../../../tests/community/group-message-interactions.test.mjs) · [协作群目录](../../../../../tests/community/discussion-groups-browser.test.mjs) · [私人草稿与确认发送](../../../../../tests/community/group-reply-drafts.test.mjs)
