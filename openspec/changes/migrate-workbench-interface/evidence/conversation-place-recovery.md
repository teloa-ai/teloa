# C04 恢复对话的团队、执行环境与目录选择

加入创造模式后，Firefox 回归发现首条消息前后同一输入框有时会出现多份环境选择器，标题上也会多出计划按钮。两个相邻组件使用了相同的 React key。分开组件身份后，从首页建立或恢复对话、从另一个标签页变更原目标、恢复附件回执和打开计划的四项浏览器用例全部通过。私人主聊还逐次核对同一段对话只有一处环境选择器。[私人主聊](../../../../tests/community/private-conversation-mode.test.mjs) · [附件回执](../../../../tests/community/conversation-attachments-browser.test.mjs)

原输入栏的业务设置有未完成请求时，会保留草稿并给出核对入口。原图用本仓库基准 `61192a3b` 的 `HomeComposerContext`、样式和翻译渲染，数据为同一私人对话的合成待核对请求。新版从登录的 Firefox 和两台已配对的测试 Node 取图。在原输入栏位置显示选中的目标，分别提供核对和重新提交。[对话输入栏](../../../../packages/teloa/workbench/src/client/conversation/HomeComposerContext.tsx) · [回执读取](../../../../packages/teloa/platform/src/domains/environments/index.ts)

| 视口       | 原提示                                                         | 新提示                                                        |
| ---------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1360 × 900 | [原桌面](skeleton-screens/original-place-recovery-desktop.png) | [现桌面](skeleton-screens/current-place-recovery-desktop.png) |
| 390 × 844  | [原窄屏](skeleton-screens/original-place-recovery-narrow.png)  | [现窄屏](skeleton-screens/current-place-recovery-narrow.png)  |

- **选择已生效，网页丢失回执。** 本人从电脑切换到容器，另一客户端随后改回电脑。刷新原对话可以核对第一次选择的编号和摘要。核对只读回执，当前环境仍是电脑。原草稿还在，当次没有模型执行。切到设置页再打开助手小窗，也能看到需要先核对的提示。
- **选择未送达。** 本人点击核对后看到尚无回执及原目标。明确点「重新提交原选择」才出现第二个写请求，两次编号、起始修订和内容相同，平台修订只增加一次。
- **访问范围。** 未登录读取回执返回 401，无权访问的对话返回 404，错误的请求编号返回 400。

在 `acbc9c13` 的工作台制品上重做丢回包操作，原页面缺少核对入口。两份对照图展示输入栏的提示区域；真实设备配对、目标目录、旧批准归属与员工固定目标分别按相应场景验收。[Firefox、HTTP 与执行次数](../../../../tests/community/conversation-environments-browser.test.mjs) · [环境与批准](../../../../tests/community/conversation-environments.test.mjs)

2026-11-25，两个环境验收文件、助手小窗和消息资料四个文件共 12 项通过。最终构建再联跑对话选址与群消息浏览器文件，3 项通过，涵盖原回执与另一个客户端的后续修改、两个标签页选目录，以及双标签页群历史复核。工作台类型检查、C04 构建来源和 OpenSpec 严格校验均通过。

在 390 × 844 的 Firefox 视口，使用本机的多层项目目录再次核对，发现路径按钮覆盖了团队和环境下拉框。修正后，完整路径仍可从目录选择器读取，较窄的工具栏会换行。浏览器逐一命中团队、环境、目录和宿主权限说明四个入口，点开目录确认仍是原先选定的目录。两个环境测试文件共 6 项通过，耗时 1 分 30 秒。[窄屏操作与双标签页回读](../../../../tests/community/conversation-environments-browser.test.mjs)
