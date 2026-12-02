# C04 恢复对话的团队、执行环境与目录选择

加入创造模式后，Firefox 回归发现首条消息前后同一输入框有时会出现多份环境选择器，标题上也会多出计划按钮。两个相邻组件使用了相同的 React key。分开组件身份后，从首页建立或恢复对话、从另一个标签页变更原目标、恢复附件回执和打开计划的四项浏览器用例全部通过。私人主聊还逐次核对同一段对话只有一处环境选择器。[私人主聊](../../../../../tests/community/private-conversation-mode.test.mjs) · [附件回执](../../../../../tests/community/conversation-attachments-browser.test.mjs)

原输入栏的业务设置有未完成请求时，会保留草稿并给出核对入口。原图用本仓库基准 `61192a3b` 的 `HomeComposerContext`、样式和翻译渲染，数据为同一私人对话的合成待核对请求。新版从登录的 Firefox 和两台已配对的测试 Node 取图。在原输入栏位置显示选中的目标，分别提供核对和重新提交。[对话输入栏](../../../../../packages/teloa/workbench/src/client/conversation/HomeComposerContext.tsx) · [回执读取](../../../../../packages/teloa/platform/src/domains/environments/index.ts)

| 视口       | 原提示                                                         | 新提示                                                        |
| ---------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| 1360 × 900 | [原桌面](skeleton-screens/original-place-recovery-desktop.png) | [现桌面](skeleton-screens/current-place-recovery-desktop.png) |
| 390 × 844  | [原窄屏](skeleton-screens/original-place-recovery-narrow.png)  | [现窄屏](skeleton-screens/current-place-recovery-narrow.png)  |

- **选择已生效，网页丢失回执。** 本人从电脑切换到容器，另一客户端随后改回电脑。刷新原对话可以核对第一次选择的编号和摘要。核对只读回执，当前环境仍是电脑。原草稿还在，当次没有模型执行。切到设置页再打开助手小窗，也能看到需要先核对的提示。
- **选择未送达。** 本人点击核对后看到尚无回执及原目标。明确点「重新提交原选择」才出现第二个写请求，两次编号、起始修订和内容相同，平台修订只增加一次。
- **访问范围。** 未登录读取回执返回 401，无权访问的对话返回 404，错误的请求编号返回 400。

在 `acbc9c13` 的工作台制品上重做丢回包操作，原页面缺少核对入口。两份对照图展示输入栏的提示区域；真实设备配对、目标目录、旧批准归属与员工固定目标分别按相应场景验收。[Firefox、HTTP 与执行次数](../../../../../tests/community/conversation-environments-browser.test.mjs) · [环境与批准](../../../../../tests/community/conversation-environments.test.mjs)

2026-11-25，两个环境验收文件、助手小窗和消息资料四个文件共 12 项通过。最终构建再联跑对话选址与群消息浏览器文件，3 项通过，涵盖原回执与另一个客户端的后续修改、两个标签页选目录，以及双标签页群历史复核。工作台类型检查、C04 构建来源和 OpenSpec 严格校验均通过。

在 390 × 844 的 Firefox 视口，使用本机的多层项目目录再次核对，发现路径按钮覆盖了团队和环境下拉框。修正后，完整路径仍可从目录选择器读取，较窄的工具栏会换行。浏览器逐一命中团队、环境、目录和宿主权限说明四个入口，点开目录确认仍是原先选定的目录。两个环境测试文件共 6 项通过，耗时 1 分 30 秒。[窄屏操作与双标签页回读](../../../../../tests/community/conversation-environments-browser.test.mjs)

## 对话输入框的读取和重试

基准 `61192a3b` 的 `Capabilities.tsx` 在 `BindingStatus` 中只观察当前对话。工作绑定读取中显示进度，失败时在输入框上沿提供「重试绑定」，就绪后收起。新版通过 `GET /conversations/{id}/context` 读取已登录本人可见的团队、执行环境和目录。读取历史消息使用单独的接口。[输入栏](../../../../../packages/teloa/workbench/src/client/conversation/BindingStatus.tsx) · [响应结构](../../../../../packages/teloa/protocol/src/workbench/conversation-place.ts)

| Firefox 视口 | 原控件失败时                                            | 新平台读取失败时                                       |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------ |
| 1360 × 900   | [原桌面](skeleton-screens/original-binding-desktop.png) | [新桌面](skeleton-screens/current-binding-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-binding-narrow.png)  | [新窄屏](skeleton-screens/current-binding-narrow.png)  |

原图来自基准组件的合成失败状态。新图取自已登录的工作台，提示明确写出暂时无法读取的内容。Firefox 中先发送一条合成消息，再留下未发送的草稿。延迟环境读取时，历史和草稿仍可见。503 和格式错误的 200 响应都显示重试，404 显示会话不可用。切去另一段对话后，迟到的结果不会替换当前输入栏。回到原对话，通过键盘或按钮重试后可以继续编辑。重试期间对原对话的写请求为零，Node 只执行了最初那条消息。[浏览器用例](../../../../../tests/community/conversation-binding-browser.test.mjs)

### 两种宽度都能操作重试按钮

独立检出 `7964e4ea` 的第 41 项和随后的单独复验，在切换窗口宽度后对已移出 DOM 的旧按钮调用了滚动操作。此时尚未点击重试。验收改在同一帧找到当前警示条中的唯一按钮，滚动到可见处并实际核对中心点命中。桌面和手机宽度都保留了后续的键盘重试、点击、草稿、历史及零写入断言。Firefox 连续三次通过原流程。[对话绑定验收](../../../../../tests/community/conversation-binding-browser.test.mjs)

2026-11-27，`80528c72` 的全量回归在回到原对话后找到重试按钮，但点击时按钮已移出页面。验收先前在点击前就恢复了正常响应。现在保持原请求返回 404，直到 Firefox 捕获本人点击，再让该对话读取真实平台。回包的环境、团队、目录和修订号均与平台记录相同，未发送的草稿、原消息及零写入断言均通过。[全量结果与单独复验](../../2026-12-02-integrate-community-backend/verification/community-suite-and-workbench-receipts.md#独立检出-80528c72)

同日，`d80bf237` 的全量回归在第一次按键前遇到同样的竞态。现在三个阶段分别等待 Firefox 捕获实际的键盘或鼠标操作再切换响应。用例在第一次按键前主动断开另一台配对 Node，核实后台刷新仍返回 503，直到按 Enter 才进入下一阶段。包括草稿、历史和零写入断言的完整用例单独连续通过两次，分别为 27.1 秒和 16.6 秒。[浏览器验收](../../../../../tests/community/conversation-binding-browser.test.mjs)

## 保留后台核对期间的重试按钮

2026-11-27，独立检出 `1b2b0643` 在工作环境读取失败后，观察到输入栏从错误提示切回加载状态。随后让未被选中的 Node 离线，并扣住后台重读的响应，在本地同样复现。「重试绑定」在这段时间消失，键盘焦点随之丢失。

修正后，后台读取期间原错误和已聚焦的按钮继续可用。本人按 Enter 重试时才进入等待状态。返回了残缺数据、改选对话后收到旧响应、以及原对话后续正常恢复的情况均已核对。历史消息和草稿保留，整个重试过程没有发起写入或新的模型执行。[实际浏览器和两台 Node](../../../../../tests/community/conversation-binding-browser.test.mjs)

工作台类型检查及生产构建通过。绑定条、两窗口选择与执行环境三份测试串行 7/7 通过，用时 112.1 秒，零跳过、零取消。

## 原商业宿主的订阅提示

基准 `61192a3b:packages/client/ui-workbench/src/client/session-capability-presentation.ts` 在社区版（原宿主值 `Free`）直接给出就绪状态，所需商业能力为空，查询次数为零。相邻的 `SessionCapabilityNotice.tsx` 在这个状态返回空视图。用同一基准的 `tests/session-capability-presentation.test.ts` 重跑四项测试，覆盖社区身份、到期与恢复、读失败及切换身份。新工作台的环境离线、工具权限和凭据提示各自依据平台的实际状态。商业许可沿用 A8 的范围。[版本与能力](../../../../../docs/architecture/foundation/a8-edition-and-capabilities.md#三种判断各司其职)
