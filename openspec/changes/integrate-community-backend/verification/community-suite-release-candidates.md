# 社区版发行候选的整轮回归

[候选 f0eb52ef 的双系统回归、设备补验与原始失败](community-suite-f0eb52ef.md)

[候选 5cd18a31 的 Ubuntu 整轮与三项复验](community-suite-5cd18a31.md)

## Ubuntu 候选 bb0cf4d1 的整轮结果

2026-11-29，在独立 Ubuntu 26.04.1 LTS arm64 上，从仅含新版工作区包的检出串行运行 `node tests/community/run-suite.mjs --serial`。492 项中通过 490 项，零失败、零取消，退出码 0，用时 76 分钟。两个条件跳过分别需要 Android Chrome 和预置 SenseVoice 语音模型，它们另在[发行包复验](community-source-package.md#2026-11-29--随包提供的运维入口)中实测。

此前 macOS 候选超时的三个场景在此次整轮中均通过，覆盖两个 Firefox 会话整理对话文件夹、员工原回复的资料依据、跨团队群组的目录和附件权限。默认平台也通过了团队 DSH 插件入口关闭及已安装应用的键盘访问检查。macOS 的历史结果保留如下。

## macOS 候选 ec52e765 的三处浏览器超时

2026-11-29，`node tests/community/run-suite.mjs --serial` 在该候选上结束。496 项中 491 项通过，以下 3 项超时，2 项跳过。跳过项分别需要 Android Chrome 实测环境和预先准备的本地语音模型与合成录音。此结果对应 `ec52e765`。

整轮串行回归期间，手机打开既有群、从员工回复定位资料、两个标签页核对跨团队群聊三项分别在等待群按钮、页面导航和目录入口时超时。在 macOS 单独运行对应浏览器用例，三项均通过。引用这次单项复验时仍应保留整轮的超时记录。

独立 Ubuntu arm64 从签署提交 `5b529dbe` 的新包冻结安装并构建。串行运行 [对话目录](../../../../tests/community/dialogue-folders.test.mjs)、[员工回复的资料来源](../../../../tests/community/dialogue-material-sources.test.mjs)、[跨团队群聊](../../../../tests/community/discussion-groups-browser.test.mjs) 三个文件，共 6/6 通过，耗时 72 秒。两地复验尚未确定 macOS 整轮超时的原因。

## Ubuntu 候选 fd0c3ba3 的最终结果

独立 Ubuntu arm64 检出完成社区版构建，串行运行 `node tests/community/run-suite.mjs --serial`，退出码为 0。495 项中通过 493 项，零失败、零取消，耗时 1 小时 33 分 37 秒。2 项条件跳过为 Android Chrome 实际录音和使用准备好的 SenseVoice 模型识别合成 WAV。同一提交在具备模拟器和模型的 macOS 安装上已单独运行语音用例 5/5 通过。本记录覆盖该签署提交的常规套件；后续协议、文件预览和发行探针的修改按各自提交验收。

## macOS 候选 a914f7fb 的最终结果

从冻结源码构建后运行 `node tests/community/run-suite.mjs --serial`，退出码为 1。494 项中通过 472 项，失败 15 项，超时取消 5 项，条件跳过 2 项，用时 3 小时 20 分 20 秒。两项条件用例分别需要 Android 浏览器和本地 SenseVoice 模型。[录音用例](../../../../tests/community/web-voice-browser.test.mjs) · [本地识别用例](../../../../tests/community/web-voice.test.mjs)

最后一组失败包括快捷键的十种语言和 PDF 撤销配对。单独在较新工作树复验时，快捷键用例仍在打开回环设置页时超时，失败语言从德语变成韩语。[直连回环后的实测](../../migrate-workbench-interface/evidence/workbench-shortcuts.md#设置页仍在加载其他资源时)。PDF 预览用例在较新工作树首次单独复验通过 1/1。两者都是专项结果；这次整轮记录保留失败结论。

在签署提交 `ec52e765` 的干净检出中，仅选新包，离线安装冻结依赖并构建。根据上述 TAP 中的完整用例名称逐一选取 15 项失败和 5 项取消的检查，用 Node 测试入口串行执行。实际命中 20 项，通过 20 项，零失败、取消或跳过，用时 449.4 秒。随后在同一检出启动整轮常规回归。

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

### Ubuntu 候选 4145db93 的最终结果

2026-11-28，这次整轮以退出码 1 结束，用时 2 小时 19 分 49 秒。TAP 共计 494 项，488 项通过、4 项失败、2 项条件跳过，零取消。跳过项为 Android Chrome 录音和使用预备模型的本地 SenseVoice 识别。

| 失败的用户操作                                 | 后续核对                                                                                                                               |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 从资料链接打开指定原件与版次                   | 修正重试期间的读取状态后，两端专项通过。[资料版本](../../migrate-workbench-interface/evidence/material-library.md)                     |
| 从项目打开原报告或收到的固定版                 | 修正刷新时丢失下一页的问题后，两端专项通过。[项目成果](../../migrate-workbench-interface/evidence/project-outputs.md)                  |
| 核对并授权一个远程 MCP 工具                    | 修正刷新清空所选工具的问题后，两端专项通过。[员工授权](remote-mcp-inventory.md)                                                        |
| 断网首装时打开虚构示例，再从同一包添加正式团队 | 在 Ubuntu 独立复跑原测试文件，通过 1/1（27 秒）。首次超时的原因仍待核实。[离线首装](../../../../tests/community/team-example.test.mjs) |

在签署提交 `fd0c3ba3` 的 macOS 构建上，使用专用 Android 模拟器、已准备的本地 SenseVoice 模型和合成录音，串行运行 `web-voice-browser.test.mjs` 与 `web-voice.test.mjs`。5/5 通过，零跳过、零取消，用时 157.5 秒。Firefox 和 Android Chrome 均将转写送回发起录音的原草稿，保留录音期间键入的文字，取消录音后草稿没有增加内容。固定模型实际转写了合成 WAV。两种 Node 连接方向也通过了录音交付检查。[浏览器录音](../../../../tests/community/web-voice-browser.test.mjs) · [本地转写与交付范围](../../../../tests/community/web-voice.test.mjs)

## macOS 候选 a914f7fb 的对话用例复核

整轮执行期间，反馈草稿（58）、跨设备归档（62）及工作总览的退回版本（63）分别在回环页面操作超时。保留原浏览器断言、等待时限和模拟接收方，使用本机直连夹具后，三份文件与团队详情、许可及回执测试在 14 项联验中全部通过（822.7 秒）。停止原回复并保留排队草稿（69）也在独立复核中通过（31.6 秒）。工作栏分页重试（71）使用直连后仍超过 90 秒，维持原用例并保留失败；预检拒绝后重试原交办（77）在整轮中也超时。此处记录已返回的单项结果。

### 助手工作栏的分页和重试

在 macOS 给原分页用例加上临时时间记录后，首次打开对话时等候第二页错误提示超过了 12 秒。准备 65 项交办本身也耗时约 33 秒。用例现在直接建立本人的平台和配对环境，每批最多八个独立请求，逐一从真实交办接口取得任务号，再用直连回环地址的 Firefox 打开工作台。

macOS 和 Ubuntu 均在原有 90 秒时限内完成分页用例，分别用时 80.3 秒和 59.9 秒。第二页返回 503 时，工作栏显示重试。恢复后，界面上的 65 个任务号与平台回执完全一致。切到另一段对话只显示其唯一任务，切到空对话后工作栏收起。浏览期间没有再次交办。[分页与对话切换用例](../../../../tests/community/conversation-task-cards.test.mjs)

任务预检拒绝后的单独复验也在两端完成，macOS 用时 70.3 秒，Ubuntu 用时 81.1 秒。原尝试没有下发；Node 恢复支持所选模型策略后，本人从工作栏重试，原任务只产生一次实际执行并收到报告。macOS 另行重跑凭据设置十种语言的用例时，首次打开简体中文页面等候「所属范围」超时；该项仍待核实。[原交办预检与恢复](../../../../tests/community/conversation-work-controls.test.mjs)

### 凭据的使用位置与十种语言

凭据设置的浏览器测试改用本机回环连接后，完整运行 `node --test tests/community/credential-connections.test.mjs`，macOS 2/2 通过（106.0 秒），Ubuntu 2/2 通过（103.9 秒）。十种语言均能打开「使用位置」。51 条连接能跨页读全，拒绝读取下一页时界面清除原列表，重新打开后从第一页核对。另一条用例覆盖撤销凭据前后实际引用的变化。[凭据与连接用例](../../../../tests/community/credential-connections.test.mjs)

## Ubuntu 候选 561cc145

2026-11-29，从只包含新版工作区包的冻结检出运行 `node tests/community/run-suite.mjs --serial`。耗时 2 小时 48 分 55 秒。TAP 共计 492 项，486 项通过、2 项失败、2 项被测试时限取消、2 项条件跳过。跳过项为 Android Chrome 录音和需要预置 SenseVoice 模型的合成录音识别。

- 两项失败分别是员工执行中的模型调用顺序和 Firefox 等待 Word 预览正文。调用顺序已在 `456e9e7c` 修正并独立复验。[模型调用顺序](listening-assigned-work.md#同一次执行中的模型调用顺序)
- 两项取消分别发生在切换对话后恢复输入草稿、监听模式的 Node 回传 Office 预览。保留原时限，从独立构建的 `f463134d` 重跑完整 Office 文件，其中浏览器用例与监听模式用例均通过，合计 53.5 秒。[Office 预览与版本核对](../../../../tests/community/working-office-preview.test.mjs)

macOS 的 `52c4af64` 在大段侧聊历史的文件通道用例超过 70 秒；在 `d8259baf` 的本机工作树单独运行原用例，通过 1/1，耗时 24.6 秒。[侧聊历史、重试与分页](../../../../tests/community/side-chats.test.mjs)

### WSS 两种连接方向的专项复验

macOS 候选 `52c4af64` 的外层测试只报告子进程退出。在同一冻结构建中以临时测试证书直接运行两个子用例，两者均超过原有的 30 秒时限，日志无法定位具体步骤。测试现会在失败时带出子进程 TAP，并标明执行到了配对、文件预览、多块正文交换还是终端。诊断只记录步骤名。

2026-11-29，在当前工作树用 `node --test tests/community/working-file-tls.test.mjs` 复验，macOS 用时 48.3 秒，独立 Ubuntu 用时 40.1 秒。两端都完成了 Node 主动和平台主动连接、HTTPS 文件读取、多块收发及 WSS 终端回显。原超时原因未确定，原时限和数据核对均保留。[TLS 用例](../../../../tests/community/working-file-tls.test.mjs)

## macOS 候选 52c4af64

2026-11-29，从独立构建运行社区版常规回归。耗时 3 小时 18 分 38 秒。共 492 项，464 项通过，22 项失败，4 项超时取消，2 项条件跳过。跳过项分别需要 Android Chrome 与预置的 SenseVoice 模型。四项取消发生在会话文件登记、交办预检恢复、远程 MCP 业务操作和大段侧聊历史。另有浏览器导航或页面操作超时、市场首次导航的连接重置，以及上文的 TLS 子进程失败。

其中三个市场页面用例只访问测试端的回环地址。改用项目已有的直连 Firefox 启动方式后，串行运行这三份文件，macOS 5/5 通过（63.1 秒），独立 Ubuntu 5/5 通过（59.2 秒）。核对了清单的签名与兼容状态、两标签页发生分类冲突后恢复草稿和回执，以及草稿列表返回时仍打开原先按下的模板。页面、断言和原时限均沿用原测试。上述专项结果只覆盖这三个文件，整轮仍有失败项待复核。[市场兼容](../../../../tests/community/market-compatibility.test.mjs) · [分类和回执](../../../../tests/community/market-categories.test.mjs) · [模板操作](../../../../tests/community/market-template-navigation.test.mjs)

### 从干净构建复验原来的 26 项

2026-11-29，从 `c2fd3009` 单独取出源码，只保留九个新包，冻结离线安装并构建。按原测试名串行执行上一轮的 22 项失败和 4 项取消。25 项通过，1 项失败，零跳过、零取消，耗时 12 分 52 秒。

唯一失败的用例从协作群预览成果附件，等待正文超过 10 秒。在同一构建临时记录指针事件，连续三次单独复验均通过，未能定位原失败的原因。正式测试现在先核实真实鼠标已按在选定附件上，再触发权限刷新，继续检查刷新期间零次文件请求、松开后读回原文、撤回后收起正文。macOS 运行完整发布浏览器文件，2/2 通过；独立 Ubuntu 第一次未能在 10 秒内读到登录会话，在原时限重跑该用例后通过（30.0 秒）。[群内成果阅读](../../../../tests/community/artifact-publications-browser.test.mjs)

## Ubuntu 候选 f463134d

2026-11-29，冻结检出的常规串行回归以退出码 1 结束，用时 2 小时 19 分 7 秒。TAP 汇总 495 项，489 项通过、3 项失败、1 项超时取消、2 项条件跳过。以下专项保留各自的运行版本和结果。

- 六标签页用例超过 125 秒，被测试运行器取消。使用回环浏览器夹具后，两端各通过 2/2，六页共用一条聊天订阅，终端暂停输出期间仍可批准。原等待位置未能从日志复原。[终端复验](terminal-input-flow.md#六个标签页的环境核对)
- Firefox 的本地录音和可选 MiniMax 录音都在等待“正在录音”时失败。Ubuntu 以 Docker 用户组启动浏览器时未继承桌面音频服务的运行目录。给同一冻结构建传入该用户的 `XDG_RUNTIME_DIR` 后，本地录音专项 1/1 通过（35.8 秒），MiniMax 的模拟服务与浏览器 2/2 通过（57.6 秒）。[浏览器录音](../../../../tests/community/web-voice-browser.test.mjs) · [可选识别](../../migrate-workbench-interface/evidence/minimax-recognition.md)
- 告警来源用例要求每次写入得到更晚的墙钟时间。用相同时间及回拨时间复验后，macOS 和 Ubuntu 均核对到最后一条事实及其接收时间。[接收顺序与时钟](../../migrate-workbench-interface/evidence/source-schedule-status.md#当前记录和最近接收时间)
- 这台服务器未配置 Android Chrome 和预置 SenseVoice 模型，原整轮分别跳过对应的两项。另一候选的设备与本地模型验收另有记录。[移动录音和本地转写](voice-and-terminal-return.md)

## macOS 候选 7ed997d6 的项目检索复核

整轮回归在刷新项目后撤回一份固定版的检索授权时，Firefox 等待写入响应超过 15 秒。用原冻结检出、原时限和原测试文件单独复跑，1/1 通过，用时 36.7 秒。撤回后按搜索命中的来源入口读回 404，从明确分享的同一固定版直接读取仍可取得正文。新增多个版本后，签名查询分别返回 32 项和 2 项。整轮当次超时的原因尚未确定。[项目检索验收](../../../../tests/community/project-material-search.test.mjs)

## 11 月 29 日的分支级静态检查

以重构分支的共同祖先 `0a13f3935f84b5d7cc11ee916a21304498b48a38` 为基线，`pnpm check:quality --base 0a13f3935f84b5d7cc11ee916a21304498b48a38` 选中 3,160 个变更文件并通过。另从 438 篇当前文档和活动变更中解析出 7,249 处本地文件或图片引用，目标文件均存在。此次链接检查只核对文件路径，页内锚点未计入。

## macOS 候选 7ed997d6 的设置页快捷键复核

整轮的第 472 项在越南语设置页验证按住快捷键按钮、等待账号设置就绪再松开，超过 50 秒。用同一冻结检出单独执行，第一次也超过时限。第二次启用 Playwright 的操作日志，原测试通过（29.6 秒）。两次均沿用原时限。没有足够证据确定超时发生在哪一步。[浏览器用例](../../../../tests/community/workbench-shortcuts.test.mjs)

## macOS 候选 7ed997d6 的最终结果

冻结检出的串行社区回归用时 2 小时 38 分 18 秒。496 项中 491 项通过、2 项失败、1 项超时取消。2 项条件跳过分别需要 Android Chrome 和预置 SenseVoice 模型。两项失败分别发生在[群成员视角的公告](../../migrate-workbench-interface/evidence/group-information.md)及[撤回项目检索授权](#macos-候选-7ed997d6-的项目检索复核)；越南语[设置页快捷键](#macos-候选-7ed997d6-的设置页快捷键复核)超过用例时限。各项单独复验保留在对应记录。

## 同名任务卡分页与项目资料复验

2026-11-29，macOS 冻结候选 `251027b5` 的第 75 项超过 90 秒用例时限。用相同检出、原时限和真实平台单独复跑，Firefox 在原员工消息上列出 65 张任务卡；第二页重试后按任务编号合并，分别用键盘打开两个同名任务并返回原卡。另一对话读取为零，重试期间未发起新的写操作。用例本身耗时 86.6 秒，套件总计 89.7 秒，1/1 通过。整轮那次超时发生在哪一步尚无直接证据。[任务卡分页用例](../../../../tests/community/conversation-task-cards.test.mjs)

Ubuntu 在项目资料修复后重新编译工作台，最终用例 1/1 通过，耗时 53.4 秒。它核对原资料的焦点、后台刷新期间的键盘操作、原请求回执，以及使用过期项目修订的离任成员无法读到清单。[原故障与两端实测](../../migrate-workbench-interface/evidence/project-materials.md#另一项目更新时保留当前资料的检索选择)

从签署提交 `388adce8` 的构建运行工作台来源检查，传入固定 DSH Git 对象及双版本截图目录。检查定位到 74 个上游包，53 个页面验收行都有进入构建的目标，且所列迁前、迁后截图均通过存在性与尺寸校验。逐页操作结果另见[页面验收清册](../../migrate-workbench-interface/evidence/source-inventory.md)。

## Ubuntu 候选 3fed6f15 的最终结果

2026-11-29，冻结检出的串行社区回归用时 2 小时 45 分 22 秒。498 项中 492 项通过、4 项失败、0 项取消。2 项条件跳过分别需要 Android Chrome 和预置的 SenseVoice 模型。四项失败的原始结果如下。

| 整轮用例           | 当次现象与后续复核                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 182 员工交接       | 第二次执行读到了三份补料，见[原执行顺序及后续修复](listening-handoffs.md)。                                                                            |
| 304 项目资料       | 请求原分享回执时超时，见[原候选复跑与控件修复](../../migrate-workbench-interface/evidence/project-materials.md#另一项目更新时保留当前资料的检索选择)。 |
| 359 私人侧聊       | 文件树十秒内未出现指定文件，见[同候选复跑与发行包验收](../../migrate-workbench-interface/evidence/environment-file-tree.md#在发行包中从文件选段侧聊)。 |
| 485 环境文件浏览器 | 登录后平台返回的初始环境号与测试预期的个人电脑不同。原冻结检出单跑两项文件树用例均通过，55.7 秒。原运行没有保存两个配对的数据库时间。                  |

第 485 项的测试将个人电脑和另一容器都作为普通设备配对，却期望个人电脑始终是部署默认环境。在独立 Ubuntu 测试库把另一台设备的配对时间移到个人电脑之前，普通配对会选到另一台设备。改用正式安装使用的默认身份登记入口后，同样的两条时间记录仍选中个人电脑。两项对照均符合预期。测试现在按本机 pnpm 安装登记私人 Node，另一环境仍走普通配对。[环境准备](../../../../tests/community/conversation-environment-fixture.mjs) · [默认环境规则](../../../../docs/architecture/foundation/a2-teloa-node/default-environments.md)

变更测试准备后，macOS 串行运行环境选择、文件树和侧聊三个文件，8/8 通过，历时 142.6 秒。Ubuntu 另用冻结候选的构建与更新后的测试准备运行侧聊和文件树，3/3 通过，历时 74.0 秒。两次均无跳过或取消。

## 同名任务卡分页的测试准备

2026-11-29，给临时副本加计时，逐个通过平台创建 65 项委托耗时 24.0 秒；每次最多同时提交四项的对照用时 7.7 秒。两次均核对了全部任务编号、两个同名项、第二页读取失败后的重试以及其他对话的空结果。整轮原超时的具体步骤没有留下计时。

用例保留原 90 秒时限和 Firefox 操作，准备阶段改为分批提交 65 份不同的真实请求。在 macOS 工作树上用正式用例复验，1/1 通过，耗时 57.3 秒。在 Ubuntu 上针对 `ef4b58ea` 发行包的实际构建使用相同用例，1/1 通过，耗时 40.5 秒。[任务卡测试](../../../../tests/community/conversation-task-cards.test.mjs)

## Ubuntu 候选 3c90afcb 的消息回执

2026-11-29，整轮第 67 项在编辑草稿后，等待原请求的成功回执超过 12 秒。用同一冻结提交、相同 Firefox 和原时限单跑，1/1 通过，耗时 45.2 秒。用例核对了原消息只出现一次、核对期间保留已编辑文字，以及保持原文重试时沿用原请求编号。整轮那次没有记录浏览器是否发出核对请求。[浏览器用例](../../../../tests/community/conversation-receipt-review.test.mjs)

## macOS 候选 251027b5 的最终结果

2026-11-29，冻结检出的社区回归以两路并发运行，历时 1 小时 55 分 2 秒。TAP 汇总 499 项，495 项通过、1 项失败、1 项超时取消、2 项条件跳过。跳过的是需要 Android Chrome 的录音和需要预置 SenseVoice 的本地转写。

- 第 75 项在 90 秒时限内未完成。[原候选单跑](#同名任务卡分页与项目资料复验)通过，新测试准备另有[两端结果](#同名任务卡分页的测试准备)。
- 第 485 项验证两种方向的 TLS 连接。Node 主动连接的子用例通过；平台主动连接时，子用例在等待终端回显期间超过 30 秒。对同一冻结候选按原时限单跑，两个方向的子用例均通过，外层测试耗时 48.3 秒。整轮日志没有记录终端数据到达的时间。[TLS 测试](../../../../tests/community/working-file-tls.test.mjs)

## Ubuntu 候选 acc33be0 的暂停期间告警

社区整轮第 322 项期望一条合成告警得到 `plan_was_paused`，实际得到 `before_source_activation`。首轮没有保存这条告警的来源时间，无法追溯两次判断各自使用的确切时刻。

重启后的专用验收机同时运行 chrony 和 Lima 宿主对时。chrony 报告约 2.5 秒偏差，内核每个时钟节拍为 10437 微秒，Lima 每约 10 秒回调约 437 毫秒。停用该机的 chrony 后，30 秒内墙钟相对单调时钟仍回拨了 1.31 秒。将验收机恢复到每秒 100 个、每个 10000 微秒的节拍，保留宿主对时。第一次校准后仍观察到一次约 149 毫秒的修正。以上是环境实测，原失败的业务时间线未能还原。

在同一冻结构建上执行 `node --test tests/community/record-assignments.test.mjs`。停用 chrony 后通过一次，恢复正常节拍后再通过两次。三次均使用原用例和原业务判断，覆盖历史仅补数据、暂停期间接收、本人补办及当前条件失效。[告警派活用例](../../../../tests/community/record-assignments.test.mjs)

### 整轮结果与两项条件用例

`acc33be0` 的 Ubuntu 串行社区回归耗时 54 分 29 秒。503 项中通过 500 项、失败 1 项、跳过 2 项，零取消。唯一失败项是上述暂停期间告警，两个跳过项分别要求专用 Android 设备和已准备的 SenseVoice 模型。

在与下一候选 `62f73dc1` 的 Ubuntu 干净构建逐文件一致的工作台上补验。695 个发行文件按相对路径和内容计算的组合 SHA-256 为 `aa97934e049dc82fca9ceeb0a671e75799b684ab96d91da492eed72dd5140220`，语音适配器及两份测试文件也逐一相符。

- 在 macOS 使用已准备的固定模型运行[真实本地识别](../../../../tests/community/web-voice.test.mjs)，合成录音转写包含预期的两个单词，1/1 通过。
- 在 Android 15 验收模拟器的 Chrome 使用[网页录音用例](../../../../tests/community/web-voice-browser.test.mjs)，经真实工作台将合成音频交给同一套本地识别。确认回到发起录音的草稿、保留期间输入的文字、取消录音后清理，1/1 通过。一次性数据库运行在独立 Ubuntu Docker 中，macOS 通过本地 Unix 套接字连接。首次连接准备因发布端口已经由验收机转发而中止，复用已有端口后完成了浏览器操作。

## 候选 62f73dc1 的两项工作台复验

Ubuntu 整轮第 108 项等待分组的下一页，第 121 项等待员工资料权限复查。第 108 项在 Firefox 内将跨设备改名放在按下和松开之间，复现了点击丢失。第 121 项用两次重叠读取复现了资料名重新出现，第二次读取已获准返回。两项的条件、改动和原操作分别见[对话目录](../../migrate-workbench-interface/evidence/dialogue-folders.md#在按下加载更多期间收到刷新)与[员工资料](../../migrate-workbench-interface/evidence/employee-profile-activity.md)。

修复后，macOS 与 Ubuntu 分别构建工作台并运行 `node --test --test-concurrency=1 tests/community/dialogue-folders.test.mjs tests/community/employee-activity.test.mjs`。macOS 5/5 通过（40.0 秒），Ubuntu 在 `cab2eb9c` 的独立源码目录完成社区组件构建，5/5 通过（38.4 秒）。两端均无跳过或取消。Ubuntu 依赖沿用同一锁文件的已安装副本。

## WSS 终端在首个接收窗口之后继续输出

2026-11-29，以签署提交 `29db0f25` 的平台和 Node 重验两个连接方向。原来的短回显在 macOS 两个方向均通过。此前整轮超时没有留下输入确认或累计字节数，原因仍未确定。

当前用例通过 WSS 让本人终端读取临时目录里的合成文件。1024 个编号块及末尾标记合计约 103 KB。测试先确认本连接持有输入权，收到序号 1 的输入回执，并读满 65,536 字节。归还已消耗的额度后，两种连接方向均收到余下的编号块。用例按顺序比对完整内容。超时时可从阶段、输入确认数和收到的字节数定位，无需记录终端正文。[两种连接方向](../../../../tests/community/working-file-tls.test.mjs)

在 macOS 的临时副本中只移除第一次归还额度，平台主动连接的用例在「接收剩余终端输出」阶段失败，输入已确认一次，实际收到 65,536 字节。使用完整用例执行 `node --test --test-concurrency=1 tests/community/working-file-tls.test.mjs tests/community/interactive-terminals.test.mjs`，macOS 4/4 通过（27 秒），独立 Ubuntu 从当前提交冻结依赖、构建平台和 Node 后也为 4/4 通过（22 秒）。两端均无跳过或取消，TLS 用例原有时限保持不变。

## 58982188 的独立 Ubuntu 整轮回归

2026-11-30，独立 Ubuntu arm64 从签署提交 `58982188` 构建后执行 `node tests/community/run-suite.mjs --serial`。503 项中通过 499 项，失败 2 项，跳过 2 项，取消 0 项，用时 78 分钟。

| 原结果                                         | 后续实测                                                                                                                                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 员工资料搜索结果按 Enter 后没有显示原文        | 在搜索列表重新核对权限时复现了键盘焦点丢失。`46f597bf` 修复后，两端的摘录和撤权用例各 2/2 通过。[权限复核与键盘操作](../../migrate-workbench-interface/evidence/retrieval-excerpts.md#列表重新核对权限时保留已选片段)                             |
| 计划补办页未显示回执所属团队错误               | 刷新时按住核对按钮再交付计划历史，可复现未发出查询。`141f03da` 修复后，两端的目录与补办用例各 1/1 通过。[核对原确认](../../migrate-workbench-interface/evidence/plan-history-preview.md#在历史列表载入时核对原确认)                               |
| Android 浏览器录音和本地语音识别在 Ubuntu 跳过 | macOS 用 Android 15 验收模拟器的 Chrome、已准备的固定 SenseVoice 模型和合成录音补测，同一提交上 2/2 通过，耗时 42 秒。[录音](../../../../tests/community/web-voice-browser.test.mjs) · [本地识别](../../../../tests/community/web-voice.test.mjs) |

在 `46f597bf` 的干净源码上，用固定版和候选版 DSH 验证同一平台、同一工作台、配对身份和原会话，3/3 通过，耗时 67 秒。SDK 3/3 通过，九个新包的类型检查通过。`e1af90a0` 的独立稀疏检出只包含新包目录，仓库工具测试 22/22 通过，对 `58982188` 的差异质量检查和 OpenSpec 严格校验均通过。[双版本用例](../../../../tests/community/engine-upgrade/compare.mjs)

## 46f597bf 的 macOS 分批回归

2026-11-30，从签署提交 `46f597bf` 解出源码，仅保留新的 `packages/teloa/`。在空目录冻结安装依赖，构建后分别运行 `node tests/community/run-suite.mjs --serial --shard=1/2` 和 `--shard=2/2`。第一批 253 项，通过 252、跳过 1，用时 50 分钟。第二批 250 项，通过 248、失败 1、跳过 1，用时 48 分钟。合计通过 500、失败 1、跳过 2，取消 0 项。

失败项是十种语言的审批面板，原用例在该提交单独复验通过。在 `e1af90a0` 中增加各语言读取原会话和审批的断言后，macOS 和 Ubuntu 各通过 1/1；首次超时仍无确定成因。[分语言核对原审批](../../migrate-workbench-interface/evidence/conversation-task-cards.md#从十种语言的会话核对同一笔审批)。两项跳过分别为 Android Chrome 录音和准备好的 SenseVoice 模型，上节列有这两项在 `58982188` 的设备验收结果。

另从 `e1af90a0` 的发行包冻结安装并构建，归档 SHA-256 为 `88ab3ff6621638885309bd698c12e9cc3a7228dbae68ff537c364e128ecf3e76`。断网示例建队通过，pnpm 与 Compose 安装 2/2 通过，两种安装报告的组件和数据库版本一致。按冷恢复脚本还原 11 个卷和 70,016 字节的已确认正文，结果不确定的操作在原目标查到唯一写入，部分还原成功回滚。之后修复的计划补办入口单独按 `141f03da` 的[交互回归](../../migrate-workbench-interface/evidence/plan-history-preview.md#在历史列表载入时核对原确认)登记。

## 5ef3f366 的 Ubuntu 整轮回归

2026-11-30，独立 Ubuntu arm64 从只含新版包的签署提交 `5ef3f366` 构建后，执行 `node tests/community/run-suite.mjs`。504 项中通过 498，失败 3，取消 1，跳过 2，用时约 75 分钟。跳过项是 Android Chrome 录音及需预先准备固定模型的本地 SenseVoice 识别。[常规回归入口](../../../../tests/community/run-suite.mjs)

| 整轮未完成的用例                                        | 逐项复验                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 资料检索管理等待「重建索引」按钮超时                    | 同一 Ubuntu 构建定向复跑，检索管理浏览器用例通过。[检索测试](../../../../tests/community/material-keyword-index.test.mjs)                                                                                                                                                                     |
| 双设备收藏目录在点击「重试」时移除按钮                  | 修正测试的失败响应控制与登录就绪条件后，macOS 和 Ubuntu 各通过 1/1。[复验与差异](../../migrate-workbench-interface/evidence/material-library.md#在窄屏设备重试读取收藏)                                                                                                                       |
| 保存群消息固定版本的 Firefox 用例达到 90 秒总时限，取消 | 同一 Ubuntu 构建定向复跑通过 1/1，浏览器用例耗时约 22 秒。[资料保存及核对](../../../../tests/community/message-materials.test.mjs)                                                                                                                                                            |
| Office 旧格式样本未在 14 秒内显示第一页文字             | 同一 Ubuntu 构建单独运行两项 Office 测试均通过。另在临时测试副本记录转换响应，与 PDF 预览并行运行 3/3 通过，两个旧格式样本的 PDF 请求均返回 200，约用时 2.5 秒和 1.6 秒。原超时发生在哪一阶段仍待复现。[Office 浏览器及回复校验](../../../../tests/community/working-office-preview.test.mjs) |

整轮和定向复验分别留存。

## 87b2fdf7 的 Ubuntu 整轮回归

2026-11-30，从签署提交 `87b2fdf7` 解出新版包，在独立 Ubuntu 冻结离线安装、构建并运行 `node tests/community/run-suite.mjs --serial`。504 项中通过 501，失败 1，跳过 2，取消 0，用时约 77 分钟。跳过项是 Android Chrome 录音和需准备固定模型的 SenseVoice 识别。

第 231 项在打开收藏资料后，目录选中状态缺少 `aria-current="page"`。`9389efff` 在快速切换目录后打开阅读器的受控条件下复现并修复了该行为，macOS 和独立 Ubuntu 的相关四份测试各 7/7 通过。[资料目录复验](../../migrate-workbench-interface/evidence/material-library.md#快速切换视图后从阅读器返回)

## 5918b117 的 macOS 整轮回归

2026-11-30，从签署提交 `5918b117` 解出新版包，冻结离线安装、构建并运行 `node tests/community/run-suite.mjs --serial`。504 项中通过 501，失败 1，跳过 2，取消 0，用时约 105 分钟。两项跳过是 Android Chrome 录音及本地 SenseVoice 识别。

第 232 项等待批量登记的「核对原操作结果」按钮超时。同一候选单独复跑通过，另一次加入请求阶段诊断并与检索摘录并行复跑，两项均通过。整轮保留该超时结果。之后的 `9389efff` 在 macOS 和独立 Ubuntu 各通过包含该用例的 7 项资料回归。[批量登记记录](../../migrate-workbench-interface/evidence/employee-search-batch.md#2026-11-30--核对原结果入口的回归超时) · [资料目录与邻近回归](../../migrate-workbench-interface/evidence/material-library.md#快速切换视图后从阅读器返回)

## 9389efff 的 macOS 整轮回归

2026-11-30，从签署提交 `9389efff` 解出新版包，冻结离线安装、构建并运行 `node tests/community/run-suite.mjs --serial`。504 项中通过 501，失败 1，跳过 2，取消 0，用时约 80 分钟。跳过的是 Android Chrome 录音和需要固定模型的 SenseVoice 本地识别。这两项随后在 `7ca3ab0e` 的运行源码上各有实测。[Android 合成录音和本地转写](release-browser-regression.md#7ca3ab0e-的本地语音复验)

第 67 项在核对一条回复中断的原消息时超时。同一构建单独复跑所在文件通过 8/8。随后用受控历史响应另行复现输入框在鼠标按住期间移位、松开没有触发回执核对的问题。`a8c78350` 修正该行为。资料目录第 231 项和批量登记第 232 项在本轮均通过。[输入框与回执复验](../../migrate-workbench-interface/evidence/prompt-rejection.md#首条历史消息到达时核对回执)

## 7ca3ab0e 的 Ubuntu 整轮回归

2026-11-30，独立 Ubuntu arm64 从签署提交 `7ca3ab0e` 提取新版包，冻结离线安装、构建并运行 `node tests/community/run-suite.mjs --serial`。504 项中通过 499，失败 3，跳过 2，取消 0，用时约 79 分钟。跳过的是 Android Chrome 录音与需要固定模型的 SenseVoice 识别。同一运行源码的这两项已有专项实测。前一 Ubuntu 候选失败的资料目录第 231 项通过。[本地录音实测](release-browser-regression.md#7ca3ab0e-的本地语音复验)

| 失败项                                 | 后续实测                                                                                                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 232 · 员工资料批量登记等待名单重试     | 明确安排后台刷新与手动重试的顺序后，macOS、Ubuntu 的资料专项各 7/7 通过。[测试时序](../../migrate-workbench-interface/evidence/employee-search-batch.md#后台重读与本人重试的顺序)                                                             |
| 286 · 提交监听 Node 的私人主聊返回 409 | 在受控复验中暂扣环境资料时返回 `environment_profile_pending`。等原环境资料登记后用原请求提交，只产生一条消息。两端模型专项各 5/5 通过。原整轮日志没有记录 409 的错误码。[监听就绪复验](listener-private-inputs.md#监听连接就绪与环境资料登记) |
| 297 · 项目对话目录重试后少了第二页     | 两端复现后台刷新期间重试只取第一页。`8cb6055f` 保留原请求范围，修复后七个相关用例在两端均通过。[项目对话分页](../../migrate-workbench-interface/evidence/project-conversations.md#第二页重试期间刷新第一页)                                   |

## 25b77fe3 的 macOS 整轮回归

2026-11-30，从签署提交 `25b77fe3` 提取新版包，冻结离线安装、构建并运行 `node tests/community/run-suite.mjs --serial`。504 项中 502 项通过，两个条件用例跳过，零失败、零取消，耗时 91 分 36 秒。全量通过了员工资料批量登记、监听 Node 与项目对话目录等此前复查项。

整轮跳过 Android Chrome 录音和需要固定语音模型的 SenseVoice。两者此前在另一个候选用本地设备条件分别实测。[7ca3ab0e 的本地语音复验](release-browser-regression.md#7ca3ab0e-的本地语音复验)

## 8cb6055f 的 Ubuntu 整轮回归

2026-11-30，从签署提交 `8cb6055f` 提取新版包，在独立 Ubuntu arm64 构建并串行运行社区版常规套件。504 项中 502 项通过，零失败、零取消，退出码 0，用时 87 分 20 秒。条件跳过为 Android Chrome 录音和需预先准备固定语音模型的 SenseVoice。结果对应此提交，后续的项目里程碑实现另行验证。[本地语音实测](release-browser-regression.md#7ca3ab0e-的本地语音复验)

## cc4d8424 的 macOS 整轮回归

2026-11-30，从签署提交 `cc4d8424` 提取新版包并运行串行社区版套件，命令退出码为 0。506 项中 504 项通过，零失败、零取消，用时 93 分 17 秒。跳过 Android Chrome 录音与需预先准备固定模型的 SenseVoice。后续阶段成果、调整申请和复盘的证据见各自专项记录。[本地语音实测](release-browser-regression.md#7ca3ab0e-的本地语音复验) · [阶段成果](project-milestone-delivery.md) · [复盘提交](project-retrospective.md)

## 4023ec56 的执行小组和成果翻页复查

macOS 串行整轮的第 25 项在任务已提交报告后，等待「执行小组」内的已完成清单超时。同一独立构建原样重跑 `assistant-report.test.mjs` 和 `execution-team-browser.test.mjs`，4/4 通过，用时 83.3 秒。

Ubuntu 在较早的 `82f119d5` 整轮第 317 项等待申请下一页副本的请求时超时。逐文件核对 `4023ec56` 的社区包和测试，并重建工作台后单独运行 `project-outputs.test.mjs`，1/1 通过，用时 23 秒。两次整轮的超时原因仍待定位，原整轮结果继续按各自候选保留。[项目成果与固定版本](../../migrate-workbench-interface/evidence/project-outputs.md)

随后在 Firefox 用受控时序分别复现这两种表现。「执行小组」按钮会被迟到的执行配置推离原按压点，项目成果的「显示更多」会在按住期间被刷新禁用。两处修复重跑同一时序，macOS 与 Ubuntu 五份关联用例各通过 7 项。[执行小组](../../migrate-workbench-interface/evidence/execution-team-panel.md#在配置到达时打开原清单) · [成果翻页](../../migrate-workbench-interface/evidence/project-outputs.md#按住显示更多期间开始刷新)

## 82f119d5 的独立 Ubuntu 整轮结果

2026-11-30，独立 Ubuntu arm64 从 `82f119d5` 构建后完成社区版全套用例。共 511 项，通过 505、失败 4、跳过 2、取消 0，用时 121.6 分钟。跳过项为 Android 浏览器录音和需预先准备模型的本机 SenseVoice 识别。[设备侧语音复验](release-browser-regression.md#4023ec56-的本地语音和-android-录音)

- 两项旧 Node 协议测试发现握手能力超过该版本的限额。`4104574c` 修复后，macOS 与独立 Ubuntu 均通过包含旧协议测试的 12 项联合验收。[兼容性复验](project-retrospective.md)
- 项目成果分页超时，后续复现为按住按钮时刷新抢占。`8787c231` 修复并在两端重跑。[成果翻页](../../migrate-workbench-interface/evidence/project-outputs.md#按住显示更多期间开始刷新)
- 工作台文案清单发现两个里程碑分页入口缺少翻译。当前分支修复后，macOS 与独立 Ubuntu 验证成果和报告的分页、日常键盘操作及工作台文案检查，各通过 4 项。[翻页选择成果和报告版本](project-milestone-delivery.md#翻页选择成果和报告版本)

## 过滤测试目录中的文件系统元数据

2026-11-30，独立 Ubuntu 的一次 `84ac5ba1` 回归从 macOS 同步文件后，发现 14 个 `._*.test.mjs` AppleDouble 文件被误当作套件执行。停止该次运行，移除临时检出里的这 14 个伴随文件。该日志保留为环境故障记录。

在仓库测试中用二进制伴随文件复现错误。社区套件入口仍发现新加入的测试文件，同时跳过隐藏文件。分片和安装套件继续按各自范围发现测试，真实测试失败时命令仍返回失败。仓库入口用例 2/2 通过。[回归用例](../../../../scripts/tests/community-suite.test.mjs)

## 4023ec56 的 macOS 整轮结果

2026-11-30，macOS 从冻结的 `4023ec56` 运行完社区版全套用例，共 513 项，通过 508、失败 3、跳过 2、取消 0，约 107 分钟。两项跳过为 Android 浏览器录音和需独立准备模型的本机 SenseVoice 识别。[补测记录](release-browser-regression.md#4023ec56-的本地语音和-android-录音)

- 助手任务的「执行小组」清单被配置刷新移离按压位置。`8787c231` 修复后已在两端复验。[执行小组按压时刷新](../../migrate-workbench-interface/evidence/execution-team-panel.md#在配置到达时打开原清单)
- 计划交接用例退出时仍有浏览器拦截回调在读取已关闭的上下文。`d8baef0f` 修正用例收尾顺序，两端相关测试各 6/6 通过。[计划交接回归](../../migrate-workbench-interface/evidence/plan-handoffs.md#交接用例结束时等待拦截请求)
- 成果版本列表和任务报告选择器缺少分页翻译。`84ac5ba1` 修复后，翻页和文案检查在两端通过。[里程碑翻页](project-milestone-delivery.md#翻页选择成果和报告版本)

## d8baef0f 的独立 Ubuntu 整轮结果

2026-11-30，在独立 Ubuntu arm64 核对签署提交 `d8baef0f` 的 2,187 个源文件及构建输入，使用冻结检出执行 `node tests/community/run-suite.mjs --serial`。TAP 完成 513 项，511 通过、零失败、零取消、2 项跳过，耗时约 85 分 25 秒。跳过的是 Android Chrome 录音和需预先准备固定模型的本机 SenseVoice。[设备侧语音实测](release-browser-regression.md#4023ec56-的本地语音和-android-录音)

本机 SSH 包装脚本在 TAP 完整输出后试图写入 zsh 的只读变量 `status`，外层退出码为 1。上面的通过数来自测试运行器的终态。后续工作台修正分别核对实际提交。

## 431c815b 的独立 Ubuntu 整轮结果

2026-11-30，从 `431c815b` 的冻结检出运行社区版串行回归。513 项中 503 项通过、8 项失败、2 项跳过，零取消，用时 1 小时 40 分 48 秒。两项跳过需要 Android Chrome 或本地 SenseVoice。[设备语音补验](release-browser-regression.md#1f13adbb-的本地语音复验)

- 跨标签审批、员工档案焦点和窄屏记录操作各失败一项，修正后在后续构建分别复验。[审批及档案](release-browser-regression.md#1f13adbb-的-ubuntu-浏览器复验) · [窄屏记录](../../migrate-workbench-interface/evidence/record-conversation-input.md#窄屏记录正文的可操作区域)
- HTML 和 Office 用例等待撤销配对提示时，各匹配到隐藏文件树和当前页签中的两条同名提示。在 `3d2a50ea` 上观测到平台返回原电脑已撤销、文件页签已移除预览并显示状态。已把五类文件用例的提示断言限定到对应的可见文件页签，继续核对预览已移除。
- 另三项在图片设置滚动位置、切回 PDF 后重新渲染，以及工作簿绘制保存的数值时失败。使用 `3d2a50ea` 的可用高度修复与上述页签定位，HTML、图片、Office、PDF 和表格五份测试在 macOS 与独立 Ubuntu 各通过 6/6，零跳过。[HTML](../../../../tests/community/working-html-preview.test.mjs) · [图片](../../../../tests/community/working-image-preview.test.mjs) · [Office](../../../../tests/community/working-office-preview.test.mjs) · [PDF](../../../../tests/community/working-pdf-preview.test.mjs) · [工作簿](../../../../tests/community/working-spreadsheet.test.mjs)

## 3d2a50ea 的两端整轮结果

2026-11-30，macOS 和独立 Ubuntu arm64 从冻结的 `3d2a50ea` 串行运行社区版套件，各发现 513 项。macOS 通过 507、失败 5、跳过 1，耗时约 174 分钟。Ubuntu 通过 505、失败 6、跳过 2，耗时约 153 分钟。两端均无取消。macOS 跳过 Android 录音，Ubuntu 另跳过需要预先准备的 SenseVoice 模型识别。

- 两端失败的 HTML、图片、Office、PDF 和表格验收均在撤销配对后匹配了文件树和文件页签两条提示。该冻结候选尚未包含 `6e416843` 的限定方式。本节保留原测试失败。[撤权后的页签断言](../../../../tests/community/working-html-preview.test.mjs)
- Ubuntu 的项目对话目录在等待点击「加载更多」对应的第二页请求时超时。后续 `b3fe1312` 加入了按住按钮时刷新的受控回归。[项目目录复现与两端测试](../../migrate-workbench-interface/evidence/project-conversations.md#按住加载更多时刷新目录)

### cc858c08 的项目目录和文件浏览补测

在 `cc858c08` 对应的工作台构建上串行运行项目对话目录、HTML、图片和表格四项。macOS 通过 4/4，零跳过。与独立 Ubuntu 整轮并行的专项运行通过项目目录，HTML 和图片在打开大文件后切回原页签时超时，表格达到 125 秒用例时限而取消。现象与旧候选的撤权提示定位重复不同。

在 Ubuntu 增加临时鼠标事件观察后，HTML 复验记录按下、松开和点击均落在报告页签，切换后的报告正文、原始下载和撤权检查通过。图片复验停在初次打开对话，浏览器等待整页加载达到 12 秒，尚未执行页签切换。原专项失败保留。[HTML 验收](../../../../tests/community/working-html-preview.test.mjs) · [图片验收](../../../../tests/community/working-image-preview.test.mjs) · [表格验收](../../../../tests/community/working-spreadsheet.test.mjs)

图片用例改在初始文档就绪后按原条件等待对话、工作台标题及背景工作控件。macOS 和 Ubuntu 使用同一份修正后的用例各通过 1/1，均无跳过。Ubuntu 的额外鼠标观察确认按下、松开和点击均落在原图片页签，切换后恢复原缩放设置。表格用例不改代码单独复测通过，核对已保存的公式值、工作表和撤权。两项联合诊断共 2/2 通过，耗时约 61 秒。

## 41740bdb 的 macOS 整轮与专项复验

2026-11-30，从冻结提交 `41740bdb` 串行运行常规社区版套件。513 项中通过 509、失败 2、超时取消 1、跳过 1，用时 2 小时 45 分 3 秒。Android Chrome 录音按设备条件跳过，本地语音识别已执行。以下复验使用相同或其后构建，保留各自的运行结果。

macOS 冻结候选 `41740bdb` 的整轮在第 210 项本地技能采用达到 95 秒用例时限，第 233 项员工批量登记等待已登记状态时超时。2026-11-30，使用 `d57dc69d` 对应的工作台构建和原样的两份用例串行复验，3/3 通过，零跳过，用时 91.8 秒。技能在隔离安装取回固定版，员工只读取绑定文件。资料登记核对取消未开始的项以及找回已存在的登记。两次原超时仍随冻结候选保留。[技能采用](../../../../tests/community/local-skill-adoption.test.mjs) · [批量登记](../../../../tests/community/material-search-batch-browser.test.mjs)

同一整轮第 489 项在放行本人显示设置后，等待越南语快捷键面板超时。用原 `41740bdb` 冻结检出及已构建工作台，按用例名原样单独重跑，1/1 通过、零跳过，用时 13.2 秒。重构检出的同项也通过。整轮超时原因仍待定位，原失败保留。[快捷键按压期间加载设置](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在设置读取期间打开快捷键面板)

`f71fa554` 已加入资料登记核对按钮在窄屏和桌面之间切换时的真实鼠标回归。两端各跑通资料库、批量登记、登记接口和检索摘录共七项。该候选的整轮仍按独立输出登记。[员工资料窄屏回归](../../migrate-workbench-interface/evidence/employee-search-batch.md#在窄屏核对原批次)

## 912c16e9 的草稿入口复验

macOS 整轮第 350 项等待草稿名称超时，冻结检出原样单独重跑 1/1 通过，用时 85.3 秒。在更新的候选中，通过鼠标按下后改变页面宽度，分别复现首页草稿入口和助手回复草稿入口丢失点击。两处修正后，复验继续核对冲突、采用回执及原回复的固定正文。[复现与两端验收](../../migrate-workbench-interface/evidence/first-work.md#草稿入口在鼠标按下后移位)

## 912c16e9 的独立 Ubuntu 整轮

2026-11-30，独立 Ubuntu arm64 串行执行 `912c16e9` 的 513 项。通过 509 项，失败 2 项，按设备及语音模型条件跳过 2 项，零取消，用时 2 小时 14 分 58 秒。两项失败均保留原回执。

- 第 508 项在从纯文本 CSV 回到 XLSX 页签时等待表格。原环境单独复跑在更早的 TSV 绘制步骤超时。随后加入指针、活动页签、解析 Worker 和已绘制文字的临时诊断，保持原操作及断言，两次均通过，分别用时 132.4 秒和 46.8 秒。两种超时的原因仍待定位。[表格浏览器用例](../../../../tests/community/working-spreadsheet.test.mjs)
- 第 512 项从全局搜索打开消息目录时等待路由。冻结检出单独重跑 1/1 通过，零跳过，用时 77.9 秒。之后受控复现布局移位时丢失点击，修复后 macOS 和 Ubuntu 的四项搜索回归均通过。[复现与两端回执](../../migrate-workbench-interface/evidence/workspace-search.md#按下消息搜索时改变窗口宽度)

下一候选 `f71fa554` 首次准备时，冻结离线安装遇到缓存里缺少 ESLint 依赖，测试尚未开始。保留原日志，从同一归档再次核对全部 3,658 个 Git 对象和权限。使用原冻结锁补齐缺失的依赖，构建通过并启动整轮，结果另行记录。

## 912c16e9 的 macOS 整轮

2026-11-30，macOS 串行执行同一冻结候选的 513 项，511 项通过、1 项失败、1 项按 Android Chrome 设备条件跳过、零取消，用时 2 小时 45 分。失败的是第 350 项草稿入口。出错候选原样复跑通过，后续候选也通过了针对布局移位的回归。Ubuntu 同轮超时的第 508 项表格切换和第 512 项搜索在本轮均通过。[草稿入口复验](#912c16e9-的草稿入口复验) · [独立 Ubuntu 原始结果](#912c16e9-的独立-ubuntu-整轮)

## f71fa554 的任务卡审批复验

2026-11-30，独立 Ubuntu 整轮第 75 项等待错误审批响应的提示超时。用同一冻结检出、原时限单独重跑，1/1 通过。另在 macOS 临时复现一次性模拟响应遇到页面刷新。Firefox 取消了第一次读取，下一次拿到真实的原审批，旧测试仍在等错误提示，出现同一超时。整轮当次未记录请求先后。

测试现在主动触发刷新，并持续返回同一份错配响应，直到页面拒绝它。随后从原执行详情重试，核对真实的审批编号、完整参数与摘要。macOS 和 Ubuntu 专项各通过 1/1。该调整只涉及测试夹具。[跨标签页审批与长参数](../../../../tests/community/conversation-task-cards.test.mjs)

## f71fa554 的 macOS 整轮

2026-11-30，从 `f71fa554` 完整归档离线安装和构建，在 macOS 运行 `node tests/community/run-suite.mjs --serial`。513 项中 512 项通过、零失败、零取消，按 Android Chrome 设备条件跳过 1 项，用时 2 小时 12 分 3 秒，退出码为 0。原草稿入口、试搜、XLSX 页签返回和消息搜索用例在该轮通过。随后 `d23a687b` 已完成 3,660 个 Git 对象摘要和权限核对、冻结离线安装及构建，并开始串行回归。[候选制品](community-source-package.md#612b354d-的关键词试搜候选)

## d23a687b 的 Android 网页录音

2026-11-30，使用独立冻结检出的 `d23a687b`、Android 模拟器上的 Chrome 124、准备好的本地 SenseVoice 模型及一段合成录音复验网页录音。首次 Chrome 调试端点不可用，测试未运行。重启该临时浏览器并确认调试端点可用后，专项通过 1/1，零跳过、零失败，用时 93.7 秒。这是设备专项的独立回执。[Android Chrome 录音用例](../../../../tests/community/web-voice-browser.test.mjs)

## f71fa554 的独立 Ubuntu 整轮

2026-11-30，独立 Ubuntu arm64 串行执行 `f71fa554`。513 项中通过 508 项、失败 3 项、零取消，Android Chrome 网页录音与需预先准备固定模型的 SenseVoice 各跳过一项，用时 1 小时 51 分 43 秒，退出码为 1。

- 第 75 项跨标签页审批使用的一次性错配响应遇到刷新会被浏览器取消，后续候选已改进夹具并通过该项的独立复验。[审批复验](#f71fa554-的任务卡审批复验)
- 第 229 项在关键词试搜时等不到结果。后续候选修正了权限刷新期间失去已经按下的点击，并在两端通过受控复验。[试搜复现与修正](../../migrate-workbench-interface/evidence/keyword-index.md#按下开始试搜后刷新权限)
- 第 506 项打开超限 PDF 后切回已加载的报告页签，等待首张可读文字 12 秒超时。原冻结检出单独复跑时更早一步，等待报告页签 12 秒超时。保留原动作和时限，增加指针、选中页签及渲染状态的失败采集后，两次专项各通过 1/1，未取得新的失败现场。原因仍待定位。[PDF 浏览器验收](../../../../tests/community/working-pdf-preview.test.mjs)

## d23a687b 的原 API 工作续办复验

2026-11-30，独立 Ubuntu 整轮第 158 项在核对已经受理的续办请求时等候浏览器响应超时。冻结候选单独复跑 1/1 通过，用时 39.9 秒。控制原工作详情在鼠标按下后返回，修正前可复现同样的 12 秒超时。修正和原请求号核对见[工作台验收](../../migrate-workbench-interface/evidence/external-work-detail.md#原工作详情在按下核对按钮后到达)。保留整轮失败回执。

## d23a687b 的计划交接复验

独立 Ubuntu 整轮第 273 项的浏览器拦截回调报错。保留原日志，改用实际 HTTP 服务暂停详情后，两端专项各通过 4/4。交接接口和工作台代码未改。[失败与实测](../../migrate-workbench-interface/evidence/plan-handoffs.md#在-http-服务端暂停计划详情)

## d23a687b 的员工工具授权复验

macOS 整轮第 342 项等候提交超时，冻结版本原用例单独复跑通过。随后在保持原清单刷新在途时改变布局，复现按钮按下后移位导致未提交。修正后两端专项各通过 5/5，仍核对提交的原工具和账号以及定义变化后的撤权。[受控复现与实测](remote-mcp-inventory.md#授权按钮在按下后移位)

## d23a687b 的显示设置复验

macOS 整轮第 480 项等待待办计数响应超时，冻结候选的原用例单独复跑通过。回归现在直接核对原设置请求及后续修订，保留待办计数仍在读取的场景。[直接核对设置读取的完成](../../migrate-workbench-interface/evidence/display-settings.md#直接核对设置读取的完成)

## d23a687b 的 macOS 整轮

2026-12-01，从冻结 Git 归档离线安装并构建后，串行社区套件以 1 退出。513 项中 508 项通过，3 项失败，零取消，Android Chrome 录音与需预先准备固定模型的 SenseVoice 各跳过一项，用时 2 小时 19 分 36 秒。

- 第 342 项员工工具授权和第 480 项显示设置的独立复验见对应记录。[员工工具授权](#d23a687b-的员工工具授权复验) · [显示设置](#d23a687b-的显示设置复验)
- 第 506 项从超限文件回到报告时，报告第一页的可选文字在 12 秒内未出现。与此前 Ubuntu 失败的等待位置相同。本轮日志未记录当时选中的页签或 Worker 状态。后续复验捕获实际点击落在报告页签内部的关闭按钮上。[PDF 点击现场与复验](../../migrate-workbench-interface/evidence/environment-pdf-preview.md#点击落在页签的关闭按钮)

随后在 macOS 从 `389f0979` 归档核对 3,660 个 Git 文件及权限，冻结离线安装并构建通过，该归档的串行测试已启动。`687ae3df` 使用同版产品源码并含显示设置的测试调整，独立 Ubuntu 已校验该归档，待原轮结束后接续。[同版发行候选](community-source-package.md#389f0979-的员工工具授权候选) · [手机与本地转写](release-browser-regression.md#389f0979-的手机录音与本地转写)

## d23a687b 的独立 Ubuntu 整轮

2026-12-01，从冻结 Git 归档在独立 Ubuntu arm64 串行运行 513 项。通过 509 项，两项失败，零取消，Android Chrome 录音和固定版 SenseVoice 各按条件跳过一项。用时 1 小时 56 分 32 秒，退出码为 1。第 158 项的外部续办和第 273 项的计划交接均已有后续专项复验。该轮第 506 项 PDF 回到原报告、保留缩放及撤销原环境配对通过。[原外部续办](#d23a687b-的原-api-工作续办复验) · [计划交接](#d23a687b-的计划交接复验) · [PDF 复查](../../migrate-workbench-interface/evidence/environment-pdf-preview.md#macos-同位置超时复查)

## 687ae3df 的独立 Ubuntu 构建恢复

完成 `687ae3df` 的冻结离线安装后，首次构建在 Vite 生成分块时退出 137。Ubuntu 内核记录系统内存不足并终止构建进程，该轮测试尚未开始。保留首次构建日志及上轮的完整源码包和 TAP，清理已结束候选可重建的依赖目录，再用同一检出及冻结依赖重建。此次构建通过，OOM 计数保持为 1。启动前重新核对 3,660 个 Git 文件和权限，并逐项核对 699 个工作台文件与本机发行包一致。随后开始串行社区回归。[同版组件的发行验收](community-source-package.md#389f0979-的员工工具授权候选)

## 389f0979 的续办核对超时

2026-12-01，macOS 整轮第 158 项在等待刷新后的原工作续办响应时超过 12 秒。冻结构建加观察后独立复跑四次均通过。补入用例的诊断已通过正常执行和一次人为禁用指针捕获的失败验证。该项仍按整轮失败记录，保留原始 TAP。[复查与诊断](../../migrate-workbench-interface/evidence/external-work-detail.md#389f0979-的整轮超时复查)

## 389f0979 的记忆版本比较超时

2026-12-01，macOS 整轮第 311 项在等待第二次「重试」入口时超过 15 秒。相同构建在专项中复验通过。更新版测试分别等待两次错误读取及其对应的提示，双系统联验各通过 3/3。整轮保留原失败。[逐次请求与回执](../../migrate-workbench-interface/evidence/project-memory-sharing.md#逐次区分比较请求的错误回执)

## 687ae3df 的私人偏好核对超时

2026-12-01，独立 Ubuntu 整轮第 319 项在等待原保存的只读回执时超过 12 秒。原冻结构建单跑通过。两端另在打开抽屉时暂停记忆列表读取，核对已保存与未送达两种请求状态，各通过 1/1。保留整轮失败，超时原因尚未确认。[原请求复验](../../migrate-workbench-interface/evidence/project-context-memory.md#本人列表刷新期间核对原保存)

## 389f0979 和 687ae3df 的整轮结果

macOS `389f0979` 508 通过、3 失败、2 跳过、0 取消，共 513 项，退出码 1，用时 96 分 11 秒。续办回执和记忆版次比较的超时见上文；第 506 项在从超大 PDF 切回已打开的报告页签后，未看到原报告首页文字。

独立 Ubuntu `687ae3df` 510 通过、1 失败、2 跳过、0 取消，共 513 项，退出码 1，用时 86 分 44 秒。唯一失败为上文的私人偏好保存回执。相同整轮中的 PDF、续办、记忆版次比较皆通过。

两轮均跳过 Android 实机及本地 SenseVoice 模型用例，同版产品的独立实机与本地模型专项另有记录。原始 TAP 统计及失败不以专项通过替代。[实机和模型专项](release-browser-regression.md#389f0979-的手机录音与本地转写)

## 1ee7ae1f 的跨平台整轮启动

同一签署提交的源码归档分别在 macOS 和独立 Ubuntu 校验 SHA-256、3,666 个 Git 文件及权限。两边都以冻结锁文件离线安装并从源码构建，随后各自启动串行社区回归。新增的断线目录回归及两种跨主机连接方向的结果已有独立记录。整轮在此留档时尚未结束。[跨主机控制和文件](cross-host-node.md)

两边分别串行复跑旧候选整轮遇到的四条浏览器路径，包括外部续办回执、跨项目记忆比较、私人偏好保存回执，以及从受损或超大 PDF 切回已打开的报告。macOS 4/4，用时 248.6 秒，独立 Ubuntu 4/4，用时 220.7 秒，均零跳过。PDF 用例通过原报告页签的标题切换，再逐项核对原正文和缩放状态。[外部续办](../../../../tests/community/external-employee-browser.test.mjs) · [记忆比较](../../../../tests/community/project-memory-sharing-browser.test.mjs) · [偏好保存](../../../../tests/community/project-private-preferences.test.mjs) · [PDF 原页签](../../../../tests/community/working-pdf-preview.test.mjs)

同一构建的两端平台测试各 8/8、Node 协议与 SDK 各 11/11、Temporal 历史回放各 5/5，全部零跳过。仓库工作树运行 `pnpm test:repo` 通过 25/25，以 `0a13f393` 为基线的质量检查覆盖 3,241 个文件并通过。[最新阶段成果复验](project-milestone-delivery.md) · [同版发行包](community-source-package.md#1ee7ae1f-的-node-断线处理候选)

Ubuntu 整轮第 319 项在第二个标签页打开偏好时缺少读取请求。已复现项目记忆结果挪动鼠标按下的按钮，并修复其释放行为。同一用例的撤回确认也增加了刷新和条目版次核对。两端专项各通过 5/5。该整轮第 319 项保留原失败。[原步骤的重现与实测](../../migrate-workbench-interface/evidence/project-context-memory.md#项目记忆刷新时打开个人偏好和撤回记忆)

独立 Ubuntu 整轮结束，共 513 项，510 通过、1 失败、2 跳过，零取消，退出码 1，用时 109 分 29 秒。失败为上文第 319 项。该轮保留原始结果。

macOS 同版整轮结束，共 513 项，510 通过、1 失败、2 跳过，零取消，退出码 1，用时约 141 分钟。唯一失败为旧复盘用例等待期间被单独终止。修正后的复盘专项已在两端通过，整轮保留原结果。[复盘等待和复验](project-retrospective.md#目标重查与采纳回执)

## bb718a28 的独立 Ubuntu 整轮

从 `bb718a28` 的完整 Git 归档以冻结锁文件安装和构建，独立 Ubuntu arm64 串行回归共 513 项，511 通过、0 失败、2 跳过，退出码 0，用时 87 分 1 秒。跳过项是 Android Chrome 录音和预置 SenseVoice WAV 识别，此轮没有覆盖。此构建覆盖私人偏好刷新及有界的复盘验收回执。[同版源码包与本机安装](community-source-package.md#bb718a28-的构建和本机安装复验) · [复盘采纳与断线](project-retrospective.md#目标重查与采纳回执)

## 588f81ca 的回执专项与后续整轮

2026-12-01，受管脚本协议 18 的写入回执在 macOS 和独立 Ubuntu 各通过 2/2。外部 API 工作的原请求续办和交付共各通过 2/2。macOS 首轮本地脚本在等待执行器时失败，原用例复跑 2/2 通过。Ubuntu 首轮已批准 MCP 业务动作超过测试时限，单独复跑 1/1 通过。两端均核对脚本执行无审批和平台业务动作保留原批准规则。[工具验收](managed-tool-isolation.md#固定版脚本核对远程-mcp-写入回执) · [续办实测](../../migrate-workbench-interface/evidence/external-work-detail.md#在原详情刷新之后松开鼠标)

同一签署提交的完整归档已校验 SHA-256，两端整轮排在各自的旧候选之后。此前 `6c3b009b` 的 macOS 整轮已出现外部续办超时，原运行结果单独留存。新整轮及正式运行组合继续跟踪。[产品源码包构建](community-source-package.md#0c0e1b4d-的受管脚本回执候选)

仓库回归 `pnpm test:repo` 25/25 通过。以 `0a13f393` 为基线的质量检查覆盖 3,251 个文件并通过。OpenSpec 严格校验通过 7 项，文档链接和锚点检查未发现失效。

## 5a71c133 的阶段成果回执与排队整轮

2026-12-01，macOS 和独立 Ubuntu arm64 分别核验同一份完整 Git 归档的 SHA-256，并用该候选替换仍在排队、尚未建立检出目录的 `588f81ca` 整轮。先前已经运行的 `6c3b009b` macOS 整轮和 `5cd18a31` Ubuntu 整轮继续运行。新候选按两端的当前进程编号顺序启动。源码包和最终阶段成果的两端专项已另验。[同版源码包](community-source-package.md#5a71c133-的阶段成果回执候选) · [原回复和固定报告](../../migrate-workbench-interface/evidence/conversation-object-receipts.md#从项目原回复打开已送审成果)

## 6c3b009b 的 macOS 整轮结果

2026-12-01，签署提交 `6c3b009b` 的 macOS 串行回归结束。513 项中 509 项通过，2 项失败，2 项按条件跳过，零取消，用时约 110 分 42 秒。第 158 项是已经单独定位的网页续办超时。[续办用例复验](../../migrate-workbench-interface/evidence/external-work-detail.md#在原详情刷新之后松开鼠标)

第 464 项 Firefox 录音用例在测试 PostgreSQL 启动前失败。锁定版 Testcontainers 抛出 `Expected Reaper to map exposed port 8080`，用例尚未进入浏览器。数据库夹具沿用既有的至多三次尝试，仅对这条精确错误清理本次命名容器后重试。注入一次及连续三次该错误，分别验证恢复和原错误保留。macOS 串行运行夹具和网页录音两份用例，4 项通过，Android Chrome 按环境条件跳过 1 项，用时 39.7 秒。[夹具回归](../../../../tests/community/fixture-cleanup.test.mjs) · [实际 Firefox 录音](../../../../tests/community/web-voice-browser.test.mjs)

独立 Ubuntu arm64 使用相同夹具文件复验，三项夹具检查和 Firefox 录音均通过。Android Chrome 仍按未接入测试设备跳过。

## 424b74e1 的交接撤回专项

2026-12-01，macOS 整轮第 185 项达到 90 秒测试上限。按原用例名称从冻结构建独立复验，macOS 1/1 通过，用时 12.1 秒，Ubuntu arm64 1/1 通过，用时 27.4 秒，均无跳过。已核对分块之间撤回后，未收齐的文件没有进入接收员工的执行。整轮仍保留原超时，专项结果尚不能定位超时原因。[交接撤回用例](../../../../tests/community/handoff-material.test.mjs)

同轮第 369 项在 PostgreSQL 测试夹具启动时出现 `Expected Reaper to map exposed port 8080`，没有进入浏览器。用同一冻结构建按名称单独复验侧聊选段、历史和回带原回执，macOS 1/1 通过，零跳过，用时 45.8 秒。整轮保留最初的夹具失败。[侧聊用例](../../../../tests/community/side-chats-browser.test.mjs)

同一提交的 Ubuntu 整轮第 282 项超过预设页用例的 90 秒上限。未更改用例和时限，从原构建单独复跑 1/1 通过，零跳过，用时 17.6 秒。整轮时限内停在哪一步尚无记录。[预设页用例](../../../../tests/community/preset-section.test.mjs)

### PostgreSQL 夹具等待共享清理进程的端口

锁定的 Testcontainers 在 Docker 列出运行中的 Reaper、但尚无映射端口时中止启动。macOS 第 369 项的失败用时约 1.3 秒。夹具对于这条错误改为在 1、2、4 秒后重试，每次先清理本次试图创建的数据库。第四次还收到错误时保留该错误并退出。其他两类已知瞬时错误沿用三次尝试，普通初始化错误仍立即失败。按三次缺少端口、第四次正常的顺序注入错误，原夹具无法到达第四次。另覆盖第四次仍失败时的退出与清理。[夹具与具体断言](../../../../tests/community/fixture-cleanup.test.mjs)

macOS 和独立 Ubuntu arm64 串行运行 `fixture-cleanup.test.mjs`、`side-chats-browser.test.mjs` 和 `web-voice-browser.test.mjs`。两端各 6 项通过，Android Chrome 录音依设备条件各跳过 1 项，用时 112.9 秒和 108.0 秒。Firefox 侧聊和本地语音均使用真实 PostgreSQL 夹具。Ubuntu 在运行前核对了测试归档摘要。[侧聊操作](../../../../tests/community/side-chats-browser.test.mjs) · [浏览器录音](../../../../tests/community/web-voice-browser.test.mjs)

交接撤回和预设页测试新增阶段记录，若未完成会报告最后进入的检查步骤。原测试时限及断言沿用。macOS 和独立 Ubuntu 按名称运行这两项，分别用时 46.9 秒和 60.1 秒，均 2/2 通过，零跳过。Ubuntu 在运行前核对了用例摘要。

### 424b74e1 的 macOS 整轮结果

2026-12-01，原冻结候选执行 `node tests/community/run-suite.mjs --serial` 退出码为 1。513 项中 509 项通过，1 项失败，1 项取消，2 项跳过，用时约 158 分 23 秒。第 185 项达到测试时限，被计为取消。第 369 项是上述 PostgreSQL 夹具启动失败。两项条件跳过分别为 Android Chrome 录音和使用外部提供合成录音的 SenseVoice 用例，原因是本轮未配置相应输入。单项复验已另记，整轮结果仍以本次报告为准。

### 424b74e1 的独立 Ubuntu 整轮结果

2026-12-01，在冻结候选运行同一串行命令，513 项中 509 项通过，1 项失败，1 项取消，2 项条件跳过，退出码为 1，用时约 139 分 5 秒。取消是上述第 282 项预设页超时。第 512 项 Firefox 已找到市场条目，但点击第二页条目在 10 秒内未完成。两项跳过仍是 Android Chrome 录音及需外部合成音频的 SenseVoice 用例。之后的当前候选专项在相同的搜索代码和用例上通过，第 512 项的原整轮结果保留。[W01 与当前候选复验](../../migrate-workbench-interface/evidence/page-acceptance/work-and-conversations.md#工作)

## 88434d87 的独立 Ubuntu 构建恢复

冻结归档的 SHA-256 及 3,680 个 Git 文件和权限通过核对，离线冻结安装成功。两次整仓构建都在 Vite 生成工作台产物时以 137 退出。虚拟机的内核日志各有一次工作台构建进程因内存不足被终止的记录。

比较候选和 `e51f452d` 的产品源码、部署文件、三个根清单及工作台构建配置，均无差异。在独立 Ubuntu 的同版工作台产物中，699 个文件逐项核对了和 macOS 相同的 SHA-256。将该目录复用于冻结候选，并再次核对文件数和摘要。用 `pnpm --filter @teloa/tool-executor --filter @teloa/worker... --filter @teloa/node... build` 构建其余组件，清理旧的 TypeScript 输出后启动串行社区回归。此轮 Linux 前端使用已核验的同版产物，最初两次构建失败保留。

### 88434d87 的草稿与群图片复验

独立 Ubuntu 整轮第 116 项在等待草稿预览的依赖项时超时。用当前同接口和浏览器控件记录实际请求，专项观察到原草稿版次的一次预览 POST 及 200 响应，取消、导出、检查包和接收端读取均通过，用时 16.5 秒。原整轮缺少预览请求与状态记录，超时原因尚未确定。[草稿文件验收](../../migrate-workbench-interface/evidence/draft-file-sharing.md)

第 168 项在暂扣首个群图片响应后，等待原图隐藏超时。以可控顺序重现已暂扣的请求被浏览器取消、更新的授权读取恢复同一张图。用例随后改为暂扣全部成功响应，验证连续核对期间隐藏及撤回后的 404；保留原整轮失败。[群图片与访问检查](../../migrate-workbench-interface/evidence/group-local-files.md#同一张图片有多次读权核对)

两端用 `46ef030b` 工作台与更新后的群图片用例联跑四份相关测试。macOS 和独立 Ubuntu 各通过 8/8，草稿预览使用与原整轮一致的用例。

### 88434d87 的 macOS 整轮结果

2026-12-01，冻结候选执行 `node tests/community/run-suite.mjs --serial` 以 0 退出，用时约 108 分钟。513 个顶层用例中 511 项通过、2 项按输入条件跳过，零失败或取消。TAP 的 514 项总数计入了一个已通过的嵌套用例。两项跳过分别为 Android Chrome 录音与需要提供合成 WAV 的 SenseVoice 识别。

### 88434d87 的独立 Ubuntu 整轮结果

2026-12-01，同一命令在独立 Ubuntu arm64 的退出码为 1，用时约 102 分 32 秒。513 个顶层用例中 508 项通过、3 项失败、2 项按上述条件跳过，零取消。原始 TAP 还包含一个已通过的嵌套用例。第 116、168 项的局部复验见上节。

第 503 项打开大 HTML 后，切回原 `report.html` 标签页，在 12 秒内未见之前选择的纯文本预览。同一冻结目录、构建和原用例单跑 1/1 通过，用时 22.8 秒，未复现超时原因。原整轮仍保留该项失败。[静态 HTML 用例](../../../../tests/community/working-html-preview.test.mjs)

## 46ef030b 的跨平台整轮准备

2026-12-01，从签署提交冻结完整 Git 源码，包括当前测试。归档 SHA-256 为 `dc9fd9df4a5855033cd94e5bcaa664498daad7d88122c728aa66227b85c33aa0`，macOS 和独立 Ubuntu 启动程序均核对摘要，再等各自的 `88434d87` 整轮退出。质量检查按 `88434d87` 比较基线，检查 17 个文件通过。OpenSpec 严格检查 7/7，仓库测试 25/25。[同版发行构建和安装](community-source-package.md#46ef030b-的工作台修复发行候选)

macOS 的前轮结束后，启动程序从归档核对 3,681 个 Git 条目及权限，在独立目录完成冻结离线安装和 `pnpm build`。随后用 `node tests/community/run-suite.mjs --serial` 启动整轮。Ubuntu 前轮退出后核对根清单，复用固定依赖文件，重新离线安装并构建其余组件。工作台使用从同一源码包构建且逐文件核验的 699 个产物。两端已各自启动新一轮回归。

macOS 第 76 项的原始失败及同版复验见[原消息下的交办回执归并](../../migrate-workbench-interface/evidence/conversation-object-receipts.md#原消息下的交办回执归并)。

Ubuntu 第 135 项未收到撤权后的原资料读取回执。原版复跑、控制鼠标位置的重现和两端修正验证见[按住资料标题后重新核对权限](../../migrate-workbench-interface/evidence/retrieval-excerpts.md#按住资料标题后重新核对权限)。

macOS 第 302 项在第一标签页保存项目名称后等新标题超时。以同一冻结工作台、后端和用例从独立目录重跑，1/1 通过，用时 40.0 秒。回归仍核对两个标签页的冲突草稿、原团队入口和待办里改派负责人。原始超时未在该次复验中重现。[项目目录用例](../../../../tests/community/project-directory-browser.test.mjs)

Ubuntu 第 222 项已取得私人对话页的登录态，等待草稿编辑框时超时，尚未撤下市场版本。使用同一冻结构建和未修改的 `market-draft-withdrawal.test.mjs` 在独立目录重跑，1/1 通过，用时 25.5 秒。实际覆盖取消草稿追加、已签名索引撤回、两份私人草稿保持原样、零新对话消息和零新团队。没有复现原超时。保留整轮结果。[市场版次撤回](../../migrate-workbench-interface/evidence/market-directory-navigation.md#草稿确认期间撤下市场版本)

Ubuntu 第 278 项在团队归档后等工作台显示归档状态超时。同版源码、平台和工作台的 `plan-schedule-summary.test.mjs` 单独重跑，2/2 通过，用时 46.8 秒。与较新构建在另一次切换时区时的超时分别留档，尚未确定共同原因。[调度摘要复验](../../migrate-workbench-interface/evidence/plan-schedule-summary.md#定时计划的所属团队和计划编号)

Ubuntu 第 283 项在预设的桌面测试页启动时达到用例时限。原源码单独复验通过，随后带阶段诊断的运行再次超时，位置为注入预设脚本。夹具改由浏览器读取本地资源。[预设测试页复查](../../migrate-workbench-interface/evidence/preset-settings.md#预设组件测试页初始化)

Ubuntu 第 315 项在原成果地址等待里程碑正文超时，第 320 项未等到私人偏好撤回的 POST 回执。用同一冻结构建和原用例从独立目录联跑这两条具体路径，2/2 通过，用时 43.5 秒。另控制错误版次和按钮移动进行复现并修正。原整轮日志没有证明这两处是同一原因。[成果版本读取](../../migrate-workbench-interface/evidence/conversation-object-receipts.md#历史成果返回另一版时重试) · [撤回按钮](../../migrate-workbench-interface/evidence/project-context-memory.md#撤回按钮按下后移动)

独立 Ubuntu 的临时盘余量降到约 128 MiB 时，将五份已结束、无活动进程使用的源码归档移到宿主机。每份均在迁移前后核对 SHA-256，原始日志留在 Ubuntu。临时盘随后复测约有 284 MiB 可用。继续使用原 PID 运行 `46ef030b` 整轮。磁盘余量与上述浏览器超时的因果关系尚未核实。

### Ubuntu 看板版本比较的浏览器超时

独立 Ubuntu arm64 的 `46ef030b` 整轮第 94 项在窄屏点击「采用新版本」时超时。Firefox 找到了可见、可用的单选项，日志停在执行点击。使用同一冻结源码及依赖，在独立目录以 `node --test --test-reporter=tap --test-concurrency=1 tests/community/dashboard-review.test.mjs` 补跑三次。第一次在最初通过 Enter 打开面板时超时，接下来两次均通过，分别用时 7.8 秒和 8.2 秒。通过项仍覆盖窄屏选择、变更本地修订后清空旧选项、恢复候选及无网络请求。尚未定位原超时原因，原始整轮结果保留。[B06 范围和取样](../../migrate-workbench-interface/evidence/dashboard-template-review.md)

### 46ef030b 的 macOS 整轮结果

`node tests/community/run-suite.mjs --serial` 运行完毕，退出码 1，用时约 103 分钟。513 个顶层用例中 508 项通过、3 项失败、2 项按条件跳过、零取消。TAP 的 514 项总数包括一个已通过的嵌套用例，两个跳过项为 Android Chrome 录音和需另供合成 WAV 的 SenseVoice 识别。

失败为上文第 76、302 项，以及再次发生在第 503 项的 HTML 标签切回超时。第 503 项在验证大文件不可直接预览后，点击原 `report.html` 标签，12 秒内未读到原先选择的纯文本。将原用例复制到独立目录，只增加失败时的指针事件、面板状态和文件请求诊断，从同一冻结后端和工作台构建独立运行三次，各通过 1/1，耗时约 58、37、31 秒。未复现超时，原始整轮结果保留。[HTML 文件预览流程](../../migrate-workbench-interface/evidence/environment-html-preview.md)

### 46ef030b 的独立 Ubuntu 整轮结果

`node tests/community/run-suite.mjs --serial` 以 1 退出，用时约 101 分钟。原 TAP 汇总为 513 项、501 通过、9 失败、1 取消及 2 条件跳过，含 1 个通过的嵌套用例。Office 预览进程被 `SIGKILL` 终止，未输出文件内用例结果。该机当轮内核也记录了内存不足并终止 Node 线程。第 503 项在与 macOS 相同的 HTML 切换步骤超时。第 504 项从过大的图片返回原图片标签时同样超时。HTML 路径已用连续切换定位，并纳入专项回归。[复现与修正](../../migrate-workbench-interface/evidence/environment-html-preview.md#自动滚动时回到原标签)

另将五份已停用的工作台构建移到宿主机。逐一核对归档的 5,201 个文件与源摘要后，移除 Ubuntu 临时盘中的重复副本，实测可用空间由 116 MiB 增至 244 MiB。原整轮日志和两轮冻结源码、依赖及正式回归保留原位。

## 509a8173 的冻结构建与整轮准备

从签署提交 `509a8173` 冻结包含测试的 Git 归档，源码归档 SHA-256 为 `7bf4f9e0ce790665cb9427b7d8d23369fe686a41cf94bfbb4eec3dc1fe953026`。macOS 核对 3,682 个 Git 条目的内容和权限后，从新目录执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，均成功。Ubuntu 已核对源码归档、工作台产物归档及解包后 701 个工作台文件的 SHA-256。两端各自等 `46ef030b` 的串行进程退出后，再用本候选运行 `node tests/community/run-suite.mjs --serial`。

同一提交用 `pnpm community:pack` 生成正式源码包，SHA-256 为 `2d81593c0dd9c5b601e1f8171959d46af816851601311c15a263ea51cbe54605`。包内九个组件清单齐全，发行清单中的提交号、锁文件和团队目录摘要均吻合。将正式源码包解到另一个目录，离线冻结安装和构建均成功。重建的 701 个工作台文件与 Git 归档构建逐文件一致。

macOS 上一轮退出后，启动程序核对归档和工作台文件摘要，已从冻结目录启动 `509a8173` 的整轮回归。仓库回归 `pnpm test:repo` 25/25。使用冻结工作台构建、原版 `61192a3b` 的 Git 对象和固定 DSH Git 对象执行带新旧截图的来源检查，53 行均有新旧桌面与窄屏样本及迁入目标。66 处宿主注册中 42 处接入、14 处部分接入、8 处仅迁源码，旧宿主内部与其他版本各 1 处。[实际操作另见逐页证据](../../migrate-workbench-interface/evidence/source-inventory.md)

独立 Ubuntu 在 `46ef030b` 退出后核对新冻结源码和根清单，安装冻结依赖并完成其余组件构建。再次核对 701 个工作台文件后，已启动 `509a8173` 的串行整轮回归。

从同一正式源码包构建的镜像及正式启动结果见[按版本记录的发行包复验](community-source-package.md#509a8173-的发行镜像与正式启动)。

### Ubuntu 串行整轮结果

独立 Ubuntu arm64 完成 `node tests/community/run-suite.mjs --serial`，退出码为 1。TAP 合计 514 项，510 项通过、2 项失败、2 项按设备或模型条件跳过、零取消，用时约 107 分钟。保留原始失败。第 36 项在 Firefox 退出时失败，已在同版构建单独通过。第 66 项为原计划卡读回，后续保留同一计划的重试入口，`cf92ae44` 在 macOS 的三项相关复验通过。同一轮的两种 WSS 方向、Office 预览与末尾搜索均通过。跳过项为 Android Chrome 录音与已准备 SenseVoice 模型的本地识别。[看板复验](#eca63fac-的冻结构建与整轮准备) · [计划复验](../../migrate-workbench-interface/evidence/conversation-plan-cards.md#cf92ae44-的原计划与排期复验)

### macOS 串行整轮结果

同一个源码提交在 macOS 完成整轮，退出码为 1。TAP 合计 514 项，511 项通过、1 项失败、2 项按相同设备和模型条件跳过、零取消，用时约 123 分钟。唯一失败为第 412 项交接列表的浏览器重试，留存原始结果。修正后的测试等待实际点击才放行正确回执，已在后续冻结构建通过。[失败复现与修正](../verification.md#交接重试用例中的后台刷新)

## eca63fac 的冻结构建与整轮准备

包含文件标签修复的签署提交 `eca63fac` 已冻结。独立解包核对 3,683 个 Git 条目，执行冻结离线安装和默认构建。源码归档 SHA-256 为 `560ed82288145803c06896631603843a6e903ed8243d1899ea3778b824c7b5fc`。同一提交的正式源码包 SHA-256 为 `cf9006ebd2f4a44e859467879aa02422dd85e24250f50a169ada7b7245679ac6`。发行清单列出九个组件，根锁文件与团队目录摘要一致。另从正式源码包离线安装和构建，与 Git 归档构建逐文件核对 701 个工作台产物。

两端的启动程序均完成归档校验，并等待原 `509a8173` 进程结束后开始整轮。Ubuntu 的压缩归档先存放在磁盘，进入新一轮时才解到临时盘。原 `509a8173` 回归进程继续运行。

独立 Ubuntu 在 `509a8173` 回归期间记录了过低的可用内存，内核终止过 Firefox 内容进程。在该验收虚拟机内启用临时的 2 GiB 压缩交换后，Office 专项的监听 Node 文件传输通过 1/1，但浏览器用例在转换器的 WASM 初始化阶段超过 100 秒。该次专项没有新增内核内存终止记录。随后将八份停用的工作台构建归档到宿主机，逐个核对 7,001 个文件后移除远端重复副本，Ubuntu 临时盘可用空间由 168 MiB 增至 407 MiB。源码、测试日志及正在运行的整轮均保留原位。

`509a8173` 的第 36 项看板用例在整轮中因 Firefox 关闭失败。完成上述临时空间调整后，从相同冻结目录单独复跑该用例，1/1 通过，用时约 32 秒。单项结果保留两份看板定义的下钻与授权断言。

本候选的正式镜像、本机两种正式启动和断网开箱结果见[发行包复验](community-source-package.md#eca63fac-的发行包复验)。

## 87fa892a 的冻结构建与复验准备

从签署提交 `87fa892a` 冻结包含文件标签和计划卡重试修复的候选。Git 归档核对 3,683 个条目的内容及权限，SHA-256 为 `c9696ea7c9a483e4eea47b090f5772a58ea9e06071eb635b1acf189e6300b378`。正式源码包 SHA-256 为 `fc3de327f02f62b1402ab9032c8b3a3832830f17cbc7cfca944bf3d01be384f6`。发行清单的提交、九个组件、锁文件及团队目录摘要均已核对。两种归档分别离线安装和构建，逐文件核对 701 个工作台产物，两份构建与已在 Ubuntu 复验计划卡的构建一致。

macOS 和 Ubuntu 的启动程序均核对了新候选归档，仍等待各自正在执行的 `509a8173` 退出。确认 `eca63fac` 尚未启动整轮后，仅替换了两端的等待任务。保留已完成的 `eca63fac` 正式安装证据及 `509a8173` 的进程和原日志。

冻结工作台沿用独立 Git 对象核对 53 行的新旧桌面和窄屏样本、迁入目标及 74 个固定上游包。66 处原宿主注册的分类与上一候选一致。干净 Git 工作区执行 `pnpm test:repo` 通过 25/25。无 Git 元数据的裸归档试跑缺少三项仓库检查所需的 Git 索引，仓库检查结果采用干净工作区。按包运行的桌面浏览器结果见[日常工作验收](../../migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--87fa892a-的正式包桌面复验)。

同一源码包的四个镜像、两种正式安装及离线开箱见[发行包复验](community-source-package.md#87fa892a-的发行包复验)。

## cf92ae44 的冻结构建与复验准备

从签署提交 `cf92ae44` 冻结包含 Office 预览重试修复的候选。Git 归档核对 3,683 个条目的内容及权限，SHA-256 为 `4f63327fda4e60db4d348ec36f4a55bd495ff99e8ecc4b755f727b0ef472dca2`。`pnpm community:pack` 生成的正式源码包 SHA-256 为 `89f3f05a5909a12fe24076393dfc85bbab5a4f0f9b7d610c999846cde64e9aa6`。发行清单提交、九个组件、锁文件和随包团队目录摘要均吻合。两份归档在分开的目录执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，重建的 701 个工作台文件逐一吻合，也与 Ubuntu 的 Office 专项工作台产物一致。

干净 Git 工作区执行 `pnpm test:repo` 通过 25/25，`pnpm check:quality --base 0a13f393` 检查 3,259 个分支改动文件并通过。从冻结源码运行平台测试 8/8、Node 协议和 SDK 共 12/12。与原 Teloa 和固定 DSH Git 对象比对，53 行均有迁入目标与新旧两种视口的截图。66 处原宿主注册中 42 处接入、14 处部分接入、8 处仅迁源码，旧宿主内部和其他版本各 1 处。逐页真实交互仍按[前端任务](../../migrate-workbench-interface/tasks.md)验收。

macOS 和独立 Ubuntu 的启动程序已核对新候选归档，两端各自等待上一轮 `509a8173` 结束。只替换了两端尚未启动的 `87fa892a` 等待任务，保留其安装证据与 `509a8173` 在途运行。整轮后来改用[包含交接夹具修正的测试源码](#2062c129-的整轮测试源码)。[正式发行包复验](community-source-package.md#cf92ae44-的发行包复验) · [与两版真实 DSH 对照](dsh-engine-upgrade.md#cf92ae44-的两版引擎复验)

## 2062c129 的整轮测试源码

归档 SHA-256 为 `44502a7c1fe8bb8218caa10021a5520b6a284b0c0c3a1f479fc89af4c7e4044e`，已核对 3,684 个 Git 条目的内容和权限。与 `cf92ae44` 逐文件比较，差异仅出现在 OpenSpec 和一份浏览器测试。自动发现的 272 个常规回归文件和 2 个安装测试文件保持同一清单，仅交接测试内容有变。macOS 重用冻结构建，逐一比对八组编译输出的 1,934 个文件，包含 701 个工作台文件。新归档内的交接测试从该构建 1/1 通过，用时 18.1 秒。干净 Git 检出执行 `pnpm test:repo`，25/25 通过。[交接测试修正](../verification.md#交接重试用例中的后台刷新)

独立 Ubuntu 已在磁盘上校验新源码归档和同一工作台产物归档。macOS 和 Ubuntu 仅将尚未启动的 `cf92ae44` 等待进程更换为 `2062c129` 的等待进程。两端的 `509a8173` 当时均在运行，继续保留原进程和日志。两端用既有完整发现及串行运行入口；正式安装和恢复证据仍对应产品源码一致的 `cf92ae44` 发行包。[正式包复验](community-source-package.md#cf92ae44-的发行包复验)

Ubuntu 的 `509a8173` 整轮结束后，新进程再次核对 3,684 个源码条目，离线核对锁定依赖并完成 Node、平台、Worker 和执行器构建。导入的 701 个工作台文件与正式包所用产物逐项一致，已从 `2062c129` 启动整轮。

macOS 的 `509a8173` 整轮随后退出，macOS 也已从 `2062c129` 启动整轮，两端均走原串行入口。

在 macOS 的 `2062c129` 源码和已核对的产物上，为 `tests/community/web-voice.test.mjs` 提供本地已准备的固定 SenseVoice 模型与合成 WAV，3/3 通过，零失败、取消或跳过，用时 12.0 秒。实际本地识别包含预期词，也核对缺模型、两种连接方向和另一配对 Node 无法收到原录音。默认整轮按条件跳过的另一项，Android Chrome 录音，已在同一版本单独通过。[本地识别及投递测试](../../../../tests/community/web-voice.test.mjs) · [Android 录音补验](voice-and-terminal-return.md#2062c129-的发行包录音补验)

### Ubuntu 完整结果

独立 Ubuntu arm64 串行整轮退出码 1，用时 6,538.0 秒。TAP 统计 514 项，其中 508 通过、3 失败、1 取消、2 条件跳过。实际报出问题的是第 308 项项目资料重试、第 394 项改派重试、第 505 项 Office 预览和第 513 项工作台搜索翻页。两项语音条件跳过见上段。

项目资料重试后来修正用例，改派在原构建单项复验通过。保持 Office 和搜索的原测试，在 `7e81277a` 的 macOS 专项分别通过 2/2、4/4。搜索整轮超时发生在从空关键词切到资源后等待「下一页」。在原 Ubuntu 冻结构建串行重跑同一文件，4/4 通过，用时 169.5 秒，原超时未复现。Office 另以原限时记录第一次转换前的耗时。[同版候选复验](release-7e81277a.md) · [Office 分段记录](../../migrate-workbench-interface/evidence/environment-office-preview.md#整例期限与单次转换)

`2062c129` 在 Ubuntu 结束后，启动程序从 `7e81277a` 独立归档重新编译平台、Node、Worker 和执行器，与已核对的 701 个工作台文件一起启动同一串行入口。以上整轮结果保留在原候选。

### macOS 完整结果

`2062c129` 的 macOS 串行整轮退出码 1，用时 8,898.0 秒。TAP 统计 514 项，其中 511 通过、1 失败、2 条件跳过、零取消。唯一失败是第 147 项员工脚本授权表单。旧夹具只扣住一次授权读取，后台成功读取可先到，导致待核对时应为空的应用选项已出现。`dbd4d0b7` 将同一条路由的成功读取都扣住，随后再按原步骤放行。包含该修订的 `a23fa69f` 已通过原用例专项复验。两项语音条件跳过另见本节的对应设备与模型复验。[授权用例](../../../../tests/community/employee-script-grants.test.mjs) · [后续冻结候选](release-a23fa69f.md#工作台专项)
