# 社区版发行候选的整轮回归

## macOS 独立构建 7d92e664

2026-11-28，只检出新包，离线安装冻结依赖并完成社区版构建后，以 `node tests/community/run-suite.mjs --serial` 运行整套常规社区测试。退出码为 1，用时 3 小时 14 分 7 秒。491 项中通过 457 项，失败 26 项，超时取消 6 项，条件跳过 2 项。[回归入口](../../../../tests/community/run-suite.mjs)

- 26 项失败分布在审批、对话、看板、协作群、员工、资料、业务记录和项目目录。日志中既有浏览器初次导航超时，也有进入页面后等待控件超时。尚未证实有共同原因。
- 6 项达到单个用例的整体时限，分别为多语言凭据页、团队远程应用、资料库、远程 MCP 操作、Temporal 夏令时和首次使用首页。夏令时另在两套系统上以真实 Temporal 单跑通过。[夏令时专项](community-suite.md#ubuntu-发行候选-2dd82e75-的专项核对)
- 2 项条件跳过分别是 Android Chrome 真实录音和准备好 SenseVoice 后的本地识别。此前按设备和模型条件单独取得的证据见[语音验收](voice-and-terminal-return.md#补验发布构建的-android-录音与本地识别)。

按该轮 TAP 记录的完整名称提取出 32 项失败或取消的用例，分布在 30 个测试文件。后续复验使用签署提交 `601e5b57`，同样从独立目录离线安装、构建并串行执行。该候选含规则列表刷新修正。更晚的项目规则回执校验在 `4145db93` 的专项中验证。[项目规则验收](../../migrate-workbench-interface/evidence/project-rules.md#同一项目中两份新建回执)

该批 32 项复验用时 22 分 56 秒。26 项通过、4 项失败、2 项超时取消，零跳过。再次失败或取消的六项为审批语言、十种语言的助手小窗、对话绑定、对话目录、群消息回应和首次使用首页。以下专项使用修正后的测试夹具。

### 十种语言的审批与助手对话

在 `601e5b57` 的串行复验中，审批、助手小窗、对话绑定和目录再次出现等待超时。随后在同一 macOS 构建上给审批用例的登录、页面加载、面板显示和关闭加了临时计时。Firefox 使用默认网络设置时，前五种语言从页面加载至审批面板可见用时 8.9 至 18.6 秒，第六种语言等候面板超时。使用相同浏览器、平台和测试输入，仅将测试浏览器设为直连本机后，十种语言全部通过，面板用时 0.2 至 1.1 秒，整项 27.4 秒。计时是两次实测，不作为产品响应时间指标。

四份浏览器用例均只访问测试机的回环服务，现使用同一[本机浏览器夹具](../../../../tests/community/loopback-browser.mjs)。未更改页面断言和原有等待时限。串行运行审批语言、助手小窗、对话绑定和对话目录，macOS 9/9 通过（226.0 秒），独立 Ubuntu 9/9 通过（226.5 秒），均无跳过或取消。覆盖十种语言的完整审批参数和摘要、切换原对话及草稿、绑定失败后按原目标重读、Node 离线后按原消息定位。[审批](../../../../tests/community/approval-languages.test.mjs) · [小窗](../../../../tests/community/assistant-quick-chat.test.mjs) · [绑定](../../../../tests/community/conversation-binding-browser.test.mjs) · [目录](../../../../tests/community/conversation-directory.test.mjs)

双会话的群消息测试在 `7d92e664` 及 `601e5b57` 两次均在访问回环群聊地址时超时。改用同一套直连夹具后，macOS 2/2 通过（37.7 秒），独立 Ubuntu 2/2 通过（33.9 秒）。两端仍须读到同一条回应，丢失回执后可撤回，引用回复只能指向本人选中的原消息。[群消息与回应](../../../../tests/community/group-message-interactions.test.mjs)

最后一项首次使用首页在原候选和 32 项复验中均达到 120 秒上限。直连夹具下保留原时限，重新核对十种语言的三个开工步骤、十二个入口，以及键盘展开和拖开取消。首页两项测试在 macOS 2/2 通过（65.4 秒），Ubuntu 2/2 通过（66.4 秒）。[首页操作与工作起点](../../../../tests/community/work-home.test.mjs)

原候选另有四项看板测试在首次导航至回环地址时超时，在 32 项复验中均通过。四个测试文件也改用上述夹具，再完整运行分组、布局、数值和分享用例。macOS 7/7 通过（177.7 秒），Ubuntu 7/7 通过（153.4 秒）。覆盖两套团队定义、明细固定版本、窄屏顺序、导出以及丢失分享回执的恢复。[分组](../../../../tests/community/dashboard-groups.test.mjs) · [布局](../../../../tests/community/dashboard-layout.test.mjs) · [数值](../../../../tests/community/dashboard-measures.test.mjs) · [分享](../../../../tests/community/dashboard-share.test.mjs)

## Ubuntu 独立构建 1ea77b5c

从该提交的独立源码构建运行 `node tests/community/run-suite.mjs --serial`。493 项中 488 项通过，3 项失败，零取消，2 项条件跳过，用时 1 小时 43 分 8 秒。Android Chrome 录音和本地 SenseVoice 识别需要另备设备或模型。三个失败项分别在以下提交复验。

| 全量用例 | 失败时的操作                       | 后续复验                                                                                                                                          |
| -------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 236      | 在原资料版本的读取错误上点「重试」 | `a034090d` 固定后台刷新与手动重试的次序，并核对实际返回的资料及版次。[资料阅读器](../../migrate-workbench-interface/evidence/material-library.md) |
| 307      | 从接收项目重试读取固定版报告       | `457cecae` 确认手动操作确实重新访问了该项目，回包前原报告仍保持隐藏。[项目成果](../../migrate-workbench-interface/evidence/project-outputs.md)    |
| 314      | 点开原规则的编辑表单               | `601e5b57` 修正刷新列表时按钮丢失点击。[原规则与版本核对](../../migrate-workbench-interface/evidence/project-rules.md)                            |

后续 Ubuntu 整轮使用 `4145db93`。在新的独立目录核对源码归档的 SHA-256，只取新包，执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native` 成功，再串行运行同一社区测试入口。
