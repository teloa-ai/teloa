# 在团队独立的宿主里核对 DSH 扩展

此页保留范围调整前的专项记录。团队采用 DSH 插件已移出本轮交付与验收。[范围决定](../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)

本次验收使用真实的 DSH Plugin Manager、Cordis、HMR 和 pnpm。合成扩展有一个后端条目，在启动和释放时各写一条本地回执。用 Docker 从容器侧独立读回回执，对照适配器从 DSH 条目读出的运行状态。[Node 适配器](../../../../packages/teloa/node-dsh-adapter/src/extension-host.ts) · [验收入口](../../../../tests/community/extensions/isolated-host.test.mjs)

| 操作                               | 核对的结果                                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 两个团队分别准备同一版             | 两份工作目录独立。安装完成时均有文件，活动插件数均为零。尝试在安装前启用会被拒绝。                       |
| 为其中一个团队启用、重复启用、停用 | 同一宿主内实际出现一次启动、一次释放。另一团队始终有自己的已安装文件和停止状态。                         |
| 重启上次已启用的宿主               | 允许恢复时从同一份持久目录重新加载；这次未获准恢复时保持停止，回执中的启动次数不会增加。                 |
| 交叉使用团队目录或改动原件摘要     | 两次都在加载扩展前终止。包内名称与声明不一致也不能启用。                                                 |
| 关闭 HMR 后启停                    | 启用后显示已选择、等待重启，运行条目仍为零。重启后实际启动，停用后能读到仍在运行，下一次重启后条目停止。 |

隔离宿主是 Node 镜像构建文件的 `extension-host` 目标。普通平台和普通 Node 的启动入口各自独立。验收实际检查了非特权运行、UID/GID 1000、只读根文件系统、无外部网络及两个挂载。一个挂载只读地提供原件和归属，另一个挂载保存本安装的可写状态。环境内没有平台数据库、Docker 管理套接字或模型凭据。[镜像](../../../../deploy/community/Node.Dockerfile) · [宿主控制入口](../../../../deploy/community/extension-host.mjs)

2026-11-25，Linux arm64 Docker 内使用 DSH 0.2.1-rc.2、pnpm 11.7.0 运行 `pnpm test:community-extension-host`。无作用域样本的完整生命周期通过一次。换用带作用域的样本重新构建镜像并按表复验，1/1 通过，取消和跳过均为 0，用时 3 分 49 秒。另在平台工作台联跑团队扩展准备、下载与团队包导出导入的两份测试，4/4 通过，耗时 1 分 43 秒。[平台与浏览器用例](../../../../tests/community/team-extensions.test.mjs) · [跨部署导出导入](../../../../tests/community/team-export.test.mjs)

## 由受信任的执行器启动和撤销扩展

工作台可以核验并下载原件。执行器的本机入口接收已审核的镜像标识、团队、环境、资源版本和原件，启动前核对摘要，再向授权来源核对管理权和运行权。宿主用私有输入输出通道返回状态。容器管理接口只由执行器持有。[授权与控制](../../../../packages/teloa/tool-executor/src/extension-sandbox.ts) · [容器和卷归属](../../../../packages/teloa/tool-executor/src/extension-container.ts)

2026-11-25，从真实 Docker 守护进程读取两个宿主的镜像、进程账号、网络、资源限额与卷。每个宿主只有一份只读原件和本团队专用的持久目录。两队采用同一原件时，重复启动其中一队被拒，已有容器继续工作。直接撤销第一队的许可后，控制器移除其运行容器和临时卷。重新批准管理、未批准运行时，打开持久目录仍可看到已经安装的版本，扩展保持停止。第二队可以独立启用。静默收回第二队的运行许可，控制器定期复核后也将其回收，最后只剩各队的一份持久卷。[控制器真实容器用例](../../../../tests/community/extensions/supervisor.mjs)

运行 `pnpm test:community-extension-host`，两项通过，用时 3 分 40 秒。既有受管脚本及隔离进程三项回归均通过，`pnpm community:check-tool-isolation` 也从 Docker 验证了输入只读、临时目录可写及资源回收。工作台展示实际运行状态还须接上目标环境的回执。远程执行器的接线及默认启动方式见[实施设计](../design.md#团队技能采用的程序)。第三方前端扩展按原范围后续讨论。

## 平台许可与宿主撤销

2026-11-25，可信控制器通过平台的 Cordis 服务复核本次准许的团队、环境、Node、制品及许可号。团队仍未授权时，打开宿主后查询 Docker，容器和卷均为零。给予运行许可后，固定版 DSH 真实加载测试扩展，扩展在自己的数据卷写下启动记录。本人撤销并立即改授「仅允许准备」，控制器在下次定期核对时移除旧容器及临时卷。重新打开该团队的持久卷能看到原安装，旧许可和新的准备许可都无法恢复运行。[平台核验](../../../../packages/teloa/platform/src/domains/extensions/permissions.ts) · [从真实许可运行隔离宿主](../../../../tests/community/extensions/platform-supervisor.mjs)

用 `pnpm test:community-extension-host` 合验三个 Docker 场景，3/3 通过，耗时 4 分 43 秒。可信控制器在本次验收中从同一进程调用平台核验，隔离宿主只收到原件和本团队数据卷。控制器的发行启动方式及远程接线另见[实施设计](../design.md#团队技能采用的程序)。获取实际运行回执前，工作台继续显示「待核对」。

## 工作台读取受监督宿主

可信控制器打开固定的安装后，可通过平台 Cordis 服务 `observeExtensionHost(owner, receipt, host.observation)` 登记只读状态来源。平台在请求前核验团队、Node、环境、固定版本和本次许可，再按实际读回的状态重新核验。浏览器只能读取自己的团队。启停和关闭会通知已打开的工作台重新读取，业务库只保存刷新通知。状态读取不占用业务事务，列表和详情可共用同一次在途读取。[平台读取](../../../../packages/teloa/platform/src/domains/extensions/observations.ts) · [宿主状态来源](../../../../packages/teloa/tool-executor/src/extension-sandbox.ts)

同一进程内的受信任控制器用于验证这项接入。发行时如何启用执行器和远程团队如何传递许可仍见[实施设计](../design.md#团队技能采用的程序)。

2026-11-26，`pnpm test:community-extension-host` 的三个 Docker 场景全部通过，耗时 6 分 1 秒。Firefox 从设置页看到「尚未安装 → 未运行 → 运行中」，切到原市场列表后仍能分别读到甲团队运行、乙团队待核对。甲组的 Agent Node 当时离线，Docker 从已启动的独立扩展容器读到了启动记录。撤销许可后列表回到待核对，重新给予准备许可只能看到原安装已停止。[真实容器与 Firefox](../../../../tests/community/extensions/platform-supervisor.mjs)

状态来源、现行许可及安装页三份专项共 6/6 通过，耗时 82 秒。覆盖撤权后迟到的运行回执、替换读口、关闭、跨团队及错版、无运行许可、损坏回执和不响应的宿主。列表与详情同时访问一个无回应的宿主时，只发起一次上游查询，页面得到「待核对」。前两次联跑各通过 5/6，分别在进入双设备许可用例的页面加载和初始面板等待时超时。逐设备等到实际面板可见再开始两端操作后，双设备场景及整组通过。[状态和失联](../../../../tests/community/extension-observations.test.mjs) · [双设备许可](../../../../tests/community/extension-permissions.test.mjs)

## 运行回执与实际条目矛盾

2026-11-27，向运行状态读口交付一份声称「已停止」、其中仍有一条活跃记录的回执，原构建显示了「已停止」。现在目录和详情将这类矛盾显示为「待核对」。安装标记与「未安装」矛盾，或「部分运行」的活跃条目为零或已占全部时，也按待核对处理。等重启才生效的用户选择仍可正确显示，例如已经取消启用、实际仍在运行。[协议](../../../../packages/teloa/protocol/src/teams/extensions.ts) · [现场回执样本](../../../../tests/community/extension-observations.test.mjs)

编译共享协议，串行运行扩展现场观测和许可的两份用例，4/4 通过，用时 47 秒，零跳过、零取消。

## 停用后等待重启

已接入的控制器可在登记安装时提供启停操作。经审查的平台插件可以为同一份安装登记使用入口。平台用团队、资源、版本和本次许可定位它，每次打开或调用都要重新从宿主读取启用选择和运行状态。宿主报告仍在运行时，单凭这个状态无法重新打开已经停用的入口。[平台检查](../../../../packages/teloa/platform/src/domains/extensions/observations.ts) · [正式决定](../../../../docs/architecture/foundation/a5-extension-isolation.md#6-热更新只影响对应环境a5-d11)

2026-11-28，接口测试让原状态读取等待返回，在此期间使其失效，再迟交「运行中」回执；原调用被拒绝。提交停用后先让宿主等待，验证等待期间也无法使用。确认后模拟宿主仍有运行条目，管理详情分别返回已停用、需要重启和实际运行中。再次提交旧修订的请求，宿主收到的启停操作总数仍为一次。[并发与旧请求](../../../../tests/community/extension-observations.test.mjs)

构建共享协议、平台、Node、执行器与工作台后，串行运行 `node --test --test-concurrency=1 tests/community/extension-observations.test.mjs tests/community/extension-permissions.test.mjs tests/community/team-extensions.test.mjs`，7/7 通过，耗时 3 分 29 秒。另验平台及工作台类型检查通过。开发中有一次测试在平台构建完成前加载旧接口，收到的详情缺少启停修订；上述数字来自完整构建后的同组复验。

在已构建的包上运行 `node --test tests/community/extensions/isolated-host.test.mjs`，三个真实 Docker 场景均通过，耗时 1 分 36 秒。Firefox 在设置页停用需要重启的扩展后，原入口消失，原地址的 GET 和 POST 均返回 409，合成入口的调用次数停在停用前的两次。刷新后仍能看见宿主正在运行。测试也验证核对期间隐藏旧状态，恢复响应后重新显示实际结果。第一次联跑只拦下一个详情响应，另一个合法刷新可能先到达，导致等待断言失败；按团队详情拦住本轮所有成功响应后重跑了整组三项。[实拍](../../migrate-workbench-interface/evidence/skeleton-screens/current-extension-restart-pending.png) · [浏览器与真实宿主](../../../../tests/community/extensions/platform-supervisor.mjs)

这次使用了已登记的可信控制器和测试专用的使用入口。默认发行接线与第三方前端跨端接入各按原范围跟踪。

## Ubuntu 上复验停用与实际宿主状态

2026-11-28，从签署提交 `8fc48512` 在独立 Ubuntu 26.04.1 arm64 虚拟机中构建新职责包。运行 `node --test tests/community/extensions/isolated-host.test.mjs` 的首次尝试在构建宿主镜像时中止。Docker 回退到旧构建器，忽略了该 Dockerfile 专用的构建上下文规则，无法复制 `deploy/community/isolate-build.cjs`。

在同一虚拟机安装 Docker Buildx 0.30.1，启用 BuildKit 后用同一源码和命令复验。两个独立宿主的启停与重启、控制器的范围与撤权、Firefox 与实际宿主的许可联验共 3/3 通过，用时 436.8 秒，零跳过。本人停用后，使用入口收起，旧地址拒绝新调用，管理页仍显示宿主正在运行。源码包的安装说明已补充构建插件检查。[浏览器断言](../../../../tests/community/extensions/platform-supervisor.mjs) · [安装条件](../../../../docs/deployment/community-install.md)

2026-11-28，在 Ubuntu 对冻结候选 `2dd82e75` 运行同一组测试，3/3 通过，耗时 103.8 秒，零跳过。Firefox 中停用前，原地址的打开和调用各成功一次；停用后，两者分别返回 HTTP 409，实际调用次数仍为两次。刷新管理页后仍显示「已停用 · 重启后生效」和「运行中」。[停用前后对同一地址的核对](../../../../tests/community/extensions/platform-supervisor.mjs)

2026-11-28，在 `5847d7a6` 的独立 Ubuntu 构建上联跑扩展状态、许可、团队安装与真实宿主四份测试，10/10 通过，用时 174 秒。两个真实 DSH 宿主分别核对了启停和重启。Firefox 从管理页停用一项需要重启的扩展后，该团队已无使用入口，旧地址的 GET 与 POST 均返回 409；刷新仍可看到宿主的实际运行状态。[真实宿主与管理页](../../../../tests/community/extensions/platform-supervisor.mjs) · [跨设备回执](../../../../tests/community/extension-permissions.test.mjs)

在 `7d92e664` 的独立 Ubuntu 构建中复跑四份测试，10/10 通过，用时 339.1 秒。另在 macOS 的真实宿主用例中，让两个独立登录的 Firefox 窗口分别打开同一扩展。桌面窗口点停用前，390 像素宽的窗口也能看到并取得原入口地址。桌面停用后，窄屏窗口无需刷新就显示「已停用 · 重启后生效」和「运行中」，使用入口消失。用窄屏窗口自己的登录重访已保存地址，GET 和 POST 均返回 409，扩展实际处理次数保持在停用前的两次。运行 `node --test --test-name-pattern='live isolated host' tests/community/extensions/isolated-host.test.mjs`，1/1 通过，用时 106 秒。[两次登录与原地址](../../../../tests/community/extensions/platform-supervisor.mjs)

## 扩展在启停时写诊断日志

2026-11-28，让实际加载的合成扩展在启动时写一行标准错误。原可信执行器在启用时关闭了宿主连接并返回 `executor/unavailable`。现在宿主将常规 `console` 输出送到标准错误，执行器只订阅宿主标准输出上的控制回执。复验时，扩展在启动和释放时均输出诊断，平台仍能核对原安装的启用选择、实际状态及撤销结果。

编译 `@teloa/tool-executor` 后，运行 `node --test tests/community/extensions/isolated-host.test.mjs`，三个 Docker 场景 3/3 通过，耗时 105 秒。另跑受管技能程序与本地 MCP 会话两份测试，6/6 通过，耗时 30 秒。正式安装中按操作人员配置可接入的执行器能力见[部署说明](../../../../docs/deployment/team-skill-executor.md)；默认安装尚未接通扩展控制器。[宿主管道](../../../../deploy/community/extension-host.mjs) · [带诊断的扩展样本](../../../../tests/community/extensions/isolated-host.test.mjs)

同日，在独立 Ubuntu 的发布源码检出中应用签署提交 `a3699b8b` 的宿主、执行器和样本，重编执行器及 Docker 扩展宿主镜像。上述三个真实场景 3/3 通过，零跳过，耗时 222 秒。Firefox 停用后，原使用地址拒绝新调用，管理页能继续读取尚未停止的宿主。

2026-11-28，再次从 Ubuntu 工作树运行真实宿主用例，1/1 通过，耗时 283.6 秒。两个独立登录的 Firefox 窗口分别核对停用前保存的地址。停用后两个地址的 GET、POST 均返回 409，实际执行次数保持在停用前的两次。管理详情仍报告宿主运行中。[跨设备停用用例](../../../../tests/community/extensions/platform-supervisor.mjs)

## 从解压的社区源码包运行扩展宿主

2026-11-28，在 macOS 的 Docker 引擎上，从本批候选的源码包解压目录直接运行 `node deploy/community/prepare-extension-image.mjs`。该目录没有安装工作区依赖。命令构建并核对了 Linux 镜像、`node` 运行账号、独立宿主入口和协议标记 1。源码包内容与依赖锁检查 2/2 通过。[发行操作](../../../../docs/deployment/container-executor.md#准备独立的-dsh-扩展宿主镜像)

把 `TELOA_TEST_EXTENSION_RELEASE` 指向该解压目录，运行 `node --test tests/community/extensions/isolated-host.test.mjs`。两个实际宿主独立启停和冷恢复、可信执行器撤权和回收、两次 Firefox 登录与平台管理操作共 3/3 通过，耗时 163 秒，零跳过。停用后，原入口的 GET 和 POST 均被拒绝，管理页仍能看见等待重启的宿主。CI 的扩展专项也从发行包准备镜像。默认安装接入扩展控制器仍在 7.3 跟踪。[真实宿主与管理页](../../../../tests/community/extensions/platform-supervisor.mjs)

首次尝试曾给根包增加 pnpm 快捷命令。Docker 重建锁定依赖时 npm 连接被重置，测试未进入宿主操作。交付使用上面的 Node.js 入口，保留原有发行依赖配置。

从签署提交 `e1c290d0` 重新打源码包并核对分发清单，2/2 通过。用解压目录的镜像重新运行整组，3/3 通过，耗时 268 秒。另在同一发行包上延长 Firefox 用例，保持原管理页打开，用原运行许可重启宿主。详情随即显示「未启用」「未运行」，之前保存的 GET 和 POST 仍返回 409。本人再次启用后，详情先显示「已启用 · 重启后生效」，入口保持关闭。再次重启、宿主报告运行后，入口恢复。macOS 专项 1/1 通过，用时 189 秒。[重启后的浏览器状态和原地址](../../../../tests/community/extensions/platform-supervisor.mjs)

同日，把相同的准备入口和浏览器用例送入独立 Ubuntu 的联调工作树。通过当地 Docker 引擎重建镜像，原许可下的停用、两次宿主重启、重新启用及最终撤权在 Firefox 中 1/1 通过，用时 319 秒。

## 在新卷上恢复团队扩展

2026-11-28，在 macOS 的 Docker 引擎上为临时安装创建独立扩展状态卷，写入样本文件，运行发行入口的 `backup` 和 `verify`。删除该测试卷后，用 `restore` 恢复为同名新卷；返回 `restored-stopped`，文件内容与备份前一致。恢复范围为这一安装下的一个扩展版本，平台、执行器身份和运行许可按各自原有途径核对。[操作与维护窗口](../../../../docs/deployment/backup-and-recovery.md#单独恢复执行器上的团队扩展) · [含浏览器及真实宿主的恢复用例](../../../../tests/community/extensions/state-recovery.mjs)

同日，两台测试机分别运行 `node --test --test-name-pattern='a live isolated host' tests/community/extensions/isolated-host.test.mjs`。macOS 1/1 通过（567.6 秒），Ubuntu 1/1 通过（342.9 秒）。两个独立登录的 Firefox 页面均观察到停用，旧地址的 GET、POST 返回 409。关闭真实宿主后，分别尝试错误安装号、错误扩展卷、目标已存在、归档摘要有误。仅正确备份在空目标还原成功。恢复前后的扩展运行日志保留，停用期间没有多一次启动。原许可重新核对后，管理详情显示「未启用」「未运行」。重新选择启用并重启后，入口才恢复。[平台及真实宿主断言](../../../../tests/community/extensions/platform-supervisor.mjs)

`94444a6f` 的发行源码清单和依赖范围 2/2 通过，解压后的恢复命令与该提交一致。首次从解压包重建镜像时，macOS 达到测试的 600 秒构建时限，Ubuntu 在解压镜像层时用尽测试盘空间；这两次未进入宿主行为验收。

在 Ubuntu 测试引擎释放本次验收产生的旧构建缓存后，从同一解压包完成镜像构建和原有时限下的三个宿主用例。3/3 通过，零跳过，用时 161.9 秒。macOS 也从同一包构建出镜像，重跑时三个用例中的两个报告资源回收尚未核实，这次 macOS 复验未通过。
