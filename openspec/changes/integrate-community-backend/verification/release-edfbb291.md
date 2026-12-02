# edfbb291 发行候选核验

2026-12-01，从 DCO 签署提交 `edfbb291` 生成 Git 源码归档和正式社区版源码包。与 `c14e9f94` 的发行包逐文件比较，文件清单相同。有变化的内容是受管脚本调用时限涉及的四个源码文件，以及记录本次提交的发行清单。[时限修订](managed-tool-isolation.md#本地应用准备的执行时限) · [上一候选](release-c14e9f94.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `f523096d467d3949ff922c1edcc4d1455c2173f09c02051f8f822b18b3ba74e3` |
| 社区版正式源码包 | `243a6133f6acae1a302e3e746f8a80860bfb28a2100e2796adfe4146a40885cf` |

正式包有 1,874 个文件、203 个目录和 9 个组件。独立 Ubuntu 分别核对两份归档摘要并解压，在两个目录中执行 `pnpm install --frozen-lockfile --offline` 和 `pnpm build`，均成功。macOS 从同一 Git 归档离线安装并构建。三次构建的 701 个工作台文件路径和 SHA-256 一致，也与上一候选逐项吻合。

## 工作台来源与验收清单

重新运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`。53 行页面均定位到构建目标和前后图，66 处原注册通过检查。1,254 个原宿主文件中，1,160 个可从具体页查到运行时引用，89 个由页面的本地类型引用定位，余下 5 个与跨页接线表逐项匹配。此项检查的范围是源码、构建目标和截图证据。[跨页接线](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md#原宿主的跨页接线) · [操作验收](../../migrate-workbench-interface/tasks.md)

## 正式包镜像与历史重放

独立 Ubuntu 从正式源码包构建以下 Linux arm64 镜像。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `8666af8f6a7f50273e1cea38548089a24000269fe5ec04854676f20345c07ff1` |
| Node       | `afd048992bb12323d04be70bbb87d1d43f7a2a598d40433bb34d68d631389eb4` |
| Worker     | `426686254fb120b70ce0a2095c2f68c216a65876f9c8ca57d00d834ec740c986` |
| 工具执行器 | `e087eb8e8e80f4545a266572e3381e04c92a573358896bedeecfd0612a98b4df` |

平台镜像内的 701 个工作台文件逐项匹配正式包的离线构建。四个镜像均在禁网、只读条件下通过 28 份许可及声明的摘要核对。按 CI 的挂载和容器约束，从 Worker 镜像重放 5 份 Temporal 历史，5/5 通过，零失败、取消或跳过，用时 1.7 秒。[发行验收命令](../../../../.github/workflows/ci.yml) · [历史重放测试](../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 正式包空环境安装

在独立 Ubuntu 从正式包的解包目录运行冻结源码中的 `node tests/community/run-suite.mjs --installers --release-dir <正式包解包目录>`，使用上节核对过的发行镜像。两种安装均通过，2/2，零失败、取消或跳过，用时 266.3 秒，退出码 0。

- pnpm 安装从空目录启动宿主助手和两个独立团队环境，重启后保留原数据库、配对身份及各团队文件。
- Compose 安装从工作台查阅实际宿主资料，配对、选用明确的工作目录，然后解除配对。

[pnpm 安装用例](../../../../tests/community/native-installation.test.mjs) · [Compose 安装用例](../../../../tests/community/personal-node-compose.test.mjs)

## 离线开箱与版本组合

在同一正式包和镜像上运行 `tests/community/example/release.mjs`，退出码 0。控制网和数据网均为内部网络。工作台从空目录缓存和空团队列表开始，打开安全运营示例并从同一随附团队包另建正式团队。示例有 3 条记录，正式团队有 0 条业务记录和 0 个连接绑定，浏览器外部请求为 0。测试在其临时数据库中制造迁移记录缺口，版本检查正确报告缺口。[离线开箱用例](../../../../tests/community/example/release.mjs)

运行 `tests/community/compare-release-modes.mjs`，退出码 0。pnpm 与 Compose 的实际运行报告均为社区版 `0.1.0`、PostgreSQL `16.15`、Temporal 服务 `1.32.2`。业务数据库迁移号为 `151`，Temporal 主库结构为 `1.19`，可见性库为 `1.14`，Node 日志库结构为 `5`。比较脚本逐项核对组件、数据库版本和 Worker 程序，结果一致。[版本组合比较](../../../../tests/community/compare-release-modes.mjs)

## 冷备恢复

在独立 Ubuntu 的临时 Compose 安装中运行 `tests/community/recovery/acceptance.mjs`，退出码 0。沿同一停写点备份并恢复 PostgreSQL 的业务、Temporal 及可见性数据库和 11 个卷。恢复后核对了原生会话、失败输入的检查点、团队环境、70,016 字节已确认的正文和报告第 1 版。恢复失败输入的检查点后，中断前两次请求的计数保持原值。密钥不符、备份摘要错误和缺少密钥都按各自条件提示，部分恢复失败后撤销了已写入的卷。

已发生但回执不确定的外部动作恢复后按原编号核对，最终有 1 次写入、1 次回查和 1 条外部记录。已完成动作的对应计数也保持为 1、1、1。仍待批准的流程从原状态继续，用户拒绝后以拒绝状态完成，外部写入、回查和记录均为 0。[冷备恢复用例](../../../../tests/community/recovery/acceptance.mjs)

## 独立 Ubuntu 的本地应用复验

暂停早期 Node 测试进程继续启动新用例，保留它们正在办理的工作。用独立构建和原测试运行：

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  tests/community/executor/skill-local-applications.test.mjs
```

2 项中 1 项通过、1 项失败，零取消或跳过，用时 68.6 秒，退出码 1。Node 主动连接通过，核对了 CLI、同一 stdio MCP 进程的两次读取、原回执和运行中的撤权。平台主动连接用例在 22.4 秒时返回 `Team skill execution unavailable`。此前定位的 25 秒子调用上限解释不了这次总用时以内的失败。早期进程已恢复调度；本次失败按单独临时目录分段诊断。

从同一构建复制到独立目录，增加 Node、执行器和测试阶段记录，保持用例动作、断言和时限。平台主动连接的诊断用例 1/1 通过，零取消或跳过，用时 62.3 秒，退出码 0。三个子调用均取得回执。撤销父脚本授权后，下一次子调用在核验时被拒绝，与原断言一致。本次未复现此前 22.4 秒时的中止。另以原文件、原构建和独立执行窗口串行复验两种连接方向。

原文件再次运行的结果仍为 1 项通过、1 项失败，零取消或跳过，退出码 1。平台主动连接在 52.3 秒时返回同样错误。Node 主动连接通过。此轮总用时 113.6 秒。后续诊断只在错误发生时记录原因，减少持续输出对调用时序的影响。

仅记录错误的诊断用例在 48.7 秒时重现中止。调用尚未到达脚本的第一个 CLI 或 MCP，Node 已开始读取签署许可对应的脚本制品，随后分块下载错误被包装为 `File content unavailable`。该次结果为 0/1，通过在该传输链路两侧记录原始错误继续区分具体原因。

带传输错误日志的单方向用例随后 1/1 通过，零取消或跳过，用时 88.8 秒，退出码 0。日志只有预期撤权触发的错误，没有捕获到新的分块下载中止。

保留传输错误日志，按原测试文件串行运行两轮。每轮两个连接方向均通过，分别用时 144.8 秒和 96.8 秒。两轮没有输出分块下载错误。原构建未加诊断时的失败保留在上文。

对同一 Ubuntu 运行墙钟与单调时钟采样，约每十秒观察到一次约一秒的墙钟回拨。平台主动连接的两次采样用例分别通过和失败。失败用例在 33.8 秒结束，暂停于第 3 个子调用的制品授权回复，Node 此时收到平台的文件拒绝消息。拒绝与一次 993 毫秒的回拨出现在同一次采样间隔。现行许可检查要求当下处于签名许可的有效时间窗口。本次记录只能定位到相近时段及拒绝阶段，具体拒绝条件仍待核对。

macOS 从同一 Git 归档构建，使用原测试文件运行两个连接方向，2/2 通过，零失败、取消或跳过，用时 140.1 秒，退出码 0。墙钟相对单调时钟的最大单次采样变化为 3.19 毫秒。

第二台独立 Ubuntu arm64 使用同一 Git 归档、已核对摘要的编译产物和同一锁文件的外部依赖。工作区模块全部指向本候选。使用原测试文件运行两个连接方向，2/2 通过，零失败、取消或跳过，用时 120.8 秒，退出码 0。墙钟相对单调时钟的最大单次采样变化为 1.589 毫秒。第一台 Ubuntu 的间歇失败仍按原样记录。

在第二台 Ubuntu 的同一构建上沿用该机的时钟配置，串行验证 `tests/community/executor/{application-mcp-session,skill-permit}.test.mjs`，11/11 通过，零失败、取消或跳过，用时 32.4 秒。核对了过期及撤权、会话隔离、输入和制品的固定范围，以及丢失回执后查回同一次执行。

### 发行镜像中的团队执行器

macOS 从同一冻结构建串行运行 `tests/community/executor/*.test.mjs`，45 项中 44 项通过、1 项失败，零取消或跳过，用时 882.3 秒，退出码 1。启动整组时漏传本候选的镜像变量，团队执行器部署用例在 Compose 创建节点容器时找不到默认的验证镜像。随后在独立 Ubuntu 核对平台、Node、Worker 和执行器镜像 ID 与本候选记录一致，使用显式镜像变量运行 `tests/community/executor/deployment.test.mjs`，1/1 通过，零失败、取消或跳过，用时 72.9 秒，退出码 0。

实际核对了重新创建团队容器后保留原环境和工作文件、团队 Node 只读挂载执行器通信卷，以及执行器私有状态独立保存。工作台接口收到回执查询和脚本两种模式的签名状态。执行器停止后，平台报告该执行器不可用，重新读取身份仍为原执行器公钥。[发行部署用例](../../../../tests/community/executor/deployment.test.mjs)

## 独立 Ubuntu 的原对话计划复验

在同一个 Git 归档构建上串行运行 `tests/community/conversation-plans.test.mjs`。该次同时有早期回归在运行。1 项达到 150 秒的测试时限，零通过、1 项取消，用时 159.4 秒，退出码 1。该次未输出失败的具体浏览器操作。相同测试夹具修订的 macOS 通过记录见[对话计划卡验收](../../migrate-workbench-interface/evidence/conversation-plan-cards.md#连续控制错误响应与后台刷新)。

在早期用例结束并暂停启动新用例后，用相同构建、测试文件和时限串行复验，Ubuntu 1/1 通过，零失败、取消或跳过，用时 40.0 秒，退出码 0。

## 独立 Ubuntu 的桌面入口与文件传输

从本候选的冻结构建，串行运行 `tests/community/{daily-work-keyboard,market-installation-languages,reverse-file-transfer,workbench-login}.test.mjs`。5/5 通过，零失败、取消或跳过，用时 189.1 秒，退出码 0。

- 用纯键盘从原回复交办、查进度、读证据、批准和验收。外部登记只写入一次。十种语言均能使用键盘刷新应用目录。
- 用独立打包的平台登录工作台，核对原导航和页面。运行这个场景时无需启动 DSH 或 Teloa Node。
- 在仅平台可连入 Node 的部署中，核对两向多块输入、输出和续传，以及传输中解除配对后拒绝原授权。

同一构建的首屏用例 1/1 通过，冷缓存到首次有效按键的中位时间为 2,234 毫秒，热缓存为 1,847 毫秒。[样本和测试条件](../../migrate-workbench-interface/evidence/first-screen.md#2026-12-01--edfbb291-的-ubuntu-首屏)

macOS 从与同一正式包逐文件对应的构建进行手机读屏复验。用 TalkBack 办完五项工作，1/1 通过。首次浏览器连接异常及复验回执均已保留。[手机读屏复验](../../migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--edfbb291-的手机读屏复验)

## macOS 委托审批复验

从同一 Git 归档离线安装并构建。等早期用例清场后，在隔离的 PostgreSQL、Temporal 和测试模型下用原测试的时限和断言，串行运行 `tests/community/delegated-approvals.test.mjs` 的委托审批用例。1/1 通过，零失败、取消或跳过，用时 73.0 秒，退出码 0。覆盖了首次审批和原回执、超长参数、拒绝与暂不能判断的结果、撤权以及未发出的操作。早期并发运行取消的结果见[上一候选记录](release-c14e9f94.md#常规回归四个分片)。[委托审批用例](../../../../tests/community/delegated-approvals.test.mjs)

## 常规社区回归

从本次冻结构建执行 `node tests/community/run-suite.mjs --serial --shard=N/4`。macOS 依次运行分片 1、2，独立 Ubuntu 依次运行分片 3、4。同机串行。早期候选停止启动新测试，待已有子进程退出后结束旧的测试控制进程，保留原部分日志作为诊断记录。此次分片结果按各自实际退出状态登记。

独立 Ubuntu 分片 3/4 通过 156/156，零失败、取消或跳过，用时 2,364.9 秒，退出码 0。

macOS 分片 1/4 共 122 项，120 项通过、1 项失败、1 项按本地语音模型条件跳过，零取消，用时 2,279.0 秒，退出码 1。配置已准备好的 SenseVoice 和合成 WAV 后，在同一冻结构建补验跳过的真实识别用例。报告与日期均识别成功，1/1 通过，零失败、取消或跳过，用例用时 2.5 秒，退出码 0。[真实本地识别用例](../../../../tests/community/web-voice.test.mjs)

macOS 分片 1 的双 Firefox 会话用例到达助手拟稿，随后在「至少收到一次由测试夹具延迟的完成读取」断言处失败。夹具原先等页面显示正在起草才登记网络拦截，已发出的读取可以绕过该拦截。把登记移到发起起草之前，并保留 1,200 毫秒响应延迟、只发起一次起草以及丢失回执后读回唯一原消息的断言。沿用本候选的产物，仅替换测试文件，按 `node --test --test-concurrency=1 --test-name-pattern='two Firefox sessions compare' tests/community/group-reply-drafts.test.mjs` 复验，1/1 通过，零失败、取消或跳过，用例用时 72.4 秒，退出码 0。分片原结果保留。[双会话用例](../../../../tests/community/group-reply-drafts.test.mjs)

macOS 分片 2/4 共 120 项，119 项通过、1 项失败，零取消或跳过，用时 2,243.8 秒，退出码 1。HTML 文件预览用例在读取 DOMPurify 许可声明时连接重置。用同一冻结构建及未改动的用例独立复验，1/1 通过，零失败、取消或跳过，用例用时 16.8 秒，退出码 0。读取许可声明、静态预览、源码及固定版本下载的断言均通过。前次连接重置未复现。[HTML 预览用例](../../../../tests/community/working-html-preview.test.mjs)

独立 Ubuntu 分片 4/4 共 116 项，114 项通过、1 项失败、1 项按本地语音模型条件跳过，零取消，用时 2,459.1 秒，退出码 1。团队恢复用例读到 HTTP 500。正常时钟下复跑该用例未复现。另用临时数据库构造归档开始时间晚于当前数据库时钟的场景，确认可触发相同状态码。`99675075` 修复了这一可复现的回拨场景，两端各 6/6 通过。原分片的失败原因未单独确认。[团队恢复两端复验](team-lifecycle-receipts.md)

夹具修订随 `55c127a5` 提交。从该签署提交另行执行 `pnpm community:pack`，所得归档 SHA-256 为 `8f80007baaec95d3a82071b93ad1dd5b1d1a4a2a442a2d260bdcf2255e6dc47f`。逐项比较两份归档，1,874 个文件和 203 个目录的路径和权限位相同，唯一不同的文件是发行清单，其中只有 `sourceCommit` 变化。此比较确认发行输入一致，安装和回归结果仍按原运行记录登记。

macOS 从本候选冻结构建直接串行运行 `tests/community/node-protocol-versions.test.mjs` 和 `packages/teloa/sdk/tests/employee-api.test.mjs`，12/12 通过，零失败、取消或跳过，用时 1.4 秒，退出码 0。核对了版本协商、低版本暂留原回执和员工 API 的请求契约。[Node 协议](../../../../tests/community/node-protocol-versions.test.mjs) · [员工 SDK](../../../../packages/teloa/sdk/tests/employee-api.test.mjs)

同一构建在平台包目录运行 `node --test --test-concurrency=1 --test-reporter=tap tests/*.test.ts`，8/8 通过，零失败、取消或跳过，用时 171.4 秒，退出码 0。覆盖模块卸载及替换、平台重启保留会话撤销结果、数据源游标续传，以及撤销会话后停止发送工作台事件。[平台测试](../../../../packages/teloa/platform/tests)

固定版与候选版 DSH 的双向连接及接续通过。同一工作台和平台的实际摘要、引擎版本及测试范围见[两版引擎复验](dsh-engine-upgrade.md#edfbb291-的两版引擎复验)。

从同一冻结构建运行 `node tests/community/run-node-offline.mjs`，断开模型凭据并检查隔离依赖中没有 DSH。首轮 4/5 通过，团队只读采集在重连后等待完成超时。沿用同一编译产物、依赖、时限和断言，在只读诊断中记录连接、租约、输入和来源调用阶段。复验 5/5 通过，零失败、取消或跳过，用时 66.9 秒，退出码 0，未复现超时。首轮原因仍未确认。[无引擎复验入口](../../../../tests/community/run-node-offline.mjs)

当前分支执行 `pnpm test:repo`，25/25 通过。以 `pnpm check:quality --base 0a13f393` 检查整条实施分支的 3,274 个改动文件，退出码 0。

## 后续项目导航修正

从签署提交 `e4a7e02d` 重新打包并解包社区版，按锁文件离线安装后执行 `pnpm build`，退出码 0。正式包 SHA-256 为 `4e17a773c90da7d6defc3661245bb62ac9ce63a8fa10156e8d01752dd2e054a8`。与本页冻结版比较，两份包均有 1,874 个文件和 203 个目录，内容变化只在项目导航组件和记录源码提交号的发行清单。新包和仓库独立构建的 701 个工作台文件路径、内容摘要逐项相同。

项目导航修正在 macOS 和独立 Ubuntu 分别通过目录及详情 2/2 复验。使用本节构建的工作台，其余测试组件与原冻结构建相同。[项目归档的导航回归](../../migrate-workbench-interface/evidence/project-directory.md#浏览另一项目时收到归档回执)

独立 Ubuntu 核对源码包摘要，以包内配置生成四个 Linux arm64 镜像。平台镜像内 701 个工作台文件的路径及 SHA-256 逐项匹配 macOS 离线构建。四个镜像通过 28 份许可及声明的只读、无网络摘要检查。Worker 镜像在相同容器约束下重放 5 份 Temporal 历史，5/5 通过，零失败、取消或跳过，用时 2.8 秒，退出码 0。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `4941e5ad5b658ef8de0301c67e1255888f6a44256a36ae9f0875a49aa45c9162` |
| Node       | `3b6089fa9328a3a3b247fc241a4ad5bf0f1f2048451407e8771d5f6d4a356c86` |
| Worker     | `898e04951edebbbdcf07668e9e8350303770da4c2bb9936abaf8129d43827e3b` |
| 工具执行器 | `be6f2ccbc1fcacb74a4a10e047261a0ba4f395901110d3ba9be33e437eb14612` |

同一工作台包在 macOS 核对六页共享事件流、慢终端和原环境文件的读取与解除配对。[对话和终端复验](../../migrate-workbench-interface/evidence/message-actions.md#e4a7e02d-的发行工作台对话和终端)

在独立 Ubuntu 用这四个镜像与解包目录执行正式安装器套件。pnpm 宿主助手和 Compose 两种空环境安装 2/2 通过，零失败、取消或跳过，用时 287.1 秒，退出码 0。执行 `compare-release-modes.mjs` 后，两种安装实际运行的组件、数据库结构与 Worker 程序相同。断网开箱脚本在两条内部网络从空目录缓存和空团队列表开始，示例有 3 条记录，从同一包另建的正式团队有 0 条记录和 0 个连接，浏览器外部请求为 0。两份检查均退出 0。[正式安装器与合成开箱脚本](../../../../tests/community/run-suite.mjs)

## 团队恢复修正后的发行包

独立 Ubuntu 从签署提交 `10ecd3c3` 的正式社区版源码包离线安装并构建。归档 SHA-256 为 `1a36bdac0d0a09a0b8c7cb58c655bc4e3ba14cf26a018fad605f0348f337f28a`。与上节比较，包内变化为团队归档结束时间的修复及发行清单。重新构建平台和 Worker，沿用构建输入相同的 Node 和工具执行器镜像。平台镜像内的 701 个工作台文件与离线构建逐项核对，四个镜像均通过只读、禁网的许可及声明摘要检查。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `fbeda7d04e1d07523a565aa2c7e323da02dff6d451bf6a6ef055e9c77599d0a8` |
| Node       | `3b6089fa9328a3a3b247fc241a4ad5bf0f1f2048451407e8771d5f6d4a356c86` |
| Worker     | `0daf70ac3340691a68d2d6568982404d7cc0f1178f32a54a5a0929d08d565e22` |
| 工具执行器 | `be6f2ccbc1fcacb74a4a10e047261a0ba4f395901110d3ba9be33e437eb14612` |

两种安装 2/2 通过，用时 326.4 秒。Temporal 历史重放 5/5 通过，用时 2.2 秒。两组均无失败、取消或跳过。两种安装的运行版本一致。断网开箱从 3 条示例记录另建空团队，全程无浏览器外部请求。冷备恢复核对了三库、11 个卷、70,016 字节的已确认回复和外部操作回执。各脚本均退出 0。本次证据对应 `10ecd3c3`，首页后续调整见[工作台首页](../../migrate-workbench-interface/evidence/first-work.md)。
