# 社区版发行候选的整轮回归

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
