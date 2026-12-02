# R09 服务器 Compose 首次使用

2026-11-24，从签署提交 `0f52cae1` 的 Git 归档构建平台、Node 和 Worker 镜像。在独立的 Ubuntu 26.04.1 LTS arm64 虚拟机上使用正式 Compose 配置安装。虚拟机有自己的 Docker 服务、卷和网络。桌面和窄屏 Firefox 在 macOS 上经 SSH 转发访问服务器。服务器运行的实际组件和数据库版本见[发行清单](../evidence/release-linux-compose.json)。

| 操作                 | 实测结果                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 初始化与再次登录     | 从服务器的正式平台容器取得一次性码，在桌面设密。另一个 390 像素宽的浏览器上下文用原密码登录，获得新的会话，看到同一工作空间和正式团队。                                 |
| 查看示例、按同包建队 | 示例看板的三张卡片分别显示 1、1、0。数据库中示例有 3 条业务记录，正式团队有 0 条。两份安装回执的包版本和摘要相同。正式团队最初的数据源和账号列表均为空。                |
| 模型与语音           | 从设置选定私人助手的合成模型，通过发行命令为助手准备 SenseVoice。在对话录入合成语音，经浏览器录音和服务器上的助手 Node 识别。改写识别文字前后核对，点击发送前历史为空。 |
| 私人助手与团队员工   | 按正式维护命令准备团队容器。两个独立 Node 分别运行固定版 DSH，使用自己的模型。两段对话各持久保存一条用户消息和一条回复。                                                |
| 交办与验收           | 在员工对话从原消息新建任务。Temporal 调度该团队的 Node 交付报告。在工作台打开第 1 版并由本人验收。原消息只关联一个已完成任务，数据库有一个报告版本和一条验收决定。      |

这次使用 3 个虚拟 CPU、4 GiB 内存、Linux 7.0.0-38-generic、Docker Engine 29.1.3、Compose 2.40.3。PostgreSQL 为 16.15，业务库迁移为 83，Temporal Server 为 1.32.2。浏览器核对了发布首页的 SHA-256 和在线 Node 回报的 DSH 0.2.1-rc.2。模型端点在测试网络返回确定的合成结果，语音由实际 SenseVoice 模型处理。远程浏览器到服务端使用 SSH 隧道，麦克风从浏览器的回环地址启用。

停止并重新启动该 Compose 项目及团队容器后，再次登录。平台报告原来的两个 Node 已重新上线。原任务号、报告号、当前版本和本人验收决定与停机前相同。

## 复验

在专用测试安装中执行下列两段。服务器先从空卷启动正式 Compose 组合并导出版本清单，测试机从同一份源码安装 Playwright、准备临时密码文件和合成语音 WAV。密码文件仅本人可读。

1. 将服务器运行 `node deploy/community/release-versions.mjs --project <project>` 的 JSON 输出保存到测试机。在服务器执行 Compose 的 `setup-code` 命令，将其标准输出通过管道交给测试机的 `node tests/community/server/first-use.mjs --origin <origin> --versions <versions.json> --password-file <file>`。用例只接收等待初始化的安装，在结果中返回新团队编号。[首次使用](../../../../../tests/community/server/first-use.mjs) · [两种安装的初始化命令](../../../../../docs/deployment/local-startup.md)
2. 在服务器用 `node deploy/community/prepare-team-environment.mjs --project <project> --team <team>` 准备返回的团队，并用发行命令准备助手语音模型。在本次测试的 control 网络用 Node.js 运行[合成模型端点](../../../../../tests/community/server/model.mjs)，仅向该网络提供 8080 端口。在测试机执行 `node tests/community/server/operations.mjs --origin <origin> --team <team> --provider <fixture-url>/v1 --speech <sample.wav> --password-file <file>`。[语音、对话、交办和验收](../../../../../tests/community/server/operations.mjs)

使用的合成音频是 “Please review the quarterly report before Friday”。第一次运行时，用例错把来源列表的任务字段 `id` 读成 `taskId`。修正后从另一个空 Compose 项目重新走完上述步骤。

## 受限源码目录构建的服务器镜像

2026-11-25 用 `a5ff9b24` 的发行源码和本轮三个 Dockerfile 重建镜像。源码解包时使用 `umask 077`，主机上的包清单权限为 `0600`。第一次建出的 Node 镜像在 Linux 首次注册时返回 `ERR_INVALID_PACKAGE_CONFIG`，进程无权读取自己的 `package.json`。三个构建现在只规范化发行程序、工作台资源和随包目录的读取权限，保留可执行文件的执行位。构建时用镜像实际的普通用户加载平台和 Worker，并检查固定版 DSH。运行时数据库密码、平台主密钥和 Node 注册卷继续由各自的初始化过程创建。

将修正后的镜像导入新的 Ubuntu 26.04.1 LTS 虚拟机安装，用空卷启动 Compose。三个发行镜像均以 `node` 用户运行。平台代码 SHA-256 为 `774c636dc218ee9ba673a4219c63996e2d2a0a2e685a1a6b2ae237d9cce8ec3f`，工作台资源 SHA-256 为 `52cc3598cc4e7950f61c268f60120dfbf19b40a73e4fe715fcaeb4e5a23e2673`，业务库版本 99，Node 日志库版本 3。

- 桌面和窄屏分别登录。离线示例三张卡显示 1、1、0。按相同的 1.1.0 包添加的正式团队初始数据、来源及账号均为空。
- 私人助手和团队分别连接自己的容器。真实 SenseVoice 在助手 Node 上转写合成录音，只在本人改写并发送后产生消息。两个固定版 DSH 经仅在验收网络可达的合成模型端点分别完成私人及员工对话。
- 从员工的原消息交办一次，Temporal 调度提交一份报告，本人验收第 1 版。重启平台、Worker 和助手后再次登录，两台 Node 都恢复在线。数据库内原任务号、报告号、版本、验收决定和环境绑定逐行一致，只有一个已完成任务和一个报告版本。[正式入口验收脚本](../../../../../tests/community/server/operations.mjs)

虚拟机有 3 个虚拟 CPU 和 4 GiB 内存。空安装启动后，系统当次可用内存 2698 MiB。这是空闲采样。Linux 内核 7.0.0-38-generic、Docker 29.1.3、Compose 2.40.3、PostgreSQL 16.15、Temporal Server 1.32.2。镜像在独立检出上构建，用户操作及服务重启在虚拟机上验证。该测试安装和临时登录凭据已清理。
