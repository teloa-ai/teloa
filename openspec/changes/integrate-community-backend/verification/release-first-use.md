# 三种安装的首次使用验收

## 从浏览器核对示例和语音回执

2026-11-27，从签署提交 `80528c72` 的同一源码包在 macOS arm64 完成 pnpm 和 Compose 空安装，正式安装测试 2/2 通过。首次跑用户流程时，pnpm 的语音用例等候预设英文整句超时，Compose 的示例用例等候看板超时。原记录没有保存当时的识别内容和示例回执，无法据此判定是哪一步失败。

复验时，浏览器按当前对话的录音请求核对 Node 返回的原文、合成样本的主题和时间，再逐字比对草稿。Compose 还在首页确认登录成功后打开示例，按返回的团队和看板编号定位三个数字。两套安装均看到 1、1、0，从包内新建团队后的记录、来源与账号数均为零。助手和员工分别完成一轮对话，本人验收唯一关联任务的第 1 版报告。两套安装已清理，实际组件与数据库版本比对通过。[示例回执](../../../../tests/community/example/first-use.mjs) · [语音回执和报告](../../../../tests/community/server/operations.mjs)

## 同一发行提交的三种安装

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
