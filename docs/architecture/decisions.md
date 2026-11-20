# 架构决议索引

[架构总览](../architecture-design.md) · [实施条件与术语](implementation-conditions.md)

按确认日期索引，每项链接到决定来源。后续替代范围见本页末尾。

## 2026-11-15

- [讨论方式](../architecture-design.md) 先定地基，再讨论影响产品的技术取舍。
- [A6 开发流程](../development-workflow.md#本次接入的确认记录) 采用 OpenSpec 留存设计、确认和验证记录。
- [架构讨论依据](../development-workflow.md#本次接入的确认记录) 现行文档保留产品、架构和开发流程。
- [A6 工程组织方向（A6-D01）](../../openspec/changes/define-project-structure/design.md#决策记录) 按职责分包，包内按领域组织。
- [A1 升级目标（A1-D01）](../../openspec/changes/define-project-structure/design.md#决策记录) 固定已验证的 DSH 版本，由适配层承接差异。
- [A6 适配职责（A6-D02）](foundation/a6-project-structure-and-ai-development.md) 原前端封装 DSH 的职责由平台工作台契约替代。
- [A6 讨论文档组织（A6-D03）](foundation/a6-project-structure-and-ai-development.md) 每项讨论独立成文并分类归档。

## 2026-11-16

- [A6 六项工程规范与设计粒度（A6-D04）](../../openspec/changes/define-project-structure/design.md#决策记录) 工程规范约束职责与验证，内部细节按需决定。
- [A6 编码质量工具（A6-D05）](../../openspec/changes/archive/2026-11-16-adopt-prettier-eslint/design.md#决策记录) 采用 Prettier、ESLint 及现有类型与测试工具。
- [A0 质量与技术方向（A0-D01）](../../openspec/changes/archive/2026-11-16-finalize-a0-architecture-principles/design.md#决策记录) 安全与数据正确优先，未知操作先核对。
- [A0 容量假设（A0-D02）](../../openspec/changes/archive/2026-11-16-finalize-a0-architecture-principles/design.md#决策记录) 4 GB、首屏时间与并发量按约定负载实测。
- [A0 组件策略（A0-D03）](../../openspec/changes/archive/2026-11-16-finalize-a0-architecture-principles/design.md#决策记录) 核心组件统一选型，可选组件明确数据和退出边界。
- [A0 资源边界与验收（A0-D04）](../../openspec/changes/archive/2026-11-16-finalize-a0-architecture-principles/design.md#决策记录) 资源不足时有界排队，默认与增强组合分别验证。
- [A1 创造模式与扩展兼容（A1-D02）](../../openspec/changes/define-project-structure/design.md#决策记录) 保留创造模式、自定义扩展及受控热加载。
- [A1 主引擎支持（A1-D03）](../../openspec/changes/define-project-structure/design.md#决策记录) 当前主引擎为 DSH。
- [A1 版本渠道（A1-D04）](../../openspec/changes/define-project-structure/design.md#决策记录) 随产品发布经验证的精确引擎版本。
- [A1 分叉策略（A1-D05）](../../openspec/changes/define-project-structure/design.md#决策记录) 优先公开接口，必要补丁可追踪、可移除。
- [A1 业务与执行权责（A1-D06）](../../openspec/changes/define-project-structure/design.md#决策记录) 平台负责业务与验收，DSH 负责引擎执行。
- [A2 标准部署（A2-D01）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) 本地和云端默认使用单机 Docker Compose。
- [A2 原进程分工（A2-D02，已替代）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) 原同进程方案由 NODE-D01 替代。
- [A2 平台目标（A2-D03）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) Linux、Apple Silicon 与 Windows 各组合按实测承诺。
- [A2 网络访问（A2-D04）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) 默认本机监听，跨设备可用 HTTP，推荐 HTTPS。
- [A2 可选增强（A2-D05）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) 按需添加增强组件，必要隔离随能力提供。
- [A2 企业互通预留（A2-D06）](../../openspec/changes/archive/2026-11-16-finalize-a2-deployment-topology/design.md#决策记录) 社区版独立部署，企业互通另议。
- [A3 业务主库（A3-D01）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) PostgreSQL 保存有明确归属的业务主数据。
- [A3 文件存储（A3-D02）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) 文件独立持久化，数据库记录归属、版本与位置。
- [A3 DSH 数据（A3-D03）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) DSH 保存原生记录，平台可见历史见后续对齐。
- [A3 版本与迁移（A3-D04）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) 数据迁移有编号，配置回退保留业务记录。
- [A3 配置与凭据（A3-D05）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) 部署配置、业务设置和加密凭据分别管理。
- [A3 检索与记忆（A3-D06）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) 检索优先复用 PostgreSQL，外部记忆可选。
- [A3 备份导出清除（A3-D07）](../../openspec/changes/archive/2026-11-16-finalize-a3-data-storage/design.md#决策记录) 一致备份与恢复、团队导出、永久清除分别处理。
- [A4 社区版范围（A4-D01）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 社区版一部署、一用户、一工作空间。
- [A4 统一登录（A4-D02）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 本地与云端统一登录，支持多设备会话与撤销。
- [A4 执行身份（A4-D03）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 区分登录用户、代表身份及各类执行主体。
- [A4 数据访问（A4-D04）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 按个人与团队归属检查数据访问。
- [A4 服务端核验（A4-D05）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 平台基于可信身份统一核验动作与目标。
- [A4 操作追溯（A4-D06）](../../openspec/changes/archive/2026-11-16-finalize-a4-community-identity/design.md#决策记录) 有后果的动作关联执行者、代表对象与批准依据。
- [A2 部署与执行解耦（A2-D07）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) 平台部署位置与执行目标独立选择。
- [A5 统一执行目标（A5-D01）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) 终端、文件和工具跟随授权目标，离线不静默切换。
- [A5 真实设备接入（A5-D02）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) Teloa Node 经所有者配对并独立认证，原统一加密要求由 [NODE-D13](foundation/a2-teloa-node/node-protocol.md#websocket-传输node-d13) 调整。
- [A5 本机与桌面能力（A5-D03）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) 文件、命令与桌面分别授权。
- [A5 环境归属与生产隔离（A5-D04）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) 工作环境与平台管理资源隔离。
- [A5 统一接入与后续扩展（A5-D05）](../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录) 统一节点接入，云工作电脑另议。
- [A5 扩展职责（A5-D06）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 平台管扩展治理，DSH 管安装与生命周期。
- [A5 安装归属（A5-D07）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 扩展安装按归属管理，只读包可复用。
- [A5 扩展运行隔离（A5-D08）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 不可信扩展从安装、构建到运行均受限。
- [A5 前端扩展隔离（A5-D09）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 第三方前端使用独立页面沙箱及受控入口。
- [A5 扩展使用授权（A5-D10）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 安装、启用、运行与员工授权分别检查。
- [A5 扩展热更新（A5-D11）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 能安全热更新时即时生效，其余提示重启。
- [A5 设备接入参考（A5-D12）](../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录) 设备接入参考 OpenClaw 分工，保留 DSH。
- [A5 网络与外部内容（A5-D13）](../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录) 网络策略与外部内容处理按明确任务实施。
- [A5 密钥与凭据（A5-D14）](../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录) 凭据专门录入、加密保管、按需使用和撤销。
- [A5 网页登录防护（A5-D15）](../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录) 跨设备可用 HTTP，登录专项待明确实施。
- [A5 安全记录与更新上报（A5-D16）](../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录) 保留必要安全记录，更新与上报由用户控制。
- [A5 实施顺序与预留（A5-D17）](../../openspec/changes/archive/2026-11-16-finalize-a5-security-principles/design.md#决策记录) 低优先级子项须有明确实施指令。

## 2026-11-17

- [A7 新设计重构（A7-D01）](../../openspec/changes/archive/2026-11-17-define-a7-reconstruction-boundary/design.md#决策记录) 按新产品与架构重构，旧逻辑不构成兼容约束。
- [A7 不承接旧系统（A7-D02）](../../openspec/changes/archive/2026-11-17-define-a7-reconstruction-boundary/design.md#决策记录) 不迁旧数据，不接续旧任务或服务。
- [A7 旧代码完全清理（A7-D03）](../../openspec/changes/archive/2026-11-17-define-a7-reconstruction-boundary/design.md#决策记录) 删除被替代的实现及接线，合格部件按新规则复用。
- [A7 首次交付（A7-D04）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 正式交付按约定范围从干净安装验收。
- [A7 版本组合（A7-D05）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 记录并发布已验证的核心组件组合。
- [A7 扩展兼容（A7-D06）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 扩展可独立更新，冲突须明确处理。
- [A7 升级路径（A7-D07）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 从新架构首个正式版起维护经验证的升级路径。
- [A7 主动升级（A7-D08）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 用户主动升级，允许短暂维护。
- [A7 失败恢复（A7-D09）](../../openspec/changes/archive/2026-11-17-finalize-a7-release-principles/design.md#决策记录) 程序回退与数据恢复分别决定、分别验证。
- [A8 仓库与依赖（A8-D01）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 社区核心独立可用，企业增量单向依赖。
- [A8 模块装配（A8-D02）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 通过公开边界集中装配服务组合。
- [A8 按需扩展（A8-D03）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 社区版按真实需求增加扩展点。
- [A8 版本与能力（A8-D04）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 版本、能力和主体授权分别判断。
- [A8 模块信任（A8-D05）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 高信任核心与用户扩展分开装配与验证。
- [A8 组合与数据职责（A8-D06）](../../openspec/changes/archive/2026-11-17-finalize-a8-edition-boundaries/design.md#决策记录) 社区与企业组合分别核验兼容性。
- [B0 原则收口](../../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录) 沿用产品领域规则，领域契约见后续对齐。
- [B1 并发编辑（B1-D01）](../../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录) 编辑冲突保留修改并由用户选择。
- [B1 关联修改（B1-D02）](../../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录) 关联资源成组生效的治理等待明确需求。
- [B1 更新回退兼容（B1-D03）](../../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录) 更新与回退的兼容治理等待明确需求。
- [B1 导入导出（B1-D04）](../../openspec/changes/archive/2026-11-17-finalize-b0-b1-principles/design.md#决策记录) 导入导出记录格式版本、资源来源和依赖。
- [平台与 Teloa Node 分离（NODE-D01）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 平台负责业务与权限，Node 经适配层运行 DSH。
- [引擎与外部能力（NODE-D02）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 只支持 DSH，多引擎模型路由延后。
- [执行环境（NODE-D03）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 电脑、虚拟机或沙箱均作为明确的执行目标。
- [团队任务与协作（NODE-D04）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 任务绑定实际节点，员工协作由平台组织。
- [节点接入与授权（NODE-D05）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) Node 与平台配对，双方复核归属与授权。
- [凭据来源与使用（NODE-D06）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 凭据默认平台托管，工具可明确选择环境自管。
- [节点可信边界（NODE-D07）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 节点身份仅用于获准工作，隔离取决于实际系统权限。
- [执行状态与数据（NODE-D08）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 业务与引擎记录分开，重连续查原执行。
- [版本兼容（NODE-D09）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 协议或能力不兼容时拒绝相应执行。
- [后续讨论范围（NODE-D10）](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#决策记录) 容器节能与第三方前端通用跨端桥接留待后续。
- [NODE-D11：同团队共享环境](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#确认来源) 同团队可共享工作环境，平台授权仍按主体核验。
- [NODE-D12：Shell 工具授权](../../openspec/changes/archive/2026-11-17-define-teloa-node-architecture/design.md#确认来源) Shell 按普通工具授权，命令内部不逐项检查。
- [B2 资源修改授权（B2-D01）](../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录) 工具使用与目标资源修改均需授权。
- [B2 工具执行与审批（B2-D02）](../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录) 工具可直接执行或每次确认。
- [B2 助手代批（B2-D03）](../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录) 助手代批受委托范围约束，指定高风险动作须用户亲批。
- [B2 批准有效性（B2-D04）](../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录) 批准绑定具体动作、范围和时效。
- [B2 必要审批记录（B2-D05）](../../openspec/changes/archive/2026-11-17-finalize-b2-authorization-approval/design.md#决策记录) 必要审批记录保留申请、决定、依据与结果。

## 2026-11-18

- [D2-D01 IM 对接的启动条件](entrypoints/d2-im-channels.md) 用户明确提出需要时才展开设计并安排开发，取代原先按社区版开箱清单安排对接的时点。
- [Temporal 编排（B3-D01）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 可信 Worker 通过 Temporal 推进后台工作。
- [任务与执行（B3-D02）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 区分任务、实际执行与原生会话。
- [任务业务状态（B3-D03）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 平台按执行事实、用户操作和验收解释任务状态。
- [并发与排队（B3-D04）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 统一限制并发，同一原生会话有序执行。
- [额度与限制（B3-D05）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 平台统一核算可测额度，工作有重试和时长边界。
- [暂停与恢复（B3-D06）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 后台暂停保留真实在途状态，恢复由用户发起。
- [故障恢复与重试（B3-D07）](../../openspec/changes/archive/2026-11-18-finalize-b3-temporal-runtime/design.md#决策记录) 先核对外部结果，仅重试确定安全的步骤。

## 九项审阅的对齐

2026-11-18 用户确认的原话与替代关系见[决策记录](../../openspec/changes/archive/2026-11-18-align-preimplementation-architecture/design.md#决策记录)。

- 1、8．平台托管工作台、保存可见对话，DSH 原生会话留在 Node。[工作台](entrypoints/d1-workbench-architecture.md)
- 2．领域、执行、协议与工作台的共同语义在开工前确定。[四份设计](../architecture-design.md#开工前的四份设计)
- 3、4．容器身份与出网加固、网页登录专项按用户明确要求实施。[实施条件](implementation-conditions.md)
- 5．受信工具跟随指定环境，不可信工具按授权和生命周期隔离。[工具运行位置](foundation/a5-execution-environments.md#工具在哪里运行)
- 6．后台执行默认关联一个逻辑流程，首批实现验证资源和历史重放。[B3 编排](core/b3-execution/temporal-orchestration.md)
- 7．安全运营闭环为首个可用里程碑，符合新设计且经审查测试的部件可以复用。[里程碑](foundation/a7-first-delivery.md) · [复用规则](foundation/a7-reconstruction-boundary.md)
- 9．统一 Teloa Node 名称及实施条件，决议保留原始确认来源。[术语](implementation-conditions.md#架构用词)

## Node 传输与 B4 定稿

2026-11-18 用户确认传输选型和 B4 四项方向。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-b4-and-node-transport/design.md#决策记录)

- [NODE-D13 节点传输](foundation/a2-teloa-node/node-protocol.md#websocket-传输node-d13) 默认 WSS + JSON，可显式使用明文 WS，优先复用 `ws`，发起方取决于部署可达性。
- [B4-D01 任务上下文](core/b4-context/task-context.md) 随任务提供职责、约束和明确引用，其他获准内容按需加载。
- [B4-D02 资料检索](core/b4-context/knowledge-retrieval.md) 首期按授权范围使用关键词检索，返回来源和版本。
- [B4-D03 记忆归属与来源](core/b4-context/memory-sources.md) 三种记忆按归属使用，撤回或来源失效后停止使用相应片段。
- [B4-D04 可选 Hindsight](core/b4-context/optional-hindsight.md) 用户选定同步范围，平台基础能力可独立运行。

## B5 定稿与首个告警源

2026-11-18 用户确认以下五项和首发来源范围。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-b5-events-and-scheduling/design.md#决策记录)

- [B5-D01 业务事件与触发](core/b5-events/event-delivery.md) 业务变化与待发事件一并保存，同一触发只开一次工作。
- [B5-D02 调度与恢复](core/b5-events/schedule-recovery.md) 同一持续计划默认不重叠，合并错过的简报并记录过期动作。
- [B5-D03「需要你」](core/b5-events/attention-items.md) 平台按授权统一汇总，原处处理后各端更新。
- [B5-D04 通知与简报](core/b5-events/notifications-and-briefings.md) 投递前复核待办，按用户设置去重、合并并定时汇总。
- [B5-D05 补数据与补动作](core/b5-events/data-backfill.md) 首个安全运营团队从可回查的来源补数，再按当前条件判断动作。

## C5 任务、验收和交接

2026-11-18 用户确认交接、补证、回流三项决定，并明确允许团队配置承办员工自验。[C5 专题](modules/c5-tasks-and-handoffs.md) · [确认记录](../../openspec/changes/archive/2026-11-18-finalize-c5-task-handoffs/design.md#决策记录)

- **C5-D01** 业务团队配置交接时可共享的原记录字段和证据。
- **C5-D02** 在同一项子任务上补证，保留历次记录和证据版本。
- **C5-D03** 成果回到原记录后先标待验收，通过的版本才定稿。
- **C5-D04** 默认由派活方验收。担任验收人的 Agent 可直接更新验收状态，团队明确配置后承办员工也可自验。

## C8 业务数据

2026-11-18 用户确认平台与团队的分工、存储方案及来源撤回后的处理。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-c8-business-data/design.md#决策记录)

- [C8-D01 平台与业务团队](modules/c8-business-data.md#平台和团队的职责c8-d01) 平台提供通用能力，业务规则和看板由团队定义。
- [C8-D02 数据源与同步](modules/c8-business-data/sources-and-sync.md#零个或多个外部数据源c8-d02) 每个团队可接零个或多个来源，每条规则独立保存进度。
- [C8-D03 记录与证据](modules/c8-business-data/record-storage.md) 团队共用记录表，研判和证据关联到当时的记录版本。
- [C8-D04 看板与动作](modules/c8-business-data/views-and-actions.md) 指标按可读记录计算，动作执行时复核授权与审批。
- [C8-D05 来源撤回](modules/c8-business-data/sources-and-sync.md#来源明确撤回c8-d05) 明确撤回后移出当前有效视图，历史、研判和证据保留。

## B6 模型接入

2026-11-18 用户确认原讨论第 1、2、4、5 项，第 4 项收为可配置退避。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-b6-model-integration/design.md#决策记录)

- [B6-D01 主模型](core/b6-models/primary-model.md) 工作空间提供默认值，员工可另选，满足实际能力的本地模型也可担任主模型。
- [B6-D02 辅助能力](core/b6-models/auxiliary-capabilities.md) 标题、视觉、语音和检索按用途选用相应能力。
- [B6-D04 模型请求退避](core/b6-models/request-backoff.md) 用户可配置当前请求的重试次数、首次等待时间和单次最长等待时间。
- [B6-D05 用量与费用](core/b6-models/usage-accounting.md) Node 按调用回报，平台去重汇总，费用标明实报、估算或未知。

## B7 可观测性和操作记录

2026-11-18 用户确认三项方向及 Agent 可观测性的职责分工。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-b7-observability/design.md#决策记录)

- [B7-D01 平台操作记录](core/b7-observability/operation-records.md) 按操作关联业务事实，统一时间线呈现可追溯的实际结果。
- [B7-D02 平台与 Node 诊断](core/b7-observability/runtime-diagnostics.md) 两端用执行编号关联日志，分别报告服务、节点和模型请求的状态。
- [B7-D03 日志与诊断导出](core/b7-observability/logs-and-exports.md) 技术日志轮转，用户在部署内按范围生成脱敏诊断包。
- [B7-D04 Agent 可观测性](core/b7-observability/agent-observability.md) 执行轨迹和上下文观察优先复用 DSH 与 `dsh-context`，完整插件面板接入工作台后议。

## B8 提示词、评测和 AI 质量

2026-11-18 用户确认以下四项方向，具体实现和评测留待后续。[确认记录](../../openspec/changes/archive/2026-11-18-finalize-b8-ai-quality/design.md#决策记录)

- [B8-D01 提示词归属](core/b8-evaluation/prompt-ownership.md) 平台、业务包和 DSH 各自维护其提示及对应版本。
- [B8-D02 程序核验与质量判断](core/b8-evaluation/evidence-and-acceptance.md) 程序核对可查证的事实，开发评测由人判断证据能否支持结论。
- [B8-D03 首批回归案例](core/b8-evaluation/scenario-cases.md) 用同一条可回查的安全告警比较四种情形下的行为。
- [B8-D04 回归与发布](core/b8-evaluation/regression-checks.md) 日常离线检查，发布前或关键组合变化时用真实模型复测受影响路径。

## 2026-11-19

- [A1 首版引擎接入（A1-D07）](foundation/a1-oar-runtime-review.md#首版决定a1-d07) 首版由 Teloa Node 内的 `harness-dsh` 直接接入 DSH，首版不引入 OAR。

用户确认 C7 持续计划的两项决定。[C7 专题](modules/c7-plans-and-task-templates.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-c7-plan-triggers/design.md#决策记录)

- [C7-D01 何时触发](modules/c7-plans-and-task-templates.md#何时触发c7-d01) 保留定时和条件两类。团队配置条件，默认在记录从不满足变为满足时派一次，也可明确选择每次更新都检查、满足就派。
- [C7-D02 从何时起算](modules/c7-plans-and-task-templates.md#从何时起算c7-d02) 首次启用或修改条件从规则生效时起算。已运行的持续计划首次接入新来源时，从该来源接入生效时起算，之前的历史由用户选择补办。

用户确认 C4 协作群消息历史的两项决定。[C4 专题](modules/c4-conversations-and-groups.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-c4-group-history/design.md#决策记录)

- [C4-D01 群历史设置](modules/c4-conversations-and-groups.md#群历史设置c4-d01) 每群单独设置。新建群默认只看本次入群后的消息，可按群开启入群前的讨论历史。
- [C4-D02 设置变更与重新入群](modules/c4-conversations-and-groups.md#设置变更与重新入群c4-d02) 开关变更立即对该群当前所有成员生效。退群时收回群访问，重新加入按这次入群时间算。

用户确认 C11 的首批资料来源、任务文件保留期限及员工复核方式。[C11 专题](modules/c11-knowledge-memory-and-deliverables.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-c11-knowledge-and-deliverables/design.md#决策记录)

- [C11-D01 首批资料来源](modules/c11-knowledge-memory-and-deliverables.md#首批资料来源c11-d01) 用户可直接编写、粘贴或导入 `.md`、`.txt`。持续跟踪只接用户登记的本地 Markdown，市场和团队资料沿用原规则，在线来源按需接入。
- [C11-D02 保留期限](modules/c11-knowledge-memory-and-deliverables.md#成果和附件保留多久c11-d02) 正式提交过的成果、附件和验收依据默认长期保留。可重建的临时文件从任务完成或取消时起保留 30 天。
- [C11-D03 员工复核](modules/c11-knowledge-memory-and-deliverables.md#员工之间如何复核c11-d03) 复核方直接查阅有权读取的相关对话和执行记录，缺证据时在同一项子任务中补充。

用户确认 D3 网页语音输入的三项决定，语音通话和硬件配对暂缓。[D3 专题](entrypoints/d3-voice-and-devices.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-d3-web-voice-input/design.md#决策记录)

- [D3-D01 识别位置](entrypoints/d3-voice-and-devices.md#录音在哪里识别d3-d01) 默认在本部署的 Teloa Node 上识别。模型未就绪时提示用户继续打字，只有用户明确选用第三方识别服务才将录音发给它。
- [D3-D02 转写和发送](entrypoints/d3-voice-and-devices.md#转写和发送d3-d02) 转写先回到原对话输入框，用户核对后再发送。取消或识别失败时保留原草稿。
- [D3-D03 原始录音与附件](entrypoints/d3-voice-and-devices.md#原始录音与附件d3-d03) 原音只用于本次转写，完成、失败或取消后丢弃。需要留证时单独作为附件提交。

用户确认 D5 对外长任务的交付与补取规则。[D5 专题](entrypoints/d5-api-and-sdk.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-d5-external-work-delivery/design.md#决策记录)

- [D5-D01 长任务受理与补取](entrypoints/d5-api-and-sdk.md#长任务受理与补取d5-d01) 先返回工作编号，回调可选。漏收时按编号查状态，按结果版本取正文。
- [D5-D02 交付时点与回调重投](entrypoints/d5-api-and-sdk.md#交付时点与回调重投d5-d02) 正式结果可供调用方读取即算交付，回调失败只补发原通知。
- [D5-D03 本人验收与版本可见性](entrypoints/d5-api-and-sdk.md#本人验收与版本可见性d5-d03) 按调用方选用本人验收后，先显示「待验收」，通过后才开放该版正文。退回修改期间上一版已交付结果仍可读。

用户确认 D1 网页工作台入口与首批验收范围。[D1 专题](entrypoints/d1-web-workbench.md) · [确认记录](../../openspec/changes/archive/2026-11-19-finalize-d1-web-workbench/design.md#决策记录)

- [D1-D01 手机日常工作与首次配置](entrypoints/d1-web-workbench.md#手机日常工作与首次配置d1-d01) 手机浏览器首批能办完对话派活、查进度、看证据、审批和验收。首次配模型、搭团队优先在电脑上做，随电脑端验收。
- [D1-D02 扩展入口](entrypoints/d1-web-workbench.md#扩展入口d1-d02) 扩展统一在设置里管理。业务相关扩展也能从对应业务页打开，通用扩展从设置里打开。
- [D1-D03 首批无障碍验收](entrypoints/d1-web-workbench.md#首批无障碍验收d1-d03) 五项日常工作逐项验证，电脑只用键盘、手机开启读屏都能办完。
- [D1-D04 首屏性能](entrypoints/d1-web-workbench.md#首屏性能d1-d04) 工作台能运行后再用实际构建测量首屏性能。

用户一并确认 C1、C2、C3、C6。C1 补充示例团队的去向，其余三项沿用产品原文。[四项确认记录](../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

- [C1-D01 从示例开始正式工作](modules/c1-workspaces-and-teams.md#从示例团队开始正式工作c1-d01) 另建正式团队，只带设置和定义。示例记录、试跑任务和报告留在示例团队，真实账号和数据源在正式团队绑定。
- [C2 员工和员工模板](modules/c2-employees-and-templates.md) 模板更新由用户选择，跨团队复制另建员工，员工记忆默认不带，可由用户挑选确认。
- [C3 Teloa 助手](modules/c3-teloa-assistant.md) 沿用私人身份与记忆、单独授权代批、按事派活和搭团队的规则。
- [C6 项目](modules/c6-projects.md) 参与团队由成员决定。负责人依事件跟进，成员按用户指示调整工作后，负责人只收到调整记录。

用户确认 D4、D6 各自的启动条件。[确认记录](../../openspec/changes/archive/2026-11-19-defer-d4-and-d6-entrypoints/design.md#决策记录)

- **D4-D01** 员工电脑暂缓，用户明确需要时再讨论和开发。[D4 员工各自的电脑](entrypoints/d4-employee-environments.md)
- **D6-D01** 社区版各部署保持独立，本地和云端部署互通按企业版预留。具体互通方式等企业版有明确需求时再讨论。[D6 本地和云端互通](entrypoints/d6-deployment-interoperability.md)

### C9 应用、技能和平台扩展

用户于 2026-11-19 确认三项能力使用原则。[确认记录](../../openspec/changes/archive/2026-11-19-finalize-c9-applications-skills-extensions/design.md#决策记录)

- [C9-D01 工具清单变化](modules/c9-capabilities/tool-catalog-changes.md) 新增和实质变更仅影响相应工具，临时离线保留原配置。
- [C9-D02 员工与环境就绪](modules/c9-capabilities/employee-readiness.md) 按员工、账号、工具和实际执行环境显示可用情况及缺项。
- [C9-D03 团队依赖与准备](modules/c9-capabilities/team-dependencies.md) 团队包区分必需和可选依赖，可选项缺失只影响依赖它的功能。

### C10 市场和分发

用户于 2026-11-19 确认首版的两种入口和第三方目录订阅的实施条件。[确认记录](../../openspec/changes/archive/2026-11-19-finalize-c10-marketplace-distribution/design.md#决策记录)

- [C10-D01 官方目录与校验](modules/c10-distribution/official-catalog.md) 随发行提供固定目录快照、正式安全运营包和虚构示例素材。在线索引验签，添加包时核对内容摘要。
- [C10-D02 文件导入与分享](modules/c10-distribution/file-import-and-sharing.md) 首版支持本地文件导入，第三方目录订阅在用户有明确需求后才开发。

### 首个安全运营闭环

2026-11-19 用户确认手动与自动分诊、迟到告警、批准建单和首块看板四项业务规则由安全运营团队包定义。[A7 验收场景](foundation/a7-first-delivery.md#首个可用里程碑) · [确认记录](../../openspec/changes/archive/2026-11-19-define-soc-team-milestone/design.md#决策记录)

2026-11-20 用户确认新架构重制一份正式安全运营包，细化了跨包选取资源、调查验收和补证边界。[团队包的 12 类资源](modules/c10-distribution/team-package-resources.md) · [分诊](../teams/security-operations/triage.md) · [补证与看板](../teams/security-operations/evidence-and-dashboard.md) · [确认记录](../../openspec/changes/archive/2026-11-20-define-team-package-boundaries/design.md#决策记录)

2026-11-20 用户确认最后两项边界。安全运营团队可在全新部署离线添加，已运行的持续计划按新来源的接入生效时间区分历史补办与自动派活。[Q9、Q10 确认记录](../../openspec/changes/archive/2026-11-20-confirm-soc-offline-package-and-source-onboarding/design.md#决策记录)
