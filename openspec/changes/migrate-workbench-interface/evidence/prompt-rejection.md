# 输入框的拒收提示

原工作台将发送前拒收交给 `conversation.input.rejection`，用警示图标和短时浮层显示原因，位置跟随输入框。独立工作台读取平台消息接口的拒收原因，用迁入的 Toast、原图标及样式呈现。请求携带已过期的设置时，重新核对后使用新编号。设备临时离线时沿用原请求号。已保存的草稿和附件仍可使用。[基准组件](../../../../packages/client/ui-workbench/src/client/PromptRejectionToast.tsx) · [平台消息提交](../../../../packages/teloa/workbench/src/client/conversation/submit-text.ts) · [现行组件](../../../../packages/teloa/workbench/src/client/conversation/PromptRejectionToast.tsx)

| Firefox 视口 | 固定源码取样                                         | 实际工作台                                          |
| ------------ | ---------------------------------------------------- | --------------------------------------------------- |
| 1366 × 900   | [基准](skeleton-screens/original-rejection-1366.png) | [桌面](skeleton-screens/current-rejection-1366.png) |
| 390 × 844    | [基准](skeleton-screens/original-rejection-390.png)  | [窄屏](skeleton-screens/current-rejection-390.png)  |

基准取样在固定版 DSH 的 Toast 中显示同一文字、图标和真实输入框的位置。桌面和窄屏分别为 436 × 46、374 × 68 像素，两边都距视口顶部 40 像素，圆角为 16 像素。[原 DSH 控件](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-primitives/src/Toast.tsx)

在发出消息后、平台读取请求前，另一个客户端修改同一对话的执行环境。两个宽度下都读到平台的 `409 context_revision_changed`，原请求号查不到回执，历史里没有这条消息。提示消失后由本人再次发送，历史各出现一条。切换对话后才送达的拒收没有在新输入框显示。

另一次让平台成功处理原请求，再中断返回浏览器的响应。工作台提示刷新原对话核对，草稿仍在。刷新时按原请求号读回成功记录，草稿清空，历史里只有一条消息。与助手小窗、附件和私人预设一起运行，7/7 通过。[浏览器与平台回执](../../../../tests/community/prompt-rejection.test.mjs)

在干净检出的整套回归中，设备离线后刷新没有查到原请求，单独复验也能重现。修复后第一次发送返回 `503 node_offline`，输入框显示离线原因。刷新按原号查到 404，设备上线后本人点击重试使用同一编号。丢失成功回执后再刷新，仍能读回原消息，新写的草稿保留。与两种宽度的过期环境、附件上传和丢回执测试合跑，6 项通过。[原号重试与不同草稿](../../../../tests/community/conversation-drafts.test.mjs)
