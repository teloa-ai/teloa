# 发行候选的工作台回归

## 冻结提交 `1d8210b9`

2026-11-28，从独立检出运行 `node tests/community/run-suite.mjs --serial`。TAP 统计 485 项，462 项通过、21 项失败、2 项按条件跳过，零取消，总用时 2 小时 6 分 14 秒。失败均发生在浏览器测试，前 16 项在导航、控件或响应处超时；末段涉及 Office、PDF、源文件、电子表格和搜索深链。以整轮的实际失败数保留此结果。[运行入口](../../../../../tests/community/run-suite.mjs)

## 候选 `9936b342` 的移动录音与本地识别

常规回归中的 Android 录音用例需要专用设备，本地识别用例需要已准备的固定模型和合成 WAV。使用 Android 15 验收模拟器、从发行安装准备的模型及合成录音，在该提交的干净检出中按名称单跑这两项。Android Chrome 在发起时的草稿中接收录音转写、保留编辑并清除已取消的录音；本地 SenseVoice 的识别文字中同时出现预期的两个词。2/2 通过，零跳过、零取消，用时 64.8 秒。[手机浏览器操作](../../../../../tests/community/web-voice-browser.test.mjs) · [固定模型断言](../../../../../tests/community/web-voice.test.mjs)

## macOS 上的 `9936b342` 整轮

从该提交的独立检出、冻结依赖和对应发行镜像执行同一串行命令。488 项中 296 项通过、190 项失败、2 项按条件跳过，零取消，总用时 1 小时 14 分 20 秒。189 项在 Firefox 首次导航时报告 `NS_ERROR_NET_RESET`。另一项在浏览器导航失败后等待模拟工具调用退出，单独终止该测试进程后整轮跑完。[挂起原因及故障注入复验](../../2026-12-02-migrate-workbench-interface/evidence/tool-process-outcomes.md#首次导航失败时结束模拟执行)

同机另启 Firefox，对最小 HTTP 页面和仍在监听的原测试平台分别读取首页，两者均返回 200。选取本轮失败的应用依赖锁用例，在原检出启动另一测试进程，两个断言场景均通过。相同的整轮失败未能在这些单独运行中重现，连接重置的起因尚未确定。[应用依赖锁用例](../../../../../tests/community/application-dependency-lock.test.mjs)

在独立的 Ubuntu 26.04.1 arm64 上检出签署提交 `0c1e70a6` 的九个新包，用 Node.js 24.22.3 和 pnpm 11.7.0 冻结安装并构建。运行应用依赖锁和工具过程组浏览器用例，3/3 通过，零跳过，用时 36.0 秒。该提交包括上述测试清理修正。[工具过程组用例](../../../../../tests/community/tool-activity-browser.test.mjs)

## Ubuntu 整轮发现的问题及定向复验

从 `8fc48512` 的新职责包另建干净目录，离线冻结安装并构建。把发行包构建的四个镜像载入虚拟机，逐个核对载入前后的镜像标识，四个均一致。在 Ubuntu 运行四份 OAuth 测试，8/8 通过。另跑文件发布的接口与浏览器两份测试，3/3 通过。前者修正了平台交付过期令牌的问题，后者修正了刷新页面时的失败注入。[续期与凭据](application-oauth.md) · [原消息的文件](../../2026-12-02-migrate-workbench-interface/evidence/reply-files.md)

同一轮还复现了创建测试资料触发刷新时菜单暂时隐藏，以及无音频输出服务时 Firefox 录音时钟停止。各自的成因、操作和复验结果见[资料索引](../../2026-12-02-migrate-workbench-interface/evidence/keyword-index.md#点重建时清单发生变化)和[网页录音](../../2026-12-02-migrate-workbench-interface/evidence/minimax-recognition.md)。整轮结果以对应冻结提交的完整 TAP 为准。

## 冻结提交 `0c1e70a6` 的 Ubuntu 串行结果

2026-11-28，在独立 Ubuntu 26.04.1 arm64 虚拟机中，用上述冻结构建执行 `node tests/community/run-suite.mjs --serial`。488 项中 481 项通过，5 项失败，2 项按条件跳过，零取消，用时 2 小时 5 分 4 秒。跳过项是 Android Chrome 录音和预备模型的本地 SenseVoice 识别。两项在 macOS 配合验收模拟器及固定模型的独立实测见本页上方。

前四个失败分别为续期令牌、回到原消息读取文件、重建资料索引和 Firefox 录音，专项回执见上一节。第五个失败是任务虽已暂停，浏览器未完成原回执核对。用鼠标按住按钮并改变布局，独立复现了同一表现。修正后的任务目录用例在 Ubuntu 和 macOS 都核对到原请求的 200 响应，写入次数保持为一。[丢失暂停回执的复验](../../2026-12-02-migrate-workbench-interface/evidence/work-directory-navigation.md#从任务详情核对丢失的暂停回执)

## 从发行包重建候选 `b689cb95`

2026-11-28，用 `pnpm community:pack` 生成源码包，SHA-256 为 `2aa1a6c748e1d9682ecf0668bb8e1ecc749ae74c943b79ac3816ca8a42744af0`。独立 Ubuntu 主机解包后核对清单的完整 Git 提交号，在包内离线冻结安装并构建九个职责包。随后从该目录用 Compose 构建平台、Node 和 Temporal Worker，用发行 Dockerfile 构建工具执行器。串行回归从同一提交的检出启动，显式选择下表中的四个本地镜像。[源码包生成与核对](community-source-package.md) · [回归入口](../../../../../tests/community/run-suite.mjs)

| 组件            | Ubuntu arm64 本地镜像 ID（SHA-256）                                |
| --------------- | ------------------------------------------------------------------ |
| 平台            | `3f37a0fbc11bdc08473ebb25e021906bdc2bc41b7953179d88197410fd8ebaa8` |
| Node            | `b3c616e37934ab61954f318b5831ebff7557a945e2b4a04f9112d4a9de8bfeb8` |
| Temporal Worker | `7b11d0ccab2c1faade508546b4839b8fbbbc74490bd8dc89bb6482446219ab23` |
| 工具执行器      | `d8f763db5b6ebcd91812d7ec337793f02429e574e2de5eae310466b0d4fb25df` |

## 在候选 `2dd82e75` 复验三处工作台修复

Ubuntu 从新归档离线冻结安装并构建了发行目录及同一提交的九个职责包，随后从发行目录重建四个镜像。归档 SHA-256 为 `08bce94b7f757a0692b78eb523e8d40b8ab33113562a5ab5dbc7cbae2477e6f6`。与 `b689cb95` 逐件对比，1,823 个文件的路径和模式相同，内容变化仅在发行清单及工作台的副本回执、员工脚本许可、市场来源详情三个组件。[副本回执](../../2026-12-02-migrate-workbench-interface/evidence/publication-recovery.md#副本正文重新出现时核对撤回) · [员工许可](../../2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md#清单加载期间核对员工已有许可) · [市场详情](../../2026-12-02-migrate-workbench-interface/evidence/market-directory-navigation.md#官方条目的资源清单在展开来源详情时到达)

在该提交的独立检出串行运行副本发布、员工脚本许可、市场兼容、目录往返和扩展运行状态五份测试，9/9 通过，用时 187.7 秒。覆盖停用后旧地址拒绝新调用、清单加载期间核对已授权的脚本，以及副本恢复阅读时读取原撤回回执。另以分支共同祖先 `0a13f393` 为比较基线执行 `pnpm check:quality`，检查 3,147 个变更文件，通过。七份构建、发行包、来源和文档路径检查共 10/10 通过。前端清册读取了 53 行的原版和新版双视口图片，并核对 74 个固定版上游包。各项交互的实施进度仍按[原工作台注册清册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)记录。

## macOS 上的 `8fc48512` 整轮与后续复验

2026-11-28，从独立检出串行运行 488 项，456 项通过、26 项失败、4 项取消、2 项按条件跳过，用时 3 小时 49 分 31 秒。终端汇总及各条用例的边界分别核对。异常覆盖审批、原对话与附件、目录和快捷键、市场导入、记忆、项目目录及文件浏览。尚无证据将这些异常归为同一原因。

后续用较新构建复验时，创建草稿后丢失回执及跨项目分享指定记忆均在 macOS 通过。对话的前台检查另在 Ubuntu 用延迟响应复现并修复。远程 MCP 审批在 macOS 再次触及整例 150 秒时限，另一次带阶段记录的运行停在「需要你」的对应审批行。诊断运行也有完整走通的结果；正式验收仍看原测试的时限与断言。[对话环境与慢响应](../../2026-12-02-migrate-workbench-interface/evidence/conversation-task-cards.md#慢响应时核对对话的执行环境) · [远程 MCP 审批用例](../../../../../tests/community/remote-mcp-actions.test.mjs)

## 从干净源码构建 `d217219e`

发行归档 SHA-256 为 `447b99bc0dfae65a04dc4120d1644fbb6b6c7e7ca061d808e2deb69050986ff5`。与 `2dd82e75` 比较，1,823 个文件路径和模式一致；内容变化仅涉及发行清单和工作台的两个对话环境读取文件。Ubuntu 从包内构建平台、Node、Worker 与执行器四个镜像。按分支共同祖先 `0a13f393` 检查 3,147 个变更文件，通过。构建、文档引用、发行包及原界面来源清册的七份测试共 10/10 通过。[环境读取修复](../../2026-12-02-migrate-workbench-interface/evidence/conversation-task-cards.md#慢响应时核对对话的执行环境)

同一冻结检出在 Ubuntu 联验两个真实 DSH 宿主、扩展管理、两种对话环境和原交办卡，9/9 通过，耗时 342.5 秒，零跳过。macOS 冻结检出的四项交办卡验收通过，随后远程 MCP 审批用例达到 150 秒时限。两种部署的首次复验中，Compose 通过；原生 pnpm 在 125 秒内未就绪。首轮安装计 1/2。[扩展停用](isolated-dsh-extensions.md#ubuntu-上复验停用与实际宿主状态) · [安装入口](../../../../../tests/community/native-installation.test.mjs)

在 Android 15 验收模拟器运行 Chrome 对话录音，用已准备的 SenseVoice 模型识别同一段合成语音。第一次直接提交系统音频转换器生成的 WAV，Node 的原始音频格式校验返回 `invalid_recording`。将同一份单声道 16 kHz 采样写成工作台发送的 PCM WAV 后重跑，Android 原草稿转写和直接识别各通过一次，2/2，零跳过，耗时 76.4 秒。[手机原草稿与取消](../../../../../tests/community/web-voice-browser.test.mjs) · [本地识别](../../../../../tests/community/web-voice.test.mjs)

在同一冻结提交重跑两种安装，2/2 通过，用时 169.8 秒。第一次版本对比在新的证据目录缺少由断网开箱生成的 Compose 报告；在同一目录重跑断网开箱后，原生和 Compose 的组件、数据库版本、Worker 程序全部一致。独立完成 11 个卷的冷恢复后，已确认的 70,016 字节正文保持一致；结果未知的外部操作有一次写入、一次核对，已拒绝操作为零次写入。[冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

macOS 用原来的 150 秒时限独立重跑远程 MCP 审批，1/1 通过，用时 97.6 秒。上一个 Ubuntu 候选 `b689cb95` 的整轮为 489 项，485 项通过，失败 2 项，按条件跳过 2 项，零取消；失败分别是副本撤回回执和员工脚本许可回执。在 `d217219e` 的 macOS 冻结检出串行重跑这两份测试文件，6/6 通过。整轮结果和定向复验分开保留。

## 在独立 Ubuntu 复验工作台提交 `5847d7a6`

2026-11-28，在 macOS 用 `pnpm community:pack` 生成 0.1.0 源码包，SHA-256 为 `47246d0b58e0dfa23df35027c78f48eb92792238a4c07e14082eab65926c8aef`。从解压目录离线安装冻结依赖并构建九个新包。Ubuntu 从同一提交单独检出新包和测试，使用相同的依赖锁构建。两边的平台、Node 和 DSH 适配器程序摘要一致。工作台可分发资产的 SHA-256 均为 `48994799cf4bbc83855f4eef4c87dd4bb0f9f0e67b14df9168777b893100596e`。用发行核对程序逐文件比较 Worker，九份程序相同；工作流包内的调试映射含构建目录，原始摘要各自保留。[程序比对方法](../../../../../tests/community/compare-release-modes.mjs)

在 Ubuntu 的独立构建上串行运行下列五份测试，8/8 通过，用时 85.4 秒。覆盖六标签页注销与接手、无 DSH 的平台登录、冷启动按需加载回复渲染器、流式与离线历史，以及 gzip 和原文件逐字节核对。[登录与标签页](../../2026-12-02-migrate-workbench-interface/evidence/skeleton-pages.md#s01-多个标签页同时退出) · [两种浏览器的首屏实测](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#首条助手回复按需加载)

```sh
node --test --test-concurrency=1 tests/community/workbench-{assets,chat,login,stream-lifecycle,stream-recovery}.test.mjs
```

以 `0a13f393` 为基线执行 `pnpm check:quality`，3,147 个变更文件通过检查。逐页清册核对了 74 个固定版上游包和 53 行迁前迁后双视口图。66 处原注册中仍有 14 处部分接入、8 处仅迁源码。[当前逐项边界](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)

在同一份发行包上断网开箱，工作台显示三条虚构记录，示例看板计数为 1、1、0，正式团队的记录和连接均为零，浏览器对外请求为零。Ubuntu 的首次安装联跑中，原生 pnpm 通过，Compose 已完成配对并下载文件，随后在等待连接地址输入框时超时。保留该结果，在同一构建单独复跑 Compose，通过，用时 44.7 秒。两种安装的组件、数据库版本和 Worker 程序一致。随后完成 11 个卷的冷恢复，70,016 字节的已确认正文完整，结果未知的操作有一次写入、一次核对，拒绝的操作为零次写入。[配对](../../../../../tests/community/personal-node-compose.test.mjs) · [冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 在独立 Ubuntu 复验退出登录提交 `82c693e1`

2026-11-28，从 macOS 生成的发行源码包 SHA-256 为 `18b9c39b7dc3055c05dffae367ebfd5f550510ff0ed5dc5c47bfadcc0cbc7c5b`。macOS 从源码包、Ubuntu 从仅含新职责包的同提交检出离线安装并构建。平台、Node、适配器和工作台的摘要相同，工作台资产为 `ec46b4b74c145ae5bd6f3cf501db3fdd426a8add73c5eb7efffbd2d5fdf503af`。扣除工作流包中与机器有关的调试映射后，九份 Worker 程序逐字节摘要一致。Ubuntu 也从发行包建成了平台、Node、Worker 和执行器四个镜像。

独立 Ubuntu 的六份测试共 14/14 通过，零跳过、零取消，用时 293.7 秒。其中一项在另一标签页显式退出后让身份接口返回 503，设置页清除了原登录的私有内容。其余用例覆盖六标签页对话、独立发行平台登录、实时连接恢复及测试数据库的启动和清理。[跨设备设置与退出](../../../../../tests/community/workbench-display.test.mjs) · [数据库测试环境](../../../../../tests/community/database-fixture.mjs)

## 在 Ubuntu 安装配对修复 `7d92e664`

源码包 SHA-256 为 `fe51f4c87b48271761aaf8cc19326e562658cd3e05031497029c2b4adbfd7494`。Ubuntu 冻结检出的平台与 Firefox 配对用例 2/2 通过，用时 34.9 秒。另从发行包构建四个镜像，在断网安装打开三条示例记录并另建空团队，浏览器对外请求为零。以 `0a13f393` 为基线的分支质量检查涵盖 3,147 个文件，OpenSpec 严格校验 7/7 通过。[配对用例](../../../../../tests/community/personal-node-enrollment.test.mjs)

Ubuntu 首轮正式安装中，Compose 配对、选择和解除宿主用时 78.1 秒，通过。原生 pnpm 首次启动超过用例的 125 秒时限。独立重跑同一原生用例，通过，用时 188.2 秒，保留首次超时。两个安装入口的组件、数据库版本和 Worker 程序一致。11 个卷的冷恢复保留 70,016 字节正文和已验收报告；结果未知的操作一次写入、一次核对，被拒绝操作零写入。[原生安装](../../../../../tests/community/native-installation.test.mjs) · [恢复核对](../../../../../tests/community/recovery/acceptance.mjs)

macOS 从同一源码包离线安装和构建本机程序。将 Ubuntu 构建的四个 arm64 镜像载入本机 Docker 后，逐一对照镜像 ID，四项一致。使用这些镜像完成断网开箱，本机 pnpm 与本机 Compose 的正式安装用例 2/2 通过，用时 225.8 秒。两种安装的组件、数据库版本和 Worker 程序核对一致。另在 Ubuntu 用 `386041c7` 的双登录测试复验该发行候选，扩展停用跨设备生效，1/1 通过，用时 58.6 秒。[扩展停用与实际状态](isolated-dsh-extensions.md#停用后等待重启)

## 冻结提交 `7d92e664` 的 Ubuntu 整轮结果

2026-11-28，独立 Ubuntu 执行 `node tests/community/run-suite.mjs --serial`，491 项中通过 486 项、失败 3 项、按设备或本地模型条件跳过 2 项，耗时 1 小时 27 分 12 秒。两项跳过分别是 Android Chrome 录音和固定 SenseVoice 的合成 WAV 识别；具备这两个条件的环境已在另一构建上[补验](voice-and-terminal-return.md#补验发布构建的-android-录音与本地识别)。

| 整轮中失败的操作           | 后续核对                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原项目详情用键盘重试       | 首次按键后测试取到了先前的 503。修正测试后，Ubuntu 连续三次通过。[原工具栏](../../2026-12-02-migrate-workbench-interface/evidence/project-directory.md#关闭刷新和找回原项目)                                                       |
| 从项目打开原报告           | 后台刷新时报告链接失去焦点，可用延迟响应复现。修正后保留原链接，读取被拒后会收起。macOS、Ubuntu 各 3/3 通过。[原报告及固定副本](../../2026-12-02-migrate-workbench-interface/evidence/project-outputs.md#刷新期间从键盘打开原报告) |
| 从首次使用指南进入模型设置 | 原记录只显示等待下拉框超时。补充登录、目标地址和接口响应断言后，在两端分别通过，原超时原因待核对。[首次使用](../../2026-12-02-migrate-workbench-interface/evidence/first-work.md#从首次使用指南读取默认模型)                       |

三项复验的运行条件及版本分别保留在相应记录中。含修复的发行包见[安装与冷恢复](community-source-package.md#从-f3f4b1ab-的发行包验收)。

## 任务额度与项目检索的整轮超时

2026-11-29，macOS 的 `ae5df10b` 整轮中，Worker 已经恢复被计划额度卡住的任务，原任务页仍显示等待提示，14 秒内未消失。当前工作台单跑同一用例时，系统默认 Firefox 在首次登录页的导航阶段超时，尚未操作额度。Ubuntu 的 `278574fe` 整轮则在撤销指定资料版本的项目检索时，15 秒内没有等到写入回执；同机随后单跑用例通过。现有记录不足以认定这两次整轮失败的原因相同。

两个测试现在用专供回环地址的 Firefox 配置登录各自的本地测试平台。项目检索同时等待实际点击和修改回执。保留原有的 14 秒与 15 秒操作限时，并继续核对额度恢复后原页面自动收起等待提示、模型实际调用数、取消检索后的来源读权及逐版翻页。macOS 串行联跑 2/2 通过（134 秒），独立 Ubuntu arm64 串行联跑 2/2 通过（146 秒）。这次更改只涉及测试浏览器和回执等待；原整轮失败仍记入对应构建。[工作额度](../../../../../tests/community/work-quotas.test.mjs) · [项目检索](../../../../../tests/community/project-material-search.test.mjs)

## macOS 与 Ubuntu 的冻结检出整轮

2026-11-29 两端从各自冻结的检出运行 `node tests/community/run-suite.mjs --serial`。计数按 Node 测试报告，包含子测试。

| 检出       | 环境         | 通过 | 失败 | 跳过 |
| ---------- | ------------ | ---: | ---: | ---: |
| `ae5df10b` | macOS        |  485 |    7 |    0 |
| `278574fe` | Ubuntu arm64 |  487 |    3 |    2 |

macOS 的失败涉及员工资料读权、员工脚本授权、固定版本选择、团队归档、工作额度、六标签共享连接和显示设置。Ubuntu 的三项分别是协作群任务翻页、项目资料检索、归档期间的日历交付。Ubuntu 缺少 Android Chrome 录音和已准备的 SenseVoice 用例条件，两项在该轮跳过。后续单项复验保留独立计数。

六标签用例现在同时核对六个浏览器页面和服务端的订阅编号，要求同一条连接持续至少 1.2 秒，之后才发送消息。后续仍验证两页收到同一段流式回复、持有连接的页关闭后其他页接手，以及 Node 离线后原对话可读。macOS 系统默认 Firefox 在一次复验中六页仍能互报在线，取样结束时浏览器和平台均没有打开的 SSE。这次记录未确定原因。改用回环验收专用的直接连接配置后，六标签与显示设置两份用例在 macOS 6/6 通过（90 秒），Ubuntu 6/6 通过（102 秒）。Ubuntu 另用系统默认 Firefox 原样复验，六标签用例通过（31 秒）。[事件流与浏览器订阅](../../../../../tests/community/workbench-chat.test.mjs) · [原显示设置](../../../../../tests/community/workbench-display.test.mjs)

## 应用依赖锁的保存按钮与后台刷新

Ubuntu 冻结检出 `62f73dc1` 整轮执行 503 项，499 项通过、2 项失败、2 项跳过。失败的对话分组分页和员工详情访问检查已在两个系统专项复验。下一次冻结检出 `6f008a52` 在首次保存应用依赖锁时等不到已核验提示，原样单跑该文件 2/2 通过。[对话分页](../../2026-12-02-migrate-workbench-interface/evidence/dialogue-folders.md) · [员工详情](../../../../../tests/community/employee-activity.test.mjs)

另用 macOS Firefox 在鼠标按下到松开之间扣住同一应用版本的状态响应。文件仍选中，但读取提示使按钮下移约 29 像素，超过按钮的 26 像素高度，松开后页面一直等不到核验结果。现在首次读到文件状态才显示上传控件，同一目标复查时保留上次读到的状态，读取失败时收起上传控件。平台继续逐次核对所属团队、版本、文件内容和摘要。

`node --test tests/community/application-dependency-lock.test.mjs` 在 macOS 上 2/2 通过。首次保存和原件损坏后的修复都在点击期间刷新，下载内容与合成原件字节相同，第二支团队仍缺原件。工作台生产构建与类型检查通过。[端到端用例](../../../../../tests/community/application-dependency-lock.test.mjs)

从签署提交 `45e89a76` 导出工作台与测试，在 Ubuntu 独立构建新版前端，串行运行应用依赖锁、员工名册和对话分组三份文件。Firefox 与真实 PostgreSQL 共 11 项通过、无跳过，耗时 64 秒。

`6f008a52` 的 Ubuntu 整轮最后执行 503 项，500 项通过、1 项失败、2 项跳过。唯一失败是上述依赖锁首次保存用例。上一轮失败的对话分组分页和员工访问检查在这次整轮均通过。

## Ubuntu 整轮及两个环境限定用例

`2a3a0aa1` 独立构建后运行 `node tests/community/run-suite.mjs --serial`，退出码 0。503 项中 501 项通过，0 项失败，0 项取消，2 项按环境条件跳过，耗时 48 分 41 秒。应用依赖锁上传、对话分组和员工详情三个先前失败的用例在整轮均通过。

在 Mac 工作树确认专用模拟器为 TeloaCommunityAcceptance，使用合成编号录音、已准备的固定版 SenseVoice 和真实工作台补测这两项。Android Chrome 录音进入发起口述的草稿，保留录音期间的键入，取消后清除录音。另一段合成 WAV 在本地识别出预期的 report 和 Friday。两个用例均通过，无跳过，耗时 18 秒。[Android 工作台](../../../../../tests/community/web-voice-browser.test.mjs) · [本地识别](../../../../../tests/community/web-voice.test.mjs)

## 7ca3ab0e 的本地语音复验

2026-11-30，以 `7ca3ab0e` 的运行源码在 macOS 使用固定版 SenseVoice 和合成 WAV 运行 `node --test tests/community/web-voice.test.mjs`，3/3 通过，用时 9.2 秒。用例涵盖两种节点连接方向、未准备模型时拒绝识别，以及用已准备模型实际转写。Firefox 采用包含 `before Friday` 的合成录音复验发起录音的草稿、录音中键入和取消，1/1 通过，用时 22.6 秒。第一次误用了包含 `on Friday` 的旧录音，转写与录音相符但未通过用例的 `before Friday` 断言。[Firefox 与 Android 浏览器用例](../../../../../tests/community/web-voice-browser.test.mjs)

同日以只读方式启动此前通过验收的专用 Android 15 实例，原 Chrome 124.0.6367.219 能连接调试端口。单独运行 `web-voice-browser` 的 Android Chrome 用例，用同一段合成音频和真实本地转写程序，1/1 通过，零跳过，用时 24.5 秒。检验了模型未就绪时保留草稿、录音中键入、取消和同一输入框收到转写。Android 读屏的结果另见[五项工作实测](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md)。

## 4023ec56 的本地语音和 Android 录音

2026-11-30，在 macOS 用固定版 SenseVoice 和同一段合成 WAV 运行 `web-voice.test.mjs`，三项全部通过，耗时 37.0 秒。双向 Node 均可接收本次合成录音，未准备模型时显示相应状态，已准备的固定模型在本地识别出预期内容。

在只读的专用 Android 15 模拟器运行 `web-voice-browser.test.mjs` 的 Android Chrome 用例，1/1 通过，耗时 68.7 秒。核对了录音回到发起的编辑框、保留实时编辑和取消后清除临时录音。[本地识别](../../../../../tests/community/web-voice.test.mjs) · [Android 录音](../../../../../tests/community/web-voice-browser.test.mjs)

## 67a6ae57 的本地语音与浏览器复验

2026-11-30，在 macOS 上使用固定版 SenseVoice 和包含 `before Friday` 的合成 WAV，串行运行 `web-voice.test.mjs` 的实际本地识别用例和 `web-voice-browser.test.mjs` 的 Firefox 录音用例，2/2 通过，零跳过，耗时 44.8 秒。

在只读的 TeloaCommunityAcceptance Android 15 模拟器上，用 Chrome 124.0.6367.219 和同一段合成音频运行 Android 录音用例，1/1 通过，零跳过，耗时 68.9 秒。前两次启动分别等不到目标浏览器页和调试端口。第三次在解锁专用模拟器并启动 Chrome 后，实际完成转写并验证录音回到发起的草稿、保留录音间编辑、取消后清除临时录音。[本地识别](../../../../../tests/community/web-voice.test.mjs) · [Firefox 和 Android 录音](../../../../../tests/community/web-voice-browser.test.mjs)

### cc858c08 的 Android 复验

2026-11-30，当前工作台在只读 Android 15 模拟器通过 Chrome 录音 1/1，零跳过，耗时约 92 秒。使用固定版 SenseVoice 和合成音频，录音期间的键入保留在原草稿，取消清除录音。另尝试用 TalkBack 执行五项日常工作。实际页面和按钮已出现，但在第一次触摸前，模拟器系统的应用无响应弹窗接管前台。系统日志记录多项 Android 应用启动或广播超时。此次读屏操作未通过，保留原结果。[Android 录音](../../../../../tests/community/web-voice-browser.test.mjs) · [五项日常工作及读屏验收](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md)

再次从原回复进入，首次被 Chrome 原生隐私说明挡住。下一次通过 TalkBack 关闭该说明后，已用双击打开「New task」并聚焦实际的任务名称输入框。Android 输入命令返回后，驱动立即读取输入框，页面此时只收到名称开头三个字符，完整名称的断言失败，未提交任务。下一次复验在输入框等待系统发出的字符到齐，再检查完整名称并继续业务操作。

## 6a3efd5c 的 macOS 整轮

2026-11-30，从冻结的源码构建后运行 `node tests/community/run-suite.mjs --serial`。513 项中 509 项通过、2 项失败、2 项跳过，耗时 1 小时 36 分 53 秒。两项失败分别是市场 MCP 应用的模板提交和项目固定副本的分页。随后复现了按压期间的布局变化，两处修复后分别补验。按环境跳过的 Android Chrome 和 SenseVoice 在较新的 `67a6ae57` 上通过。[市场 MCP 应用](../../2026-12-02-migrate-workbench-interface/evidence/custom-mcp-applications.md) · [项目分页](../../2026-12-02-migrate-workbench-interface/evidence/project-outputs.md#报告列表刷新后分页按钮移位) · [语音补验](#67a6ae57-的本地语音与浏览器复验)

## 1f13adbb 的本地语音复验

2026-11-30，从 `1f13adbb` 签署源码离线构建。在 macOS 上用固定版 SenseVoice 和合成 WAV，实际本地识别与 Firefox 录音共 2/2 通过，零跳过，用时 66.5 秒。独立只读 Android 15 模拟器的 Chrome 124.0.6367.219 使用同一段合成录音及本地转写程序，1/1 通过，零跳过，用时 81.6 秒。Firefox 和 Android 均核对了转写回到发起的草稿、保留同时键入的文字和取消后清除暂存录音。[语音用例](../../../../../tests/community/web-voice-browser.test.mjs) · [本地识别用例](../../../../../tests/community/web-voice.test.mjs)

## 1f13adbb 的 Ubuntu 浏览器复验

2026-11-30，在独立 Ubuntu arm64 对完整源码冻结安装、离线构建，核对工作台产物与同一提交的发行归档构建一致。串行运行 `conversation-task-cards`、`daily-work-keyboard` 和 `employee-profiles`，7/7 通过，零跳过，用时 142.6 秒。前一候选 `431c815b` 在整轮中失败的跨标签审批及员工档案，在这一构建分别通过。纯键盘派活、查进度、看证据、批准和验收也通过。[审批回归](../../../../../tests/community/conversation-task-cards.test.mjs) · [桌面键盘](../../../../../tests/community/daily-work-keyboard.test.mjs) · [员工档案](../../../../../tests/community/employee-profiles.test.mjs)

## 1f13adbb 的 macOS 整轮结果

2026-11-30，离线冻结安装及构建后运行 `node tests/community/run-suite.mjs --serial`，共 513 项。通过 503 项、失败 8 项、跳过 2 项，零取消。Android Chrome 录音与固定版 SenseVoice 在该轮跳过，前文分别记录了同一提交的单项实测。

| 失败项        | 实际观察                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------ |
| 299、320      | 项目对话未等到发送响应，项目成果页未显示已确认的正文。                                     |
| 333           | 窄屏输入区覆盖打开的业务记录面板，面板下部未收到点击。                                     |
| 502、504、506 | HTML、Office、PDF 已进入撤销配对状态。旧断言在文件树和预览页签同时找到提示，未能唯一定位。 |
| 503、508      | 图片与电子表格分别在等待可见区域和画布内容时超时。                                         |

清理后继续按 `41740bdb` 的业务源码复验，整轮与此前的单项结果分开计数。[新版源码和安装对应关系](legacy-package-retirement.md#重构分支移除旧源码与入口)

### 7e28e29c 的专项复验

以清理后签署提交 `7e28e29c` 的 macOS 干净检出串行复验。项目对话、成果发布及业务记录发到原对话共 5/5，覆盖前述 299、320、333 三项。HTML、图片、Office、PDF 与表格五份文件用例共 6/6，覆盖另外五项失败。Firefox 录音与固定版 SenseVoice 对合成录音的本地识别 2/2 通过。三组均无跳过。[独立检出与产物对照](legacy-package-retirement.md#重构分支移除旧源码与入口)

另建的 Android 15 验收实例可启动，但固定 Chrome 在打开空白页时退出，硬件渲染和 SwiftShader 均记录到浏览器原生崩溃。随后切回专用只读 Android 15 实例，保持 `7e28e29c` 的构建。在 Chrome 124.0.6367.219 上以合成录音和真实本地 SenseVoice 重跑，1/1 通过，用时 127.1 秒，零跳过。核对内容包括转写回原对话、保留录音时的编辑和取消后清除音频。[手机录音用例](../../../../../tests/community/web-voice-browser.test.mjs)

### a18112c1 的独立 Ubuntu 专项

在已核对提交号和干净工作区的 Ubuntu arm64 检出，项目对话、成果发布、业务记录发到原对话共 5/5，零跳过。文件预览整组两次均是 5/6。首轮切回 PDF 页签后，等待第 1 页文字超时。加上浏览器事件与当前页签诊断，PDF 单独连跑三次均通过。保持原组与原断言重跑，PDF 通过，Office 旧格式样本的正文等待超时。两次整组的失败分别保留，目前尚未定位成因。[项目对话](../../../../../tests/community/project-conversation-directory.test.mjs) · [业务记录交办](../../../../../tests/community/record-conversations.test.mjs) · [PDF](../../../../../tests/community/working-pdf-preview.test.mjs) · [Office](../../../../../tests/community/working-office-preview.test.mjs)

Office 单独增加临时诊断，观察选中页签及节点文件请求状态。保持原限时和断言连跑三次，双向连接的六次用例均通过。两份诊断副本退出后已删除，独立检出恢复干净。专项通过记录与整组超时同时保留。

## 912c16e9 的文档预览复验

旧实现的 PDF 在正文可见之后，24 帧内仍重新挂载 44 次可见性观察。稳定文件显示回调并跳过相同状态的更新后，Firefox 通过新增观察次数断言，仍能打开原文件、缩放、切换及撤销配对。macOS 的文件预览整组 6/6 通过。Office 验收分步核对转换后，单独运行两种连接方向，2/2 通过。[PDF 修复与断言](../../2026-12-02-migrate-workbench-interface/evidence/environment-pdf-preview.md#阅读时的页面可见性) · [Office 转换和渲染](../../2026-12-02-migrate-workbench-interface/evidence/environment-office-preview.md#分步核对转换和渲染)

独立 Ubuntu arm64 从清理后的源码冻结安装、重新构建并通过类型检查，核对两份实现及两份浏览器测试均与签署提交 `912c16e9` 的 Git 对象一致。使用最终测试组复验 HTML、图片、Office、PDF 和表格，6/6 通过，用时 179.3 秒，零跳过。两次旧构建的整组超时按原结果保留。[Ubuntu 前一组结果](#a18112c1-的独立-ubuntu-专项)

macOS 另复验原回复取文件、两种连接方向、分块读取期间文件替换、伪造回执、撤销配对、文件树和源码选段，共 9/9，零跳过。两端均已准备 `912c16e9` 的完整源码用于整轮。Ubuntu 在解包后核对 3,656 个文件对象、类型和模式，待正在运行的较早候选完成后启动。Ubuntu 原先排队的 `41740bdb` 尚未开始运行，由 `912c16e9` 接替。macOS 已运行的整轮维持各自版本。[文件协议验收](../../../../../tests/community/working-file-reads.test.mjs) · [原回复文件](../../../../../tests/community/reply-working-files-browser.test.mjs)

## 389f0979 的手机录音与本地转写

2026-12-01，在与发行平台镜像逐文件相同的工作台构建和该候选的 Node 代码上，使用专用只读 Android 15 模拟器的 Chrome 124.0.6367.219、桌面 Firefox、固定版 SenseVoice 及合成 WAV。串行运行网页录音与 Node 转写，共 5/5 通过，零跳过，耗时 204.7 秒。两种浏览器均把转写送回发起录音的草稿，保留之后的键入，并在取消时清除录音。Node 专项覆盖双向连接、未准备模型状态和固定模型本地识别。结束后停止专用模拟器。[网页录音](../../../../../tests/community/web-voice-browser.test.mjs) · [Node 本地转写](../../../../../tests/community/web-voice.test.mjs) · [同批 TalkBack](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-11-30--389f0979-的桌面键盘复验)

## 389f0979 的桌面 Chrome 操作复验

2026-12-01，在 macOS 的冻结构建 `389f0979` 上，用 Google Chrome 158.0.8127.37 串行运行五份当前用例的临时副本。只替换浏览器启动和测试域名的回环配置，禁用代理，保留原断言。合计 11/11 通过，零失败、取消和跳过，用时 143.2 秒。测试副本在运行后删除。

- [原 API 工作续办](../../../../../tests/community/external-employee-browser.test.mjs)在非安全 HTTP 测试域名下查回原续办，保留第一轮报告。
- [项目记忆比较](../../../../../tests/community/project-memory-sharing-browser.test.mjs)分别拒绝其他项目内容和错误版次，重试后采用实际核对的版本。
- [工具授权](../../../../../tests/community/remote-mcp-inventory.test.mjs)从已配对的 Node 读取分页清单，保持无关授权，并在改绑事务回滚后查回原连接。
- [显示设置](../../../../../tests/community/workbench-display.test.mjs)核对十种语言、字体、迟到的读取、跨标签页退出及原终端仍连通。
- [PDF 预览](../../../../../tests/community/working-pdf-preview.test.mjs)在实际浏览器 Worker 读取正文，切换文件页签后保留原缩放，配对撤销后收起内容。

这个结果包含五份用例所覆盖的操作。桌面 Firefox 的常规整轮和此前失败仍分别记录。[整轮及专项结果](community-suite-release-candidates.md)
