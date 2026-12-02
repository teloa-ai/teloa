# 从私人助手的原回复找回团队包草稿

本人从回复中的团队定义选择「从这段回复制作资源」并保存后，原回复下会出现草稿卡。卡片打开当时保存的选段与版次。「打开当前草稿」进入同一草稿的编辑页，可以看到后来修改、采用或放弃的结果。

基准 `61192a3b` 的 `ConversationObjectCard.tsx` 为草稿显示名称、说明和状态。以同一名称和栏宽取样，原版卡片显示「原稿／待应用」，新版显示「已保存的版本／v1」。两者共用原卡片的图标、布局、文字层级和响应式样式。[卡片组件](../../../../../packages/teloa/workbench/src/client/conversation/ConversationObjectCard.tsx) · [草稿卡和版本核对](../../../../../packages/teloa/workbench/src/client/resource-drafts/ReplyDraftCards.tsx)

| Firefox 视口 | 原卡片                                                           | 工作台卡片                                                      | 两份截图的尺寸 |
| ------------ | ---------------------------------------------------------------- | --------------------------------------------------------------- | -------------- |
| 1360 × 900   | [原桌面](skeleton-screens/original-reply-draft-card-desktop.png) | [新桌面](skeleton-screens/current-reply-draft-card-desktop.png) | 560 × 80       |
| 390 × 844    | [原窄屏](skeleton-screens/original-reply-draft-card-narrow.png)  | [新窄屏](skeleton-screens/current-reply-draft-card-narrow.png)  | 388 × 109      |

## 平台记录与浏览器验收

2026-11-27，在 `171413ca` 的构建上读取原消息的草稿卡返回 404。新增查询后，真实 PostgreSQL 中的 65 份同名草稿按 64 和 1 分两页返回。一个草稿从同一回复保存两次只出现一次，显示该回复最后保存的版本。后续手改标题和采用团队包均保留原版。未登录、员工视角、另一部署、无效游标分别返回 401、403、404、400。列表只返回版次和来源信息，打开卡片时才读取正文。[平台查询](../../../../../packages/teloa/platform/src/domains/resource-drafts/message-cards.ts) · [接口与分页](../../../../../tests/community/resource-drafts.test.mjs)

在 Firefox 从包含两份定义的同一条回复选中「设备团队」，保存后又放弃当前草稿。关掉 Node，另开浏览器会话登录，卡片依然指向第 1 版。第一次读取误收其他草稿编号，第二次收到不同正文，两次均能重试，页面没有展示正文或跳转入口。第三次收到正确版本，只显示所选定义。在窄屏用键盘进入当前草稿，确认同一编号已经到第 2 版并已放弃。查看前后团队数相同。[浏览器验收](../../../../../tests/community/resource-drafts-browser.test.mjs)

串行运行 `resource-drafts`、`resource-drafts-browser`、`conversation-task-cards` 三份用例，6/6 通过，用时 167.5 秒。随后又在同一对话收到第二条内容相同的回复，保存前该回复有零张卡。用这条回复保存第 3 版后，它只显示第 3 版，第一条回复仍显示第 2 版。该接口用例单独复跑通过，用时 17.9 秒。此处验的是本人明确保存后原消息下的草稿卡。原 Agent 工具行的各项回执继续按[对象清单](conversation-object-receipts.md)核对。

最后一次工作台发行构建和类型检查通过，在该构建上单独复跑 Firefox 全流程，1/1 通过，用时 51.3 秒。

## 回复中的 JSON 使用转义字符

2026-11-29，让私人助手在同一条回复中给出两份有效的团队定义，两份都将格式名写作 `teloa.team\/v1`。在 `d411796a` 的工作台上，Firefox 等待「定义内容」超时，无法选取任何一份。分别检查两种写法，JSON 解析得到相同的格式名，原提取函数对转义写法返回零项。

工作台现在根据解析后的格式名识别团队定义，保存时仍从原回复截取本人选中的文字并计算摘要。用直接写出的斜杠、转义斜杠和 Unicode 转义分别核对整段 JSON 与 Markdown 代码块，六份选段的位置、原文和 SHA-256 均吻合。[提取逻辑](../../../../../packages/teloa/workbench/src/client/resource-drafts/excerpt.ts) · [浏览器验收](../../../../../tests/community/resource-drafts-browser.test.mjs)

macOS 上浏览器与平台草稿用例 3/3 通过，收紧普通文本的预筛选并重新构建后，浏览器用例再次通过。Firefox 从两份定义中选择「设备团队」，在原回复保存草稿并放弃当前编辑版；关闭 Node、重新登录后，仍能读回逐字相同的第 1 版。独立 Ubuntu arm64 使用九个新包离线安装、构建，同组用例 3/3 通过。最初尝试安装整个旧工作区时，离线仓库缺少一个旧依赖，最终复验使用社区 CI 的九包范围。

## 从当前草稿回到首次选用的回复

2026-11-29，在原发行构建运行 Firefox，从一条私人回复保存团队定义，放弃当前草稿后点「回到创建来源」。地址只包含对话号，等待定位原消息超时。单独读取草稿详情，也没有用于定位的原消息号。现从第一版保存的来源同时读取对话号和消息号，工作台复用现有的消息定位与键盘聚焦。已有草稿可直接读取第一版，无需迁移数据。

在独立 Ubuntu arm64 测试环境构建协议、平台与工作台，通过工作台类型检查。运行 `node --test --test-concurrency=1 tests/community/resource-drafts.test.mjs tests/community/resource-drafts-browser.test.mjs tests/community/conversation-plans.test.mjs`，4/4 通过。接口用例从另一条回复保存第 3 版，核对当前版与创建版各自的消息号。再用两条正文相同的助手回复单独复跑 Firefox，放弃草稿后仍聚焦第一条，1/1 通过。[接口与版次](../../../../../tests/community/resource-drafts.test.mjs) · [Firefox 返回来源](../../../../../tests/community/resource-drafts-browser.test.mjs)
