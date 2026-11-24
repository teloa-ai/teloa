# 三种安装的首次使用验收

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
