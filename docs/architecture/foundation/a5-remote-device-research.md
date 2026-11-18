# A5 服务器调用个人电脑的方案调研

[执行环境原则](a5-execution-environments.md) · [A5 安全底座](a5-security-foundation.md)

查阅日期：2026-11-16。状态：**设备接入参考方向已确认（A5-D12），组件选型未决定**。官方资料静态调研已完成；未安装或实测这些项目，不承诺其与 Teloa 的兼容性；云工作电脑和企业版细节不在范围内。

## 结论

已有“服务器负责 Agent 编排，个人电脑提供执行能力”的方案。个人电脑需要运行受信任的本机组件并授权；平台装在服务器上不妨碍这一模式。打开网页本身不能赋予服务器任意文件、Shell 或桌面权限。

以下事实依据官方文档与公开源码；对 Teloa 的复用判断是本次分析，不能视为已批准的第三方依赖。

## 已有方案对照

| 方案                           | 已核实的能力与执行位置                                                                                                | 对 Teloa 的参考价值及限制                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| OpenClaw Gateway + 设备节点    | Gateway 接收消息、运行模型调用与路由，另一台电脑上的 node host 执行命令，审批在节点落实；支持配对电脑的截图与桌面操作 | 最接近目标结构；参考环境选择、节点能力和执行端校验。它是另一套 Agent 平台，不因调研替换 DSH                |
| MeshCentral Server + MeshAgent | 可自托管服务器，个人设备安装 agent；提供网页远程桌面、终端和文件管理。MeshCtrl 有远程命令、Shell、上传与下载入口      | 可评估复用设备连接和远程管理能力；接入 AI 的工具契约、业务授权和桌面动作仍需适配，完整运维平台的成本需衡量 |
| MCP + 本机工具服务 + 设备通道  | MCP 提供工具调用的传输约定；工具可以由本机进程执行，但网络可达、设备配对和桌面驱动需另外提供                          | 适合作为连接器内部的工具接口候选；单独安装 MCP Server 不等于服务器已能穿透网络调用用户电脑                 |

OpenClaw 依据：[Node host](https://docs.openclaw.ai/nodes/node-host)、[Computer Use](https://docs.openclaw.ai/nodes/computer-use)。MeshCentral 依据：[项目说明](https://github.com/Ylianst/MeshCentral/blob/master/readme.md)、[MeshCtrl 源码](https://github.com/Ylianst/MeshCentral/blob/master/meshctrl.js)。MCP 依据：[传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)。

## 能力不能混为一谈

- **文件和命令。** OpenClaw 的 `system.run` 在选定节点上执行，可通过命令处理该机文件；这不证明其所有文件工具都会自动改到同一节点。Teloa 的文件浏览和终端仍需共同绑定目标。MeshCentral 则明确提供文件管理及上传下载入口。[Node host](https://docs.openclaw.ai/nodes/node-host)、[MeshCtrl](https://github.com/Ylianst/MeshCentral/blob/master/meshctrl.js)
- **桌面控制。** OpenClaw 的 `computer` 工具可对已配对节点截图并输入，要求相应节点能力、策略与操作系统权限；macOS 需要屏幕录制、辅助功能等授权，Windows/Linux 的相关路径当前标为实验性。MeshCentral 的远程桌面提供人机控制通道，不能据此认定其已有符合 Teloa 的 AI 截图、动作、目标定位工具。[Computer Use](https://docs.openclaw.ai/nodes/computer-use)、[MeshCentral](https://github.com/Ylianst/MeshCentral/blob/master/readme.md)
- **连接和权限。** OpenClaw 节点连接 Gateway，Mac 还支持直接连接或经 SSH 隧道接入；节点接入和命令执行分别有授权机制。应借鉴边界，不直接复制其默认授权配置。[Node host](https://docs.openclaw.ai/nodes/node-host)、[Mac 远程连接](https://docs.openclaw.ai/platforms/mac/remote)
- **MCP 的位置。** `stdio` 对接由客户端启动的进程；服务器上启动的工具进程不会因此跑到用户电脑。Streamable HTTP 提供远程调用承载方式，本机工具仍需经受认证的可达通道接入。设备注册、撤权和操作系统隔离不是仅靠选择传输协议就得到的能力。[MCP 传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)

## Claude Remote Control 是相关参考，执行位置不同

Claude Remote Control 把网页或手机连接到本机正在运行的 Claude Code 会话，代码与文件操作留在该机；它不等于“自托管的 Teloa 服务器直接调用一套通用个人设备接口”。其远程会话体验可以参考，不能作为可直接嵌入的设备 SDK 结论。[官方说明](https://code.claude.com/docs/en/remote-control)

## 已确认的参考方向与后续评估

下图保留 2026-11-16 调研时的设备主动连接示例。后续确认的部署与通信以 [Teloa Node 架构](a2-teloa-node/overview.md)与[节点协议](a2-teloa-node/node-protocol.md)为准。

```mermaid
flowchart LR
    Platform["服务器：Teloa + DSH"] --> Access["统一执行接入与授权"]
    Device["个人电脑连接器"] -->|"主动建立受认证的加密连接"| Access
    Access -. "通过已建连接下发获准请求" .-> Device
    Device --> Files["获准文件与命令"]
    Device --> Desktop["另行授权的桌面能力"]
```

1. 已确认参考 OpenClaw 的服务端与设备节点分工，在 Teloa 的执行边界内提供轻量连接器；DSH 继续承担 Agent 执行引擎职责。用户原话：“设备接入就参考 OpenClaw 的思路，保留 DSH，具体组件后续再选。”确认范围见 [A5-D12](../../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录)。以下分阶段交付和组件比较是后续评估建议，不因参考方向确认而成为依赖选型。
2. 个人电脑可主动连接服务端以免对外开放端口。NODE-D13 也支持平台主动连接可达的 Node。默认 WSS，也可显式采用 WS，双方均校验配对身份与执行授权。
3. 文件/命令和 Computer Use 分阶段交付；后者另选桌面驱动，处理交互会话、操作系统授权、用户停止和共享输入协调。
4. MeshCentral 适合作为需要完整设备管理时的复用候选；MCP 可作为工具协议候选。是否引入取决于兼容、维护和权限验证，本轮不新增必装组件。

个人电脑关机、休眠或离线时，该设备上的能力不可用；服务器仍在线不能解决这一点。文件留在电脑也不等于内容永不离开：文件读取结果、命令输出和截图可能传回平台及所用模型，需沿用目标与数据授权边界，不能作“全部数据不出机”的承诺。

后续接入验证重点是：目标绑定、配对与撤权、执行端拒绝、离线行为、传输的数据范围，以及所选系统上的桌面能力；不由本次资料调研替代运行验收。
