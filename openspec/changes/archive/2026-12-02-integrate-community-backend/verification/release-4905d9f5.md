# 4905d9f5 发行候选核验

2026-12-01，从签署提交 `4905d9f5` 生成 Git 归档和正式社区版源码包。与 `10ecd3c3` 的正式包逐文件比较，变化限于工作台源码和发行清单。此次源码包共 1,873 个文件。macOS 与独立 Ubuntu arm64 从同一个 Git 归档分别冻结依赖、离线安装并构建。701 个工作台文件的路径及 SHA-256 逐项相同。

| 归档               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| Git 源码归档       | `c5f76c5f021c973073141dd05c899be99577d96a96edc0e6983c58f8bc82735c` |
| 正式社区版源码包   | `1cedd869e66ac0dbc12db3d3c0704889793f67c68c7d9194531bad70976b4546` |
| 工作台逐文件摘要表 | `de1d7be36b77ea41f893571a87178c345a1f14c37b31e21ef771964cdff198dc` |

macOS 另从正式源码包核对摘要、解压至空目录，运行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm -r --if-present run typecheck`，三个命令均退出 0。包内构建的 701 个工作台文件逐项匹配上述两份 Git 归档产物。七个包的独立类型检查全部通过。协议包由 TypeScript 编译，员工 SDK 的构建生成 OpenAPI 文件。验收期间核对仓库的 `packages/` 仅含 `teloa/`，工作台旧源仍从冻结基准读取。[发行打包入口](../../../../../scripts/release/community-package.mjs) · [原界面来源核对](../../../../../scripts/architecture/workbench-source-inventory.mjs)

## macOS Docker Desktop 的发行镜像

2026-12-02，用上节解包目录内的 Dockerfile 构建四个 Linux arm64 镜像。从只读、禁网的容器读取平台工作台，701 个文件的路径和 SHA-256 与解包构建一致。在同样的条件下，从四个镜像分别核验 28 份许可及第三方声明。Worker 镜像按发行验收命令挂载只读测试历史，5/5 重放通过，零失败、取消或跳过，用时 1.2 秒。各阶段退出码为 0。[发行验收步骤](../../../../../.github/workflows/ci.yml)

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `a406041b82c7561064386ba2e30b1ddd4040d123d09f9007c5abcb7bbb9770df` |
| Node       | `7e68718aff948c63063c6aae473fe892c16e52260ee985a727765e9e13b7f3f4` |
| Worker     | `06946185a7a91d4ee51c6496797eda2e8e396b7fa9235389ad11a0a0d8943c41` |
| 工具执行器 | `cb836666b0cd6a00a75d6b07140cbb7893e8ff708de2f0e2e485ec4377d5bc16` |

使用这组镜像和同一源码包执行断网开箱，退出码 0。全新安装的目录缓存和团队数均为零。测试的控制网和数据网均为内部网络。浏览器打开随包安全运营示例，读到三条虚构记录及看板数字 1、1、0，再从同一版本另建正式团队。正式团队有零条记录和零个连接绑定，浏览器对外请求数为零。[断网开箱用例](../../../../../tests/community/example/release.mjs)

在同一台 macOS 验收机上，沿用这组镜像和同一个解包目录执行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>`。从空状态验证本机 pnpm 与本机 Compose 两种安装，2/2 通过，零失败、取消或跳过，用时 213.3 秒，退出码 0。pnpm 用例核对私人助手在宿主账号下运行、两个团队独立准备，以及重启后原数据库、配对和工作文件仍可读。Compose 用例核对从工作台查看实际宿主、配对、选用工作目录和解除配对。[pnpm 安装](../../../../../tests/community/native-installation.test.mjs) · [Compose 安装](../../../../../tests/community/personal-node-compose.test.mjs)

从实际运行报告比对，两种安装均为 Teloa `0.1.0`、平台 Cordis `3.18.1`、Node 侧 `@deepseek-ai/cordis` `4.0.5` 和 DSH `0.2.1-rc.2`。PostgreSQL 为 `16.15`，业务结构为 `151`，Temporal 为 `1.32.2`，其主库和可见性库结构分别为 `1.19` 和 `1.14`。Node 日志结构为 `5`。宿主与容器的 Node.js 实际版本分别为 `24.22.1` 和 `24.22.3`。组件代码与 Worker 程序按实际产物比对一致，版本比对退出 0。[运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

## 独立 Ubuntu 的发行镜像

2026-12-02，在独立 Ubuntu arm64 核对同一正式源码包摘要，从空目录冻结依赖并离线构建。平台镜像从本包重建。其余三个镜像的 Dockerfile 构建输入与 [10ecd3c3](release-edfbb291.md#团队恢复修正后的发行包) 相同，验收前按原镜像 ID 核实后沿用。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `f3df807b6ba105cbf0f9b58da0efad124291eecb2ab8ee40a190ee414f424922` |
| Node       | `3b6089fa9328a3a3b247fc241a4ad5bf0f1f2048451407e8771d5f6d4a356c86` |
| Worker     | `0daf70ac3340691a68d2d6568982404d7cc0f1178f32a54a5a0929d08d565e22` |
| 工具执行器 | `be6f2ccbc1fcacb74a4a10e047261a0ba4f395901110d3ba9be33e437eb14612` |

平台镜像的 701 个工作台文件与源码包构建逐项一致。摘要表在统一相对路径后与本页 macOS 对照表相同。四个镜像均在禁网、只读条件下通过 28 份许可及声明核对。Worker 镜像的历史重放 5/5 通过，用时 2.4 秒，零失败、取消或跳过。断网开箱从零目录缓存和零团队开始，读到三条虚构示例记录，再从同一个包另建无记录、无连接绑定的正式团队。浏览器对外请求数为零。各检查退出 0。[正式验收命令](../../../../../.github/workflows/ci.yml) · [断网开箱断言](../../../../../tests/community/example/release.mjs)

同一 Ubuntu 主机用上述源码包及镜像分别运行 pnpm 和 Compose 空安装，2/2 通过，零失败、取消或跳过，用时 194.5 秒，退出码 0。两处从实际服务读出的组件、数据库结构和 Worker 程序比对一致，比对脚本退出 0。用例覆盖两个独立团队恢复原绑定与工作文件，以及由工作台对 Compose 宿主发起配对并解除。[正式安装测试入口](../../../../../tests/community/run-suite.mjs) · [运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

使用同一源码包和镜像在 Ubuntu 上另起一套空安装，从 macOS Firefox 经 SSH 转发访问。桌面首次设密后打开随包示例，看板数字为 1、1、0。用同一份包另建的正式团队有零条记录、零个来源和零个账号。390 像素宽的第二个浏览器会话独立登录，看到同一个团队。比对 macOS Compose 与 Ubuntu 两次 Compose 安装的实际回执，所有发行字段一致，包括组件代码、工作台、Worker 程序、数据库结构和 Temporal 版本。跨设备用例退出 0，本次测试的容器、卷和网络均已清理。[从另一台电脑办理首次登录](../../../../../tests/community/server/first-use.mjs) · [运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

冷备恢复使用同一组镜像和独立的源、目标安装。恢复了 11 个卷及三个 PostgreSQL 数据库，核对了 70,016 字节的已确认正文、DSH 原生会话、失败输入检查点、原团队环境和已验收报告第 1 版。缺少原主密钥时读取受保护凭据返回 503，部分恢复失败会清理本次新建的卷。[冷备恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

恢复后，结果待核对的操作按原编号查回回执，已完成操作仍可从平台读取原回执。对照独立目标，两笔操作各有一次写入、一次回查和一条记录。恢复时仍待批准的一笔由本人拒绝，目标写入、回查和记录均为零。冷备恢复脚本和本轮安装验收均退出 0。[备份与恢复操作](../../../../../docs/deployment/backup-and-recovery.md)

## 同一构建的专项证据

- 独立 Ubuntu 复验桌面纯键盘、十种语言的首页、跨设备设置及终端字体，8/8 通过。另在 macOS 使用专用模拟器的手机读屏办完五项日常工作，并实测两种浏览器的首次有效输入时间。[桌面与手机](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-01--4905d9f5-的桌面键盘和十种语言) · [首屏样本](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-01--4905d9f5-首页复验) · [手机网页录音](voice-and-terminal-return.md#4905d9f5-的手机网页录音)
- 用生产依赖目录独立启动 Cordis 平台。原 Node 关闭后，已登录的工作台和公开接口读回两条已确认消息，未登录读取返回 401。[平台独立启动](dsh-engine-upgrade.md#4905d9f5-的平台独立启动)
- 固定版与候选版 DSH 经两种连接方向接续原生会话，读取相同的工作台入口。连同协议和 SDK，macOS 共 16/16 通过。独立 Ubuntu 的无 DSH 离线协议通过 5/5。[双版本接续与离线协议](dsh-engine-upgrade.md#4905d9f5-的双版本接续和离线协议)
- 独立 Ubuntu 在同一冻结检出中使用 Node.js 24.22.3 复验平台测试 8/8，协议版本与 SDK 测试 12/12。直接以 Node 测试运行器串行运行 [平台测试](../../../../../packages/teloa/platform/tests)、[协议版本测试](../../../../../tests/community/node-protocol-versions.test.mjs)及 [SDK 测试](../../../../../packages/teloa/sdk/tests)，两组分别用时 36.5 秒和 0.5 秒，零失败、取消或跳过。覆盖平台重启后的登录撤销和已确认历史、Cordis 模块生命周期、资料与项目回执的协议降级恢复，以及 SDK 真实 HTTP 传输与回调签名。
- 从 macOS 冻结 Git 源码运行 `node --test --test-concurrency=1 --test-reporter=tap packages/teloa/worker/tests/history-replay.test.mjs`，5/5 通过，零失败、取消或跳过，用时 0.6 秒，退出码 0。回放覆盖审批及 Worker 重启、定时计划、私人记忆整理、定时采集与员工额度变动。发行镜像中的回放另按安装组合记录。[回放断言](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)
- 在 macOS 验收机直接运行 `node deploy/community/check-tool-isolation.mjs`，退出码 0。实际工具容器为 Linux arm64，用户号 1000，输入只读、临时区可写、网络关闭，测试资源清理已核对。首次通过 pnpm 别名执行时，冻结检出的离线依赖配置与执行时设置不一致，pnpm 在调用隔离脚本前退出。复验沿用已构建的同一脚本和产物。[隔离检查入口](../../../../../deploy/community/check-tool-isolation.mjs)
- 以同一组发行镜像运行执行器单测与社区验收，用例按发行 CI 命令逐个运行，45/45 通过，零失败、取消或跳过，用时 851.4 秒。后台批准、团队环境和私网数据源的三个验收脚本均退出 0。批准后模拟丢回执，原目标收到一次写入和一次回查。私人助手与两个团队各有一个工作环境，手动终端用户号分别为 1000、0、0，未读到其他团队的工作文件。浏览器关闭后，已启用的定时采集仍经团队 Node 提交进度。[执行器的 CI 命令](../../../../../.github/workflows/ci.yml) · [后台批准](../../../../../tests/community/background/acceptance.mjs) · [团队环境](../../../../../tests/community/team-containers.mjs) · [私网数据源](../../../../../tests/community/private-source-containers.mjs)

## 常规回归分片

从原 Git 归档构建后执行 `node tests/community/run-suite.mjs --serial --shard=N/4`。macOS 依次运行 1、2，独立 Ubuntu 依次运行 3、4。同一台机器串行启动一组回归分片。

- Ubuntu 分片 3/4 通过 156/156，零失败、取消或跳过，用时 1,749.9 秒，退出码 0。
- macOS 分片 1/4 共 123 项，122 项通过、1 项失败，零取消及跳过，用时 1,674.3 秒，退出码 1。原用例在单记录委托的 12 秒窗口内检查重叠来源授权，收到 HTTP 200，预期 409。调整测试时序后，在同一运行产物上用修订后的测试在两端各通过 1/1。原分片保留，修订随 `f1b5860c` 签署提交。[原失败与两端专项结果](delegated-tool-approvals.md#先核对生效范围再让委托到期)
- macOS 分片 2/4 通过 120/120，零失败、取消或跳过，用时 1,905.7 秒，退出码 0。本轮通过了六标签页共享事件流、HTML 预览和许可声明读取。[工作文件 HTML 预览](../../../../../tests/community/working-html-preview.test.mjs)
- Ubuntu 分片 4/4 共 116 项，115 项通过，1 项因未配置 Android 测试设备而跳过，零失败或取消，用时 1,742.9 秒，退出码 0。团队归档恢复和按 Temporal 时区显示排期的用例通过。同一发行构建的手机网页录音已在专用模拟器单独通过 1/1。[排期与恢复用例](../../../../../tests/community/plan-schedule-summary.test.mjs) · [手机用例复验](voice-and-terminal-return.md#4905d9f5-的手机网页录音)

2026-12-02，macOS 从签署提交 `f1b5860c` 重新冻结依赖、离线安装并构建，再运行整个分片 1/4。与 `4905d9f5` 的平台、Node、工作台和部署代码相同，工作台 701 个文件的逐文件摘要表也相同。整片 123/123 通过，零失败、取消或跳过，用时 1,240.5 秒，退出码 0。重新核对的委托用例只改变测试时序。四个分片合计 515 个用例，其中 514 个在分片通过，跳过的手机录音用例已按上节单独验证。[分片入口](../../../../../tests/community/run-suite.mjs) · [委托测试](../../../../../tests/community/delegated-approvals.test.mjs)
