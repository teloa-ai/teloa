# A5 安全底座

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：A5-D01–D17 原则已定。各子项的开发触发条件见[架构实施条件](../implementation-conditions.md)。

前置议题：[A1](a1-execution-engine.md)、[A2](a2-deployment-topology.md)、[A3](a3-data-and-storage.md)、[A4](a4-identity-and-tenancy.md)。独立专题：[执行环境与设备接入](a5-execution-environments.md)、[远程设备调研](a5-remote-device-research.md)、[扩展隔离与热加载](a5-extension-isolation.md)、[密钥与凭据管理](a5-credentials-and-secrets.md)、[网络与外部内容](a5-network-and-external-content.md)、[网页防护](a5-web-security.md)、[安全记录与更新上报](a5-security-events-and-updates.md)、[实施顺序与代码归属](a5-security-delivery-plan.md)、[历史与现状依据](a5-security-baseline.md)。

## Teloa Node 已定补充

2026-11-17 确认 [NODE-D05–D07](a2-teloa-node/access-and-credentials.md)：节点配对与归属、平台和执行端共同校验；凭据默认平台托管，工具可明确选择环境自管；节点身份不授予平台管理权，同账号、目录或普通进程不证明互相隔离。运行改造未实施。容器节能和带前端扩展跨端接入按 [NODE-D10](a2-teloa-node/overview.md#已明确暂缓node-d10) 留到后续讨论，A5 原有低优先级限制继续有效。

## 沿用的边界

- 保留创造模式、自定义及带前端的兼容平台扩展，支持受控热加载；生成或安装成功不自动获得运行及员工工具授权（A1）。
- 本地与云端采用已定的 Compose 方向；跨设备 HTTP 可用、HTTPS 推荐。本地也统一登录（A2、A4）。
- 凭据与业务数据分离，业务数据保留引用，备份考虑主密钥恢复（A3）。
- 单用户、单工作空间仍有执行身份、团队及个人数据边界；服务端一致检查授权，具体审批规则由 B2 确定（A4）。
- 产品要求各用各的账号、秘密不进聊天或模型、默认能力从少开始。安全建议不能扩大既有授权。

## 已定：执行环境与设备接入

平台部署、执行目标和资源权限分别确定；终端、文件和 AI 工具绑定选定环境。默认受限执行，保留经明确授权接入真实本机与远端设备的能力；文件/命令和桌面分别授权，执行端复核，生产业务执行与平台管理边界分开。详见[执行环境专题](a5-execution-environments.md)和[确认记录](../../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录)。

该结论替代原先未确认的“社区版暂不开放全盘权限模式”建议，不等于批准全局取消隔离或审批。真实设备上的 Teloa Node 和 Computer Use 仍待实现；设备接入已确认参考 OpenClaw 的服务端与设备节点思路，保留 DSH（A5-D12）；[外部方案调研](a5-remote-device-research.md)不等于选定第三方组件。

## 已定：扩展隔离与受控热加载

Teloa 管理归属、授权和状态，在对应扩展环境内复用 DSH 安装与生命周期。安装状态与可写数据独立；平台内高信任代码和用户隔离扩展分开，安装构建同样受控；第三方页面隔离，菜单由平台接入；安装、启用与使用授权分开，热更新限于对应环境。六条原则和验证边界见[扩展专题](a5-extension-isolation.md)，确认与替代关系见[决策记录](../../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录)。

社区版只落实唯一用户和默认工作空间的路径；企业版细节和具体组件后选。兼容范围限定为符合约定的 DSH 扩展，依赖平台主进程的代码需适配或按高信任平台扩展管理。当前 HMR 仍关闭，不能把本次原则确认写成运行能力已交付。

## 已定：四项安全原则与实施顺序

| 决议   | 原则与正式专题                                                                                                                | 实施安排                                     |
| ------ | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| A5-D13 | [网络与外部内容](a5-network-and-external-content.md)：网络按范围授权，外部内容不能改变权限，约束在可信接口和执行端落实        | 低优先级，开发者明确指示后实施               |
| A5-D14 | [密钥与凭据](a5-credentials-and-secrets.md)：专门配置、独立加密保管、按需使用，可更换、撤销和恢复，外部托管可选               | 不在本次低优先级清单内，随相关获授权功能安排 |
| A5-D15 | [网页登录防护](a5-web-security.md)：成熟密码与会话保护、限速和跨站防护；HTTP 可用、HTTPS 推荐                                 | 专项建设低优先级，开发者明确指示后实施       |
| A5-D16 | [安全记录、更新与上报](a5-security-events-and-updates.md)：关键操作可追溯、日志脱敏、版本可追踪，遥测默认关闭且由用户主动选择 | 低优先级，开发者明确指示后实施               |

确认人：用户，2026-11-16。用户明确确认“A5 剩下这四项就按你的建议来”，并要求低优先级范围“如果开发者有明确指示才开发，预留好代码的位置就行”。完整原话、范围和替代关系见[决策记录](../../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录)。

**实施条件 A5-D17**：当前只预留职责和建议目录，见[实施顺序与代码归属](a5-security-delivery-plan.md)。本次不创建占位代码，不实现这些专项功能，不把原则定稿、普通重构或进入 A7 当作自动开发授权；也不移除现有防护。凭据机制本次同样只完成设计留档。

A5 原则层面已无阻塞待决项，下一项进入 [A7](a7-release-and-upgrades.md)。算法、组件、参数和交互随获授权功能补齐，重大新取舍仍按 OpenSpec 确认；企业版细节延后。

## 与后续议题的分工

A5 确定安全机制和不可越过的执行边界；[B2](../core/b2-authorization-and-approval.md)决定谁可授权、何时审批及撤权后的工作处理；[B7](../core/b7-observability-and-audit.md)设计完整记录体系；[C9](../modules/c9-applications-skills-and-extensions.md)细化应用、技能与扩展生命周期；[D1](../entrypoints/d1-web-workbench.md)承接界面，[D4](../entrypoints/d4-employee-environments.md)承接员工电脑。备份恢复与更新分别衔接 A3、A7。

旧稿中“社区版仅允许官方扩展”的建议与 A1 已定能力不一致，不再作为本轮方案；是否支持社区扩展和是否允许 HTTP 均不重新提请决定。容器复用方式、主密钥具体来源、密码算法、响应头参数与供应链产物清单留在相关功能设计，不先锁定实现。

与原产品和地基的对照见[节点对齐审查](a2-teloa-node/alignment-review.md)：NODE-D11 允许同团队共用环境并明确员工隔离例外；NODE-D12 将 Shell 作为普通工具授权，不分析其内部命令、脚本或在此层做网络访问控制。平台管理边界与其他用户隔离继续保留，不自动下发平台托管业务凭据给 Shell。
