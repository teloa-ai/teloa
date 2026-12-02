# ea2c21a3 发行候选核验

2026-12-01，从 DCO 签署提交 `ea2c21a3` 生成 Git 源码归档以及 `pnpm release:pack` 的正式社区版源码包。此候选包含项目工具回执编号校验、权限刷新时保留记忆纠正入口，以及相应浏览器用例的更新。[工具回执](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#同类调整申请的回执位置不一致) · [记忆纠正](../../2026-12-02-migrate-workbench-interface/evidence/project-context-memory.md#在核对读权时打开纠正编辑器) · [上一候选](release-a23fa69f.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `f32151dbda6e91b8f044f551425785da97bdeed9e512ff714179f464b3ec4a16` |
| 正式社区版源码包 | `81f9df0fb0c0282ecb00e2359826fc2e0e568f01827edc09b9e09c8c527eebe2` |

macOS 与独立 Ubuntu 26.04.1 arm64 各自核对两份归档的摘要，分别解包、执行 `pnpm install --frozen-lockfile --offline` 与 `pnpm build`。四个构建的 701 个工作台文件路径和 SHA-256 逐项一致。发行清单的九个组件、依赖锁和团队目录摘要已核对，DSH 固定为 `0.2.1-rc.2`。

正式源码包有 1,874 个普通文件和 203 个目录，归档中无符号链接、硬链接、`.runtime`、`.env.local`、`node_modules` 或 `.DS_Store`。

对比两候选在 macOS 生成的正式包，Node、DSH 适配器、数据接入、工具执行器的编译产物以及 SDK 的 11 个文件逐个相同。平台的一个运行文件和协议的一个运行文件有改动，协议另有三个类型声明改动。Worker 的运行内容相同，内嵌源码映射有差异。[上一候选的版本和内容比较](release-a23fa69f.md)

## macOS 专项

从冻结源码构建串行运行以下文件，16/16 通过，零失败、取消或跳过，用时 126.9 秒，退出码 0。

```sh
node --test --test-reporter=tap --test-concurrency=1 \
  packages/teloa/worker/tests/history-replay.test.mjs \
  tests/community/{daily-work-keyboard,workbench-login,node-protocol-versions}.test.mjs
```

五份真实 Temporal 历史均可重放。Firefox 纯键盘完成派活、查进度、看证据、审批和验收，并核对原回执。独立平台在无 Node、无 DSH 的条件下登录并进入 11 个视图。协议用例核对版本降级时保留未确认的工具和项目回执。[重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [键盘操作](../../../../../tests/community/daily-work-keyboard.test.mjs) · [独立登录](../../../../../tests/community/workbench-login.test.mjs) · [Node 协议](../../../../../tests/community/node-protocol-versions.test.mjs)

同一构建的 Firefox 与 Chrome 首屏测量各 1/1 通过，冷缓存首次有效按键的中位数分别为 1.61 秒和 0.63 秒。Firefox 的已安装应用目录在十种工作台语言下用键盘核对刷新入口，1/1 通过，用时 34.0 秒。[首屏样本](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-01--ea2c21a3-的首屏) · [十种语言用例](../../../../../tests/community/market-installation-languages.test.mjs)

同一构建的手机网页经 Android Chrome 与 TalkBack 复验，五项操作 1/1 通过。首次的浏览器连接关闭和复验的业务回执均按原结果记录。[手机网页读屏](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--ea2c21a3-的正式包手机读屏)

网页语音另用同一构建复验。Node、本机 Firefox 与手机 Chrome 的 5 项本地转写和投递用例全部通过，覆盖常规整轮依赖设备或本地模型的两项条件用例。[网页语音实测](voice-and-terminal-return.md#ea2c21a3-的正式包网页语音)

在包含本候选的分支提交 `873540e1` 执行 `pnpm check:quality --base 0a13f393`，检查 3,271 个改动文件并通过。OpenSpec 严格校验 7/7，Markdown 相对链接与锚点核对无失效项。

## 独立 Ubuntu 专项

从独立冻结源码构建串行运行 `tests/community/{project-context-memory,project-private-preferences,team-resume-preview}.test.mjs`，5/5 通过，零失败、取消或跳过，用时 74.8 秒，退出码 0。确认读权复核时的纠正操作、版本与归档、跨项目使用同一份私人草稿、恢复前核对接单条件和原来源游标。旧候选的两种偶发超时保留在各自整轮，专项未复现。[项目记忆](../../../../../tests/community/project-context-memory.test.mjs) · [私人偏好](../../../../../tests/community/project-private-preferences.test.mjs) · [恢复团队](../../../../../tests/community/team-resume-preview.test.mjs)

独立 Ubuntu 用同一候选复验固定版与候选版 DSH，4/4 通过，包括两种连接方向、原生会话接续和私人环境的无工具侧聊。发行锁和 DSH 基线摘要未变化。[引擎对照](dsh-engine-upgrade.md#ea2c21a3-的独立-ubuntu-复验)

以 `node --test --test-concurrency=1 packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs` 运行隔离执行器整组。45 项中 44 项通过、1 项失败、零取消和跳过，用时 921.0 秒，退出码 1。失败项是平台主动连接时员工本地 MCP 的「连续读取」超时。同一构建加失败诊断后仍复现，分段观察复验通过。随后按原文件复跑两种连接方向，2/2 通过。整组原失败保留，超时原因仍待核实。[执行器 CI](../../../../../.github/workflows/ci.yml) · [失败与复验详情](employee-local-mcp.md#2026-12-01--ea2c21a3-的独立-ubuntu-复验)

## 安全运营闭环

以本候选的冻结源码和工作台，在 macOS 和独立 Ubuntu 分别串行运行 R05 的七份用例。两端各 10/10 通过，用时 436.6 秒和 297.4 秒，零失败、取消或跳过，退出码均为 0。使用合成来源和工单目标，核对断网示例及同包另建、第二个来源的生效点、手工与计划交办对应同一轮调查、批准一次后向原目标查单，以及看板按同一时点下钻到验收版和补证记录。[七份用例与里程碑要求](../verification.md#r05-首个可用里程碑复核--2026-11-22)

## 独立 Ubuntu 正式镜像

由同一正式源码包构建以下 Linux arm64 镜像，并逐一在禁网、只读容器内核对 28 个许可与声明文件。

| 镜像       | 镜像 ID（SHA-256）                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `fa541ad60c5fffc5fe8a52efa94f49423d2b3bf46e68ee5da4ea4d42b75f1514` |
| Node       | `536ff0290632a98ac952a2f34fab203d7363ab78db7a6fb7b525a890b192e3e7` |
| Worker     | `9e9e605946c664b934867a89aa565f2d094626e2e8acbde8d5ef4a28962cf758` |
| 工具执行器 | `8c88f3c33ddeb66c5f20740a4cad9c3a5a60609153f4a40456cf57a50bf00494` |

首次镜像内工作台校验指定了错误的工作目录，保留退出码 1。用同一镜像按 Dockerfile 的 `/opt/teloa/workbench` 入口复验，701 个文件逐一吻合。Worker 镜像内五份 Temporal 历史重放全部通过，用时 4.0 秒。`node deploy/community/check-tool-isolation.mjs` 验证隔离执行的 UID 为 1000、输入只读、临时目录可写、网络为 `none`，执行结束后清理成功。[平台镜像装配](../../../../../deploy/community/Platform.Dockerfile) · [隔离检查](../../../../../deploy/community/check-tool-isolation.mjs)

以发行组件读取脚本核对实际安装的依赖。平台使用上游 `cordis@3.18.1`，镜像依赖目录中未找到 DSH、DSH 配套 Cordis 或 `dsh-context`。Node 使用 DSH `0.2.1-rc.2` 与配套 `@deepseek-ai/cordis@4.0.5`。两端安装的 Teloa 协议包均为 `0.1.0`，支持的协议编号为 19。[组件读取脚本](../../../../../deploy/community/release/components.mjs)

## 独立 Ubuntu 正式安装

从正式源码包执行 `node <冻结源码>/tests/community/run-suite.mjs --installers --release-dir <正式源码包目录>`。新建的宿主 pnpm 安装与服务器 Compose 安装各通过一项，合计 2/2，零失败、取消或跳过，用时 203.0 秒。前者核对助手和团队环境、搬回原数据库以及重启后的原 Node 身份。后者从工作台查阅实际宿主资料，完成配对、显式选用和解除配对。[pnpm 用例](../../../../../tests/community/native-installation.test.mjs) · [Compose 用例](../../../../../tests/community/personal-node-compose.test.mjs)

`compare-release-modes.mjs` 对照两套实际安装的组件、数据库和 Worker 程序，退出码 0。两端 Teloa 为 `0.1.0`，PostgreSQL 为 `16.15`，业务结构为 `151`，Node 日志结构为 `5`，Temporal `1.32.2` 的持久化与可见性结构分别为 `1.19` 和 `1.14`。[实际安装对照](../../../../../tests/community/compare-release-modes.mjs)

同一正式包通过断网开箱测试。控制网和数据网均为内部网络，初始目录缓存和团队数均为零。示例出现 3 条合成记录，正式团队的记录和外部连接绑定均为零，浏览器外部请求数也为零。[断网开箱](../../../../../tests/community/example/release.mjs)

最初从正式包目录启动审批用例，因该目录不带仓库测试夹具而在启动前返回错误。保持同一套镜像，改由冻结源码目录启动审批用例，恢复用例从正式包目录执行。两项另按实际回执记录。

`node tests/community/background/acceptance.mjs --evidence <测试目录>` 通过。批准后断开 Node 与 Worker，经原请求核对并继续，同一合成目标只有 1 次写入、1 次查询、1 条记录。真实 Temporal 流程有 35 条历史事件，自批和错误参数摘要被拒绝，拒绝、撤回、过期及收回权限均为零写入。无模型调用、无团队工作容器时，平台、Node、数据库、Temporal 与 Worker 的空闲和高峰内存分别为 556.5 MiB、631.9 MiB。[审批用例与采样](../../../../../tests/community/background/acceptance.mjs)

从正式包目录运行 `node <冻结源码>/tests/community/recovery/acceptance.mjs --evidence <测试目录>`，退出码 0。从同一停写点将 11 个卷、三套数据库、原生会话、失败输入检查点和第 1 版已验收报告恢复到独立安装。缺原凭据主密钥时返回 503，损坏备份的部分恢复回滚。被拒绝的操作保持零写入，结果待核对与此前已完成的操作各有 1 次写入、1 次查询、1 条记录。除停写时刻外，14 个回执字段与 `a23fa69f` 的独立 Ubuntu 结果一致。[恢复断言](../../../../../tests/community/recovery/acceptance.mjs) · [本候选的合成回执](../evidence/cold-recovery-ea2c21a3-ubuntu.json)

## 整轮回归

本候选的两端构建已就绪。macOS 和独立 Ubuntu 均已在各自的上一轮退出后启动 `node tests/community/run-suite.mjs --serial`。前一轮结果与本候选分别登记，整轮和最终交接仍待核对。[上一轮 macOS](release-a23fa69f.md#macos-整轮回归) · [上一轮独立 Ubuntu](release-a23fa69f.md#独立-ubuntu-整轮回归)
