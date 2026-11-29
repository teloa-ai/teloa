# 三种安装的首次使用验收

## `7ed997d6` 的发行包与运行版本

2026-11-29，从签署提交 `7ed997d6` 构建社区版 0.1.0 源码包，SHA-256 为 `6db47b0df85c3844a1add0f86942a376837a34ff3a3576f249db8d25cac17603`。macOS 与独立 Ubuntu arm64 验收机从相同字节离线安装冻结依赖并构建。从包中生成的平台、Node、Worker、执行器四份镜像传到服务器后，镜像标识逐一相同。

从运行中的本机 pnpm、本机 Compose 和服务器 Compose 分别导出清单。两台 Compose 宿主的 Docker Engine 分别为 29.9.2 和 29.1.3。三套安装的工作台、平台、Node 及 Worker 程序核对一致，控制协议为 13，PostgreSQL 为 16.15，业务库修订为 135，Node 日志库修订为 5，Temporal Server 为 1.32.2。两台 Compose 的运行镜像标识也逐项一致。三方比对命令见[查看安装版本](../../../../docs/deployment/release-versions.md)；验收工具在 macOS 和 Ubuntu 各通过 3 项测试，能检出服务器上不同的 Worker 代码和 Node 日志库修订。[比对回归](../../../../scripts/tests/community-release-parity.test.mjs)

三套空安装都从正式网页设密并在窄屏另行登录。随包示例看板为 1、1、0，另建正式团队后的记录、来源和账号均为零。本人在网页编辑 SenseVoice 的本地转写后发送。pnpm 的助手使用本机账号，两个 Compose 助手各用私人容器，三套安装的员工均在本团队容器回复。每套安装的私人对话与员工对话各留下两条消息，从原员工消息产生一项关联任务，用户在任务页验收第 1 版报告。DSH 使用本次测试的合成模型服务。三个项目的清理检查均通过。[首次登录与建队](../../../../tests/community/server/first-use.mjs) · [语音、对话与任务](../../../../tests/community/server/operations.mjs)

另用相同镜像在仅连接内部网络的空安装复验。初始目录缓存和团队数均为零，随发行附带的安全运营包可展示 3 条虚构记录并创建零记录、零绑定的正式团队。浏览器对外请求为零。[断网开箱验收](../../../../tests/community/example/release.mjs)

以解压后的源码包为工作目录另跑安装套件，2/2 通过，历时 351 秒。本机 pnpm 重启后保留原数据库、私人 Node 身份与已配对团队。Compose 的本人账号在工作台核对宿主机，完成配对、选用和解除。服务器的恢复点另经独立还原。[两种安装的入口](../../../../tests/community/run-suite.mjs) · [服务器还原](cold-recovery.md#从-7ed997d6-发行包在-ubuntu-恢复)

## `358d235b` 的三套空安装

2026-11-28，在同一发行包中完成离线冻结安装和构建，用 macOS 27.2.1 arm64 的 pnpm、Compose 和独立 Ubuntu 26.04.1 LTS arm64 的 Compose 分别从零办理。三次均通过首次设密和另行登录，从随附示例进入看板，再用同一包添加正式团队。示例为 3 条，正式数据、来源和账号均为零。

三套安装均在本地识别合成录音，由本人编辑后发送。从原员工消息交办一项任务，最后验收第 1 版报告。pnpm 的私人助手使用当前电脑，其余两套的私人助手使用自己的容器，三套的员工都在团队容器。macOS Compose 的第一次运行在准备识别模型时报告网络错误；换空安装重试后完成了同一条业务链。合成模型服务只用于这次办理。[正式办理步骤](../../../../tests/community/server/operations.mjs) · [服务器重启核对与包摘要](community-source-package.md#服务器从-358d235b-发行包首次办理工作)

本机两套安装通过发行版本比对，Worker 程序逐项相同。两套 Compose 的镜像标识和组件清单也相同。三套均为 PostgreSQL 16.15、业务库修订 135、Node 日志库修订 5 和 Temporal Server 1.32.2。各自的临时安装、口令和测试资源已清理。[版本比对](../../../../tests/community/compare-release-modes.mjs)

## `7cd27690` 的三套空安装

2026-11-27，从同一签署提交制作发行源码包，在 macOS arm64 分别通过 pnpm 和 Compose 启动，并在独立的 Ubuntu 26.04.1 LTS arm64 虚拟机通过 Compose 启动。三套工作台均完成首次设密、窄屏另行登录、查看示例和创建空团队。本人编辑 SenseVoice 转写后发送，助手和员工分别在自己的环境回复。原消息各自只产生一项关联任务，本人验收报告第 1 版。三处的业务库结构均为 133，控制协议为 9，平台、工作台、Node 和 DSH 适配器的代码摘要逐项一致。[三套安装的实际版本和用户操作](../evidence/first-use-7cd27690.json)

Ubuntu 重启平台、Worker 和助手后，原任务、报告、验收与配对记录逐项相同，两台 Node 再次上线。另用同批镜像断网首次打开，示例看板显示 1、1、0，浏览器对外请求为零。正式安装用例 2/2 通过，用时 141 秒。首次比对版本时 Compose 清单尚未生成，完成断网用例后重新比对，组件、数据库版本和 Worker 可执行程序均通过。三套临时安装均已清理。[版本比较](../../../../tests/community/compare-release-modes.mjs) · [断网用例](../../../../tests/community/example/release.mjs)

## `50ba9019` 的两种本机安装

2026-11-27，用 `pnpm community:pack` 从该签署提交打包，源码包 SHA-256 为 `b4b17b3e62a15a7ee41eb3d08552ce30eabfd7bba918850d0401278f1826c67d`。从解包目录离线安装冻结依赖，构建社区程序和三种发行镜像。在 macOS arm64 空环境运行发行验收的 `--installers` 两项，2/2 通过，用时 204.9 秒。本机 pnpm 在当前账号运行私人助手并找回原配对与数据库。本机 Compose 由本人从工作台配对、选中并取消配对宿主电脑。两份安装清单的组件、数据库结构和 Worker 程序逐项一致。[安装用例](../../../../tests/community/run-suite.mjs) · [版本比较](../../../../tests/community/compare-release-modes.mjs)

同批镜像关闭对外网络后首次打开，缓存和团队均为空。浏览器观察到零个外部请求，随附示例有三条记录，三张卡显示 1、1、0。用同版包添加的正式团队有零条记录和零个绑定账号。本次覆盖这两种本机安装与断网开箱，后续工作台代码及 Linux 发行组合各按实际提交复验。[断网用例](../../../../tests/community/example/release.mjs)

## 从浏览器核对示例和语音回执

2026-11-27，从签署提交 `80528c72` 的同一源码包在 macOS arm64 完成 pnpm 和 Compose 空安装，正式安装测试 2/2 通过。首次跑用户流程时，pnpm 的语音用例等候预设英文整句超时，Compose 的示例用例等候看板超时。原记录没有保存当时的识别内容和示例回执，无法据此判定是哪一步失败。

复验时，浏览器按当前对话的录音请求核对 Node 返回的原文、合成样本的主题和时间，再逐字比对草稿。Compose 还在首页确认登录成功后打开示例，按返回的团队和看板编号定位三个数字。两套安装均看到 1、1、0，从包内新建团队后的记录、来源与账号数均为零。助手和员工分别完成一轮对话，本人验收唯一关联任务的第 1 版报告。两套安装已清理，实际组件与数据库版本比对通过。[示例回执](../../../../tests/community/example/first-use.mjs) · [语音回执和报告](../../../../tests/community/server/operations.mjs)

## 同一发行提交的三种安装

2026-11-27，Ubuntu 26.04.1 LTS arm64 使用与上述两套 macOS 安装相同的 `80528c72` 源码包和 Compose 镜像。独立虚拟机首次设密、窄屏登录、示例看板、创建空团队、本地转写、私人助手与员工对话、任务验收均通过。重启后重新登录，两台 Node 均上线，数据库中的任务、回执、报告和验收记录与重启前一致。三套组合的业务库结构均为 129。首次虚拟机准备脚本误用了上次验收的 SSH 配置路径，尚未连接到来宾系统。修正路径后另起空虚拟机通过复验，两个测试实例均已清理。[三套安装的实际版本与回执](../evidence/first-use-80528c72.json)

2026-11-26，用签署提交 `e378c843` 的同一源码包，从零启动 macOS arm64 本机 pnpm、本机 Compose 和 Ubuntu 26.04.1 LTS arm64 Compose。三处均在桌面设密、窄屏独立登录，看见随附示例看板的 1、1、0 三个数字。从包中新建正式团队后，记录、来源和账号各为零。编辑本地 SenseVoice 转写后，私人助手和团队员工分别经 DSH 回复。由原员工消息生成一项任务，本人验收报告第 1 版。模型回复来自合成服务。[源码包摘要及三套实际版本](../evidence/first-use-e378c843.json)

Ubuntu 重启平台、Worker 和助手后，任务、报告、验收和配对记录逐项一致，重新登录时两台 Node 均上线。平台、工作台、Node、DSH 适配器及业务库结构 128 在三套安装一致。本机两种安装还经过正式安装测试 2/2，耗时 187.4 秒。断网开箱通过，两种构建中的 Worker 可执行程序逐一相同。三套临时安装均已清理。[版本比对](../../../../tests/community/compare-release-modes.mjs) · [断网开箱](../../../../tests/community/example/release.mjs)

2026-11-26，从签署提交 `efde5dcd` 的同一份源码包，在 macOS arm64 上用 pnpm、Compose 各完成一次空安装，再在新建的 Ubuntu 26.04.1 LTS arm64 测试虚拟机内从包内 Compose 启动。三处的平台代码、工作台静态资源、Node、DSH 适配器和数据库版本逐项一致。业务库版本为 126，Node 日志库为 3。[发行包摘要与三套版本清单](../evidence/first-use-efde5dcd.json)

三个正式工作台分别完成登录、打开随附示例和新建正式团队。示例三张卡片显示 1、1、0，正式团队的业务记录、已配置来源和账号均为零。使用合成录音，先编辑 SenseVoice 的转写再发送。固定版 DSH 连接验收用的模型服务。私人助手和员工各在自己的环境回复，来源消息只生成一条任务，用户验收报告第 1 版。Ubuntu 重启后可以重新登录，两台 Node 均重新上线，原有业务记录逐项相同。三个临时安装均已清理。[首次使用](../../../../tests/community/server/first-use.mjs) · [对话与交办](../../../../tests/community/server/operations.mjs)

2026-11-25，在签署提交 `a53bf099` 上重验 macOS 本机 pnpm、本机 Compose 和 Ubuntu 26.04.1 arm64 Compose。三个空安装均从随附包打开 1、1、0 的示例看板，添加正式团队后查到零条记录、零个已配来源和零个已配账号。本人核对并修改 SenseVoice 转写后发送，助手和员工分别通过自己的 Node 回复，同一条消息只关联一个任务，报告第 1 版由本人验收。三套安装的业务库结构均为 115，平台、工作台、Node 和 DSH 适配器摘要分别相同。Ubuntu 重启平台、Worker 和私人助手后，两台 Node 重新上线，原任务、报告、验收决定及环境绑定逐项相同。三套临时安装均已清理。[版本、运行环境和逐项结果](../evidence/first-use-a53bf099.json)

2026-11-25，使用签署提交 `8a79d023` 在独立空安装中重新办理以下三套流程。业务库结构为 108。macOS 的 pnpm、macOS 的 Compose 和 Ubuntu arm64 的 Compose 三处均从随附示例添加空的正式团队，经编辑后的本地语音转写分别与私人助手和团队员工对话，最后在唯一的关联任务验收报告第 1 版。三处的平台、工作台、Node 及适配器摘要逐项相同。Linux 重启平台、Worker 和助手后重新登录，两台 Node 重新上线，前后业务记录逐项一致。三套临时安装已清理。[该提交的版本组合与操作结果](../evidence/first-use-8a79d023.json)

2026-11-25，从签署提交 `e75c6d54` 冻结依赖、构建并在三个独立空安装中办理同一组工作。平台、工作台、Node 和 DSH 适配器在三处的代码摘要逐项相同。业务库结构为 103，Node 日志库结构为 3，PostgreSQL 为 16.15，Temporal Server 为 1.32.2。按操作系统及启动方式复查摘要、运行时和数据库版本，可读[三份安装结果汇总](../evidence/first-use-e75c6d54.json)。

| 系统与启动方式                                  | 私人助手 | 团队员工     | 浏览器办理结果                                                                                        |
| ----------------------------------------------- | -------- | ------------ | ----------------------------------------------------------------------------------------------------- |
| macOS 27.2.1 arm64，本机 pnpm 11.7.0            | 当前电脑 | 团队专属容器 | 助手和员工对话各有两条消息，原消息只关联一个任务，本人验收报告第 1 版                                 |
| macOS 27.2.1 arm64，本机 Compose 5.6.1          | 助手容器 | 团队专属容器 | 同一套步骤取得相同数量的消息、任务和报告版本                                                          |
| Ubuntu 26.04.1 LTS arm64，服务器 Compose 2.40.3 | 助手容器 | 团队专属容器 | 同一套步骤通过。重启平台、Worker 和助手后重新登录，两台 Node 上线，原任务、报告版本和验收决定逐项一致 |

每套安装均以空卷或空状态目录启动。桌面首次设密后，窄屏浏览器另行登录。随附示例看板显示 1、1、0，使用同一份 `security-operations@1.1.0` 添加的正式团队有零条记录、零个已配来源和零个已配账号。浏览器经真实 SenseVoice 转写合成录音，用户改写后发送。助手和团队员工分别经自己的 Node 运行固定版 DSH，模型端点按测试脚本回复。三个测试安装均已清理。[首次使用](../../../../tests/community/server/first-use.mjs) · [语音、对话与报告验收](../../../../tests/community/server/operations.mjs)

同一提交的本机安装、配对和恢复用例另跑 2/2 通过，用时 3 分 14 秒。另一套空安装只开放测试容器内网，展示三条虚构记录；正式团队有零条记录、零个绑定，浏览器对外请求为零。[发行验收入口](../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../tests/community/example/release.mjs)

## 早期组合

| 安装组合                                                  | 测试的应用提交 | 私人助手所在环境 | 团队员工所在环境 | 安装版本清单                                             |
| --------------------------------------------------------- | -------------- | ---------------- | ---------------- | -------------------------------------------------------- |
| macOS 27.2.1 arm64，本机 pnpm                             | `01983b1e`     | 宿主机当前账号   | 独立 Linux 容器  | [pnpm](../evidence/first-use-native.json)                |
| 同一台 Mac，Docker Desktop 上的 Compose                   | `01983b1e`     | 私人助手容器     | 独立 Linux 容器  | [本机 Compose](../evidence/first-use-compose.json)       |
| Ubuntu 26.04.1 LTS arm64，独立 Docker Engine 上的 Compose | `0f52cae1`     | 私人助手容器     | 独立 Linux 容器  | [服务器 Compose](../evidence/release-linux-compose.json) |

三个安装各自从空状态开始。桌面浏览器首次设密，在窄屏浏览器单独登录并核对同一工作空间。打开随附示例看板，三张卡分别为 1、1、0。用同一份包添加正式团队，团队有 0 条业务记录、0 个已配来源、0 个已配账号。[首次使用脚本](../../../../tests/community/server/first-use.mjs)

随后按发行命令准备 SenseVoice 和团队容器。在设置中选定模型，浏览器把合成录音送到该部署的私人助手 Node。核对转写文字，改写草稿，点击发送后从历史读回最终文字及助手回复。团队员工在自己的环境另办一次对话。从员工消息新建一项任务，Temporal 调度团队 Node，用户在任务页核对并验收第 1 版报告。三个安装各有两条私人对话消息、两条员工对话消息、一个关联任务和一份通过本人验收的报告。[工作台操作与断言](../../../../tests/community/server/operations.mjs) · [服务器侧的重启核对](server-compose.md)

本机两次测试使用同一 Git 归档、冻结锁文件及对应镜像，实际工作台资源摘要一致，业务库结构版本为 83。运行时使用固定 DSH 和实际语音识别器。模型端点按脚本返回合成内容。本机 pnpm 的助手经回环地址访问该端点，团队 Node 经专属容器网络访问。两套安装的临时容器和卷均已清理。[模型样本](../../../../tests/community/server/model.mjs)

## 复验本机组合

1. 从待验提交安装冻结依赖并构建相应程序和镜像。按[启动说明](../../../../docs/deployment/local-startup.md)使用独立的状态目录或 Compose 项目。从该安装导出[版本清单](../../../../docs/deployment/release-versions.md)，保存为 `versions.json`。准备私有的临时密码文件和内容为 “Please review the quarterly report before Friday.” 的合成 WAV。
2. 将发行命令输出的一次性码通过标准输入交给 `node tests/community/server/first-use.mjs --mode <native|compose> --origin <origin> --versions versions.json --password-file <file>`。从结果读出正式团队编号。按所用启动方式执行团队准备和语音准备命令。
3. 在本次测试网络启动模型样本。执行 `node tests/community/server/operations.mjs --mode <native|compose> --origin <origin> --team <team> --provider <assistant-url>/v1 --team-provider <team-url>/v1 --speech <wav> --password-file <file>`。两个 Node 共用可达地址时可省略 `--team-provider`。测试结束后关闭这次安装，清理专属测试资源。

R09.1 的默认功能范围还需结合 R08 的正式入口核对；上述记录覆盖表中组合的首次办理链路。
