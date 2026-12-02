# R09.1 本机两种安装的实际版本

## 同一版本号的运行依赖

从 `ec52e765` 的社区发行包解压、离线安装并构建。在该副本中移除协议包对 `executionTeam` 的识别，平台、Node 和 Worker 的原启动摘要均未改变。新探针从每个程序的安装位置解析其 Teloa 运行依赖并读取实际发行代码。分别改动并还原协议、HTTP 来源库、SDK 契约和 DSH 适配器后，前两项分别改变三个程序的回执，SDK 改变平台和 Worker 回执，适配器只改变 Node 回执。还原文件后各项摘要恢复原值。

使用新版探针，以只读、断网方式分别检查已有 `f3f4b1ab` 平台、Node 和 Worker 镜像，三个容器均可读取本镜像中安装的依赖。另用 `node --test scripts/tests/community-release-parity.test.mjs` 验证相同库移到上级依赖目录时两份回执一致，以及同版本库代码变更能够被发现。运行中安装的报告仍须按实际候选版本另验。[版本比较用例](../../../../../scripts/tests/community-release-parity.test.mjs) · [使用说明](../../../../../docs/deployment/release-versions.md)

## 首次安装的版本记录

### dc78a73c 的源码包与运行安装

从签署提交 `dc78a73c` 生成发行包，SHA-256 为 `61a67676faf5c4e3478f5d5cf861c03964f51afa7d5111e29e04fcfb2de90107`。从解压目录执行 `pnpm install --offline --frozen-lockfile`、`pnpm build:community-native` 并构建平台、Node 和 Worker 三个镜像。包内 `INSTALL.md` 给出了两种安装各自的版本核对命令。发行包及版本比较测试 4/4 通过。独立 Ubuntu 上另跑版本比较测试 2/2 通过。

在 macOS 上从该包执行 `run-suite.mjs --installers --release-dir <解压目录>`，本机 pnpm 和本机 Compose 的安装用例 2/2 通过（181 秒）。在内部网络从空目录缓存、零正式团队启动实际 Compose 工作台，`example/release.mjs` 完成随包示例与正式团队验收，写出运行清单。用 `compare-release-modes.mjs` 对照两份实测报告和两处 Worker 程序，组件及其内部库、业务库迁移 135、Node 日志库结构 5、Temporal 服务 1.32.2 均一致。两套默认安装中的 Worker 所用平台库也与平台服务逐项相符。[安装回归入口](../../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs) · [运行版本校验](../../../../../tests/community/release-versions.mjs)

独立 Ubuntu arm64 测试机从同一源码包解压部署文件，载入上述三个发行镜像，使用 Docker 29.1.3、Compose 2.40.3 从空卷启动。Firefox 在首次设密后完成桌面和手机登录，示例看板三个读数为 1、1、0，另建正式团队的业务记录、数据源和账号均为 0。由服务器安装生成版本报告，逐项比较两套 Compose 的平台、Node、Worker、内部依赖、数据库结构和 Temporal 服务版本，结果一致。服务器上的语音、真实模型和报告交付未在这轮首次使用测试中复验。[服务器首次使用用例](../../../../../tests/community/server/first-use.mjs)

### 早期发行组合

签署提交 `e378c843` 的两个本机安装和独立 Ubuntu 安装，使用同一份源码归档复验了运行版本、语音、对话、交办和报告验收。[三种安装的首次使用](release-first-use.md#同一发行提交的三种安装)

`c6ac2a62` 的本机 pnpm、Compose 安装、断网开箱和备份还原均能追溯到同一源码包。[发行包摘要与验收结果](community-suite-workbench.md#冻结提交-c6ac2a62)

2026-11-24 在 macOS 27.2.1 arm64 上分别从独立的空状态目录和空 Compose 项目启动。两套安装以相同的平台、Node 和工作台源码构建，各有自己的账号、数据库和助手。原生安装的助手使用宿主机，Compose 的助手运行在 Linux arm64 容器内。维护命令、输入和输出字段见[版本核对说明](../../../../../docs/deployment/release-versions.md)。

| 核对对象                                     | 本机 pnpm                   | 本机 Compose                   |
| -------------------------------------------- | --------------------------- | ------------------------------ |
| 工作台、平台、Teloa Node、DSH 适配器、Worker | 0.1.0                       | 0.1.0                          |
| 平台 Cordis / Node 内 DSH / 引擎 Cordis      | 3.18.1 / 0.2.1-rc.2 / 4.0.5 | 相同                           |
| 启动工具 / 运行 Teloa 程序的 Node.js         | pnpm 11.7.0 / 24.22.1       | Docker Compose 5.6.1 / 24.22.3 |
| Docker Engine / 平台与 Node 协议             | 29.9.2 / 1                  | 相同                           |
| PostgreSQL / 业务迁移 / 助手 SQLite 结构     | 16.15 / 74 / 3              | 相同                           |
| Temporal 服务 / 三个 TypeScript SDK          | 1.32.2 / 1.26.0             | 相同                           |
| Temporal 持久化库 / 可见性库结构             | 1.19 / 1.14                 | 相同                           |

维护命令从安装和数据库导出版本。测试再以部署所有者登录，通过平台接口核对平台 Cordis 和在线助手自己回报的引擎，下载网页首页验证 SHA-256。两份清单的工作台文件、平台编译代码、Node 和适配器摘要分别相同。Worker 的内嵌调试映射随构建环境变化，两份原始摘要分别保留。另比对了去掉调试映射后的工作流程序字节，结果一致。四份代表性历史通过 Worker 重放。[原生清单](../evidence/release-native.json) · [Compose 清单](../evidence/release-compose.json)

## 复验步骤与故障样本

- 从本轮源码构建平台、Node、Worker 镜像，给每个镜像使用本次验收的独立标签。运行 `node tests/community/example/release.mjs`，通过 Firefox 在断网安装中打开示例并从同包建立正式团队。重跑前后示例 3 条、正式团队 0 条，浏览器对外请求 0 次。指定不存在的项目名时命令失败。测试只在自己的临时数据库中制造迁移编号缺口，命令检出后恢复该行。[Compose 入口](../../../../../tests/community/example/release.mjs)
- 运行 `node --test tests/community/native-installation.test.mjs`。实际使用 pnpm 启动，私人助手运行固定 DSH，两支团队各用容器。私人助手与两支团队在重启后恢复各自身份和文件。另用不同的启动摘要、已经停止的安装分别核对，命令均拒绝给出当前版本。[原生入口](../../../../../tests/community/native-installation.test.mjs) · [跨入口核对](../../../../../tests/community/release-versions.mjs)
- 第一次比较定位到一个已移除来源的 JavaScript 文件遗留在本机产物中。当前原生构建成功后按 TypeScript 的输出清单移除退役生成物。针对嵌套目录、符号链接及现用 Worker 包运行回归，两套安装随后重新生成上述清单。[编译产物回归](../../../../../scripts/tests/community-build-output.test.mjs)

这两套结果覆盖本机的默认服务版本、部分开箱操作和故障核对。服务器 Compose 的独立安装与开箱操作有[单独验收记录](server-compose.md)。Ubuntu CI 已接入本机安装用例，此次本机核对没有远程 CI 回执。

两套安装核对后，又用当前构建复跑了团队归档、独立复核、定稿自动发布及群聊侧聊的 6 个场景，均通过。[四项决定及正式依据](../design.md#团队交接发布和侧聊的四项补充)

## 员工职责版本进入发行包

2026-11-24 在 `1e2a06a5` 上运行社区版 108 个常规测试文件，175 项通过，包含 Android Chrome 实际录音、员工职责历史及既有授权复核。另从本次提交分别构建三种镜像，在全新本机 pnpm 和 Compose 安装上复验，通过 2 项安装测试。运行中的两套工作台资源摘要均以 `890a63837d12` 开头，PostgreSQL 16.15、业务库版本 77、Node 日志库版本 3、Temporal Server 1.32.2。Linux 与 macOS 的 Worker 保留各自的原始摘要，去掉内嵌调试映射后的工作流程序 SHA-256 均为 `0569fae2d59244ff00c254cbabbb1265c6accbb1f0cea6b58964f0b18a4f056c`。[安装版本核对](../../../../../tests/community/release-versions.mjs) · [员工职责与对外授权专项](../../2026-12-02-migrate-workbench-interface/evidence/employee-profiles.md)

在无出口网络、空目录缓存和空团队的 Compose 安装中打开随附示例，读到 3 条虚构记录。随后从同一正式包添加团队，实际记录和账号绑定均为 0，浏览器外部请求数为 0。[断网开箱用例](../../../../../tests/community/example/release.mjs)

## 计划交接进入本机安装包

2026-11-24 从 `3ac37c53` 的 Git 归档构建平台、Node、Worker 三个镜像。以空状态在本机 pnpm 和独立 Compose 项目运行两项安装用例，均通过。Compose 实际配对宿主机后，从工作台选择再解除配对。两个安装报告 PostgreSQL 16.15、业务迁移 78，工作台资源摘要均以 `15786abbd6f6` 开头。

在独立的断网 Compose 项目执行 `tests/community/example/release.mjs`，随附示例有 3 条虚构记录。从同一份包新建的正式团队有 0 条记录、0 个账号绑定，浏览器访问外网 0 次。[两种安装的版本核对](../../../../../tests/community/release-versions.mjs) · [断网验收](../../../../../tests/community/example/release.mjs)

在 `91b9de8d` 的 Git 归档复验本机 pnpm、Compose 两种安装和断网开箱，三项通过。两份清单的工作台资源 SHA-256 均为 `01127abea99d20ba81a0b361e8e665ac212e1f5ed7be08cefca308914c59078f`，业务库版本为 78。断网开箱仍为 3 条示例记录、0 条正式记录、0 个正式绑定和 0 次浏览器外部请求。同提交的常规测试结果另见[工作台回归](../../2026-12-02-migrate-workbench-interface/evidence/workbench-interrupted-actions.md)。

`87fa13af` 的本机 pnpm、Compose 安装各通过 1 项。两份运行清单的工作台资源摘要均以 `ec4e944659a6` 开头，业务迁移为 78。断网开箱实测仍为 3 条示例、0 条正式记录、0 个正式绑定和 0 次浏览器外部请求。相同提交的常规验收通过 181/183，两项浏览器失败详见[工作台复验](../../2026-12-02-migrate-workbench-interface/evidence/workbench-interrupted-actions.md#点开员工资料或第二页计划)。

`d42a7166` 提升到业务迁移 79。全新本机 pnpm 与 Compose 安装均通过，工作台资源摘要均以 `d2708367867d` 开头。断网示例显示 3 条虚构记录，正式团队为 0 条记录、0 个绑定，浏览器外部请求数为 0。

## `619fa63e` 正式安装

在另一个干净检出运行 `pnpm install --frozen-lockfile`，从该提交构建平台、Node 与 Worker 镜像。用这三个镜像运行 `pnpm test:community --installers`，两个安装用例都通过，耗时 2 分 44 秒。本机 pnpm 安装另行复跑一次，核对并取回其版本清单。

| 项目          | 本机 pnpm 与 Compose 的实测                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台与工作台  | 两种安装的平台编译代码摘要相同。工作台资源 SHA-256 为 `515ead94aa2e6f5a062076cf1f56dcf23fb04bfe632e2562ac3646f35c8b7a5a`，浏览器入口摘要分别与该安装声明相符。                         |
| Node 与数据库 | 两边 Node 编译代码摘要相同，DSH 均为 `0.2.1-rc.2`。PostgreSQL 16.15，业务库版本 94，Node 日志库版本 3。                                                                                |
| Temporal      | Server 1.32.2，TS SDK 1.26.0。两边的 Worker 原始代码摘要不同，单独移除内嵌调试映射后，两份工作流程序 SHA-256 均为 `9be433065bbc640f1f6fa03def7f457eee1f26adfc20e4875746a35713bbb0ad`。 |

在隔离的无出口 Compose 网络中再次执行 `tests/community/example/release.mjs`。空目录、空缓存开箱，示例有 3 条虚构告警，新建正式团队有 0 条记录和 0 个绑定账号，浏览器对外请求为 0。[安装与实际版本核对](../../../../../tests/community/release-versions.mjs) · [断网开箱入口](../../../../../tests/community/example/release.mjs)

## `b01e134d` 的两种安装与离线开箱

从该提交的干净检出锁定安装依赖，构建平台、Node 和 Worker 三个正式镜像。`pnpm test:community --installers` 两项通过，耗时 2 分 21 秒。本机 pnpm 和本机 Compose 均完成了个人 Node 的配对、选择和解除配对。

两份运行清单中的工作台资源 SHA-256 都是 `7988438c8b8bd57fea0fe236f322685c83dc7e33b8f4536d65694aa3fa0b7aaa`，浏览器入口、平台编译代码和 Node 适配器摘要也各自一致。两种安装使用 DSH `0.2.1-rc.2`、PostgreSQL 16.15、业务库版本 94 和 Node 日志库版本 3。Temporal Server 为 1.32.2，TypeScript SDK 为 1.26.0。

用这批镜像在无出口 Compose 网络开箱，初始目录缓存和团队数均为 0。示例显示 3 条虚构告警，用同一份包另建的正式团队有 0 条记录和 0 个绑定，浏览器对外请求数为 0。[正式安装用例](../../../../../tests/community/release-versions.mjs) · [离线开箱用例](../../../../../tests/community/example/release.mjs)

## `bdc7a5df` 的两种安装与离线开箱

从干净工作树冻结安装依赖，使用 `deploy/community/compose.yaml` 构建全部正式镜像，再执行 `pnpm test:community --installers`。本机 pnpm 和 Compose 两项均通过，耗时 2 分 43 秒。第一次只构建部分服务时漏掉了 Node 镜像，两次安装都在拉取镜像时停止。补齐镜像后从全新环境复验。

两份运行清单的工作台资源 SHA-256 都是 `af56040511584a267e599639aa87749315084ad54e8344059ea5ec0655c98b14`，平台编译代码摘要也相同。两种安装实测 PostgreSQL 16.15、业务库版本 95、Node 日志库版本 3、DSH `0.2.1-rc.2`、Temporal Server 1.32.2。

独立运行离线开箱用例，控制网与数据网均无出口，初始团队与目录缓存均为 0。随发行的 `security-operations` 1.1.0 显示 3 条虚构告警，另建正式团队后有 0 条记录和 0 个绑定，浏览器对外请求为 0。[正式安装用例](../../../../../tests/community/release-versions.mjs) · [离线开箱用例](../../../../../tests/community/example/release.mjs)

## `db4503b9` 的两种安装与离线开箱

从干净检出冻结安装依赖，用 `deploy/community/compose.yaml` 构建平台、Node 和 Worker 的正式镜像。`pnpm test:community --installers` 在本机 pnpm 和本机 Compose 上通过 2/2，耗时 2 分 46 秒。两份运行清单中的平台代码 SHA-256 都是 `371814b2b8bc3d4270c1f22d927271f8bef45b400bc5fb84602d671e6beff788`，工作台资源 SHA-256 都是 `3b1210a11c1ea0c49d41834cdfc68da8cb4a667d0a01ae960bea3968370d7736`。PostgreSQL 16.15，业务库版本 97，Node 日志库版本 3，DSH `0.2.1-rc.2`，Temporal Server 1.32.2。

离线用例从空目录缓存、零团队的内网安装启动。示例有 3 条虚构记录，用同一份 1.1.0 正式包另建的团队有 0 条记录、0 个绑定。浏览器对外请求为 0。[正式安装用例](../../../../../tests/community/release-versions.mjs) · [离线开箱](../../../../../tests/community/example/release.mjs)

## `ed16a403` 的两种安装与离线开箱

干净工作树冻结安装并构建三个发行镜像后，本机 pnpm 和本机 Compose 的正式安装 2/2 通过，耗时 2 分 22 秒。平台代码摘要均为 `33ff97f366eafff8d5f204bec1e9660bc487ebc64aa48a5d6bd507084b9c6b5f`，工作台资源摘要均为 `3e07e1817ed02c5b5db7458f65942438df33a1c02dacec214aba80e6bd496371`，业务库版本 98，Node 日志库版本 3，Temporal Server 1.32.2。离线开箱呈现 3 条示例记录，另建正式团队的记录和绑定均为 0，浏览器对外请求为 0。[安装验收](../../../../../tests/community/release-versions.mjs) · [离线开箱](../../../../../tests/community/example/release.mjs)

## `a65b2f17` 的两种安装与离线开箱

本机 pnpm 和 Compose 从空状态分别完成安装与发行版本核对，2/2 通过，合计 6 分 8 秒。两份清单中的平台代码 SHA-256 均为 `ade3f45256dfb178cf594640c742017f28d5179d1d11033337ec4a69cc4cb20f`，工作台资源 SHA-256 均为 `11c4b350e3df90d97d3d01a760ccabbddb320cc5cf7b7799f97a3c6c3884eb90`。业务库版本 99，Node 日志库版本 3。首次准备镜像时只构建了列出的服务，遗漏了由 `node-identity` 构建的 Node 镜像，两种安装都在镜像检查处停止。改用完整的 Compose 构建后，从空状态重新验收通过。[版本检测](../../../../../tests/community/release-versions.mjs)

另一次开箱使用仅内部可达的两个 Docker 网络。示例有 3 条虚构记录，同包另建的正式团队有 0 条记录和 0 个绑定，浏览器对外请求为 0。[离线验收](../../../../../tests/community/example/release.mjs)

## `ab454d16` 的全新安装与断网开箱

2026-11-25，从干净检出完整构建三个发行镜像，再分别启动本机 pnpm 和 Compose。两者的平台代码 SHA-256 均为 `b5a19537f33cc06385be354cb5c5d4b5530cf708cf0d9ec20dec1c68dc7c7bfc`，工作台资源 SHA-256 均为 `4df10f6be210c35a1219dbb6a49c391ca5f8ffb7a19cda5cac76762db1163571`。业务库版本 100，Node 日志库版本 3，DSH 0.2.1-rc.2，Temporal Server 1.32.2。

首次安装联跑时，本机 pnpm 通过，Compose 已完成宿主机配对与文件浏览，在终端等待用户标识和文件正文时超时。配对用例单独重跑通过，随后用相同制品从空状态重跑正式安装 2/2 通过，耗时 3 分 10 秒。首次终端超时的原因尚未复现。[正式安装入口](../../../../../tests/community/run-suite.mjs) · [配对和终端](../../../../../tests/community/personal-node-compose.test.mjs)

在另一次只开放容器内网的安装中，缓存和已有团队均为零。随发行的 1.1.0 安全运营包展示 3 条虚构记录。用同一包创建的正式团队有 0 条记录和 0 个已绑定数据源，浏览器对外请求为 0。[断网开箱用例](../../../../../tests/community/example/release.mjs)

## `15562a6a` 的全新安装与断网开箱

从签署提交导出源码，重新构建平台、Node、Worker 三个镜像。本机 pnpm 和本机 Compose 的正式安装用例 2/2 通过，耗时 2 分 49 秒。两边读取到的平台代码摘要均为 `f8f88a82aa4348803fd087374ba2851040971571ae0c25ac72f6d4bf83dde2c4`，工作台资源摘要均为 `ed1bb7fe0772ed06bd2a87bfb2c505f5e0c72486afaeaa1bf00f0c23fcedb2ac`，业务库版本 102，Node 日志库版本 3，Temporal Server 1.32.2。独立的断网开箱使用空缓存和空团队，示例含 3 条记录，正式团队的记录和绑定均为 0，浏览器对外请求为 0。[安装验收入口](../../../../../tests/community/run-suite.mjs) · [离线开箱](../../../../../tests/community/example/release.mjs)

## `42973060` 的两种安装与断网开箱

2026-11-26，从同一源码包分别准备本机 pnpm 安装和三个 Compose 镜像。包内 9 个组件均位于 `packages/teloa/`，锁文件和团队目录的 SHA-256 与发行清单一致。源码包 SHA-256 为 `f71ad1d0e4b4ca43ca71622dd7863a52c3de87131268bc0e51141e1c49771065`。[打包入口](../../../../../scripts/release/community-package.mjs)

首轮本机安装在版本核对时失败。平台已返回部署的手动反馈开关，验收脚本仍只认识版本号和发行类型。更新脚本后，使用原包和原镜像重新从空状态验收，2/2 通过，耗时 2 分 46 秒，零跳过、零取消。pnpm 重启保留原数据库和 Node 身份。Compose 安装允许本人配对、选用并解除配对自己的宿主电脑。两种安装的平台代码摘要与工作台静态资源摘要分别一致，业务库版本 126，Node 日志库版本 3。[版本核对](../../../../../tests/community/release-versions.mjs) · [手动反馈开关](../../2026-12-02-migrate-workbench-interface/evidence/conversation-feedback.md)

使用相同镜像在隔离网络从空库首次打开安全运营示例。示例显示 3 条虚构业务记录。同一包新建的正式团队有 0 条业务记录、0 个连接绑定，浏览器向站外发出 0 个请求。[断网开箱验收](../../../../../tests/community/example/release.mjs)

## CI 如何比对两种安装

先运行 `node tests/community/example/release.mjs --evidence <reports>`，断网开箱用例从实际 Compose 安装写出 `release-compose.json`。自定义镜像可通过 `TELOA_PLATFORM_IMAGE`、`TELOA_NODE_IMAGE` 和 `TELOA_WORKER_IMAGE` 一次指定，供断网开箱、后台执行、恢复和安装验收共同使用。单次命令显式传入的 `--platform`、`--node` 或 `--worker` 覆盖相应镜像。再将 `TELOA_TEST_RELEASE_EVIDENCE` 指向同一目录，运行 `node tests/community/run-suite.mjs --installers --release-dir <release>`。其中 pnpm 安装写出 `release-native.json`，另一项用例核对 Compose 的宿主机配对。在同一 Docker 主机上运行 `node tests/community/compare-release-modes.mjs --evidence <reports> --release-dir <release>`。它按两份清单核对发行版本、数据结构、平台、Node、工作台和 Temporal，再用清单中的精确镜像 ID 取出 Worker 文件。读取结束会删除此次创建的未启动容器。两种部署的原始摘要都保留，跨环境另比对工作流程序的可执行内容。处理调试映射只适用于工作流包的最后一行。[安装比对脚本](../../../../../tests/community/compare-release-modes.mjs) · [CI 的正式入口](../../../../../.github/workflows/ci.yml)

2026-11-26，两份来自 `41b1792a` 的真实运行清单通过比对。另用清单副本改动工作台资源摘要，比对按预期失败，临时容器得到清理。测试还覆盖 Worker 文件与清单不符、工作流正文改变、在调试映射后追加代码及其他运行文件改变。发行比对、打包、构建输出和测试入口四个文件的 5 项检查全部通过。以上命令在本机运行，正式候选仍按 R09.4 等待独立复验。[版本和重放结果](community-suite-workbench.md#冻结提交-41b1792a) · [差异用例](../../../../../scripts/tests/community-release-parity.test.mjs)

## 在同一次验收中选用候选镜像

2026-11-28。修正前，为首发验收指定三个镜像环境变量后，断网开箱和后台流程仍尝试打开默认的 `:verification` 标签。修正后，本机用 `docker compose config --format json` 分别核对未指定标签、环境变量和显式参数三种情况，每种的平台、Node、Worker 三个镜像均符合预期。CI 从解压的源码构建四个镜像，以同一 Git 提交标记镜像，包括可信执行器。[验收项目配置](../../../../../tests/community/compose-project.mjs) · [CI](../../../../../.github/workflows/ci.yml)

以环境变量选择 `1d8210b9` 镜像时，后台验收第一次等输入框可编辑超时。保留同一流程和断言、附加浏览器诊断后，真实 Temporal 流程完成，测试目标收到一次写入和一次回查，留下一个结果。拒绝、撤权、授权过期三种情况各产生零次写入。断网开箱的同版本显式参数验收通过；这次只用环境变量进入浏览器后等待示例请求超时。这两次结果分别登记。[候选安装与开箱](team-executor-installation.md#从发行源码重复安装) · [后台验收](../../../../../tests/community/background/acceptance.mjs)
