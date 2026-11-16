# A2 部署现状与设计依据

[A2 部署原则与拓扑](a2-deployment-topology.md)

本文件区分历史盘点、当前配置和已定目标。本轮只读复核，不执行安装、Docker 启动、网络访问或跨平台验收。

## 历史口径

原[实现快照](../baseline-snapshot.md)和 A2 草稿记录原生 CLI、Compose、源码开发三种运行方式，以及平台覆盖、维护辅助程序、登录与 HTTPS 等限制。这些是历史背景，不作为所有当前功能的验证结论。原稿中“执行器实际只在 Linux ARM64 验收”的说法也不能替代目标版本的跨平台测试。

此前 `e33f6c25` 的只读复核已记录 Compose 接线、端口绑定和 CLI 平台限制。本轮以 `0540ee69` 复核，相关配置与源码未变；采用 Compose 作为标准方向不代表原生 CLI 已移除或维护流程已修复。

## 当前静态证据

| 检查点       | 可确认的事实                                                                                      | 依据                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 默认组合     | 已有 app、db、executor 和一次性 init 服务；主应用不挂载 Docker socket，通过内部控制通道连接执行器 | [compose.yaml](../../../compose.yaml)                                                      |
| 网络入口     | app 的宿主端口绑定 `127.0.0.1`；这不能证明外网登录或 HTTPS 已可用                                 | [compose.yaml](../../../compose.yaml)                                                      |
| 可选记忆     | 通过叠加配置增加 memory 与独立 memory-db，具有各自数据卷和密钥配置                                | [compose.memory.yaml](../../../compose.memory.yaml)                                        |
| CLI 平台检查 | 环境检查只处理 Linux、Darwin 范围，对其他平台提示尚未验收；相关提示属于代码记录，不是本轮运行结果 | [environment.ts](../../../packages/cli/src/environment.ts)                                 |
| 维护辅助程序 | 构建脚本仅对 Darwin 25 arm64 标记支持；需按目标支持矩阵补齐或替换相关维护路径                     | [build-maintenance-helper.mjs](../../../packages/cli/scripts/build-maintenance-helper.mjs) |

## 上游公开依据

资料查阅日期：2026-11-16。以下说明用于判断方案可行性，不构成 Teloa 在相应平台已通过验收的证据。

- [Compose 单机生产部署](https://docs.docker.com/compose/how-tos/production/)说明可复用基础配置，并通过生产叠加配置调整环境差异。
- [Compose 安装方式](https://docs.docker.com/compose/install/)说明 Docker Desktop 提供 Engine、CLI 和 Compose，Linux 也可使用 Engine 与 Compose 插件。
- [Docker Desktop WSL2 后端](https://docs.docker.com/desktop/features/wsl/)提供 Windows 上的 Linux 容器路径；目标组合需核对实际后端、文件与 socket 行为，不能仅凭系统名称宣称兼容。

- [网页媒体采集的安全上下文要求](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#privacy_and_security)：普通远程 HTTP 页面不具备调用网页麦克风所需的安全上下文；`localhost` 等本机来源有例外，不能据此推导其他设备访问局域网地址也可用。A2 允许 HTTP 访问，受限能力应独立提示。

## 实施时补齐

按 A2 原则收敛安装、启动、诊断与维护入口；按系统、架构及组件组合核验完整使用链路，分别验证默认组合和增强组合。数据库、会话、文件和凭据的保存与备份范围由 A3 设计，登录与网络保护由 A4/A5 设计，升级和中断恢复由 A7/B3 设计。运行结果留在对应实施变更，不能复用本次文档校验代替。
