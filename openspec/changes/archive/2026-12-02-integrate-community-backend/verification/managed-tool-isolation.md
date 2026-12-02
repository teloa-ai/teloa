# 在真实 Docker 主机核对受管工具隔离

这是 R07 的运行组件验收。部署者通过 `pnpm community:check-tool-isolation` 检查当前 Docker 主机可实际提供的隔离。该命令使用一份随代码提供的程序和本次生成的样本。检查结束后按本次实例编号分别查询容器和卷，全部回收才能取得成功结果。[命令入口](../../../../../deploy/community/check-tool-isolation.mjs) · [工具执行位置](../../../../../docs/architecture/foundation/a5-execution-environments.md#工具在哪里运行)

## 2026-11-29 · 团队应用和技能的联合复验

在 macOS 的 Docker Linux arm64 环境，使用从 `ae5df10b` 社区版源码包构建的镜像。执行 `pnpm community:check-tool-isolation`，程序以 UID 1000 运行，可读固定输入、可写临时目录，网络关闭，退出后确认已回收容器和卷。

发行 CI 从仓库执行以下受管工具测试。

```sh
node --test --test-concurrency=1 --test-reporter=tap packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs
```

首轮 32 项通过 31 项。平台主动连接 Node 时，Firefox 在应用详情点击「测试连接」，等待 MCP 清单检查的 HTTP 响应超过 30 秒。同一用例单跑通过；保持测试、镜像和超时设置，整组重跑 32/32 通过，零跳过，用时 431.5 秒。首轮超时原因尚未确定。

两种连接方向下，员工通过 DSH 调用已授权的 CLI 和本地 MCP，重复核对时取回原调用的回执。技能脚本在隔离容器中实际计算；应用调用进行中撤权，调用方收不到过期结果，执行器也没有再次发出调用。[CLI 两种连接方向](../../../../../tests/community/executor/paired-employee-cli.test.mjs) · [MCP 清单与工作台](../../../../../tests/community/executor/paired-local-mcp-catalog.test.mjs) · [技能调用与撤权](../../../../../tests/community/executor/skill-program.test.mjs)

2026-11-30，从 `af2611c4` 重建工作区，核对运行源码、部署、配置和锁文件与 `da4e3829` 发行镜像的输入一致。真实 Linux arm64 主机探针再次确认 UID 1000、输入只读、临时目录可写、网络关闭且退出后回收完毕。按上面的发行入口运行受管工具整组，37/37 通过，零跳过，用时约 375 秒。当时尚未决定默认启用方式和普通脚本的账号选择。[后续确认](../design.md#团队技能采用的程序)

## 复用范围

从同仓旧执行器审查并迁入 Docker API、普通文件归档、资源限制和断连回收。新包位于 `packages/teloa/tool-executor`。部署者所在的可信进程使用 Docker 套接字。受管程序的输入由可信进程准备，每次调用使用独立的只读输入卷和可写临时目录。结束或撤权时立即释放当次输入。代码相同的另一次调用仍有自己的文件。程序只通过标准输入输出交付内容。[容器及调用生命期](../../../../../packages/teloa/tool-executor/src/containers.ts) · [容器中的启动器](../../../../../packages/teloa/tool-executor/src/container/bootstrap.cjs)

## 2026-11-25 实测

| 实际操作                                   | 观察到的结果                                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 执行 `pnpm community:check-tool-isolation` | Docker Linux arm64 中的程序以 UID/GID 1000 运行，读到本次样本，在临时目录写入并读回了本次随机值。内核报告无有效 capabilities，已禁止获得新权限。 |
| 核对容器配置与程序观察                     | 根文件系统只读，程序输入卷只读，工作容器中没有 Docker 套接字。外部网络关闭，工作进程上限 64，内存限制 256 MiB，CPU 配额 1 核。                   |
| 同时打开两次授权执行相同程序               | 第一份累加到 5 时，第二份从 0 独立累加到 7。撤销第一份授权后，再次调用被拒，第二份仍能累加到 8。两份输入卷随对应执行结束依次从 2 变为 1、0。     |

[实际的容器内检查](../../../../../packages/teloa/tool-executor/src/container/check.cjs) · [配置和回收核对](../../../../../packages/teloa/tool-executor/src/check.ts) · [并发与撤权测试](../../../../../packages/teloa/tool-executor/tests/isolation.test.mjs)

实际执行了 `pnpm install --frozen-lockfile --offline`、`pnpm build:community-native` 和 `pnpm community:check-tool-isolation`。并发隔离用例与社区构建输出回归联跑 2/2 通过。固定镜像已在本机就绪。本次 Docker 运行环境为 Linux arm64，CI 已加入相同入口。

这次验收覆盖手动选择的 Docker 后端。工作台向员工派发具体受管程序、固定版本与授权的端到端核对，以及本地 MCP 的授权会话仍是 R07.3 的实施项。执行器的默认启动方式见[待确认事项](../design.md#团队技能采用的程序)。

团队包中的 CLI 和本地 MCP 已能声明固定程序并跨部署转交。程序文件及执行许可单独查验。[受管应用程序](managed-application-programs.md)

## 用团队固定版程序实际计算

对[工作台核验所用的同一份 ZIP](../../2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md#在授权前查看真实程序声明)执行 `total`。Docker 内的 Node 加载了带顶层 `await` 的模块，输入 3 和 5 得到 8。数值溢出时返回“结果待核对”。改用其他摘要、把文件路径充作脚本名称时，请求被拒。执行器总是在回收容器之后交付结果。[固定版运行入口](../../../../../packages/teloa/tool-executor/src/skill-program.ts)

`stock` 通过应用调用接口读取合成库存，测试接收端收到一次带原调用号与序号的 `sample/inventory · read`。移除程序声明中的该项时，接收端没有收到请求。接收端处理期间撤权时，调用方没有收到过期结果，再次提交也没有第二次访问。[真实容器与应用接口夹具](../../../../../tests/community/executor/skill-program.test.mjs)

2026-11-25，构建和类型检查通过。执行 `node --test --test-concurrency=1 packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs tests/community/skill-program-permissions.test.mjs`，7/7 通过。此处的应用返回值来自测试接收端。员工派活和平台批准分别按各自入口验收。

## 可信执行器核验单次许可与丢失的回执

2026-11-26，在同一台 Docker 主机上打开两个执行器实例。两者独立打开同一份私有回执库，同时收到相同许可。第一个在容器中将 3 和 5 相加，第二个在处理中读到「待核对」。再次打开回执库后，沿原调用号取回 8，核对执行器签名与结果摘要。整个过程只创建过一次计算。另在启动后模拟中断，关闭并重开执行器，原调用仍为「待核对」。许可到期后，经平台重新授权仍可查询原回执。[主机入口](../../../../../packages/teloa/tool-executor/src/skill-host.ts) · [持久回执](../../../../../packages/teloa/tool-executor/src/skill-receipts.ts)

测试平台用独立签名身份绑定了团队、执行环境、经办员工、任务、程序版本、两份授权的修订号及输入摘要。验收分别更换签发者、执行器、团队、环境、制品、输入和已用过的查验答复，均未启动容器。查验答复绑定执行器本次提问生成的随机数，结果回执绑定本次查询号。[许可与回执契约](../../../../../packages/teloa/protocol/src/node/skill-permit.ts) · [并发、重启与查询](../../../../../tests/community/executor/skill-permit.test.mjs) · [两种连接方向的业务授权与回执](paired-skill-permits.md)

执行 `pnpm --filter @teloa/tool-executor... build` 及上节测试命令，10/10 通过，其中包括两项 Firefox 团队许可操作。

部署端另用实际命令从私有目录取得公钥，登记到正在运行的平台，再读回同一团队、环境和修订号。两个同时更换公钥的请求只有一个生效。撤销登记、再次启用、撤销 Node 配对分别核对，原请求无法恢复旧权限。以另一个团队、私人助手或非默认团队环境代入均被拒绝。这个检查使用 PostgreSQL 与单独的平台进程。[部署操作](../../../../../docs/deployment/team-skill-executor.md) · [登记与撤销实测](../../../../../tests/community/skill-host-registration.test.mjs)

## Docker 创建回执未到时撤权

2026-11-30，使用真实 Docker 创建普通工具的隔离容器，在创建成功后延迟或丢弃回执，同时撤权并关闭执行器。修复前两项测试均在关闭时报 `executor/unavailable`。修复后，关闭通知触发的再次关闭共用同一次清理。两种情况下都只创建一次工具容器，工具未启动，也没有向调用方发送消息。准备容器、工具容器和输入卷各删除一次，事后按本次执行器标签查询均为空。[回收实现](../../../../../packages/teloa/tool-executor/src/containers.ts) · [撤权回归](../../../../../packages/teloa/tool-executor/tests/isolation.test.mjs)

macOS 的 Docker Desktop 与独立 Ubuntu Docker 各通过 3/3 隔离用例。macOS 上执行器和社区工具相关测试首次运行 36/37 通过，部署用例因缺少默认测试镜像未能启动。随后显式传入从签署提交构建的平台、Node 和 Worker 镜像，单独重建含修复的执行器镜像，部署用例复验 1/1 通过。执行器类型检查及 `pnpm community:check-tool-isolation` 也通过。[部署用例](../../../../../tests/community/executor/deployment.test.mjs)

## 2bb63756 的独立 Ubuntu 复验

2026-11-30，独立 Ubuntu arm64 使用从 `2bb63756` 源码包构建并核对的四个发行镜像。`pnpm community:check-tool-isolation` 返回 UID 1000、输入只读、临时目录可写、网络关闭和清理完成。按本页的发行 CI 命令串行运行完整受管工具测试，37/37 通过，用时 652.2 秒，零跳过。覆盖两种连接方向的 CLI、本地 MCP、固定版技能、回执丢失与撤权回收。当时尚未决定默认启用方式和普通脚本的账号选择。[后续确认](../design.md#团队技能采用的程序) · [发行镜像与安装记录](community-source-package.md#2bb63756-的源码包复验)

## 社区版首装按需启用执行器

2026-12-01，用签署候选 `bb718a28` 的真实发行镜像从空卷启动 Compose。配置中无默认运行的执行器。通过内置目录取得已核验的安全运营版本后，创建两个团队并按默认命令准备容器。两个回执均未包含执行器通信卷。实际容器只有各自的状态卷和工作卷，助手和两个团队各自配对。三处终端可独立打开，两团队无法看到对方文件，撤销配对后原访问被拒绝。通过 `node tests/community/team-containers.mjs` 的实际制品验收。[Compose 团队环境用例](../../../../../tests/community/team-containers.mjs)

同版 pnpm 安装用例准备两个团队，只为第一个团队显式传入 `--executor-ipc` 并登记公钥。核对 Docker 挂载时，第一个团队有独立的只读通信卷，默认准备的第二个团队没有该挂载。两项本机安装测试合计通过 2/2。正式启用操作随部署步骤交付。[pnpm 安装用例](../../../../../tests/community/native-installation.test.mjs) · [部署步骤](../../../../../docs/deployment/container-executor.md)

## 工作台里的脚本应用账号

2026-12-01，在 Firefox 的员工脚本设置打开同一固定版的读取操作。只有一份有效授权时显示自动选用。为这名员工授予第二个账号后，页面要求本人指定。通过键盘保存后，提交过期修订或选择无权账号被拒绝。撤销已选授权后，页面仍要求重新选择，另一个可用账号须由本人保存。相同技能的另一项操作和另一名员工均未获得这个选择。无会话、员工视角、未声明操作及错误版本的请求被拒绝。[账号设置和权限用例](../../../../../tests/community/employee-script-grants.test.mjs) · [账号选择设计](../../../../../docs/architecture/modules/c9-capabilities/team-dependencies.md#受管技能的应用账号)

平台与工作台构建、工作台 TypeScript 检查通过。macOS 及独立 Ubuntu arm64 都串行运行 `employee-script-grants.test.mjs`、`skill-program-permissions.test.mjs` 和 `team-access.test.mjs`，各通过 7/7，零跳过，用时 67.5 秒和 59.7 秒。Ubuntu 使用同一份平台、契约和工作台构建产物，在其 PostgreSQL 和 Firefox 中运行。验收覆盖设置、持久保存及重新选择。

## 在团队 Node 直接调用远程 MCP

2026-12-01，从实际派发的员工任务取得许可，在隔离容器运行固定版脚本。合成 MCP 服务分别记录两个经办账号和它们调用的工具。唯一可用账号直接写入，多个合格账号时等待本人指定。指定第二个账号后用它写入，读取操作仍使用独立获准的第一个账号。已授权却缺少服务凭据的账号不计入可用选项。按本人确认的[直接执行规则](../../../../../docs/architecture/modules/c9-capabilities/team-dependencies.md#受管技能的应用账号)，该测试没有创建审批记录。

外部服务收到一次写入后扣住回执，中断并重试时，隔离执行器报告原调用待核对，远程没有第二次写入。指定账号撤权后，即使还有另一个有效账号也没有写入。已领取凭据、等待服务清单期间撤权，最终派发仍被拒绝。平台记录原调用、应用、连接和账号，真实请求由团队 Node 发出。另跑原平台 MCP 业务动作的审批与原目标核对，仍通过。[真实脚本与两种建连方向](../../../../../tests/community/executor/skill-applications.test.mjs) · [原审批动作](../../../../../tests/community/remote-mcp-actions.test.mjs)

平台、Node、契约和执行器构建通过。依次运行 `skill-applications.test.mjs`、`paired-skill-authority.test.mjs`、`employee-scripts.test.mjs`、`remote-mcp-actions.test.mjs` 及 `node-protocol-versions.test.mjs`，macOS 和独立 Ubuntu arm64 各通过 15/15，分别用时 236.6 秒、283.4 秒。后续加验读取与账号凭据条件，使用实际脚本、员工授权页面及团队权限三个测试文件，两端各通过 5/5，分别用时 85.5 秒、86.7 秒。两轮都无跳过。Ubuntu 使用已核验摘要的相同 TypeScript 构建产物和自己的 PostgreSQL、Docker、Firefox。

## 在团队 Node 直接调用 HTTP 业务应用

2026-12-01，脚本在实际隔离容器中请求固定 HTTP 接口。缺少同账号的回查授权时，合成应用收到零次请求。同一账号获得回查权后，服务写入并断开响应，团队 Node 只查询同一操作号一次，核对参数摘要后返回回执。重试原脚本返回原结果。另一次写入的查询返回失败时，原脚本维持待核对，实际调用仍只有一次写入和一次回查。随后运行新脚本，通过独立声明的读取操作按操作号和摘要读回原回执。真实写入过程没有创建审批记录。[两种配对方向的实际用例](../../../../../tests/community/executor/skill-applications.test.mjs)

平台、Node、契约及执行器构建通过。macOS 串行运行脚本、员工授权和 Node 协议测试，14/14 通过。随后分别在 macOS 和独立 Ubuntu arm64 串行运行 `skill-applications.test.mjs`、`work-actions.test.mjs`、`application-oauth-work.test.mjs` 和 `remote-mcp-actions.test.mjs`，各 9/9 通过，分别用时 218.8 秒和 223.0 秒，零跳过。Ubuntu 核对了两端使用的 TypeScript 构建产物摘要，并用自己的 PostgreSQL 和 Docker 运行。原平台业务审批和 OAuth 调用均纳入回归。

## 从隔离脚本调用受管 CLI 和本地 stdio MCP

2026-12-01，从真实员工任务运行一个获准的固定版脚本。脚本调用 CLI 和本地 MCP 的读取操作。CLI 在独立容器中以 UID 1000 执行并使用所选账号配置的环境变量。脚本得到合成样品数量和凭据摘要，结果没有包含凭据原值。随后两次 MCP 读取的进程编号相同，计数从 1 增至 2。按原许可再次读取脚本回执，没有新增子调用。尝试从脚本调用本地 MCP 写入受到拒绝。子调用待查验时撤销父脚本授权，该子调用无法确认，原脚本也未收到结果。两种连接方向均检查独立许可、父子调用关系及零审批记录。[实际隔离用例](../../../../../tests/community/executor/skill-local-applications.test.mjs)

平台、Node、契约和执行器构建通过。macOS 和独立 Ubuntu arm64 串行运行 `skill-local-applications.test.mjs`、`skill-applications.test.mjs`、`paired-employee-cli.test.mjs`、`paired-employee-local-mcp.test.mjs` 及 `node-protocol-versions.test.mjs`，各通过 18/18、无跳过。随后调整回执字段的写法并重建 Node。两端真实本地脚本专项分别复验 2/2，工作台员工脚本设置另通过 2/2。Ubuntu 用相同构建产物和自己的 PostgreSQL、Docker 验收。

## 固定版脚本核对远程 MCP 写入回执

2026-12-01，真实隔离容器执行固定版脚本，团队 Node 调用已声明写入与回查的远程 MCP 应用。缺少同账号的回查授权时，应用未收到工具调用。补齐授权后，合成应用实际写入一次并断开响应。原 Node 用原连接、账号、操作号和参数摘要查询一次，脚本拿到匹配回执。重试原脚本直接拿到同一结果。服务返回错误摘要时，原调用保持待核对，重试仍无第二次写入。两种连接方向的审批记录均为零。[脚本与实际回执](../../../../../tests/community/executor/skill-applications.test.mjs)

平台、Node、协议及执行器构建通过。首轮断言把业务字段误当成脚本的完整输入，修正断言后，macOS 和独立 Ubuntu arm64 分别运行 `skill-applications.test.mjs` 的 `via mcp-receipt` 两项，两端均 2/2 通过、无跳过，用时 152.3 秒、133.6 秒。Ubuntu 核对相同的构建和测试文件摘要，使用自己的 PostgreSQL 和 Docker。

已声明的回查在原调用仍可运行时办理。未声明回查的远程 MCP 应用及原 Node 执行已经中断的调用，尚无通用的事后读回入口。

### Node 协议 19 的回归

2026-12-01，使用 `a7667f3b` 的业务构建验了受管脚本的两种连接方向。macOS 九项串行检查中，HTTP 与带回查的 MCP 写入、本地 CLI 和 stdio MCP 读取、另走平台的 MCP 审批共 7 项通过。普通 MCP 的两项检查在并行构建发行镜像时达到 125 秒上限；镜像构建完成后，按名称单独重跑，两项均通过。独立 Ubuntu arm64 先通过 HTTP、普通 MCP、本地工具及平台审批的 7 项，再用同摘要的当前编译产物和用例验证带回查的 MCP 2/2。写入仍走原团队 Node，平台审批入口独立验证。[脚本用例](../../../../../tests/community/executor/skill-applications.test.mjs) · [平台审批用例](../../../../../tests/community/remote-mcp-actions.test.mjs)

另对本地 CLI、stdio MCP、制品准备和应用详情串行检查 13 项。macOS 首轮通过 11 项，固定版 DSH 通过两种连接方向调用本地 CLI 的两项达到 120 秒测试上限而取消，未定位到具体步骤。两项在 macOS 单独重跑 2/2 通过，用时 82.8 秒。独立 Ubuntu arm64 从 `424b74e1` 冻结代码运行同两项，2/2 通过，用时 152.3 秒。两次复跑均无跳过，核对了原授权下的调用和同号回执。[员工 CLI 用例](../../../../../tests/community/executor/paired-employee-cli.test.mjs)

## 本地应用准备的执行时限

独立 Ubuntu 的[分段诊断](release-856eb8bc.md#隔离执行器回归)记录了脚本等待第一个本地 CLI 时，Node 提前触发远程调用使用的 25 秒上限。修订后，Node 仍用原时限核对授权和处理远程调用。授权结果确认是本地应用时，执行使用现有隔离 CLI 的 180 秒上限和父执行的取消信号。执行器等待子回执时为核对授权和交付回执保留 30 秒余量。父执行及已签许可的期限继续生效。[Node 调用](../../../../../packages/teloa/node/src/script-application.ts) · [执行器回执](../../../../../packages/teloa/tool-executor/src/run-listener.ts)

在 macOS 单独重新编译协议、Node 和执行器，再运行 `node --test --test-concurrency=1 --test-reporter=tap packages/teloa/tool-executor/tests/*.test.mjs`，3/3 通过。另在构建后的 Node 模块上用一次性断言核对本地与远程时限的选取、父执行取消后子调用立即结束且只派发一次。真实 Docker 容器中的两种连接方向另在独立 Ubuntu 复验。
