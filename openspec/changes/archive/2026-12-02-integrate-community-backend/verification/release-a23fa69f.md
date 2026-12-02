# a23fa69f 发行候选核验

2026-12-01，从签署提交 `a23fa69f` 生成 Git 源码归档与正式源码包。此候选包含团队改稿卡刷新时的键盘焦点修复。[改稿交互与两端复验](../../2026-12-02-migrate-workbench-interface/evidence/dialogue-material-sources.md#后台重读时保留原工具行的焦点) · [上一候选的独立验证](release-7e81277a.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `a234047ec41caa4d82394dbc841f5867bbe776b9bcfcb4900f35fe7193c4986b` |
| 正式社区版源码包 | `60477c30e16d353bfdb253874d414f041baa6978a1da9a09ee81969079c1f612` |

从正式包核对源码提交、九个组件清单、发行锁和随包团队目录摘要。分别解包、离线冻结安装和执行 `pnpm build`，两个构建的 701 个工作台文件逐一相同。

逐项读取正式源码包的 1,874 个常规文件及归档路径。本地验收材料和内部参考目录的两个专有标识均未匹配，归档路径里也没有 `.runtime`、`.env.local`、`node_modules` 或 `.DS_Store`，符号链接和硬链接均为零。另核对 `0a13f393..66babc00` 的 1,173 条分支提交，两个专有标识在文本改动中无匹配，每条提交均含 DCO 签署。仓库中的市场发行 PEM 文件可作为公开验签密钥解析。

和 `7e81277a` 的正式包构建逐文件比较，平台、Node、DSH 适配器、协议、数据接入和执行器的编译产物一致，SDK 发布源也一致。Worker 程序本身逐字相同，内嵌源码映射随构建目录变化。实际从 `a23fa69f` 冻结检出运行 `node --test --test-concurrency=1 --test-reporter=tap packages/teloa/worker/tests/history-replay.test.mjs`，五项 Temporal 历史重放通过，零失败、取消或跳过。[重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

独立 Ubuntu 26.04.1 arm64 从该正式源码包离线安装冻结依赖并构建，核对 701 个工作台文件与 macOS 提供的摘要一致。另从同一包构建平台、Node、Worker 和工具执行器四个 Linux arm64 镜像，逐镜像读回并校验 28 份许可与声明。

禁网运行实际镜像，再次校验平台镜像中的 701 个工作台文件。平台加载上游 Cordis `3.18.1`，镜像没有 DSH 包或 DSH 配套 Cordis。Node 镜像使用 DSH `0.2.1-rc.2` 和配套 Cordis `4.0.5`。在同版 Worker 镜像中，五项 Temporal 历史重放也全部通过，零失败、取消或跳过。

独立 Ubuntu 用同一套产品制品完成固定及候选 DSH 的双向接入复验，4/4 通过。[两版引擎验收](dsh-engine-upgrade.md#a23fa69f-的独立-ubuntu-复验)

macOS 的整轮启动程序校验 Git 归档及工作台文件摘要。尚未开始的 `7e81277a` macOS 队列改为本候选。`2062c129` 完整退出后，已从 `a23fa69f` 冻结检出启动 `node tests/community/run-suite.mjs --serial`。上一轮结果和 Ubuntu 上已启动的 `7e81277a` 整轮各自保留。[上一轮原始结果](community-suite-release-candidates.md#macos-完整结果)

macOS 整轮第 297 项在打开「纠正记忆」后等待「记忆正文」超过 30 秒。在同一冻结源码和构建上保持原时限及断言，单跑 `project-context-memory.test.mjs` 中该项，1/1 通过，零失败、取消或跳过，用时 41.3 秒。核对原记忆、固定依据的旧版本和项目归档后的撤回。整轮的原失败保留。此后受控复现了一种会丢失点击的操作顺序。[项目记忆用例](../../../../../tests/community/project-context-memory.test.mjs) · [受控复现与修复](../../2026-12-02-migrate-workbench-interface/evidence/project-context-memory.md#在核对读权时打开纠正编辑器)

macOS 整轮第 320 项超过私人偏好全流程的 90 秒用例上限，原日志没有记录停止在哪一步。`b3a2639e` 的定向联验中该项通过，用时 54.3 秒，核对从两个项目打开同一份私人偏好、找回原草稿及保存回执。保留原超时，原因未确认。[新候选专项记录](../../2026-12-02-migrate-workbench-interface/evidence/project-context-memory.md#在核对读权时打开纠正编辑器)

## 正式包独立安装

在该 Ubuntu 实例执行 `node <冻结源码>/tests/community/run-suite.mjs --installers --release-dir <正式包解包目录>`。原生 pnpm 与服务器 Compose 各从空安装开始，2/2 通过，零失败、取消或跳过，用时 238.8 秒。原生路径核对团队执行环境、文件和重启后的 Node 身份。Compose 路径核对实际宿主、配对目标、浏览器选择及取消配对。[原生验证](../../../../../tests/community/native-installation.test.mjs) · [Compose 验证](../../../../../tests/community/personal-node-compose.test.mjs)

同版镜像的离线开箱与两种安装对照均以 0 退出。空缓存和内部网络下，示例有 3 条合成记录，正式团队有 0 条记录和 0 个外部绑定，浏览器外部请求数为零。两套安装的实际组件、数据库版本和 Worker 程序一致。[离线开箱](../../../../../tests/community/example/release.mjs) · [安装对照](../../../../../tests/community/compare-release-modes.mjs)

在同一 Ubuntu 上从正式包运行 `node deploy/community/check-tool-isolation.mjs`，退出码 0。实际隔离进程为 UID 1000，输入只读、临时目录可写、容器网络为 `none`，清理验证通过。[隔离预检](../../../../../deploy/community/check-tool-isolation.mjs)

## 审批断线与冷恢复

独立 Ubuntu 用正式镜像和实际 Temporal 运行 `node tests/community/background/acceptance.mjs --evidence <测试目录>`，退出码 0。审批后中断 Worker 与 Node，再连接并核对原请求。合成业务目标确认一次写入、一次查询和一条记录，Temporal 流程历史有 35 条事件。自批和错误参数摘要均被拒，拒绝、撤回、过期及权限收回均产生零次写入。平台、Node、数据库、Temporal 和 Worker 的空闲及高峰内存分别为 548.4 MiB 和 586.5 MiB。此次无团队容器，未启用模型调用，内存统计排除了合成目标、浏览器和宿主测试进程。[后台验收](../../../../../tests/community/background/acceptance.mjs) · [内存采样](../../../../../tests/community/background/memory.mjs)

同一 Ubuntu 主机从正式源码及镜像运行 `tests/community/recovery/acceptance.mjs`，将停写备份恢复到空安装，退出码 0。恢复涵盖 11 个卷、三套数据库、原生会话、失败输入检查点、团队环境、固定报告版本和未决审批。缺少原凭据主密钥时创建凭据返回 503，部分恢复失败时回滚。拒绝的动作没有查询或写入，结果待核对与此前已完成的动作各保留一次写入、一次查询和一条记录。除停写时刻外，14 个回执字段与上一候选的独立 Ubuntu 结果一致。[恢复断言](../../../../../tests/community/recovery/acceptance.mjs) · [本候选恢复回执](../evidence/cold-recovery-a23fa69f-ubuntu.json)

本候选的独立 Ubuntu 常规整轮已从冻结源码启动 `node tests/community/run-suite.mjs --serial`。在同一专用测试机完成执行器套件并恢复校时服务后，重新核对本候选的源码归档、正式包及 701 个工作台文件。临时重新采用单一校时服务，开始前测量 32 秒，最大单次变化 5.867 毫秒。运行中持续采样。上一候选的常规整轮在另一台测试机继续执行，每一轮各自保存结果。

## 执行器套件

独立 Ubuntu 用本候选的正式镜像串行运行 CI 执行器套件。45 项中 42 项通过、3 项失败、零取消或跳过，退出码 1，用时 848.1 秒。三项失败分别是 MCP 撤权与会话到期的计时断言、由 Node 主动连接时重新授予固定版脚本的执行结果，以及同一连接方向下远程 MCP 写入用例的宿主执行中断。[执行器 CI](../../../../../.github/workflows/ci.yml)

到期用例的整组原断言测得墙钟经过 14,358 毫秒，单调时钟经过 15,354 毫秒。独立 Ubuntu 从原源码单跑仍失败，两种时钟分别为 13,243 和 15,244 毫秒，授权时长为 15,000 毫秒。测试以单调时钟核对授权时长，仍检查撤权后零派发、到期自动回收和拒绝读取。用同样的产品构建给测试进程注入一次 5 秒墙钟回拨，原断言 0/1，修正后 1/1。macOS 和独立 Ubuntu 分别串行通过 MCP 会话文件中的 4 项，零失败、取消和跳过，用时 33.3 秒和 24.7 秒。[撤权及到期用例](../../../../../tests/community/executor/application-mcp-session.test.mjs)

员工重新获得固定版脚本授权后，整组里工具返回 `unconfirmed`，用例期望确认结果为 `total: 11`。远程 MCP 写入用例在 Node 与同机执行器的连接中报告 `Team skill execution unavailable`，原日志没有进一步说明是哪条请求触发中断。两项从相同冻结源码分别单跑，各 1/1 通过，用时 74.7 秒和 56.8 秒。后一次复验期间，来宾墙钟五次各回拨约一秒，与 Lima 来宾服务的校时记录对应。写入用例在这些回拨中仍通过，两项原失败的根因待确认。[固定版脚本用例](../../../../../tests/community/executor/employee-scripts.test.mjs) · [远程 MCP 写入用例](../../../../../tests/community/executor/skill-applications.test.mjs)

原套件结束后，独立 Ubuntu 用相同产品制品和 `dbc0975a` 的计时修正重跑 45 项。40 项通过、5 项失败，零取消或跳过，退出码 1，用时 747.9 秒。首轮失败的三项在本轮通过；五项新失败分别发生于技能制品读取、HTTP 脚本写入、两个方向的远程 MCP 回执验证和本地应用读取。两轮结果分别留存。

复验中，原来失败的 Node 主动连接脚本和远程 MCP 写入均已通过。另有用例在读取固定技能制品时返回 `File content unavailable`。为原用例临时加阶段记录，第一轮初次分块读取通过，按脚本撤权后的第二块读取得到预期的 403，随后仍出现上述错误。另一轮专门记录重新授权后新许可的分块，两次完整读取和原回执查询均通过，1/1，用时 31.6 秒。受控试验仅将第二块文件的校验时间设为签发前一秒，平台拒绝该块并复现 Node 的同一错误。该试验验证了签发时刻的校验，整组自然失败仍需更多证据定位。[分块及重新授权用例](../../../../../tests/community/executor/paired-skill-authority.test.mjs) · [程序分块授权](../../../../../packages/teloa/platform/src/domains/work-runs/skill-permits.ts)

只在专用 Ubuntu 测试机比较校时条件。暂停 Chrony 后，内核仍保留先前的时钟速率修正，Lima 每约十秒仍回拨约 0.6 秒。临时恢复内核标称速率并等待来宾服务完成首次校时后，连续测量 32 秒，最大单次变化为 0.591 毫秒。在这一条件下使用相同镜像、相同签名及权限检查和计时修正后的套件完成整组复验。45/45 通过，零失败、取消或跳过，退出码 0，用时 665.9 秒。退出时确认原有时钟速率参数已恢复，Chrony 已重新运行。

整轮采样没有记录超过 200 毫秒的单次墙钟跳变。前两轮失败的场景均已通过，包括会话超时、固定制品分块、撤权后重新授权、远程 MCP 和 HTTP 回执，以及本地 CLI、stdio MCP 的真实读取。前两轮结果分别留存。

通用文件传输、两种 WSS 连接方向和协议版本回退独立联验，11/11 通过。[文件和控制协议验收](cross-host-node.md#a23fa69f-的独立-ubuntu-文件和协议复验)

## 工作台专项

macOS 从 `a23fa69f` 冻结检出串行执行五份测试，9/9 通过，零失败、取消或跳过，用时 261.2 秒。

- 本人用纯键盘交办、查进度、核对证据、批准并验收，实际业务结果查回原任务和报告版本。[五项日常工作](../../../../../tests/community/daily-work-keyboard.test.mjs)
- 六个 Firefox 标签页共享事件流，终端输出停滞时仍能收取聊天更新和批准原任务。原连接持有者消失后，按同一编号补读已确认的对话与批准。[终端浏览器](../../../../../tests/community/interactive-terminal-browser.test.mjs) · [事件流恢复](../../../../../tests/community/workbench-stream-recovery.test.mjs)
- 从旧链接核对项目指定的资料版本，共享回执丢失后从原请求查回，撤回成员权限后同一链接收起内容。[项目资料](../../../../../tests/community/project-materials.test.mjs)
- 全局搜索核对各类可见结果、分页游标、桌面和窄屏返回原位置，以及已撤回资料和已隐藏对话的读取结果。[工作台搜索](../../../../../tests/community/workspace-search.test.mjs)

分支质量检查 `pnpm check:quality --base 0a13f393` 覆盖 3,267 个变更文件，退出码 0。

在同一候选完成已登录首屏实测。Firefox 回环直连和 Chrome 各测三组冷热缓存，冷缓存首次有效按键的中位数分别为 1.77 秒与 1.04 秒。Firefox 的已安装应用目录另在十种工作台语言下验证键盘刷新，1/1 通过，用时 39.5 秒。[首屏记录](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-01--a23fa69f-的首屏) · [十种语言](../../../../../tests/community/market-installation-languages.test.mjs)

从该冻结源码单独复验旧整轮出现过问题的两项原操作。员工授权表单核对受管脚本、应用动作与实际账号，交接表单在响应丢失后按原请求恢复同一决定。两项均通过，零失败、取消或跳过，用时 67.4 秒。[脚本授权表单](../../../../../tests/community/employee-script-grants.test.mjs) · [员工交接](../../../../../tests/community/task-succession.test.mjs)

同一正式包的手机网页使用 TalkBack 完成五项日常工作，核对原任务、一次目标写入、固定证据及报告验收。1/1 通过，零失败、取消或跳过。[手机读屏验收](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--a23fa69f-的正式包手机读屏)

### 原对话中的工具和任务回执

独立 Ubuntu 26.04.1 arm64 校验两份归档及工作台文件摘要后，从 `a23fa69f` 冻结源码串行执行下列五份测试。9/9 通过，零失败、取消或跳过，用时 456.5 秒。核对了历史能力查询、主聊任务卡翻页、跨标签页的原审批和长参数、私人 Shell 输出的按需读取及无工具侧聊。两种 Node 连接方向都从原回复或原工具行打开了项目成果和指定报告。原 Node 离线时可查已确认的工具状态和项目回执。[逐项交接范围](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md) · [私人 Shell 与过程组操作](../../2026-12-02-migrate-workbench-interface/evidence/tool-process-outcomes.md)

```sh
node --test --test-concurrency=1 --test-reporter=tap tests/community/{project-milestone-node,conversation-task-cards,capability-tool-card,tool-activity-browser,personal-environment-tools}.test.mjs
```

员工对话的执行小组另从真实 DSH 复验，覆盖运行中分工、原回复、离线重试和十种语言。1/1 通过。[独立 Ubuntu 验收](../../2026-12-02-migrate-workbench-interface/evidence/execution-team-panel.md#a23fa69f-的独立-ubuntu-复验)

## macOS 整轮回归

从冻结源码运行 `node tests/community/run-suite.mjs --serial`。测试框架记录 514 项，510 项通过、1 项失败、1 项因超时取消、2 项条件跳过，用时 9,324.7 秒，退出码 1。失败和取消分别发生在上文记录的项目记忆纠正与私人偏好。跳过项是未设置专用 Android 设备的网页录音和未传入本地模型路径的 SenseVoice 识别。语音专项的已有实测及其构建另见[网页录音验收](voice-and-terminal-return.md)。此轮的两项非通过仍作为原结果保留。[新候选的项目专项](release-ea2c21a3.md#独立-ubuntu-专项)

## 独立 Ubuntu 整轮回归

从同一候选的冻结源码运行 `node tests/community/run-suite.mjs --serial`。测试框架记录 514 项，511 项通过、1 项失败、零取消、2 项条件跳过，用时 8,977.8 秒，退出码 1。两项跳过依赖专用手机浏览器或本地语音模型，另见[语音专项](voice-and-terminal-return.md)。Office 浏览器转换等待 WASM 初始化后完成，原整轮第 505 项通过，用时 168.3 秒。最后的搜索与撤权浏览器测试也通过。

整轮第 472 项未观察到松手后的原生点击。同一构建的定向复验通过。受控推迟计划依赖读取时，Firefox 在松手时仍见到禁用的恢复按钮，复现相同超时。现行用例在依赖读取成功后按下，仍须核对原生点击、实际写入和计划状态。[复现及修订后两端结果](../../2026-12-02-migrate-workbench-interface/evidence/work-directory-navigation.md#按住暂停前核对计划依赖)
