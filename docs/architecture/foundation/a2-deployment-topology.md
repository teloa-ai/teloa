# A2 部署形态和运行拓扑

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：部署与执行环境已定。2026-11-20 补充本机 pnpm 与 Compose 两种平台启动方式（A2-D08）。运行组合待分别验收。

前置议题：[A0](a0-principles-and-quality.md)、[A1](a1-execution-engine.md)。历史与当前代码证据见[部署现状专题](a2-deployment-baseline.md)。产品依据为[产品概念与边界](../../product-concepts-and-boundaries.md)的 1.5、6.2 和 7.6 第 10 条。

## 已定原则

1. **标准部署（A2-D01，经 D08 扩展）**。社区版采用单机部署。Compose 标准组合适用于本地和云端，本机也支持用 pnpm 直接启动平台。两者共用平台代码、网页与 Node 协议，团队工作容器继续使用 Docker。
2. **进程分工（NODE-D01，替代 A2-D02）**：平台服务与 Teloa Node 分开，Node 经 `harness-dsh` 运行 DSH；数据库与业务执行环境保留独立边界。平台管业务、权限与任务协调，Node 管执行接入和运行事件；具体职责见 [Teloa Node 总览](a2-teloa-node/overview.md)。
3. **平台目标（A2-D03）**：优先 Linux AMD64/ARM64、Apple Silicon Mac；Windows 先通过 Docker Desktop 的 WSL2 后端运行 Linux 容器。具体平台与组件组合经实际验收后再承诺支持，原生 Windows 与 Intel Mac 未列为首批承诺。
4. **网络访问（A2-D04）**：本地默认只允许本机访问；用户可开启跨设备访问，允许 HTTP，仍需登录；HTTPS 为推荐配置，不作为访问前提。云端同样提供登录保护；一个部署仍只给一个人使用，多设备访问不等于多人或多部署互通。
5. **可选增强（A2-D05）**：Hindsight、本地模型、浏览器和员工电脑等按需添加，独立管理资源和生命周期。沿用 A0 的能力差异、故障和退出要求；必要隔离不因某项增强未启用而取消。
6. **企业互通预留（A2-D06）。** 社区版各部署保持独立。架构仅预留部署标识、数据归属和通信边界。具体互通方式、标识格式和同步协议等企业版有明确需求时再讨论。[D6 本地和云端互通](../entrypoints/d6-deployment-interoperability.md)

确认人：用户。来源：2026-11-16，用户明确回复“可以接受本地部署也依赖 Docker，A2 就按你的建议来”，对应上一轮六项建议；随后补充“跨设备访问可以用http”，替代 A2-D04 原先强制 HTTPS 的部分，其余原则沿用。选项、理由、确认范围和替代关系见[决策记录](../../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录)。

## 执行环境补充（A2-D07）

平台部署位置与业务执行位置分别确定。默认 Compose 给助手一个私有工作容器，每个业务团队另有自己的工作容器。同团队员工可共用，终端、文件浏览与 Agent 工具跟随实际绑定的环境。已配对的个人电脑或远端目标也须满足归属和隔离要求。[默认环境分配（NODE-D14）](a2-teloa-node/default-environments.md)

原生 Node 使用本机操作系统账号。2026-11-20 的 A2-D08 扩展了此前仅说明节点原生执行的范围。两种启动方式的节点链路都独立认证，默认 WSS，也可显式配置明文 WS。[节点协议](a2-teloa-node/node-protocol.md)

确认人：用户；2026-11-16，明确“执行环境这部分就按你的建议来……同步调整 A2 和 A5”。详见[执行环境专题](a5-execution-environments.md)及[补充决策](../../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录)。云工作电脑和企业版细节延后。

## 两种平台启动方式（A2-D08）

| 平台如何启动                      | 助手的默认环境                                                                              | 业务团队                     |
| --------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------- |
| 本机 pnpm，宿主机直接运行平台进程 | 同一条启动命令可启动独立的本机 Teloa Node。助手默认在这台电脑上用该 Node 管理的 DSH 工作。  | 每个团队使用独立的工作容器。 |
| 本机 Docker Compose               | 助手私有工作容器。需要操作真实宿主机时，在宿主系统配对原生 Node，再在助手对话选择这台电脑。 | 每个团队使用独立的工作容器。 |
| 服务器 Docker Compose             | 服务器上的助手私有工作容器。笔记本也可配对为助手的执行环境，用户之后可从任一浏览器选择它。  | 每个团队使用独立的工作容器。 |

本机 pnpm 是平台启动入口，PostgreSQL、Temporal 仍可由 Compose 提供。原生 Node 和容器 Node 都经 `harness-dsh` 管理经验证的 DSH 版本，平台独立使用上游 Cordis。用户自行安装或升级的全局 `dsh` 不决定助手版本。具体命令名、适用系统和升级组合随实现验收。[引擎升级边界](a1-platform-host.md#如何验收一次-dsh-升级) · [确认记录](../../../openspec/changes/archive/2026-11-20-define-workbench-environments-and-side-chats/design.md#决策记录)

## Teloa Node 补充与替代关系

2026-11-17 用户确认 [NODE-D01–D10](../../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录)，用平台服务与 Teloa Node 的分离方案替代 A2-D02 原有同进程要求。A2-D01 的默认单机 Compose、D03–D07 的平台目标、网页访问及执行目标边界继续有效；允许接入远端工作节点不等于新增多用户或平台集群。

独立专题分为[架构总览](a2-teloa-node/overview.md)、[执行与数据](a2-teloa-node/execution-and-data.md)、[接入与凭据](a2-teloa-node/access-and-credentials.md)。本轮仅完成设计留档，运行改造待实施；容器节能休眠与自动拉起、带前端扩展跨平台/Node 接入明确留到后续讨论。

## Temporal 编排补充

2026-11-18 [B3-D01](../core/b3-execution/temporal-orchestration.md) 已确认采用 Temporal：服务与 Teloa 编排 Worker 职责纳入默认目标组合，Worker 位于平台可信侧，经既定 Node 接入层派发工作。Node 仍负责实际执行，不要求每个工作环境部署 Temporal，也不直接交给 Node 平台控制端凭据。具体实现和运行验证留后续。

## 目标运行拓扑

本机 pnpm 组合中，助手在宿主系统上工作。下图以本机 Compose 提供 PostgreSQL 和 Temporal 为例。

```mermaid
flowchart TB
    accTitle: 本机 pnpm 启动平台和助手 Node
    accDescr: 平台直接在宿主系统运行。助手 Node 使用本机账号，团队 Node 和基础服务分别在容器中运行。
    Browser["网页工作台"] <--> P["宿主系统<br/>Teloa 平台与编排 Worker"]
    P <-->|"Teloa 协议"| A["本机助手 Node 与 DSH<br/>本机账号、所选项目目录"]
    P <-->|"Teloa 协议"| T["每个团队一个工作容器<br/>本团队 Node、DSH 和目录"]
    P <--> Infra["基础服务容器<br/>PostgreSQL 和 Temporal"]
```

下面是本机或服务器的完整 Compose 组合。

```mermaid
flowchart TB
    accTitle: 单机 Compose 中的平台、助手私有环境和各团队环境
    accDescr: 平台可信侧通过 Node 通道连接助手私有工作容器和各团队独立工作容器。助手、团队甲和团队乙各自持有原生会话和工作数据，其他目标按归属配对。
    Browser["浏览器中的工作台"] <-->|"HTTP / SSE"| Platform
    subgraph Default["默认同机 Compose"]
        Platform["平台业务服务与 Node 接入"]
        Platform <--> Worker["编排 Worker"]
        Worker <--> Temporal["Temporal 服务"]
        Platform -->|"业务库"| DB[("PostgreSQL 实例")]
        Temporal -->|"持久化库、可见性库"| DB
        Platform --> Files["平台内容文件"]
        Platform <-->|"按归属派发"| Work
        subgraph Work["工作容器 · 各自运行 Teloa Node 和 DSH"]
            direction LR
            Personal["助手私有环境<br/>私有会话与工作卷"]
            TeamA["团队甲环境<br/>甲的会话与工作卷"]
            TeamB["团队乙环境<br/>乙的会话与工作卷"]
        end
    end
    Platform <-->|"按需配对"| Remote["已配对的其他 Node<br/>个人电脑、云虚拟机或沙箱"]
```

图以两个就绪团队为例，助手、团队甲、团队乙的三个框各代表一个工作容器。每个容器的 Teloa Node 经 `harness-dsh` 运行 DSH。平台通过独立 Node 通道派发到相应归属的环境，默认使用 WSS + JSON，可显式选 WS。节点文件经按执行授权的 HTTP 通道进入平台内容存储。工作环境的数量随团队变化。平台可信侧还直接调用模型处理限定的辅助文本任务，详见[整体架构图](../diagrams/index.md#整体架构)。节点通信见[配对与重连时序](../diagrams/node-recovery.md)及[文件交付时序](../diagrams/node-file-transfer.md)。社区版业务库与 Temporal 库默认共享一个 PostgreSQL 实例，分库、分账号并独立迁移。

## 实施与验收约束

- 支持验收覆盖目标平台必要的安装、启动、停止、维护与恢复链路；不能仅凭镜像可构建或网页可打开宣称完整支持。现有单平台维护辅助程序的整改属于实现工作，见现状专题。
- 跨设备 HTTP/HTTPS 下的登录与普通交互分别验收。网页麦克风等依赖安全上下文的能力按浏览器实际支持情况提示限制，不因缺少 HTTPS 阻断整站访问；依据见[现状专题](a2-deployment-baseline.md)。
- 执行入口验证目标与工作目录一致；设备连接按所选传输模式验证身份、授权、撤权和离线行为，不从网页可访问推导设备可控制。
- 默认组合与增强组合分别按 A0 的资源假设验收，不将 4 GB 等探索目标写成最低配置保证。
- 单机服务、Docker 或主机停止后不保证任务仍在运行；如何恢复、重试或转人工按 A0、A7、B3 确定，不由服务自动重启推导业务任务可自动续跑。

## 后续分工

| 议题                                                                                | 承接内容                                               |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [A3 数据与存储](a3-data-and-storage.md)                                             | 数据位置、持久化目录或卷、配置、备份与恢复范围         |
| [A4 身份](a4-identity-and-tenancy.md)、[A5 安全](a5-security-foundation.md)         | HTTP/HTTPS 登录会话、网络保护、证书与隔离方案          |
| [A7 升级](a7-release-and-upgrades.md)、[B3 运行时](../core/b3-execution-runtime.md) | 升级流程、异常退出、在途任务与恢复语义                 |
| [A8 版本边界](a8-edition-boundaries.md)                                             | 代码与发行边界已定，企业版有明确需求时再议互通         |
| 对应功能变更                                                                        | 镜像和依赖版本、端口、启动命令、检查方式及平台验收记录 |

A2 的当前节点边界已确认；B2 五项原则及 B3 的 Temporal 与六项运行原则均已定稿，具体接入与运行验证后续再做。容器节能与前端扩展跨端接入仍为后续讨论。具体实现按已定边界安排；出现改变产品、权限、数据归属或重要架构的新取舍时，再按 OpenSpec 确认。
