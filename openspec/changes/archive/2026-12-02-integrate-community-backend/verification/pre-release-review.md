# 正式交付前的跨变更核对

工程骨架、首个安全运营闭环和正式社区版各有验收范围。[整体计划](../../../../../docs/architecture/foundation/a7-refactor-plan/index.md)

九项决定的联合回归与同版安装见[工作台与发行复验](community-suite-workbench.md)。近期候选的整轮结果和手机录音复验见[发行候选的工作台回归](release-browser-regression.md)。原工作台全部 66 处注册的当前去向见[前端来源清册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)。

`94be3e5f` 的正式包复验已覆盖项目交办、原回执、首页、断网开箱和两端安装。四个常规分片及两项录音补验合计 515 项通过。[该候选现场回执](release-94be3e5f.md)

原入口的选择、确认来源与首版范围见[工作台决定](../../2026-12-02-migrate-workbench-interface/design.md#2026-12-02-首版行为确认)。

A0 的团队、员工与计划规模已在两端按实际目录和 Temporal 排期复验。[规模验收](capacity-administration.md)

macOS 的 Compose 平台已和独立 Ubuntu Node 从工作台完成明文 WS 配对、终端和撤销。[跨主机验收](cross-host-node.md)

## R06 协作与工具代批

2026-11-26，在冻结提交 `efde5dcd` 的社区版回归中，R06.1 对应的 9 个测试文件共 11 项通过。成员退群再入后按新的入群范围读取历史。项目负责人离岗或被移出时由本人接手。跨团队交接只交付选定字段、固定报告及已授权文件，来源变化先通知发送方，收件人与待办可从原任务核对。[成员与群历史](../../../../../tests/community/discussion-groups.test.mjs) · [项目负责人](../../../../../tests/community/project-members.test.mjs) · [跨团队交接](../../../../../tests/community/team-handoffs.test.mjs) · [变更通知](../../../../../tests/community/handoff-source-updates.test.mjs)

同轮验到助手只在有效委托内审核平台已核验的工具，撤销后尚未发出的操作交还本人。这满足已定的代批场景，R06.1 已勾选。是否另外接受本人对本机工具出具的核验仍由项目负责人决定。[批准场景](../specs/collaboration-context/spec.md#requirement-私人助手只能依据本人的有效委托审核员工工具申请) · [代批与撤销](delegated-tool-approvals.md) · [额外核验来源](../design.md#r06-外部工具的核验)

## 清理旧代码前的实查

2026-11-26，在 `c6ac2a62` 按 pnpm 工作区的三个目录模式检查 Git 中的包清单。`packages/teloa/` 有 9 个包，旧目录有 18 个。逐项检查新包声明的运行、开发、可选和对等依赖，指向这 18 个旧包的声明为零。发行包已独立构建。仓库根目录和 CI 还有以下接线要在 R09.3 处理。[发行包的依赖检查](community-source-package.md#构建输入核对)

| 位置           | 清理时需要处理的引用                                                                                                                                                                                                                                                                                                        |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作区与根命令 | `pnpm build` 仍遍历新旧两套包。`test:contract`、`test:work`、`setup:dsh` 和 `release:pack` 连到旧实现。`test:sdk` 已经使用新 SDK，旧 SDK 的包名是 `@teloa/legacy-employee-sdk`。清理时逐项验证仍需对外提供的入口。[根命令](../../../../../package.json) · [工作区](../../../../../pnpm-workspace.yaml)                      |
| CI             | 浏览器分片仍直接运行旧 `packages/client/ui-workbench/tests/`，另有旧客户端检查和原生测试。保留能覆盖同一操作的新用例。迁移来源检查已从固定 Git 对象读取原文件，独立检出仍须能取得该提交。[CI](../../../../../.github/workflows/ci.yml) · [原源码的读取方式](../../../../../scripts/architecture/workbench-source-graph.mjs) |
| 文档与迁移证据 | 逐一解析 Markdown 相对链接，`docs/` 下 16 份文件有 58 处目标落在旧包。后端活动变更 1 处，工作台活动变更 37 份文件有 56 处。引用旧图或旧代码作证的地方应保留当时的提交和路径，指引当前使用的地方改连新入口。清理后再对这三个目录做全量链接检查。                                                                             |

### 只检出新包时构建和核对原工作台

2026-11-26，在独立克隆中稀疏检出签署提交 `a5c45f64`。保留仓库根配置、文档和测试，`packages/` 只检出 `teloa/` 下的九个包。Git 中的 18 个旧包清单在工作目录均不存在。使用 Node.js 24.22.1 和 pnpm 11.7.0 执行 `pnpm install --offline --frozen-lockfile`，从本机缓存安装 1271 个依赖，下载为零。`pnpm build:community-native` 成功。

随后执行 `pnpm check:workbench-sources --dsh <固定版 DSH 检出目录> --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens`。核对工具从 Git 读取 `61192a3b` 的原工作台、从固定版 DSH 读取 74 个前端包。53 行都有桌面和窄屏的迁前、迁后样本。66 处原注册中，36 处已接入、18 处部分接入、11 处仅迁源码、1 处为宿主内部。再执行 `node --test scripts/tests/workbench-source-graph.test.mjs scripts/tests/workbench-host-registrations.test.mjs`，3/3 通过。R09.3 仍需处理上表所列的根命令、CI 和文档链接。[原注册逐项去向](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)

### 仓库与发行包的默认 Compose 入口

2026-11-29，改动前在仓库根运行 `docker compose config --services` 得到旧版的 app、db、init 和 executor。签署提交 `6de1e215` 移除了这套默认配置。现在仓库和发行包的根入口都引用同一份社区版 Compose 文件。原记忆验收保留了测试使用的容器入口和环境变量，逐项比对与原脚本解析的值相同。[本机启动](../../../../../docs/deployment/local-startup.md) · [根入口](../../../../../compose.yaml)

源码包 SHA-256 为 `d851ffff171ba59afbe213ef375928ed5b7d38bbdb589da3febc4693810b570d`。在 macOS Compose 5.6.1 上分别从仓库和解压目录解析默认配置，再分别覆盖项目名、端口和镜像名，四次均与显式指定部署文件的有效配置一致。Ubuntu Compose 2.40.3 从同包离线安装并构建，直接从根目录启动独立项目。Firefox 完成电脑配对、手动选用、读取文件、终端核对及解除配对，1/1 通过。运行镜像复用 `acc33be0` 的已验收构建；两包逐文件比较，仅根 Compose、安装说明和发行清单有差异。macOS 本轮只核对配置解析。[安装验收](../../../../../tests/community/personal-node-compose.test.mjs) · [包内容检查](../../../../../scripts/tests/community-source-package.test.mjs)

### 仓库默认构建切到社区版

2026-11-29，仓库根命令 `pnpm build` 使用正式安装使用的 `build:community-native`。在完整检出中实跑，pnpm 从 28 个工作区项目中选择 9 个，构建日志的包路径全部位于 `packages/teloa/`。另建独立检出，只保留九个新包，以冻结锁离线安装后执行同一个根命令，九包均构建成功。[本地构建入口](../../../../../docs/deployment/local-startup.md#用-pnpm-启动)

恢复独立检出中的原包后，执行 CI 与原版开发启动器共用的 `pnpm build:legacy`，其实际命令为 `pnpm --filter './packages/**' --filter '!./packages/teloa/**' run build`。选择 18 个原包，14 个声明了构建命令，均执行成功。随后运行 `tests/repository-test-entrypoints.test.js` 和 `scripts/tests/community-build-output.test.mjs`，6/6 通过。原包仍在工作树，最终移除继续由 R09.3 跟踪。[CI 构建分工](../../../../../.github/workflows/ci.yml)

### 完整源码检出按新版包安装

2026-11-30，在 macOS 从 `f0eb52ef` 新建完整检出，保留旧包源码。按[本机启动手册](../../../../../docs/deployment/local-startup.md#用-pnpm-启动)选择 `./packages/teloa/*`，使用 pnpm 11.7.0 加 `--offline --frozen-lockfile` 安装。pnpm 选中 28 个项目中的 9 个。根目录有开发工具，旧包目录中均未安装 `node_modules`。根目录的 `pnpm build` 和 `pnpm typecheck` 均成功，检出保持干净。

从该检出运行 `node --test tests/community/native-installation.test.mjs`，在一次性安装中通过 1/1。用例从 pnpm 启动源码，准备两个团队，停机再启动后按原 Node 编号核对私人助手、两个团队、项目文件和目录收藏。两支团队复用了已构建的 `58982188` Node 镜像，从该提交到本次检出，Node、DSH 适配器、协议、依赖锁和 Node 镜像构建文件均无变更。[真实启动用例](../../../../../tests/community/native-installation.test.mjs)

从同一检出执行 `pnpm release:pack`，发行包 SHA-256 为 `0f55fcb68829a3441e007827349417b24ba82d25e8214cf9ff7b265ae2e5088c`。在新的解压目录按包内手册离线冻结安装并构建。与完整检出相比，工作台的 695 个文件逐字节相同，平台和 Node 的组件清单相同。按[发行核对程序](../../../../../tests/community/compare-release-modes.mjs)比较 Worker，9 个程序文件一致。工作流包里供调试的内联源码映射包含本机构建路径，因此两份 Worker 原件的完整摘要不同。

### 仓库默认类型检查

在只检出九个新包的工作树里，原类型检查报告 TS6053，缺少旧工作台的 `packages/client/ui-workbench/src/assets.d.ts`。现在 `pnpm typecheck` 先执行社区版构建，再使用各新包自己的 TypeScript 配置。删除该临时检出中的编译输出后从头运行，通过。完整工作区的同一命令也通过。

SDK 单独检查公开声明。在临时副本中将导出类型指向一个不存在的名字，检查报告 TS2304，恢复原声明后通过。保留原包的独立检出另跑 `pnpm typecheck:legacy`，原服务端、客户端检查都通过。CI 分别执行这两个入口。[根脚本](../../../../../package.json) · [SDK 声明范围](../../../../../packages/teloa/sdk/tsconfig.json)

根目录 Dockerfile 的启动脚本使用原 CLI 和原工作台。默认构建切换后，将该 Dockerfile 的编译命令改为 `pnpm build:legacy`。用 Git 中的源码重新构建整个镜像，输入中没有本机的编译产物。断网、根文件系统只读时，容器内 UID 1000 可读取原 CLI、适配包和工作台的 `lib/client.js`；运行 `node scripts/启动DSH.mjs --version` 得到 `0.2.1-rc.2`。新版三种部署继续使用[社区版入口](../../../../../docs/deployment/local-startup.md)。

### 仓库默认发行包

2026-11-29，分别从仓库根目录运行 `pnpm release:pack --output` 和 `pnpm community:pack --output`，指定两个新文件。两份归档逐字节相同，清单均指向签署提交 `f99f6f4f`。向新入口传旧版的位置参数会在创建输出前报错。原 CLI 的版本及输出目录仍由 `release:pack:legacy` 接收。源码包与旧打包器回归 19/19 通过。[维护者打包命令](../../../../../docs/deployment/release-versions.md)

### 移除旧 CLI 发行链路

2026-11-29，在签署提交 `9aad77a9` 移除旧 CLI 打包命令、生成器、三个专用模块以及只为这套发行格式设置的测试。现行安装指引使用社区版源码包。上节关于旧命令的记录对应当时的提交。[发行入口](../../../../../package.json) · [发行说明](../../../../../docs/deployment/release-versions.md)

从干净检出执行 `pnpm install --offline --frozen-lockfile --package-import-method=hardlink`，随后分别使用 `release:pack`、`community:pack` 生成新文件。两份归档 SHA-256 均为 `3eba05651a45ba9b5d9261f72cfde0fcc358903c8cab44cc3af050a075f6859d`。与 `6de1e215` 的发行包比对，1,823 个普通文件的路径和权限相同，仅发行清单内容随提交更新。源码分发、版本比对和文档路径 7/7 通过。干净检出另执行过渡期仍在使用的 CLI 构建、维护进程、原生运行与仓库测试入口检查，12 项通过，2 项受 Darwin 内核版本限制跳过。原入口检查见 `9aad77a9:tests/repository-test-entrypoints.test.js`。[源码包检查](../../../../../scripts/tests/community-source-package.test.mjs)

### 默认契约测试使用新包

2026-11-29，`pnpm test:contract` 在完整检出与只含九个新包的检出分别通过 11/11。后者从冻结锁文件离线安装。测试使用本机 HTTP 和 WebSocket，覆盖真实 Node 降级期间保留未确认回执、重新协商后送达原事件，以及员工 SDK 的请求、版本和回调签名。两种测试都无需模型账号。[Node 协议版本](../../../../../tests/community/node-protocol-versions.test.mjs) · [员工 SDK](../../../../../packages/teloa/sdk/tests/employee-api.test.mjs)

原契约与原 SDK 另经 `pnpm test:contract:legacy` 在完整检出通过 875/875。最初尝试用 `NODE_OPTIONS` 限制旧用例并发时，Node 在启动测试前拒绝了该选项，随后按 CI 使用的原命令复验。根入口和分片检查共 6/6 通过。

### 独立运行 OpenSpec 严格校验

2026-11-29，CI 的 checks 分组加入项目固定版 `@fission-ai/openspec@2.0.0`。在只含新包的签署提交 `78be6c97` 检出运行同一命令，4 份正式规范和 3 份活动变更全部通过。在独立 Ubuntu arm64 验收机从该提交解出 OpenSpec 的 Markdown 和 YAML 输入，复验同样通过 7 项。在另一个临时目录提供一份缺少场景的规范，CLI 明确报告缺少场景并返回退出码 1。上述结果来自两台验收机，GitHub 托管任务尚无回执。[开发流程](../../../../../docs/development-workflow.md#5-验证归档和提交)

### CI 如何在没有旧包时验收

社区版作业各自检出源码，将 `packages/` 限定为 `teloa/` 后安装依赖。四个常规分片与独立发行作业的分工见[社区回归与正式安装](community-suite.md)。原工作台保留四个单独的测试分片。[CI 工作流](../../../../../.github/workflows/ci.yml)

2026-11-28，单独克隆候选 `999d85ad`，仅检出九个新包，以冻结锁离线安装并构建。取固定 DSH 源码核对 74 个上游包，53 行均有桌面与窄屏的原图和迁后图。66 处原注册中，42 处已接入、14 处部分接入、8 处仅迁源码，另有宿主内部及其他版本各 1 处。逐页状态见[原注册清册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)。

在开发检出以分支起点 `0a13f393` 为基线运行 `pnpm check:quality --base 0a13f393`，选中 3,146 个变更文件，退出码 0。源码、宿主注册、构建输出、分片、源码包、版本比对及文档路径的七份测试共 10/10 通过。打包同一提交所得压缩包的 SHA-256 为 `b6286455501824f620b752dbf2cb3dcffeb007f7d35a4b572bbc9f50f659e279`。解压后离线冻结安装，编译本机程序并构建平台、Node、Worker 和执行器四个镜像。包内编译的网页入口与开发检出逐字节相同。

在该独立检出串行复验手动终端和真实 Firefox 终端，5/5 通过，用时 66 秒。六个标签页共用一条事件流，慢终端等待接收窗口时，另一页仍可批准工作。另将助手交办控制、员工对话资料来源及招募放在一起复跑，6/6 通过，用时 94 秒。这两组可定位先前超时的操作，完整社区回归另行计数。[终端与六标签页](../../../../../tests/community/interactive-terminal-browser.test.mjs) · [助手交办](../../../../../tests/community/conversation-work-controls.test.mjs) · [原对话的资料](../../../../../tests/community/dialogue-material-sources.test.mjs) · [招募](../../../../../tests/community/employee-hiring.test.mjs)

2026-11-26，本机从深度为 1 的 `619374d3` 检出执行相同的 Git 筛选，实际只有 9 个新包。`pnpm install --offline --frozen-lockfile` 复用 1,271 项依赖，`pnpm build:community-native` 成功。在该目录打出的源码包 SHA-256 为 `82833f26cd8cbb23e4e5032d559814496ea75641a8b5edba6f0ebe02f05ae2b3`。打包、构建输出、测试分片和版本比对四份测试合计 5/5 通过。工作流的 14 个任务组合及 28 段 Shell 通过本机结构与语法检查。托管 runner 的回执仍由 R09.4 验收。[分片测试](../../../../../scripts/tests/community-suite.test.mjs) · [源码包测试](../../../../../scripts/tests/community-source-package.test.mjs)

### 新版平台检查独立于旧包构建

2026-11-29，从签署提交 `50a4a9e0` 单独克隆，工作区的 `packages/` 只检出 `teloa/`。冻结锁离线安装、`pnpm build` 和 `pnpm typecheck` 均通过。以下四个正式入口共 29 项通过，零跳过。

| 命令                        | 验证内容                                      | 通过 |
| --------------------------- | --------------------------------------------- | ---: |
| `pnpm test:contract`        | Node 协议与 SDK 契约                          |   11 |
| `pnpm test:platform`        | 平台会话与模块生命周期                        |    8 |
| `pnpm test:node-protocol`   | 无 DSH 和模型凭据时的配对、断线恢复与文件交付 |    5 |
| `pnpm test:workflow-replay` | Temporal 历史重放                             |    5 |

从同一检出运行 `pnpm check:workbench-sources`，指定固定 DSH 源码和迁移样本并要求迁后截图，53 行的来源、构建目标及两套截图均通过清单核对。逐页交互验收仍按 R08.3 跟踪。

[CI 配置](../../../../../.github/workflows/ci.yml)将这些检查放在只检出新包的作业。旧包的构建、类型与契约在完整检出的迁移对照作业运行，改动文件的质量检查也在完整检出执行。当时的入口守卫 `50a4a9e0:tests/repository-test-entrypoints.test.js` 在修改前检出了新旧检查混用，修改后 5 项均通过。此次命令在本机运行，托管 CI 回执由 R09.4 跟踪。

### 仓库测试入口与两个 SDK

2026-11-27，从完整开发检出运行 `node --test tests/repository-test-entrypoints.test.js`。原守卫把 `packages/teloa/` 当作一个包，读取清单时就报错。找到实际包后，又发现旧 SDK 的用例已退出 CI。现由工程已有的包清单找到 27 个包，逐个核对其中自带 `test` 脚本的 16 个包。CI 继续用 `pnpm test:sdk` 验证新 SDK，旧 SDK 的用例随旧契约执行。当时的入口守卫见 `3430a8b4:tests/repository-test-entrypoints.test.js`。[现行根命令](../../../../../package.json)

本机入口守卫 5/5、新 SDK 3/3、旧契约与旧 SDK 875/875 通过。在临时副本分别移除旧 SDK 测试、把新 SDK 的测试换成构建、把后端测试换成名称相近的 Workflow 命令，三次均准确指出漏测的包。本次在本机执行，远程 runner 回执由 R09.4 跟踪。

### 只检出新包时运行默认仓库测试

2026-11-29，在完整工作区和只检出九个新包的独立工作区分别运行 `pnpm test:repo`，两处均为 22/22 通过。独立工作区使用 `pnpm install --offline --frozen-lockfile` 安装，从仓库根目录直接运行检查。CI 将此入口放在第一个社区版分片。原 DSH 工程的 21 份测试文件仍由 `test:repo:legacy` 在完整检出中运行。本次对照了全部文件名与顺序，另运行原工程的入口清单及模型资产测试，7/7 通过。

整个仓库的模型权重检查已迁入默认入口。在独立检出中强制暂存一份名为 `sample.ONNX` 的空文件，检查报告了该文件的路径；撤回这笔暂存后通过。原嵌入包的模型清单与忽略规则继续随该包验收。[仓库检查](../../../../../scripts/tests/model-assets.test.mjs) · [本地与 CI 命令](../../../../../docs/development-workflow.md)

### 在原提交核对地基的历史依据

A1 至 A5 的五份静态复核按各自原来登记的提交标注了 40 处源码与配置。把其中 37 个不同的 `提交:路径` 交给 `git cat-file -e`，在上述只检出新包的克隆中均可找到。现行平台 Cordis、Node 适配器和两端 WebSocket 的依赖链接指向新包清单。旧工作台取材范围按 `61192a3b` 查回原件。复查 `docs/` 的 Markdown 相对链接，指向旧包工作目录的目标已从 58 处降为零。工作台和后端两个活动变更中另有 59 处原件引用，按同一 UI 基准核对了其中 54 个不同的文件和目录。相对链接继续指向各自的截图、新版实现和测试。[历史源码的查看方法](../../../../../docs/architecture/foundation/a6-rewrite-package-boundaries.md#按提交查看源码)

### 2bb63756 的首发检查

2026-11-30，从签署提交 `2bb63756` 的开发检出执行 `pnpm test:contract`（11 项）、`pnpm test:workflow-replay`（5 项）、`pnpm test:node-protocol`（5 项）和 `pnpm --filter @teloa/platform test`（8 项）。29 项均通过，零跳过。离线 Node 检查另建工作区，确认未安装 DSH，并清除传给测试进程的模型凭据。实测覆盖丢失配对回执、补齐单个缺口、分块交付、结果不明时向原目标核对以及平台模块装卸。`pnpm test:repo` 另通过 25 项。[离线 Node 入口](../../../../../tests/community/run-node-offline.mjs) · [CI 配置](../../../../../.github/workflows/ci.yml)

使用固定 DSH 源码、构建输入和 `--require-current-screens` 核对 53 行，全部可定位迁入目标及两种视口的新旧图。74 个固定上游包和 66 处原宿主注册可追溯，注册的实际接入状态仍以[清册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)为准。OpenSpec 任务记录显示后端 27/32 项、前端 7/16 项已勾选。逐页操作和独立整轮仍按[工作台任务](../../2026-12-02-migrate-workbench-interface/tasks.md)和[社区版任务](../tasks.md)验收。

将这些文档放入同一份稀疏检出后，`docs/` 和两个活动变更的 5939 处相对链接及锚点均可打开，101 个不同的显式 Git 对象引用均存在。工作台清册再次通过固定版 DSH 源码、原注册声明与两种视口样本的核对。

在 `50256ed0` 上再次检查时，项目偏好验收记录新增的原编辑器链接仍指向旧工作目录。用 `git cat-file -t` 核实原件后补上了迁移基准。运行 `node --test scripts/tests/community-document-paths.test.mjs`，修正前定位到这 1 处，修正后两项均通过。CI 现在会检查 `docs/` 和活动 OpenSpec 变更中的 Markdown 链接、图片及引用定义。本轮检查了 417 篇。[项目偏好验收](../../2026-12-02-migrate-workbench-interface/evidence/project-context-memory.md) · [回归检查](../../../../../scripts/tests/community-document-paths.test.mjs)

## 2026-11-26 已确认事项的交接

以 `7e1af449` 核对当前任务清单，后端已勾选 24/30，工作台已勾选 6/16。九项决定的原文分列于[后端设计](../design.md)和[工作台设计](../../2026-12-02-migrate-workbench-interface/design.md)。实际覆盖的操作如下。

- 团队 OAuth 已验 3600 秒、3601 秒和未声明有效期三种签发结果。两种配对方向均已核对宿主签署的回执，固定版 DSH 已从员工项目任务运行独立计算。应用依赖脚本、本地 MCP 的授权会话及执行器默认启动方式继续由 R07.3 跟踪。[OAuth 提示与重试](application-oauth.md#一小时边界与工作台提示) · [员工项目任务](team-executor-receipts.md#从员工的项目任务运行脚本) · [工作台登记状态](../../2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md#公开详情里的团队执行器与历史回执)
- 选择多项历史工作补办时，测试核对了实际等待的任务数和零次模型调用。群消息与项目交办分别验证了预选协调员工、换人和取消表单。两个浏览器会话也验证了同名团队环境的目录收藏可以分开，并须手动选用。[补办](../../2026-12-02-migrate-workbench-interface/evidence/plan-history-preview.md#多条历史事项沿用已有额度) · [交办表单](../../2026-12-02-migrate-workbench-interface/evidence/team-coordinator.md#有来源的手动交办) · [目录收藏](../../2026-12-02-migrate-workbench-interface/evidence/registered-project-folders.md#团队容器与跨设备选用)
- 跨项目分享验证了接收人的依据权限，撤权后下一次检索和交付都会收起结论。每日整理覆盖显式启用后所选对话的新消息、撤回授权、等待额度和重复调度。首次选入前的历史仍待决定。[分享与撤权](../../2026-12-02-migrate-workbench-interface/evidence/project-memory-sharing.md) · [每日整理与真实排期](daily-private-memory.md)
- 本人助手以创造模式完成第二轮，员工和侧聊在模型调用前被拒。临时队友面板已在对话与任务的执行详情显示本轮队友、状态和任务，继续交办回到主聊。[创造模式](private-creator-mode.md) · [执行小组](../../2026-12-02-migrate-workbench-interface/evidence/execution-team-panel.md#运行中的临时队友)

本轮工作台核对了 66 处原宿主声明，其中 36 处已接入、18 处部分接入、6 处仅迁源码、5 处待迁入、1 处为宿主内部。计数单位是原注册声明，逐页交接另有 53 行。正式候选的三种安装和独立 CI 回执继续由 R09 跟踪。[来源清册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md) · [社区回归](community-suite.md)

### 11 月 27 日补验

- 团队员工在两种连接方向都能通过原 Node 连接使用同机执行器。在固定版 DSH 的实际任务中，第一次读取丢失回执后，按原请求只取回原结果。新的读取继续使用同一个 MCP 进程。撤销授权后，当前任务和下一项任务都不能再调用。相关协议、CLI、MCP 和技能许可回归 22/22 通过。执行器是否随安装启动、怎样取得未随包提供的依赖，仍按 R07.3 的待决事项办理。[员工本地 MCP 实测](employee-local-mcp.md) · [执行器启用范围](../design.md#团队技能采用的程序) · [应用依赖](../design.md#团队应用采用的程序)
- 团队 OAuth 登录已覆盖回执读不到时核对原授权，以及续期写入后重新检查令牌的实际剩余寿命。在独立团队容器中移除已选目录的收藏后，新开的终端仍在原目录，文件内容和另一团队的同名收藏都可核对。[原授权与回执](application-oauth.md#登录结果暂时读不到时核对原授权) · [同名目录和终端](../../2026-12-02-migrate-workbench-interface/evidence/registered-project-folders.md#两个团队容器里的同名目录)

### 九项决定在同一版本的复验

2026-11-27，在 `393d2cd7` 运行 `node --test --test-concurrency=1 --test-name-pattern` 选取九份社区用例中的 11 个场景，全部通过，用时 220.8 秒。测试用两种连接方向领取并复核同一次许可，用实际签发时长核对 OAuth 边界，在 Firefox 从原群消息确认经办人、选择团队容器的目录收藏和补办历史事项。还核对了接收员工的完整依据、所选私人对话的每日整理和撤回、员工使用创造模式的限制，以及在原面板查看本次执行中的队友。模型和业务内容均为合成样本。

这轮还以 `78785545` 为比较基线运行 `pnpm check:quality`，覆盖 36 个文件。两次独立运行来源清册，分别查到全部 66 处原注册，以及 53 行页面的迁前和迁后截图。已实测的页面操作及仍待接入的部分见[逐页清册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md)。

当日又从签署提交 `a2a4a108c0d89c0540a8783d71fa43a4a433d5b7` 单独检出，运行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native`，九个包均构建成功。按同一组名称串行运行上述 11 个场景，11/11 通过，用时 172.4 秒，零跳过、零取消。初次安装和复验后的 Git 工作区均干净。

## 2026-11-25 工作树核对

以下记录以 `743f665e` 为基线，覆盖两份活动变更、六份增量规范和当时的构建输入。

| 变更                                                                | 规范和场景                      | OpenSpec 实施进度 | 还要关闭的任务                     |
| ------------------------------------------------------------------- | ------------------------------- | ----------------- | ---------------------------------- |
| [平台、Node 和发行](../tasks.md)                                    | 5 份规范，29 项要求，112 个场景 | 24/30             | 6.1、7.3、8.3、9.1、9.3、9.4       |
| [独立工作台](../../2026-12-02-migrate-workbench-interface/tasks.md) | 1 份规范，3 项要求，40 个场景   | 5/16              | 1.1–1.3、3.1–3.3、3.6–3.7、4.1–4.3 |

## 有证据的范围

- **回归和开箱。** 冻结依赖的独立检出 `de78bbc7` 已通过 361/361 项常规回归。三种安装方式另有同一源码包的实测，覆盖真实 Node、本地语音、随包示例、建正式团队和任务验收。每份记录附有自己的版本和环境。正式交付还要在清理旧代码后的同一候选版本复验。[整轮结果](community-suite.md#独立检出-de78bbc7) · [三种安装的首次使用](release-first-use.md) · [源码包](community-source-package.md)
- **外部派活。** SDK、HTTP 和 MCP 按命名调用方绑定的员工提交工作。三种入口拒绝调用方换模型，按员工配置执行。需要本人验收的报告按固定版本交付，撤权后原调用方失去访问权限。[权限、选模和交付回归](external-employee-work.md#外部派活使用员工的模型)
- **界面来源。** 以 `61192a3b` 的 11 个视图为起点，53 个验收行均有实际进入前端构建的目标。固定版 DSH 的 59 个上游包和三个前端补丁已核对。按行还需检查所列的每个操作、依赖和失败恢复。此次发现 S05 原网页策略设置缺失，已补上正式入口、条件表单以及两种屏宽下的同源对照。[逐页来源及分类](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md) · [S05](../../2026-12-02-migrate-workbench-interface/evidence/web-access-settings.md)

## 11 月 25 日核对时的差异

| 范围              | 已有依据                                                                                                                                                                                                                                                                                                                                                                                              | 对应工作的完成条件                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| R06 工具代批      | 只有按已核验来源授予的工具可代批，已有实际领取与撤权测试。[代批回执](delegated-tool-approvals.md)                                                                                                                                                                                                                                                                                                     | 明确本人能否为本机工具自行认定来源，按决定核对同一工具和另一工具的权限。                                     |
| R07、M06 隔离执行 | 平台签发的许可、隔离宿主启停、撤销和插件生命周期均已实测。[隔离宿主](isolated-dsh-extensions.md)                                                                                                                                                                                                                                                                                                      | 确认实际部署中由谁启动受信任的执行器，再从工作台核对目标 Node 上的运行状态和撤销。                           |
| S03 运行预设      | 原员工设置明确拒绝创造模式；产品 5.4 在高级设置中列举了创造模式。当前适配器启动固定版 DSH 的 `headless`，这条上游入口会拒绝接续带预设标记的会话。[产品范围](../../../../../docs/product/feature-scope.md) · 原员工设置 `61192a3b:packages/client/ui-workbench/src/client/role-runtime-config.ts` · [Node 入口](../../../../../packages/teloa/node-dsh-adapter/src/index.ts)                           | 对齐创造模式适用的身份。对支持的身份，实际运行所选设定，完成第二轮、断线恢复和越权拒绝，然后验收设置页。     |
| R08 逐页交接      | 53 行已有来源索引，五项日常操作已有键盘和 TalkBack 记录。官方 MiniMax 实测返回 HTTP 401，本地 SenseVoice 实测通过。[页面证据](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md) · [无障碍实测](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md) · [语音实测](../../2026-12-02-migrate-workbench-interface/evidence/minimax-recognition.md) | 关闭仍待产品决定或正式入口联验的页面。真实第三方识别结果按已有证据记录，后续实测须有有效凭据及新的调用授权。 |
| R09 最终交付      | 新包已有导入限制，发行源码包已有自己的安装回归。[A6 新旧包边界](../../../../../docs/architecture/foundation/a6-rewrite-package-boundaries.md)                                                                                                                                                                                                                                                         | R08 交接后清除旧包、入口和 CI 接线，从同一干净版本复验部署、六份规范及正式用户流程，再同步规范并归档。       |

## 从包目录运行 A6 导入检查

2026-11-29，同一工作台源文件导入旧包 `@teloa/harness-dsh`，从仓库根目录运行 ESLint 报错，从工作台包目录运行却通过。规则现按自身所在仓库定位新旧包。两个目录运行真实 ESLint 均拒绝旧包导入，检查同一份合法的工作台文件均通过。临时仓库还验证了从平台包目录引用其他领域的私有文件会报错。`node --test scripts/tests/check-quality.test.mjs` 共 8 项通过。[导入规则](../../../../../scripts/architecture/import-boundaries.mjs) · [回归用例](../../../../../scripts/tests/check-quality.test.mjs)

同轮对 `2a3a0aa1` 的现行文档做只读检查。范围为 AGENTS.md、docs 以及 OpenSpec 规范和活动变更，共 438 份 Markdown。7,353 处带本地路径的引用均能找到目标，1,699 处指向 Markdown 章节的引用均能定位标题或显式锚点。历史归档未计入。

签署上述修复后，从实际分支起点运行 `pnpm check:quality --base 0a13f393`，覆盖 3,178 个变更文件，退出码为 0。构建输出、发行文档路径、组件比对、源码包、测试分片、宿主注册及工作台源码追踪的七份测试文件共 13 项，全部通过。

## 7ca3ab0e 的独立契约与读屏复验

2026-11-30，在独立 Ubuntu 解出签署提交 `7ca3ab0e` 的九个新包，按冻结锁文件离线安装并执行 `pnpm build:community-native`，构建通过。随后用 `node --test --test-concurrency=1` 运行 `node-protocol-versions`、员工 SDK 和 `history-replay` 共 16/16 通过。`pnpm --filter @teloa/platform test` 8/8 通过。`node tests/community/run-node-offline.mjs` 5/5 通过，程序确认隔离检出中没有 DSH 或模型凭据。三组共 29 项，零跳过。SDK、平台或 Node 协议的检查结果各以其实际用例为准。[Node 协议](../../../../../tests/community/node-protocol-versions.test.mjs) · [Temporal 重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

同一运行源码的五项日常操作在 macOS Firefox 纯键盘与 Android TalkBack 分别通过。网页录音也在 Android Chrome 用真实本地识别补验。分支基线 `0a13f393` 到此次检查覆盖 3,192 个变更文件，`pnpm check:quality --base 0a13f393` 通过。全量回归与逐页交接仍在各自清单推进。[桌面及手机读屏](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-11-30--7ca3ab0e-的桌面和手机操作) · [本地语音](release-browser-regression.md#7ca3ab0e-的本地语音复验)

## 清理旧工程后的验收对照

以 `15207388` 的活动变更清点。后端 28/32 项，工作台 7/16 项已勾选。六份增量规范共 39 项要求、217 个场景。这些数目对应规范段落和任务勾选。实际通过的场景以各次运行的版本和断言为准。

| 增量规范       | 要求／场景 | 复验入口与证据                                                                                                                                                                                                                              |
| -------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 业务记录       | 4／13      | [本人录入和版本冲突](local-business-records.md) · [员工整组更正](business-record-changes.md) · [来源和两类看板](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/teams-and-business.md#业务)                           |
| 协作上下文     | 13／50     | [R06 各批](../tasks.md#6-r06-助手知识与协作) · [独立阶段成果](project-milestone-delivery.md) · [调整申请](project-adjustment.md) · [复盘](project-retrospective.md)                                                                         |
| 环境能力       | 5／51      | [R07 各批](../tasks.md#7-r07-环境工具扩展与运行诊断) · [应用 OAuth](application-oauth.md) · [受管工具隔离](managed-tool-isolation.md)                                                                                                       |
| 团队资源准备   | 9／25      | [R02 两个来源、独立团队与部署绑定](../tasks.md#2-r02-团队与资源准备) · [团队配置与回执](team-lifecycle-receipts.md) · [市场逐页证据](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/library-market-settings.md#市场) |
| 按版交付       | 5／13      | [R04 计划、批准与按版验收](../tasks.md#4-r04-任务计划批准与按版验收) · [外部派活与结果](external-employee-work.md)                                                                                                                          |
| 工作台逐页迁移 | 3／65      | [53 行来源、构建去向和前后截图](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收) · [逐页实施和独立验收任务](../../2026-12-02-migrate-workbench-interface/tasks.md)                                 |

R06.6 的阶段成果和独立版次已有两端实测，已送审里程碑的调整规则仍见[原决定事项](project-adjustment.md)。R07.3 已验独立授权、隔离调用及撤回，受管程序默认启用和账号选择仍见[程序设计](../design.md#团队技能采用的程序)，自动下载来源见[应用设计](../design.md#团队应用采用的程序)。工作台的仅选团队交办及永久清理仍各有独立待确认项。[W04](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/work-and-conversations.md#工作) · [T07](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/teams-and-business.md#团队与项目)

R09.3 已核对旧包和入口清理。清理后的两端主要流程、三种同包安装及恢复均有独立记录。R09.4 继续按当前候选的完整回归、逐页状态和适用规范逐项核对。[旧工程清理](legacy-package-retirement.md#重构分支移除旧源码与入口) · [正式安装](community-source-package.md#41740bdb-的三种正式安装) · [整轮与专项回归](release-browser-regression.md)

从 `7e28e29c` 干净检出的构建运行 `pnpm --filter @teloa/platform test`（8/8）和 `pnpm --filter @teloa/worker replay`（5/5），均无跳过。这一构建也通过桌面纯键盘与 Android TalkBack 办理同样五项工作。[无障碍复验](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-11-30--清理旧工程后的桌面和手机操作)

同一检出的两种浏览器首屏测量均通过。市场本地包导入语言联验及工作台文案键合跑 2/2，通过十种语言下的导入和 2,396 个静态键检查。[实际首屏样本](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-11-30--清理旧工程后的首屏实测) · [语言用例](../../../../../tests/community/market-installation-languages.test.mjs)

清理后在重构分支执行 `pnpm check:quality --base 0a13f393`，覆盖 3,230 个变更文件，退出码为 0。七项 OpenSpec 严格检查通过。随后补录的 Ubuntu 文件预览诊断也单独通过质量与规范检查。[Ubuntu 专项结果](release-browser-regression.md#a18112c1-的独立-ubuntu-专项)

## 5e223922 的发行检查

2026-11-30，本机以 `5e223922` 的工作区代码及已比对的发行前端复验。平台单元及接口套件 8/8、Temporal 流程重放 5/5、无 DSH 或模型凭据的 Node 离线验收 5/5、仓库测试 25/25，均零失败和跳过。以 `0a13f393` 为分支起点核对 3,235 个变更文件，`pnpm check:quality` 退出 0。[源码与宿主清册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#逐页清点与待接入操作) · [断网首次使用](community-source-package.md#5e223922-的队列提示候选) · [首屏测量](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-11-30--5e223922-的发行包首屏) · [程序回退与冷恢复](cold-recovery.md#612b354d-与-5e223922-之间的回退和恢复)

## f71fa554 的逐页制品与来源复核

2026-11-30，使用当前工作台构建、固定版 DSH 的上游 Git 对象及逐页样本目录，运行 `pnpm check:workbench-sources --dsh <固定源目录> --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`，退出码为 0。11 个原视图和 53 行都可定位到新包源码。53 行均有迁前和迁后截图。清单核对 1,254 个原宿主文件及 88 个已迁入的 DSH 文件，逐项保留使用、部分接入、只迁源码与发行条件。图片与源码检查对照的是已经留档的样本。[逐页样本和依据](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)

从 `f71fa554` 完整 Git 归档另行离线安装并执行 `pnpm build:community-native`。供浏览器读取的 697 个工作台文件逐项与发行包构建核对，路径与 SHA-256 一致。`89ce152b` 的分支质量检查以 `0a13f393` 为基线，覆盖 3,233 个变更文件，退出码为 0。OpenSpec 严格检查 7/7 通过。[发行归档和实际镜像核对](community-source-package.md#f71fa554-的窄屏资料候选)

## 0898908f 的独立契约与仓库复验

2026-11-30，在 macOS 从签署提交 `0898908f` 解出完整 Git 归档，逐一核对 3,660 个 Git 条目的对象摘要和权限，再冻结离线安装。四个入口共 29/29 通过，零跳过。

| 命令                        | 通过 | 验证内容                               |
| --------------------------- | ---: | -------------------------------------- |
| `pnpm test:contract`        |   11 | Node 协议版本和员工 SDK                |
| `pnpm test:platform`        |    8 | 平台生命周期和业务入口                 |
| `pnpm test:node-protocol`   |    5 | 无 DSH 和模型凭据的 Node 联验          |
| `pnpm test:workflow-replay` |    5 | 用已保存的代表性历史重放 Temporal 流程 |

同一解包目录的 `pnpm typecheck` 通过。仓库检查在那里有三项报错，均依赖 Git 目录、索引或对象。另从同一签署提交建立干净 Git 检出并冻结离线安装后，`pnpm test:repo` 25/25、`pnpm exec openspec validate --all --strict` 7/7 通过。两边均检查了源码提交。完整浏览器回归以正在运行的候选及其原始回执为准。[发行包与归档记录](community-source-package.md#0898908f-的源码包复核)

同一候选的桌面纯键盘与 Android TalkBack 各通过五项日常工作。两个桌面浏览器各完成三对冷热缓存的首页测量。`cdf59406` 的 `pnpm test:repo` 通过 25/25，零取消和跳过。[键盘和手机回执](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-11-30--f71fa554-发行候选) · [首屏实测](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-11-30--f71fa554-发行候选首屏)

## 389f0979 的独立专项复验

2026-12-01，在 macOS `389f0979` 和独立 Ubuntu arm64 `687ae3df` 的冻结构建上，`pnpm --filter @teloa/platform test` 各通过 8/8，`pnpm --filter @teloa/worker replay` 各通过 5/5。直接运行 `node --test tests/community/node-protocol-versions.test.mjs packages/teloa/sdk/tests/*.test.mjs`，两端各通过 11/11。三组测试均零失败、取消和跳过。两份检出的产品源码与锁文件相同。

在两端同一构建另运行 `node tests/community/run-node-offline.mjs`，各自新建无 DSH 和模型凭据的环境，均通过 5/5，零失败、取消和跳过。仓库级工具测试首次在无 Git 元数据的归档目录运行时，两端各有三项因需要 Git 索引或对象而失败。转到带 Git 元数据的 macOS `f5a3f062` 工作树后，`pnpm test:repo` 通过 25/25，零跳过。里程碑专项另有两端各 6/6 的记录。[阶段成果验收](project-milestone-delivery.md#389f0979-发行候选复验) · [发行候选](community-source-package.md#389f0979-的员工工具授权候选)

## a7667f3b 的运行证据与归档条件

2026-12-01，使用 `openspec status` 和 `openspec instructions apply` 读取两项活动变更。后端任务 29/32，工作台任务 8/16。五份后端增量和一份工作台增量共 39 项要求、229 个场景，按规范原文计数。独立检查通过 OpenSpec 严格校验 7/7 和仓库工具测试 25/25。

| 核对项                | 本轮证据                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作台逐页来源        | 固定上游源码及留档样本检查通过，11 个原视图、53 行均有新包源码去向及原版和迁入版截图。66 处原宿主注册仍按实际接入状态记录。[逐页来源](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)                                                                                     |
| 工作台发行入口        | 源码包的桌面键盘和十种语言联验、两个浏览器各六次首屏测量均通过。[桌面与语言](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--a7667f3b-的发行包复验) · [首屏](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-01--a7667f3b-的发行包首屏) |
| 平台、Node 与两版 DSH | 分别读取实际镜像依赖。固定平台上用两种方向交换两版 DSH，工作台摘要一致，升级前的失败输入可以接续。[引擎与协议](dsh-engine-upgrade.md#a7667f3b-的协议-19-复验)                                                                                                                                                       |
| 发行安装与停写恢复    | 包内实际安装和版本、Worker 历史回放、隔离探针和同版冷恢复均有回执。[发行包](community-source-package.md#a7667f3b-的项目工具回执候选) · [冷恢复](cold-recovery.md#a7667f3b-的同版冷恢复)                                                                                                                             |

R07.3、R08.3、R09.4 仍以[后端任务](../tasks.md)的完整条件核验。工作台剩余的逐页接口、操作及独立验收继续按[迁移任务](../../2026-12-02-migrate-workbench-interface/tasks.md)记录，已暂缓的入口按原条件查验。新候选整轮回归及未通过的样本保留各自记录。

## 2062c129 的业务记录规范核验

2026-12-01，`openspec status` 和 `openspec instructions apply` 确认本变更为 `spec-driven`，32 项中完成 30 项。五份增量共 36 项新增要求、161 个场景。本轮逐项核对其中业务记录规范的 4 项要求和 13 个场景。其他四份仍归各自专题及整轮复验。[业务记录规范](../specs/business-record-tracking/spec.md) · [整轮版本](community-suite-release-candidates.md#2062c129-的整轮测试源码)

| 要求                             | 实现与验收证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 来源进度，3 个场景               | `BusinessRecords.commitPage` 在同一事务写入事实和游标，按来源和批次保留原回执。核对两来源同号、缺口与明确撤回，以及平台主动连接时分块重取和撤销配对。撤回后从历史取回已验收版本的原依据。[记录事务](../../../../../packages/teloa/platform/src/domains/records/index.ts) · [来源事实](../../../../../packages/teloa/platform/tests/record-facts.test.ts) · [监听采集](../../../../../tests/community/node-collection.test.mjs) · [固定报告与证据](../../../../../tests/community/report-follow-up.test.mjs)         |
| 看板与证据，2 个场景             | 聚合、分组翻页和明细使用同一事实位置与读者范围，区分缺值和零。撤销授权后重新核对详情与下载，原引用仍指向固定版。[视图查询](../../../../../packages/teloa/platform/src/domains/views/index.ts) · [数值与分页](../../../../../tests/community/dashboard-measures.test.mjs) · [两套看板](../../../../../tests/community/business-data.test.mjs)                                                                                                                                                                        |
| 本地台账与员工录入，6 个场景     | 在无来源团队录入、并发更正与重收原回执，拒绝外部记录覆盖和跨团队写入。单选、多选及关联按本队定义固定，打开关联重新核对读权。实际员工执行绑定录入授权，撤销及重授权后从新执行生效。[台账写入](../../../../../packages/teloa/platform/src/domains/records/local-writes.ts) · [本地台账](../../../../../tests/community/local-business-records.test.mjs) · [固定关联](../../../../../tests/community/record-reference-fields.test.mjs) · [员工执行](../../../../../tests/community/employee-record-execution.test.mjs) |
| 员工更正，本人整组采用，2 个场景 | `RecordChanges.decide` 同一事务保存记录和决定，按修订、摘要和原请求核对。测试分别核对报告与更正审批、回执丢失、任一原版变化整组过期、跨团队拒绝和读权撤回。[决定事务](../../../../../packages/teloa/platform/src/domains/record-changes/service.ts) · [报告与整组采用](../../../../../tests/community/employee-change-review.test.mjs) · [冲突与收回权限](../../../../../tests/community/employee-change-conflicts.test.mjs)                                                                                        |

从 `2062c129` 冻结构建用 Node 测试运行器及 `--test-concurrency=1` 复验。平台 `http-collection.test.ts` 和 `record-facts.test.ts` 共 4/4，社区八个采集、看板、台账、员工和更正测试文件共 14/14，零失败、取消和跳过。固定报告在明确撤回后的行为使用同产品源码 `cf92ae44` 的 [R05 复验](../verification.md#r05-首个可用里程碑复核--2026-11-22) 对照。`2062c129` 的 macOS 和 Ubuntu 整轮中，旧轮失败的第 36 项看板和第 66 项计划卡均已通过。

R08.3 仍待接收工作台逐页验收，R09.4 等待两端整轮和独立交付复核结果。证据对应业务记录的一份增量，整体归档继续按原任务核对。[工作台任务](../../2026-12-02-migrate-workbench-interface/tasks.md) · [后端任务](../tasks.md)

## 2062c129 的任务交付规范核验

2026-12-01，核对任务交付规范的 5 项要求、13 个场景。以 `2062c129` 冻结构建复验外部派活、员工对话交办、私人助手报告、任务与计划目录及额度。五个测试文件串行运行，8/8 通过，零失败、取消和跳过。历史补办、排期和同版冷恢复沿用产品源码一致的 `cf92ae44` 专项结果。[任务交付规范](../specs/versioned-work-delivery/spec.md) · [整轮版本](community-suite-release-candidates.md#2062c129-的整轮测试源码)

| 要求                           | 实现与验收证据                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 历史补办与实时派活，3 个场景   | 按来源接入边界区分历史和新变化，预览固定的时间范围，按本人选定的记录补办。用例核对回执重取、未选记录和原有任务、计划与本人额度。[计划写入](../../../../../packages/teloa/platform/src/domains/plans/record-plans.ts) · [来源接入与多条补办](../../../../../tests/community/record-assignments.test.mjs) · [目录与补办](../../../../../tests/community/work-directory.test.mjs)                                                             |
| 计划排期，2 个场景             | 以计划的当前修订和时区读取下一次触发。浏览器复验核对保存、过期回执和归档，保留旧任务的来源。[排期查询](../../../../../packages/teloa/platform/src/domains/plan-schedules/forecast.ts) · [实际排期复验](../../2026-12-02-migrate-workbench-interface/evidence/conversation-plan-cards.md#cf92ae44-的原计划与排期复验)                                                                                                                       |
| 按版本交付与复核，5 个场景     | 外部调用沿用员工模型，按实际调用授权读取已发布版本。补办和首次交办核对原判定，报告退回后保留固定版，批准按原参数核对，在停写恢复后用原批准与原回执收尾。[员工入口](../../../../../packages/teloa/platform/src/domains/employee-api/works.ts) · [外部派活](external-employee-work.md#外部派活使用员工的模型) · [安全运营复验](../verification.md#r05-首个可用里程碑复核--2026-11-22) · [同版冷恢复](cold-recovery.md#cf92ae44-的同版冷恢复) |
| 员工对话交办，1 个场景         | 从原对话交办，固定团队和来源。浏览器与接口核对回到原消息，以及新任务只携带当前员工可读取的内容。[派活与来源固定](../../../../../packages/teloa/platform/src/domains/assignments/from-conversation.ts) · [原对话交办](dialogue-assignments.md)                                                                                                                                                                                              |
| 私人助手的任务和验收，2 个场景 | 派活时固定所选团队、Node 和目录，未选团队时归入通用团队。断线后重取同一任务，回到原消息与固定报告，只有本人可验收。[报告命令](../../../../../packages/teloa/platform/src/domains/deliveries/commands.ts) · [助手报告](assistant-reports.md) · [冻结构建用例](../../../../../tests/community/assistant-report.test.mjs)                                                                                                                     |

本次核验补充任务交付的验收证据。工作台逐页交接、完整回归和独立终验仍按 OpenSpec 的未勾选任务处理。[后端任务](../tasks.md) · [工作台任务](../../2026-12-02-migrate-workbench-interface/tasks.md)

## 2062c129 的团队资源规范核验

2026-12-01，逐项核对团队资源的 9 项要求和 25 个场景。以 `2062c129` 的平台、Node 和工作台构建为准，浏览器的中断场景核对原请求号、实际写入次数与重新打开后的团队。[团队资源规范](../specs/team-resource-provisioning/spec.md) · [整轮版本](community-suite-release-candidates.md#2062c129-的整轮测试源码)

在冻结构建使用 Node 测试运行器按文件串行复验。市场、草稿、配置、员工与凭据的 16 个社区测试文件通过 28/28，用时 472 秒。技能目录与采用通过 4/4，平台建队事务通过 1/1，共 33 项通过，零失败、取消和跳过。手动填写应用的回执用例在同一版本 macOS 和 Ubuntu 整轮的第 83 项均已通过。[本地技能用例](../../../../../tests/community/local-skill-adoption.test.mjs) · [手动应用用例](../../../../../tests/community/custom-mcp-applications.test.mjs)

| 要求                         | 实现与验收证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 选中草稿并采用，5 个场景     | 草稿保留选中的回复片段和版次，关闭预览不生效。跨页编辑保留输入，原创建及采用回执可重取。技能与手动应用还需核对请求号、目标、包和所选资源，只有查无记录后才用原请求提交。[草稿接口](../../../../../packages/teloa/platform/src/domains/resource-drafts/index.ts) · [首次创建](../../../../../tests/community/resource-draft-creation.test.mjs) · [Firefox 草稿](../../../../../tests/community/resource-drafts-browser.test.mjs) · [技能与应用采用](local-skill-adoption.md#按原请求核对团队采用)                                                                                     |
| 中断恢复和新版另建，2 个场景 | 准备事务提交前故障不留下半建团队。提交后同号同参返回原回执，同号改参返回冲突。同源新版经本人另建，原配置、数据、授权及待办仍从原队办理。[准备事务](../../../../../packages/teloa/platform/src/domains/teams/index.ts) · [事务中断](../../../../../packages/teloa/platform/tests/team-preparation.test.ts) · [新版另建](../../2026-12-02-migrate-workbench-interface/evidence/team-package-editions.md)                                                                                                                                                                               |
| 团队 DSH 插件暂缓，1 个场景  | 三种来源使用同一资源依赖核对。草稿预检列出不可用的插件，绕过预检提交仍被拒绝，取消选择后可确认采用。团队插件操作没有正式入口。[依赖核对](../../../../../packages/teloa/platform/src/domains/resources/index.ts) · [草稿预检](../../../../../tests/community/resource-drafts.test.mjs) · [平台公开入口](../../../../../tests/community/team-extensions.test.mjs)                                                                                                                                                                                                                      |
| 官方目录兼容状态，2 个场景   | 同一条目的两版分别展示兼容状态。确认时再核对当前可信目录。测试在提交尚未取得锁时撤回适配，平台拒绝且不创建团队，最近通过核验的目录仍可浏览。[目录核验](../../../../../packages/teloa/platform/src/domains/catalog/index.ts) · [两版目录与撤回](../../../../../tests/community/market-compatibility.test.mjs)                                                                                                                                                                                                                                                                         |
| 团队显示配置，3 个场景       | 分队保存和比较修订，不改原定义、业务记录或既有授权。选定配置可随包分发，冲突在预检可见。数字下钻固定显示版本和数据位置，读权撤回后不再显示相应记录。[显示配置](../../../../../packages/teloa/platform/src/domains/team-presentations/index.ts) · [跨队及下钻](../../../../../tests/community/team-presentations.test.mjs)                                                                                                                                                                                                                                                            |
| 部署单独绑定，6 个场景       | 两队采用同包后独立绑定来源与员工权限。暂停和退役保留原回执，已受理的工作可收尾，交接后保留原成果。建队回执限本人，异内容不借用官方审核标记。技能逐文件核对、按版去重，保存时不安装程序或授权。[独立绑定](../../../../../tests/community/team-access.test.mjs) · [暂停](../../../../../tests/community/employee-lifecycle.test.mjs) · [退役与交接](../../../../../tests/community/employee-retirement.test.mjs) · [建队回执](../../../../../tests/community/team-package-editions.test.mjs) · [本地技能](../../2026-12-02-migrate-workbench-interface/evidence/local-skill-import.md) |
| 导出和分发许可，2 个场景     | 下载重核许可并绑定预览摘要，撤权后原清单不可下载。独立部署重新取得固定版定义和已选资料，接收团队用独立环境、空业务数据和自己的授权。[导出入口](../../../../../packages/teloa/platform/src/domains/team-export/index.ts) · [跨安装用例](../../../../../tests/community/team-export.test.mjs)                                                                                                                                                                                                                                                                                          |
| 正式团队配置历史，2 个场景   | 重试只保留一份采用回执，分开记录新增和复用。核对早期回执范围、固定旧修订和当前设置，另一队的链接不能读取原回执。[历史查询](../../../../../packages/teloa/platform/src/domains/teams/configuration-history.ts) · [只读历史用例](../../../../../tests/community/team-configuration-history.test.mjs)                                                                                                                                                                                                                                                                                   |
| 更换凭据前核对连接，2 个场景 | 工作空间共享模型连接按实际绑定显示资源数，解除绑定后重新计数。撤销后能查原连接，但实际取用被拒绝。凭据值、连接设置和专用密钥不出现在清单中。[连接查询](../../../../../packages/teloa/platform/src/domains/team-access/credential-connections.ts) · [连接与撤销用例](../../../../../tests/community/credential-connections.test.mjs)                                                                                                                                                                                                                                                  |

## 2062c129 的协作规范核验

团队、协作群、项目、资料、记忆、发布和代批共 13 项要求、53 个场景，按[协作验收记录](collaboration-release-audit.md)查看实施断言、首次失败和专项复验。工作台当前仍有三处 C03 注册独立待接入或复验，其他事项按[发行候选逐页来源核对](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#2062c129-发行候选的来源对照)处理。

## 2062c129 的执行环境规范核验

执行环境、程序、OAuth 和当前获准工具共 5 项要求、57 个场景，见[执行环境验收记录](environment-release-audit.md)。至此五份后端增量均已整理场景与证据。R08.3 仍需完整接收工作台逐页回执，R09.4 仍需依据整轮和独立终验收口。

## 6686e054 的交付条件核对

`openspec status` 确认两项变更的计划产物均齐备。`openspec instructions apply` 显示后端已勾选 30/32 项、工作台已勾选 11/16 项。五份后端增量共有 36 项要求、161 个场景，逐项证据从[业务记录规范核验](#2062c129-的业务记录规范核验)查起。[后端任务](../tasks.md) · [工作台任务](../../2026-12-02-migrate-workbench-interface/tasks.md)

工作台增量有三项要求、71 个场景。原界面与交互的 29 个场景按[逐页实际验收](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)复核。平台公开契约的 21 个场景结合[接口样本](../../2026-12-02-migrate-workbench-interface/evidence/platform-contracts.md)和[同版发行包复验](release-6686e054.md#工作台与外部交付)。团队和包定义边界的 21 个场景对照[团队及业务页面](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/teams-and-business.md)与[资料、市场及设置](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/library-market-settings.md)。独立工作台、平台和 Node 的构建与启动已留证，逐页交互继续依据下表验收。[工作台增量](../../2026-12-02-migrate-workbench-interface/specs/workbench-page-parity/spec.md) · [构建与启动](release-6686e054.md)

逐页来源检查已有 53 行新旧桌面及窄屏截图，登记了 66 处原注册的接入状态。17 处注册关联待决项。其中标记待接入或复验的 11 处均有待决条件，多个注册可能关联同一项决定。[来源及条件核对](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#c03-待决条件核对)

| 任务                 | 已有证据及尚待完成的验收                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作台 3.1           | 已验收目录筛选、项目内交办及现行计划详情。W04 [仅选团队时手动交办](../../2026-12-02-migrate-workbench-interface/design.md#仅选团队时从任务目录交办)已确认，待接入及验收。W06 已确认[对话启停与修改](../../2026-12-02-migrate-workbench-interface/design.md#从对话办理持续计划的启停与修改)和[单个计划归档](../../2026-12-02-migrate-workbench-interface/design.md#持续计划的归档入口)，待接入及验收。                                                                                                                                                                           |
| 工作台 3.2           | 已有诊断、终端和事件流重连的[发行包复验](release-6686e054.md#工作台与外部交付)。剩余原入口含[对话副本](../../2026-12-02-migrate-workbench-interface/design.md#从普通对话创建副本)、[员工提及](../../2026-12-02-migrate-workbench-interface/design.md#私人主聊中的员工提及)、[拒收草稿](../../2026-12-02-migrate-workbench-interface/design.md#资料引用被拒时的草稿)、[系统应用](../../2026-12-02-migrate-workbench-interface/design.md#文件与目录的系统应用入口)及[三处 C03 注册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#c03-待决条件核对)。 |
| 工作台 3.3           | 已有本次迁移的项目、团队与员工验收回执。剩余入口含[跨团队应用连接](../../2026-12-02-migrate-workbench-interface/design.md#跨团队项目的应用默认连接)、[项目与群的关联](../../2026-12-02-migrate-workbench-interface/design.md#项目与协作群的显式关联)、[员工工作日志来源](../../2026-12-02-migrate-workbench-interface/design.md#员工档案的工作日志)及[团队清除时的 Node 数据](../../2026-12-02-migrate-workbench-interface/design.md#永久清除团队时的-node-数据)。                                                                                                              |
| 工作台 4.1、后端 8.3 | [五项日常操作、十种语言和首屏](release-6686e054.md#工作台可访问性)已在该候选复验。仍需逐行接收 3.1–3.3 已确认范围内的关键操作回执、异常恢复及差异依据。                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 工作台 4.3、后端 9.4 | [正式安装、构建及恢复](release-6686e054.md)和[整轮回归](release-6686e054.md#常规回归分片)已有回执。逐页交付完成后，核对本页五份后端增量场景和工作台增量的实际覆盖，再同步已通过的规范并归档。                                                                                                                                                                                                                                                                                                                                                                                   |
