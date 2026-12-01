# 跨主机配对与连接验收

## macOS 平台与 Ubuntu Node 之间的 WS

2026-12-01，在 macOS 以空 Compose 卷启动 `389f0979` 平台镜像，内置 Node 使用 `6d98f58e`，Worker 使用 `41740bdb`。外接 Node 运行在独立 Ubuntu arm64 虚拟机内，使用与平台候选产品源码一致的 `687ae3df` 冻结构建。平台发布端口保持在 macOS 回环地址。Ubuntu 经虚拟机网络的宿主网关连入。SSH 用来放置一次性配对文件和启停测试进程，控制连接由 Ubuntu 的 Node 直接发出。[候选镜像与锁文件](community-source-package.md#389f0979-的员工工具授权候选)

在 Firefox 从「设置 → 执行位置」导入 Ubuntu 生成的身份，核对实际账号、项目目录及非平台宿主身份，随后确认配对。把跨主机的明文 WS 地址填入工作台，页面和实际 Node CLI 均显示明文提示。执行页面生成的命令后，设备在线。本人在对话中主动选用 Ubuntu 环境，文件浏览器找到只在虚拟机中创建的合成文件，终端回传 Linux 系统类型、原执行账号的 UID 和文件正文。

从工作台撤销配对后，外接 Node 离线，内置助手仍在线。用原身份重取配对被拒绝。1/1 通过，用时 25.9 秒，零失败、取消和跳过。临时平台卷、Ubuntu 日志库和测试 Node 进程已清理。本次沿用正式安装用例，替换目标电脑的进程、目录和连接地址。[安装用例](../../../../tests/community/personal-node-compose.test.mjs) · [跨机配对操作](../../../../docs/deployment/pair-a-computer.md)

## 两种连接方向的 WSS 专项

同日，在 macOS `389f0979` 与独立 Ubuntu `687ae3df` 的冻结构建分别运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/working-file-tls.test.mjs`。每台机器在各自的回环接口上分别验证 Node 连接平台和平台连接 Node。两方向都使用临时受信证书，通过 WSS 交换控制与终端消息，通过 HTTPS 预览选定文件，并交付多分块对话输入及回复。终端输出按接收额度交付，恢复额度后可按原顺序读到剩余内容。两端各通过外层 1 项，内部两方向均通过，零跳过。macOS 用时 29.2 秒，Ubuntu 用时 24.5 秒。[WSS 与 HTTPS 用例](../../../../tests/community/working-file-tls.test.mjs)
