# 社区版重构批次设计

## Context

### 依据与范围

[重构总计划](../../../docs/architecture/foundation/a7-refactor-plan/index.md)把已定的产品和架构设计排成可执行的次序。[工程骨架](../archive/2026-11-25-establish-execution-skeleton/acceptance.md)已经定义八个验收项，[工作台迁移](../migrate-workbench-interface/design.md)已有逐页来源、接入和验收清单。首次业务交付以 [A7 的五个安全运营场景](../../../docs/architecture/foundation/a7-first-delivery.md#首个可用里程碑)为准。

规划基线为当前分支 `47f474d2`。前端迁移沿用 [D1 的界面基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)。现有 `packages/backend/src/` 的工作管理、市场、能力、安全与设备目录帮助定位待迁行为。后续实施依[模块归属与接口](../../../docs/architecture/foundation/a7-refactor-plan/module-ownership.md)安排新代码与验证。

## Goals / Non-Goals

这份变更跟踪后端交付和批次之间的联验。产品行为遵循对应正式议题，已定范围由当前分支文档承接。规划时的授权为整理文档。2026-11-22 用户随后启动完整实施，实际结果随各批验证登记。第三方目录订阅、公开评价服务、完整前端插件桥接、按需安全专项和企业版等继续按[实施条件](../../../docs/architecture/implementation-conditions.md)处理。

## Decisions

### 决策记录

| 问题                         | 处理及理由                                                                                                                                               | 确认范围与来源                                                                                                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 这次交付什么                 | 把后端按依赖分批，每批给出交付、页面接口和可观察的通过条件，并将骨架、逐页迁移和首个业务闭环串联                                                         | 用户于 2026-11-22 在本会话明确要求「把后端各模块的重构也按依赖顺序分批整理一下……每批写清楚做什么、怎么验收，同步到 OpenSpec，先不改代码」                                                                                                                                       |
| 如何分工并行                 | 优先用已能配置的团队、来源和员工来固定跨模块对象号。采集与编排按同一来源事实契约并行。在正式包和真实目标处合验。协作与执行环境随后各自扩展，入口最后联验 | R01–R09 是依据既有设计安排的工程顺序。将所有基础模块一次建完会推迟真实链路，将页面留到最后会推迟接口验证。阶段安排无需新增产品决议                                                                                                                                              |
| 骨架、界面和业务证据记在哪里 | 骨架和逐页清单沿用原变更，本变更只登记交接和后端行为。包内定义业务规则，通用平台按团队实例执行，Node 处理执行环境和引擎差异                              | 既有依据为 [A7](../../../docs/architecture/foundation/a7-first-delivery.md)、[D1](../../../docs/architecture/entrypoints/workbench-migration/index.md)及[包与实例的分工](../../../docs/architecture/entrypoints/workbench-migration/package-ownership.md)。沿用此前已确认的范围 |

### 开始实施

2026-11-22 用户在本会话明确要求「创建一个新分支，开始进行完整重构，中途有需要决策的问题与我讨论，直到完成全量验收」。此授权接续规划阶段，自当前基线分支实作全部九批。实施中新增的重要产品或架构取舍仍按协作规则确认。

### 原市场目录的兼容展示

2026-11-22，项目负责人在本会话确认「保留原目录可浏览，标明兼容状态，仅已适配的版本可添加」。这项决定保留原目录的发现入口，同时让团队采用的包能按新资源契约预检。版本匹配与适用范围见 [C10 正式决定](../../../docs/architecture/modules/c10-distribution/official-catalog.md#原目录的版本兼容状态)。

### 团队、交接、发布和侧聊的四项补充

2026-11-23，项目负责人在本会话逐项确认下列处理方式。链接指向各决定的正式出处，实施结果另记于验证记录。

| 决定                                                                                                                | 用户确认及原因                                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [团队归档](../../../docs/architecture/modules/c1-workspaces-and-teams.md#归档期间如何接活c1-d02)                    | 「已有任务收尾，暂停接新活」，保留在途办理及恢复时的补采边界。                                       |
| [定稿后复核](../../../docs/architecture/modules/c5-tasks-and-handoffs.md#定稿后再次复核c5-d05)                      | 「已定稿的另建复核，保留原验收」，使后来的复核意见可独立追溯。                                       |
| [项目自动发布](../../../docs/architecture/modules/c11-knowledge-memory-and-deliverables.md#项目成果自动发布c11-d04) | 「只有验收定稿可按已启用的规则自动发布，提交稿和退回稿由本人逐版发布」，由用户掌握未定稿的分享时点。 |
| [群消息侧聊](../../../docs/architecture/entrypoints/d1-side-chats.md#从协作群选择消息)                              | 「用本人的私人助手环境」，避免因群成员来自多个团队而把任务或群内容派给他人。                         |

## Risks / Trade-offs

R02 将包定义和 SHA-256 随发行交付。平台的 Cordis 模块分别负责目录、固定资源版本、团队采用、账号绑定与工具授权。平台凭据服务迁入当前基线已使用的 AES-GCM 信封，按新凭据号派生密钥并验证密文身份。业务库保存密文，主密钥文件与 Node 配对密钥分开。[团队准备操作说明](../../../docs/teams/team-preparation.md) · [实际联验](verification.md)

- 采集和任务各自用样本能通过，但实际来源的编号、缺口或时间语义可能不同。R02 先交出真实契约，R03/R04 共享可控样例，R05 再用可回查来源对账，使用原目标的独立记录证明建单次数。
- 逐页核对时部分按钮可能只有外观。每个开放的动作需要真实对象号、版本或回执。暂缓入口按已定状态核对，迁入源码单独记。[页面交接表](../../../docs/architecture/foundation/a7-refactor-plan/workbench-handoffs.md)
- 开发期间新旧代码并存。新入口从新包构建，先验导入边界，R09 核对完整安装、恢复与旧接线清除。迁入的旧部件均按新契约测试。[重构边界](../../../docs/architecture/foundation/a7-reconstruction-boundary.md)

## R08 外部系统派活时的模型

2026-11-25，项目负责人确认「沿用员工模型，调用方只提交工作内容」，收口 11 月 23 日提出的请求级选模问题。模型账号和费用仍由部署者按员工配置管理。[对外派活契约](../../../docs/architecture/entrypoints/d5-api-and-sdk.md#长任务受理与补取d5-d01) · [联验记录](verification/external-employee-work.md)

## R07 团队应用的 OAuth 登录

2026-11-25，项目负责人确认「首版由平台完成登录和续期。平台可达的授权服务器可用，团队 Node 只收到本次调用的短期令牌」。该决定使长期凭据与工作容器的生命周期分开，并确定了只能从团队内网访问授权服务时的产品边界。[正式规则](../../../docs/architecture/foundation/a5-application-oauth.md)

## R06 外部工具的核验

2026-11-23。按 [B2-D03](../../../docs/architecture/core/b2-authorization/delegated-approval.md)，首个联验样本使用固定版本、固定目标的内部备注应用。平台的核验和用户对员工的具体委托各自留存。是否另外允许用户自行把本机安装的普通工具列入可委托范围，已交用户决定，当前仅实现平台已核验的路径。[联验范围](verification/delegated-tool-approvals.md)

## R09 发行清单的核对方式

源码交付从当前 Git 提交选取社区版包、部署入口、固定团队目录及许可证。源码清单记录提交、构建依赖和团队目录的摘要，运行组合在实际安装中另行读取。两种清单见[发行操作](../../../docs/deployment/release-versions.md)。

2026-11-24，在 A7-D05 已确认范围内，维护命令读取指定安装的程序和数据库。原生启动记录构建摘要，Compose 按所选项目定位实际容器。验收另外用登录后的平台和已配对的助手核对，保留不同构建环境的原始清单。这是本批的实施选择。[操作入口](../../../docs/deployment/release-versions.md) · [验收记录](verification/release-versions.md)

## 从私人对话交办报告

2026-11-24，落实[产品 3.1、3.2](../../../docs/product/user-workflows.md#31-我想)及[任务归属和验收方](../../../docs/product/review/task-acceptance.md)。员工和助手沿用同一份任务、版本和本人验收契约。首次交办分别记录业务归属和本人选择的私人环境，由配对的 Node 领取确认的工作简报。源消息的链接供本人回查，团队成员继续按各自权限阅读。退回后是否开放重新选环境已交用户决定。

## 已生效计划的排期核对

2026-11-24，落实 [W06 计划详情](../../../docs/architecture/entrypoints/workbench-migration/work.md#w06)。可信 Worker 读取 Temporal 为当前计划修订返回的时点，平台只向本人展示仍有效的排期。读取在独立循环内完成，等待调度服务时释放业务库锁。交办、暂停以及在途任务各自沿用原流程。团队归档时的接活规则见[团队生命周期](../../../docs/teams/team-preparation.md#归档与恢复团队)。

2026-11-24，按 [C7 计划交接](../../../docs/architecture/modules/c7-plans-and-task-templates.md#交接负责员工)和已选定的原工作台交互实施。交接版本属于安装后的团队，平台在同一事务内校验原版本、登记交接并暂停。重复请求读取原回执。后台派活与工作台从同一负责人记录读取当前版本。

## Migration Plan

后续从 R01 已有任务开始。每批把可复测输入、实际接口、通过及失败分支、版本组合和结果写入对应验证记录。R05 通过后可交付安全运营闭环，R09 收正式版。各批详细验收在[总计划](../../../docs/architecture/foundation/a7-refactor-plan/index.md)，待执行项在[任务清单](tasks.md)。升级和恢复演练适用于新架构产生的数据。

## B01 本地台账写入

2026-11-24 对照 [B01 原界面](../../../docs/architecture/entrypoints/workbench-migration/business.md#b01) 和 [C8-D03](../../../docs/architecture/modules/c8-business-data/record-storage.md) 复核。现有分批计划中的外部采集已覆盖 R03.1，直接录入的行为来自此前用户确认的 C8 与 B2；本轮补入源码迁移和 R03.4 的验收范围。

本地录入沿用平台的记录、固定版本和业务事实。每次命令绑定团队、记录类型版本、目标、预期记录版本和请求号。平台以实际登录身份或获得写入权的员工登记作者。外部采集的依据继续由原来源提供。两种写入都交给原有的看板范围、权限与持续计划判断。[记录存储](../../../docs/architecture/modules/c8-business-data/record-storage.md) · [条件触发](../../../docs/architecture/modules/c7-plans-and-task-templates.md#何时触发c7-d01)

2026-11-24，落实 C8 已确认的「获授权员工直接录入」。本人按团队、员工和记录类型授予新增权。平台在任务首次签发时固定授权决定号，每次调用再核对签发记录与当前有效决定。录入号由同一任务重复使用，回执及作者落在同一业务事务。这个入口用于新增本地记录。员工提交对已有业务记录的修改仍由本人决定是否采用。[资源与业务修改](../../../docs/architecture/core/b2-authorization/resource-authorization.md) · [实测](verification/employee-record-entry.md)

## 员工提交、本人采用的台账更正

2026-11-24。落实已由用户确认的[产品 2.16](../../../docs/product/concepts/knowledge-and-business-data.md#业务修改)和 [B2-D01](../../../docs/architecture/core/b2-authorization/resource-authorization.md#员工提交的业务修改仍由用户采用)。员工从已签发的任务提交建议，每次核对获得读取权的实际记录和版本。本人采用时核验整组摘要和每条记录的原版，在同一事务内保存决定、各新版本和回执。外部工单操作和报告验收沿用各自入口。[本地更正范围和验收](verification/business-record-changes.md)

有关外部来源的原始等级和员工研判同时存在时，看板所用字段已单独向用户提问。现有来源采集与员工本地录入继续按已定 C8 执行，这次实施不替用户选择团队的统计口径。

### 监听环境办理已派任务

2026-11-24，本轮落实已确认的 [Node 连接方向与身份契约](../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#监听-node-领取已派任务)。交办时的员工或助手身份、团队、来源、模型和验收方沿用已有决定。两种连接方向共用同一任务签发入口。[实施与复验](verification/listening-assigned-work.md)

### 团队技能采用的程序

2026-11-25，依据已定的 [C9-D03](../../../docs/architecture/modules/c9-capabilities/team-dependencies.md)，平台按团队实际采用的技能版本接收程序文件。本人可从安装目录核对来源、声明的 SHA-256 和实际保存的内容。另一个团队即使采用同版技能也单独准备。文件准备、本人运行许可、员工工具授权与目标环境的隔离能力分别核对。

受管技能与应用的执行器启用方式另按其实际交付需要确认。团队采用 DSH 插件暂缓后，不再为插件宿主决定首装启动方式。可独立交付的制品准备只读写文件和登记信息。

2026-11-26，项目负责人选择「复用已有 Node 连接，远程主机无需另开网络通道」。远程调用的验收须覆盖仅平台能主动连入的部署。[运行许可与执行器](../../../docs/architecture/foundation/a5-execution-environments.md#远程团队运行受管脚本)

2026-11-29，核对普通技能脚本调用应用的账号。程序声明应用和操作，员工可以同时持有同一操作的多份账号授权。[员工授权表单](../../../packages/teloa/workbench/src/client/employees/ScriptApplicationGrants.tsx)能查看各账号。目前任务中的脚本目录只列[无应用依赖的计算](../../../packages/teloa/platform/src/domains/skill-library/employee-script-directory.ts)。已向项目负责人询问多个合格账号时的选用方式。建议唯一可用账号直接使用，多个时由本人在员工的脚本设置中指定，已选账号失效后重新选择；另一种做法是每个脚本都预先指定，或每次运行时选择。此项尚待确认，只影响依赖应用的脚本怎样选用账号。

### 团队应用采用的程序

2026-11-26，在 [C9-D03](../../../docs/architecture/modules/c9-capabilities/team-dependencies.md) 和 [C10 的固定来源](../../../docs/architecture/modules/c10-distribution/team-package-resources.md)范围内，受管 CLI 与 stdio MCP 共用应用资源的程序声明。实施沿用原应用程序与依赖锁分别固定的身份，使接收者在采用前可以核对内容。[应用定义与验收](verification/managed-application-programs.md)

2026-11-26，已询问项目负责人自动下载依赖的来源。建议首版沿用 npm 官方源；如需私有源，还要确定部署自己的地址、凭据及授权范围。锁文件的离线核对可独立实施。

2026-11-27，复核发现执行器在未指定制品来源时已会请求 npm 官方源，早于上述决定。依照已定的固定原件和隔离安装边界，部署者可以把程序及依赖原件交给执行器，按锁文件的 SHA-512 寻址。正式调用只读已准备的原件。自动下载来源仍等待项目负责人选择。[部署操作](../../../docs/deployment/team-skill-executor.md#准备应用的程序包)

### 团队扩展的许可回执

2026-11-25，沿用 [A5-D10](../../../docs/architecture/foundation/a5-extension-isolation.md#5-安装启用和使用授权分开a5-d10) 的安装、启用和员工授权边界。平台按已配对的团队环境保存固定版扩展的准备与运行许可。每次决定带上用户核对过的版本、Node 与上一修订号。可信控制器复核同一份许可，用户可以在原设置页查询当时的回执与现在的决定。[当时的设置页与回执](../migrate-workbench-interface/evidence/team-extensions.md#扩展许可及跨设备回执)

2026-11-28，按 [A5-D11](../../../docs/architecture/foundation/a5-extension-isolation.md#6-热更新只影响对应环境a5-d11) 接入原详情的「启用选择」。平台在同一次读取中核验原宿主的启用选择与运行条目；必须得到该宿主本次变更需要重启的回执，才向用户提示重启。读取状态不触发启停。[当时的启停验收](verification/isolated-dsh-extensions.md#停用后等待重启)

### 网页录音可选 MiniMax

2026-11-25，项目负责人在本次会话确认「保留 MiniMax 作为可选项，配置凭据并明确选用后才发送录音」。平台保管专用识别凭据，按录音开始时的服务选择和修订核对这一次发送。继续使用 D3 的原对话草稿、取消和原音丢弃规则。默认本地识别、语音播报和通话各自按原范围办理。[D3-D01](../../../docs/architecture/entrypoints/d3-voice-and-devices.md#录音在哪里识别d3-d01)

## 2026-11-26 令牌与记忆的范围

项目负责人逐项确认。

- 团队 OAuth「默认上限一小时，超过或未声明有效期时提示调整授权服务」。[授权服务器实际签发的有效期](../../../docs/architecture/foundation/a5-application-oauth.md#在团队-node-调用)
- 跨项目分享记忆时「接收人也须有依据权限」。[跨项目分享](../../../docs/architecture/core/b4-context/memory-sources.md#跨项目分享一版记忆)
- 自动记忆「允许本人显式启用每日整理，并选择可读取的私人对话范围」。[每日整理](../../../docs/architecture/core/b4-context/memory-sources.md#按日整理本人的私人对话)

## 2026-11-28 团队扩展停用后等待宿主重启

项目负责人在扩展启停讨论中确认「立即收起使用入口并拒绝新调用，保留管理页查看实际状态」。宿主可能需要重启才会停止，本人需要在这段时间内控制哪些新操作可以进入。[A5-D11](../../../docs/architecture/foundation/a5-extension-isolation.md#6-热更新只影响对应环境a5-d11) 记载产品规则。首版已接入的入口在平台核对本次安装与启用选择，第三方前端扩展的跨端接入继续按 A5-D09 安排。

## 项目里程碑安排和阶段成果

2026-11-30，项目负责人在当前会话确认「单独提交阶段成果并附任务依据（建议）」。采用独立成果版本便于按该阶段的标准审阅，也可以同时引用多个团队各自的任务报告。验收要求见[产品 2.10](../../../docs/product/concepts/project-management.md#里程碑)。

里程碑安排沿用项目修订和原请求回执。未拆阶段时，项目编号标识唯一的最终里程碑，任务按项目自动归入。首份显式安排由本人确认，可以将既有任务归到指定阶段。尚未明确归属的任务仍留在项目。后续调整申请、成果提交和本人验收按各自入口保存与核对。

## 团队采用 DSH 插件暂缓

2026-11-28，项目负责人在可信执行器启动方式的讨论中确认「业务团队采用的 DSH 插件这个功能暂时不做，先不考虑」。本决定替代此前将团队扩展生命周期列入 R07 与首发验收的安排。[正式范围](../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)
