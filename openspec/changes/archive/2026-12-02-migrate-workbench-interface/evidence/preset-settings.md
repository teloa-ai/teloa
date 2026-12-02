# Agent 预设卡片与对话入口

2026-11-25，从 `61192a3b` 对应的工作台打开「设置 → Agent 预设」，核对内置和自定义两组卡片的顺序、默认标记、使用说明与配置阅读器。独立工作台迁入固定版 DSH 的卡片、说明、插件菜单的起草入口、新会话选择器和已开始会话的只读标记。组件通过 Teloa 提供的数据和操作读取状态。[源码和许可证](../../../../../packages/teloa/workbench/src/client/models/presets/NOTICE.md)

| 页面操作       | Firefox 实测                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 查看两组卡片   | 用原工作台四项相同的内置预设对照。桌面的原图为 720 × 342、迁入图为 720 × 343。390 像素窗口内，两张图均为 350 × 639。顺序、说明、默认标记和配置入口一致。[桌面原版](skeleton-screens/original-preset-builtin-desktop.png) · [桌面迁入](skeleton-screens/current-preset-builtin-desktop.png) · [窄屏原版](skeleton-screens/original-preset-builtin-narrow.png) · [窄屏迁入](skeleton-screens/current-preset-builtin-narrow.png) |
| 阅读说明和配置 | 方向键切换「模式说明／如何使用」，Escape 关闭。配置以只读正文显示，关闭后焦点回到原卡片。内置与同名自定义项分别辨认。                                                                                                                                                                                                                                                                                                         |
| 选新会话的模式 | 在组件联验中更改新会话选项，已开始的会话标记保持原值。私人侧聊不会请求预设列表或显示选择器。失效预设保留原因，原选择继续显示。                                                                                                                                                                                                                                                                                                |
| 新建插件或预设 | 已就绪的内置创造模式加上页面提供的起草操作时可进入新草稿。自定义同名项、损坏项、运行环境不可用或缺少起草权限时，入口不能启用。该操作没有向模型发消息。                                                                                                                                                                                                                                                                        |

以上组件交互使用注入的预设清单，两个屏宽均通过同一项[Firefox 回归](../../../../../tests/community/preset-section.test.mjs)。私人主聊的选择器和标题标记随后已接入正式构建，实测覆盖通过真实 Node 发消息、离线阅读和重连续聊。[工作台到 Node 的实测](../../2026-12-02-integrate-community-backend/verification/private-creator-mode.md) · [S03 页面验收](page-acceptance/library-market-settings.md)

## 预设组件测试页初始化

2026-12-01，独立 Ubuntu arm64 的 `46ef030b` 整轮第 283 项达到 90 秒测试时限，日志显示仍在初始化桌面测试页，尚未进入使用说明和默认模式操作。保留这一结果。在同一冻结源码和依赖下从独立目录原样复验，1/1 通过，用时 61.7 秒。复验未定位到具体阻塞步骤。

把初始化细分后，Ubuntu 再次达到原时限，日志定位到注入首个标签页的脚本。该夹具生成约 9.4 MB 的脚本和 1.6 MB 的样式。新版把两份产物写入临时目录，从本地 HTML 文件加载，在 DOM 初始化后等待预设按钮。失败报告区分产物准备、标签页、网络拦截、文档及资源加载、预设列表和关闭。原 90 秒时限、两种视口、零 HTTP 请求和全部交互断言保留。[用例](../../../../../tests/community/preset-section.test.mjs)

运行 `node --test --test-reporter=tap --test-concurrency=1 tests/community/preset-section.test.mjs`，macOS 和独立 Ubuntu arm64 各 1/1 通过，零跳过、取消或失败，用时 10.7 秒和 21.1 秒。Ubuntu 核对更新后的测试文件摘要，并继续使用 `46ef030b` 的组件源码和依赖。未改变正式工作台的加载方式。

## 正式设置入口

2026-11-25，在一份新建的工作空间配对私人 Node。Firefox 同时打开桌面和窄屏「设置 → Agent 预设」，两处显示同一个目标及当前默认模式。图中两张内置卡片与该 Node 报告的能力一致。[正式桌面](skeleton-screens/current-connected-presets-desktop.png) · [正式窄屏](skeleton-screens/current-connected-presets-narrow.png)

- 从两张卡片打开配置阅读器。标准模式的正文逐字匹配该 Node 已安装的固定版声明，创造模式能读到对应声明并打开模式说明。「让 Agent 帮我创建预设模式」创建了可以继续编辑的私人草稿，消息数和模型密钥读取次数都为零。
- 在桌面修改默认值，窄屏收到更新。原有两段私人对话保留原模式，新建对话采用新值。恢复标准模式后，重试先前的创建请求仍回到原对话。过期修改返回 409。
- 断开 Node 后，保存的默认值仍可读，实时读取声明返回 503，起草入口随能力关闭。[Firefox 与真实配对 Node](../../../../../tests/community/private-preset-settings.test.mjs)

11 月 25 日验收时，长篇模式说明仍显示上游中英文；设置与私人主聊已按工作台语言显示两种模式的名称。创造模式指南的后续验收见下节。

正式构建后，设置、双屏宽原组件、私人主聊及旧协议 Node 的合计 4 项回归通过，耗时 52 秒。平台、Node、引擎适配器和工作台通过类型检查，源码清单复核覆盖 53 项页面和 59 个上游包。

## 私人助手的创造模式指南

2026-11-27，从 Firefox 正式设置页打开「创造模式 → 使用说明」。旧指南仍要求让 Agent 完成安装。本轮保留原来的两个页签、三个说明段落及三张示例卡，按 [A1 的创造模式归属](../../../../../docs/architecture/foundation/a1-extension-compatibility.md#保留什么)改写。卡片上的「设为新主聊默认」明确了选择影响的对话。[正式设置页截图](skeleton-screens/current-private-creator-guide.png)

实际联跑覆盖固定版 DSH 的两轮私人对话、旧协议 Node、员工模式、原版卡片、十种工作台语言及正式设置入口，6 项全部通过，耗时 62.1 秒。补上三个说明段落的数量断言后重跑正式设置与语言检查，2 项通过，耗时 18.7 秒。浏览器从设置进入的仍是未发送的私人草稿，平台消息与模型密钥读取次数均为零。[设置与语言检查](../../../../../tests/community/private-preset-settings.test.mjs) · [私人主聊执行验收](../../2026-12-02-integrate-community-backend/verification/private-creator-mode.md)

## 固定引擎的原生会话

以本机临时目录、回环模型服务和固定版 `0.2.1-rc.2` 启动两个独立的 DSH 进程。普通会话能通过 `headless --session-id` 续接。将同一合成会话标为 `cordis` 后，原入口在模型请求前拒绝续接。另用原版创造模式声明、预设注册服务及 `agents.create/resume` 进行两轮真实执行，第二轮保留相同原生会话编号和第一轮的助手回复。两次模型请求均只提供试验授权的两项只读检查工具。这项适配试验使用合成数据。工作台到正式 Node 的验收另行登记。[上游无界面入口](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/bundle/headless/src/index.ts) · [上游创造模式声明](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/bundle/web-app/presets/cordis.patch.yml)

## 创造模式说明中的使用者

2026-11-30，在完整设置页核对「谁可以使用」段落。原指南在十种语言中都承诺团队员工可以使用获授权的 DSH 扩展，与[本轮团队插件范围](../../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)冲突。修订后的指南只说明私人助手能使用创造模式，保留本人分别确认安装和启用的步骤以及三个示例。[修订后的设置页](skeleton-screens/private-creator-guide-scope.png)

运行 `node --test --test-concurrency=1 tests/community/{private-preset-settings,private-conversation-mode,assistant-creator-driver}.test.mjs`，5/5 通过。覆盖十种语言、Firefox 正式设置页、真实 DSH 私人会话的续接和员工模式限制。另从正式设置页独立复验并截图，1/1 通过。
