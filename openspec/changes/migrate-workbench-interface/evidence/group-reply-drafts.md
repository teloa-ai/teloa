# C09 从原群消息起草和核对回复

2026-11-23。对照 `61192a3b` 的 原群回复编辑器 `61192a3b:packages/client/ui-workbench/src/client/GroupTwinDraftComposer.tsx` 和原稿件审阅面板 `61192a3b:packages/client/ui-workbench/src/client/TwinDraftWorkspace.tsx`。使用原抽屉、来源预览、正文编辑器、保存和退回布局。同一位私人助手承担代拟，保存后的版本从原消息继续打开。[C09 迁移依据](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c09) · [使用方法](../../../../docs/teams/group-discussions.md#私下起草群回复)

| 操作           | 实测结果                                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 查看原稿和改稿 | 在原版 Firefox 组件用例打开来源预览并输入正文。新版从 1366 像素的页面打开同一类抽屉。收起并刷新可找回未保存输入。本地存储满时给出提示，收起再打开仍保留本页文字，退出登录清除当前会话输入。 |
| 让助手代拟     | 两个私人环境同时在线，固定版 DSH 在选中的环境收到一次问答。回环模型实际取到选定原文、上一版正文和本次要求，工具数为零。相同请求重试沿用答复。选中环境离线时仍能人工私下改稿。               |
| 对照和退回     | 本人可把建议放入编辑区、修改、退回并留下意见。另一端先保存后，当前页面保留未保存的输入供本人对照。390 像素的 Firefox 员工预览中均看不到草稿或修改意见。                                     |
| 确认发送和找回 | 核对版本、正文和原群后发送。两次并发确认得到同一个群消息号。浏览器丢掉成功回执后，从原入口仍能打开具体消息并恢复焦点。原群增加一条消息，另一个群没有新增消息。                              |

[原版编辑抽屉](skeleton-screens/original-group-reply-composer.png) · [新版编辑抽屉](skeleton-screens/current-group-reply-composer.png) · [新版最终确认](skeleton-screens/current-group-reply-review.png)

原版截图取自仓库原组件与合成测试数据。新版使用真实 PostgreSQL、平台、配对 Node 和 Firefox。模型端点使用合成响应。[群回复联验](../../../../tests/community/group-reply-drafts.test.mjs)

运行 `pnpm test:groups` 通过 4 项。另行复测本页的固定版 DSH 和两个 Firefox 会话，通过 2 项。资源草稿、委托审批、群和员工侧聊以及平台辅助模型回归通过 8 项。工作台类型检查与五项 OpenSpec 严格校验通过。

本记录覆盖原群消息入口。跨来源的待审目录及从其他入口找回草稿，随对应页面另验。

## 保存后立即退回

固定 `dbe28d0b` 的全量回归等待退回理由显示时超时。复现时，Firefox 收到保存第 2 版的成功回执，先扣住读取该版正文的请求。旧界面已允许对第 1 版点「退回修改」，并可能短暂显示上次保存的正文。

现在回执带回的版本号决定何时能继续审稿。等待读取时保留刚保存的文字，读到该版本或更新版本后再开放退回和确认。两台 Firefox 分别实测保存、退回、另一端修改、核对最新版以及发出后丢失回执。原群最后只新增一条已确认回复。相关回归 6/6 通过。[两端审稿与版本回执](../../../../tests/community/group-reply-drafts.test.mjs)

## 手机宽度下编辑和确认发送

2026-11-25，使用 390 × 844 的 Firefox 视口打开原群消息。分别从原版编辑抽屉和新版工作台展开来源，实际输入私稿。新版的正文编辑框在视口内，转动屏幕大小后仍能用键盘编辑，关闭并刷新后找回同一份草稿。最终在窄屏勾选接收群、确认发送，再故意丢弃成功回包，另一登录会话只读到一条最终回复。原组件用例 1/1 通过，工作台与固定版 DSH 两项联验 2/2 通过，用时 50 秒。[原版窄屏编辑](skeleton-screens/original-group-reply-composer-narrow.png) · [新版窄屏编辑](skeleton-screens/current-group-reply-composer-narrow.png) · [新版窄屏确认](skeleton-screens/current-group-reply-review-narrow.png) · [操作与消息数核对](../../../../tests/community/group-reply-drafts.test.mjs)

## 按下起草回复时遇到成员权限复核

2026-11-27，在两端登录后核对本人实际收到的原群消息。在 Firefox 按下「起草回复」，保持鼠标按住并扣住页面重新获焦时发出的群历史请求。成员范围重新核对期间，原消息行会暂时收起。旧实现此时松开鼠标无法打开私稿，测试在等待原稿正文时失败。

修正后，群历史区域记住按下时的消息和按钮位置；在原处松开会打开对应私稿。实测重新读到关闭前输入的文字。员工可读历史、撤回附件、两端群消息交办和私稿审阅三份用例串行 6/6 通过，用时 115.7 秒，零跳过、零取消。[原消息和私稿](../../../../tests/community/group-reply-drafts.test.mjs) · [群权限与拖离取消](../../../../tests/community/discussion-groups-browser.test.mjs)
