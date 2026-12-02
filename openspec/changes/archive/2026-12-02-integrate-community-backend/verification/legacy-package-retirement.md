# R09 已移除的旧包

## 独立 DSH SSH 配置生成器

2026-11-30，按[产品功能取舍](../../../../../docs/product/feature-scope.md#54-要舍的已定)移除旧包 `packages/native-remote`。它提供命令行生成器，未注册工作台页面。原件、用法和九项原包测试可从 Git 提交 `9c3af2f8` 查阅。

同时移除了旧宿主专门用于 SSH helper 的三个版本的补丁、清单和对应的沙箱测试。DSH 版本基线、pnpm 安装配置及锁文件均已移除 SSH 连接、远程文件、远程进程和远程沙箱四个包。锁文件只发生删除。Testcontainers 经另一条依赖路径使用的 `ssh2` 仍在其安装图中。[引擎基线](../../../../../config/dsh-package-versions.json) · 剩余官方提供方与安装图检查见 `a5776e17:tests/DSH可选依赖基线.test.js`。

从独立检出离线执行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm build:legacy`，三项均通过。`pnpm check:dsh` 在清理前核对 320 个实际安装的引擎包，清理后核对 316 个，固定版仍为 `0.2.1-rc.2`。首次只构建新版就运行旧对照测试时，语音准备测试缺少原宿主的编译输出，另一项测试把检出路径中的字符串误认为插件名。按 CI 顺序补建原宿主，并按声明的插件名核对目录后，七份测试共 41/41 通过，零跳过。

其中配对 Node 的文件读取覆盖双方主动连接、分块之间文件被替换、撤销配对后拒绝后续读取。传输还核对了只允许平台主动连入时交付完整文件。这些检查使用本机独立测试进程和临时 PostgreSQL。[读取执行环境文件](../../../../../tests/community/working-file-reads.test.mjs) · [执行文件交付](../../../../../tests/community/reverse-file-transfer.test.mjs) · [Node 协议](../../../../../tests/community/node-protocol-versions.test.mjs)

此时源码工作区仍有 17 个旧包。旧后端和旧 DSH 宿主通过相对路径读取旧 SDK 契约，原后端测试还直接读取旧 SDK 客户端。它们需要随相应调用方清理。新版对外派活沿用[新版 SDK 的接口与验收](external-employee-work.md)。

### 从签署提交安装和恢复

从 `a5776e17` 生成发行包，SHA-256 为 `7b22fc1560a7362122f5b27f5145f0b9e3ee46bdead6252bde3f2bbf2f92d65f`。解压后冻结、离线安装并构建，随后构建平台、Node、Worker 和执行器四个镜像。在各镜像的只读文件系统内断网核对发行许可和声明，每个镜像的 28 份文件摘要均与源码包相同。[发行构建和检查步骤](../../../../../.github/workflows/ci.yml)

在本机独立测试部署运行 pnpm 和 Compose 首装，2/2 通过；两种方式报告相同的组件、数据库和 Worker 程序版本。网页断网首启可查看 3 条虚构业务记录，用同一份包新建的正式团队有 0 条记录、0 个来源绑定，浏览器外部请求数为 0。Compose 冷恢复还原了 11 个卷和 70,016 字节的已确认正文。原生会话、失败输入检查点均可找回，结果不明的操作通过一次查询找回原目标的唯一写入；模拟部分还原失败后成功回滚。[安装核对](../../../../../tests/community/compare-release-modes.mjs) · [冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

另用回环模型端点在清理后的依赖组合上切换 DSH `0.2.1-rc.2` 和 `0.2.1-rc.3`。两个引擎沿用平台 `0.1.0` 及同一工作台入口摘要，跨版本接续、私人助手文件工具和无工具侧聊合计 3/3 通过。[两版真实引擎对照](../../../../../tests/community/engine-upgrade/compare.mjs)

## 旧版可选硬件接入包

2026-11-30，移除旧宿主的 `packages/xiaozhi-mcp`、装配补丁、专属测试以及旧宿主测试中直接装配该包的用例。原实现可在 `5ef3f366:packages/xiaozhi-mcp` 查阅。锁文件只移除该包的工作区条目，其余依赖解析保持一致。硬件设置沿用已经迁入的原界面，按照 D3 显示当前部署的配对状态。[D3 交付范围](../../../../../docs/architecture/entrypoints/d3-voice-and-devices.md) · [硬件设置对照](../../2026-12-02-migrate-workbench-interface/evidence/optional-voice-and-device-interfaces.md)

从空目录离线安装冻结依赖并构建，固定版 DSH 的 316 个包全部通过检查。工作台输出的 695 个文件与 `a5776e17` 发行包的构建逐文件摘要相同。四份社区测试通过 21 项。Firefox 从设置进入原硬件页，停用状态下的配对请求数为零。原通话条的目标、返回和挂断由独立界面样本核对。直接语音识别因首轮缺少录音样本而跳过，使用本机固定版 SenseVoice 和合成录音补验后 1/1 通过。[设置验收](../../../../../tests/community/optional-settings.test.mjs) · [通话条](../../../../../tests/community/voice-call-panel.test.mjs) · [本地转写](../../../../../tests/community/web-voice.test.mjs)

同一检出构建旧工作台对照程序，原硬件页浏览器用例及旧宿主仍在使用的通道回归合计 7/7 通过。现行源码清册仍可从固定基准定位 66 处原注册及 53 行的原、新两套截图，源码检查的四项测试均通过。工作区剩余 16 个旧包。[源码清册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md)

### 复验签署版源码包

从 `b24f0165` 制作社区源码包，SHA-256 为 `bde8f0f43b19e7203ce5348bc150754afb6a1d9225efea1f767647bdcd1b53df`。解包后的 1,824 个文件均来自新版发行范围。与上一个安装包比对，仅发行清单、执行器修复和对应测试发生变化。本次复用构建输入相同的平台、Node 和 Worker 镜像，执行器镜像包含本次修复。只读且断网的 Worker 镜像重放了五份 Temporal 流程历史，5/5 通过。[历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

正式源码包解压后冻结离线安装并构建。pnpm 和 Compose 首装测试 2/2 通过，均无跳过。两套安装的实际组件、数据库及 Worker 程序一致。断网首启实测包含 3 条示例记录，正式团队有 0 条记录、0 个来源绑定，浏览器外部请求数为零。[安装版本核对](../../../../../tests/community/compare-release-modes.mjs) · [断网首用](../../../../../tests/community/example/release.mjs)

从同一安装包再次做 Compose 冷恢复。恢复 11 个卷、70,016 字节的确认正文、原生会话和失败输入检查点。原待批准请求恢复后仍可由本人拒绝，合成目标未收到写入或查询。结果不明的请求仍为一次写入、一条目标记录，经一次只读查询核实。模拟部分恢复失败后成功回滚。[独立恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## 原版对照从 Git 独立检出

2026-11-30，原工程、原工作台和原 Node 对照作业从固定的 `c3ae1639bf26d9a47eb8af4a0779eb501b637296` 检出并安装冻结依赖。原测试用该提交自带的脚本和包构建。在当前检出运行平台、协议、Temporal、仓库质量和社区版验收。前端原始源码及逐页截图仍按 `61192a3b` 的工作台基准核对。[CI 配置](../../../../../.github/workflows/ci.yml) · [原界面来源](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md)

当前质量检查从新版 Node 适配器追踪实际安装的 DSH 依赖，也核对间接依赖的名称、版本和安装位置。版本以项目固定清单为准。测试把适配器经别名间接使用的引擎从 `1.0.0` 换成 `1.1.0`。原检查放过了这次变化，现会报出依赖路径及预期和实际版本。[依赖规则](../../../../../scripts/architecture/workspace.mjs) · [版本漂移用例](../../../../../scripts/tests/check-quality.test.mjs)

本机使用独立 Git 检出复现 CI 的目录布局，两边分别执行冻结离线安装。原版检出构建原工作台并通过客户端检查，核对 316 个实际安装的 DSH 包，原契约通过 875/875。当前检出的 `packages` 只含新版目录，`pnpm build`、`pnpm test:repo`（25/25）、`pnpm check:quality --base HEAD` 均通过。CI 先构建新版包再检查变更，供 ESLint 解析包公开出口。另核对了 34 段工作流 Shell 语法及七项 OpenSpec 严格校验。以上是本机复现结果，GitHub Actions 运行结果待独立复验。

补跑旧工程的 `pnpm typecheck:legacy` 时，旧硬件测试在预期生成安装身份后直接将可能为空的返回值传给存储组件，TypeScript 因此报错。提交 `25a81e6e60ef40d5841d5e082ef945666433d3b4` 加入安装身份存在的断言，在独立检出中复测通过类型检查及该文件的 4 项测试。CI 对照更新到此提交，已按工作流命令验证独立检出的完整 Git 提交号和测试源码。历史测试仍在独立的原版环境运行。[固定检出步骤](../../../../../.github/workflows/ci.yml)

继续运行旧执行器的 Compose 用例时发现，以上两个提交的根部署定义已经改为社区版，旧测试期望其中仍有 `app` 和 `executor`。CI 对照改用切换根部署方式前的 `a83410e448c72bc15bbb52bead8c027de728adc4`，同时保留当时的旧代码、部署文件与测试命令。该提交的旧仓库检查入口为 `pnpm test:repo`。独立检出执行冻结离线安装和旧执行器构建，用真实 Docker 执行 Compose 用例 1/1 通过，核对只读控制卷、Docker 套接字归属和重启后的身份。另一个旧 CLI 实例迁移用例在本机找不到 CI 准备的 Docker 套接字路径，待在 Ubuntu 复验。[原版对照作业](../../../../../.github/workflows/ci.yml)

同一 `a83410e4` 的原版检出完成新版和原版构建、客户端产物核对、原版 TypeScript 检查和独立 DSH 配置准备。原版引擎清点核对 320 个实际安装实例，原契约 875/875，原仓库检查 152/152。在独立 Ubuntu 从该提交解出原版源码并按 CI 配置套接字后，旧 CLI 的真实 PostgreSQL 实例迁移用例 1/1 通过。该用例核对原版备份和迁移约束，社区版安装范围沿用 [A7 重构边界](../../../../../docs/architecture/foundation/a7-reconstruction-boundary.md)。

## 仅保留九个新包的清理演练

2026-11-30，从 `b06d6581` 创建独立检出，试删 `packages/` 下 15 个旧目录和 5,335 个跟踪文件，工作区只登记 `packages/teloa/*`。离线重算锁文件，导入项从 26 减至 10，依赖条目从 1,570 减至 1,438。保留的导入项、依赖完整性及 peer 上下文逐项相同，提取的发行锁与 `2bb63756` 源码包中的发行锁一致。[发行锁提取](../../../../../scripts/release/community-lock.mjs)

在该检出运行 `pnpm install --offline --frozen-lockfile`、`pnpm build` 和 `pnpm test:repo`，均通过，仓库测试 25/25。原工作台基线的源码清查仍通过 Git 读取。正式重构分支的旧目录、专属命令和测试随 R09.3 的清理交付处理。[工程边界](../../../../../docs/architecture/foundation/a7-reconstruction-boundary.md#完成验收时检查什么) · [正式清理任务](../tasks.md#9-r09-正式社区版交付)

### 旧入口、专属文件和发行产物

在独立检出应用 `41740bdb` 的新版代码，再移除 18 条旧命令及 606 个旧启动、部署、示例和测试文件。运行冻结离线安装、构建、TypeScript 检查、仓库测试（25/25）、Node 与员工 SDK 契约（11/11）。指定固定 DSH 源码复核 66 处注册和 53 行两套截图。440 份现行设计和验收文档原有 9 处链接会随文件清理失效，已改用 Git 基准出处，再扫为零。

从签署的演练提交 `f18e022f` 打出源码包，与 `41740bdb` 的源码包逐文件比较。1,864 个普通文件的路径和权限相同，只有发行清单所记录的源码提交号不同。演练提交位于独立检出，正式清理仍按 R09.3 办理。[发行打包器](../../../../../scripts/release/community-package.mjs)

## 重构分支移除旧源码与入口

2026-11-30，签署提交 `a18112c1` 移除演练确认的 5,941 个旧文件，工作区只登记 `packages/teloa/*` 的九个新包。移除 18 条旧命令，并从锁文件清掉相应的工作区导入项和专属依赖。与 `41740bdb` 比较，新包、社区版测试、部署入口和根 README 无内容变化。

在该提交的 macOS 干净 Git 检出中，冻结离线安装、构建、九个新包的 TypeScript 检查均通过。仓库检查 25/25、Node 和员工 SDK 契约 11/11，通过七项 OpenSpec 严格检查及与 `41740bdb` 比较的质量检查。工作台清册从固定 Git 和 DSH 源码核对 74 个上游包、66 处原注册和 53 行迁前迁后截图。440 份现行文档中无链接指向本次移除的文件或目录。[工作台来源检查](../../../../../scripts/architecture/workbench-source-inventory.mjs)

同一检出制作的源码包 SHA-256 为 `8b3a6b0b3ca4f7b1b520fddab464f4df6f7f4c028847767b57ac854837398404`。与 `41740bdb` 已验证安装的源码包比对，2,067 项归档条目的路径、类型和权限一致。1,864 个普通文件中，只有发行清单的 `sourceCommit` 发生变化。[三种正式安装](community-source-package.md#41740bdb-的三种正式安装)

macOS 的同一干净检出通过六项主要链路。Firefox 从独立打包且未安装 DSH 的平台登录。断网示例与同包另建正式团队、独立阶段成果与任务报告版次、自有项目的最终成果及审批后断开再回查原工单目标均通过，零跳过。[独立平台登录](../../../../../tests/community/workbench-login.test.mjs) · [阶段成果](project-milestone-delivery.md) · [断网示例](../../../../../tests/community/team-example.test.mjs) · [审批及回查](../../../../../tests/community/work-actions.test.mjs)

独立 Ubuntu arm64 对同一 `a18112c1` 提交核对 Git 源码，冻结离线安装、构建和类型检查通过。按相同入口执行仓库检查、契约及六项主要链路，分别通过 25/25、11/11、6/6，零跳过。

签署提交 `7e28e29c` 继续移除旧根 Dockerfile 的构建上下文清单和三项不再使用的根开发依赖。工作台需要的依赖仍由工作台包声明。九个包的锁文件导入项、发行锁均一致。在独立 Git 检出重新冻结安装并构建，仓库检查 25/25，四份新版 Dockerfile 的 BuildKit 构建定义都能解析。该提交的 699 个工作台输出与已安装的候选逐文件相同。源码包 SHA-256 为 `9d84cbd545eb765300bbf60f3b984b7a0b78d7b681fa585cbcf1a83671eac46c`，与 `41740bdb` 的包仅有源码提交号字段不同。

### 旧部件去向

- 从 `a83410e4:packages/harness-dsh/src/credentials/envelope.ts` 读取凭据信封的原实现，格式化后与平台文件逐字节相同。凭据由平台的连接服务使用，冷恢复实测核对了缺少主密钥的失败行为。[平台加密信封](../../../../../packages/teloa/platform/src/domains/credentials/envelope.ts) · [正式冷恢复](community-source-package.md#41740bdb-的三种正式安装)
- Docker 适配和普通文件归档沿用同仓旧执行器的做法。旧出处为 `a83410e4:packages/executor/src/docker.ts` 和 `a83410e4:packages/executor/src/archive.ts`。新版通过可信进程启动单次执行、核对许可并回收资源。[权限与回收验证](managed-tool-isolation.md#复用范围)
- 旧看板 SQL 白名单随原后端清理。首发看板使用平台的声明式筛选、分组、汇总和下钻，按访问者范围读取记录。[看板查询边界](../../../../../docs/architecture/modules/c8-business-data/views-and-actions.md)
- Node 镜像直接检查固定版 DSH 的实际安装和启动入口。旧宿主补丁验证可以从独立 Git 基准查阅。浏览器源码与许可的来源、目的文件和构建状态由独立工作台清册登记。[Node 镜像检查](../../../../../deploy/community/verify-node-image.cjs) · [工作台来源](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#固定版-dsh-迁入文件的去向)

在 `7e28e29c` 独立检出串行执行凭据连接与看板浏览器用例，4/4 通过，零跳过。分别核对撤权前后的有效连接、读取失败后从原团队重试，以及两个团队按当前授权下钻到对应记录版次。[凭据连接](../../../../../tests/community/credential-connections.test.mjs) · [看板与下钻](../../../../../tests/community/business-data.test.mjs)
