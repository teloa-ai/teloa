# 跨主机配对与连接验收

## macOS 平台与 Ubuntu Node 之间的 WS

2026-12-01，在 macOS 以空 Compose 卷启动 `389f0979` 平台镜像，内置 Node 使用 `6d98f58e`，Worker 使用 `41740bdb`。外接 Node 运行在独立 Ubuntu arm64 虚拟机内，使用与平台候选产品源码一致的 `687ae3df` 冻结构建。平台发布端口保持在 macOS 回环地址。Ubuntu 经虚拟机网络的宿主网关连入。SSH 用来放置一次性配对文件和启停测试进程，控制连接由 Ubuntu 的 Node 直接发出。[候选镜像与锁文件](community-source-package.md#389f0979-的员工工具授权候选)

在 Firefox 从「设置 → 执行位置」导入 Ubuntu 生成的身份，核对实际账号、项目目录及非平台宿主身份，随后确认配对。把跨主机的明文 WS 地址填入工作台，页面和实际 Node CLI 均显示明文提示。执行页面生成的命令后，设备在线。本人在对话中主动选用 Ubuntu 环境，文件浏览器找到只在虚拟机中创建的合成文件，终端回传 Linux 系统类型、原执行账号的 UID 和文件正文。

从工作台撤销配对后，外接 Node 离线，内置助手仍在线。用原身份重取配对被拒绝。1/1 通过，用时 25.9 秒，零失败、取消和跳过。临时平台卷、Ubuntu 日志库和测试 Node 进程已清理。本次沿用正式安装用例，替换目标电脑的进程、目录和连接地址。[安装用例](../../../../../tests/community/personal-node-compose.test.mjs) · [跨机配对操作](../../../../../docs/deployment/pair-a-computer.md)

## 两种连接方向的 WSS 专项

同日，在 macOS `389f0979` 与独立 Ubuntu `687ae3df` 的冻结构建分别运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/working-file-tls.test.mjs`。每台机器在各自的回环接口上分别验证 Node 连接平台和平台连接 Node。两方向都使用临时受信证书，通过 WSS 交换控制与终端消息，通过 HTTPS 预览选定文件，并交付多分块对话输入及回复。终端输出按接收额度交付，恢复额度后可按原顺序读到剩余内容。两端各通过外层 1 项，内部两方向均通过，零跳过。macOS 用时 29.2 秒，Ubuntu 用时 24.5 秒。[WSS 与 HTTPS 用例](../../../../../tests/community/working-file-tls.test.mjs)

同一冻结构建增加不受信证书对照。主动连接的 Node 返回 `DEPTH_ZERO_SELF_SIGNED_CERT`，没有完成 WebSocket 升级。平台主动连接时，对端收到至少两次 TLS 拒绝，未收到明文 HTTP 请求，Node 始终离线。随后换成受信证书，两方向继续完成会话、文件和终端验证。macOS 29.8 秒、Ubuntu 26.2 秒，各通过外层 1 项、内部 2 项，零跳过。

## Ubuntu Node 主动连接 macOS 平台

独立 Ubuntu 虚拟机中的真实 Node CLI 使用一次性配对身份，经宿主网关连接 macOS 上同一套平台的 HTTPS 入口。Node 未加载临时 CA 时，以状态码 1 返回证书错误，平台未收到 WebSocket 升级。仅为该 Node 进程加载临时 CA 后，配对上线，经 HTTPS 返回虚拟机文件，经终端收到实际操作系统名称 `Linux` 和相同的合成文件正文。测试通过 1/1，用时 10.9 秒。SSH 负责测试进程和配对文件，控制及文件流量使用虚拟机网关。

冻结平台上复现了 `MaxListenersExceededWarning`，调用栈指向读取请求为同一控制连接重复注册的关闭监听。平台改为从既有断线和替换连接入口统一清理读取请求。同一跨主机用例以 `--trace-warnings` 复测通过 1/1，用时 9.2 秒，未出现该警告。更新后的 WSS 用例在 macOS 和 Ubuntu 各通过外层 1 项、内部 2 项，用时 23.1 秒和 21.7 秒。硬断开时，已经发出的目录读取返回 `503 node_offline`，原配对身份重连后读取同一目录成功。[平台连接清理](../../../../../packages/teloa/platform/src/domains/nodes/index.ts) · [断线读取回归](../../../../../tests/community/working-file-tls.test.mjs)

## Ubuntu 平台主动连接 macOS Node

双端使用签署候选 `1ee7ae1f` 的构建。Ubuntu 平台地址配置指向 macOS 回环端口，经虚拟机宿主网关直接访问。Mac 端先提供不受信证书，至少收到两次 TLS 错误，未收到 WebSocket 升级或明文请求，Ubuntu 工作台接口仍返回离线。保持原配对和目标端口，用受信证书启动真实的 macOS Node CLI。平台随后完成配对，拉取原文件，经终端收到 `Darwin` 和合成文件正文。撤销后该设备离线，原环境文件接口返回 404。两端各通过 1/1，外层用时 17.9 秒，Ubuntu 测试用时 16.8 秒，零跳过。SSH 只协调测试与交换一次性配对文件，控制、文件和终端流量直接经过虚拟机网络。

## cf92ae44 的本机 WSS 分阶段复验

此前 macOS 的文件联跑中，平台主动连接的子用例在交换多块提示和回复时触及 30 秒整项时限，当次尚未打开终端。单独复验通过。2026-12-01，从 `cf92ae44` 冻结源码的编译产物重跑，在临时测试副本只增加分阶段耗时，保留原时限、证书及协议断言。外层 1/1、内部两方向均通过，耗时 28.7 秒，零跳过。两方向的多块对话阶段分别用时约 2.1 和 1.8 秒，并继续通过终端输出和证书校验。该轮仍未复现原超时，原时限触发的原因仍待确认。运行期间同机另有整轮回归。本轮使用 macOS 回环，跨机结果见上面的独立记录。[原 WSS 测试](../../../../../tests/community/working-file-tls.test.mjs) · [同版冻结构建](community-suite-release-candidates.md#cf92ae44-的冻结构建与复验准备)

## a23fa69f 的独立 Ubuntu 文件和协议复验

2026-12-01，从 `a23fa69f` 冻结源码核对 701 个工作台构建文件后，在独立 Ubuntu 26.04.1 arm64 使用下列命令复验。11/11 通过，零失败、取消或跳过，用时 73.0 秒。通过实际 HTTP 核对部分上传后恢复、按序保存多字节对话、同一配对中的文件和事件回执。协议降级后的工具、资料版次和项目回执仍保留至原事件确认。

同机回环下，还用两种 WSS 连接方向验证证书检查、HTTPS 文件预览和多分块对话，以及终端在恢复接收额度后继续按序输出。未经信任的证书仍被拒绝。输出未出现 `MaxListenersExceededWarning`。跨主机链路的运行结果见上方各条。[实际 WSS 用例](../../../../../tests/community/working-file-tls.test.mjs) · [同版发行核验](release-a23fa69f.md)

```sh
node --trace-warnings --test --test-reporter=tap --test-concurrency=1 tests/community/{file-transfer,working-file-tls,node-protocol-versions}.test.mjs
```
