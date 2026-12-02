# 原工作台迁移设计

## Context

### 依据与范围

[D1 的前端迁移基准](../../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)指定当前工作区 `61192a3b` 的 UI 和当时装配的 DSH 前端。`WorkbenchFrame` 借 DSH 主区/右栏插槽绘制原生对话和 Teloa 页面，工作台注册器同时取旧会话、任务和工作目录服务。新工作台由平台托管，平台保留获准可见的业务事实，Node 承担引擎和环境操作。[平台宿主](../../../../docs/architecture/foundation/a1-platform-host.md) · [Node 契约](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md)

[逐页清单](../../../../docs/architecture/entrypoints/workbench-migration/index.md)是本变更的实施和验收入口。行号关联原组件、保留的操作、接口和预期结果。DSH 取材、业务包实例化及暂缓项均可从清单查到。旧数据库、原生会话和旧服务的数据迁移沿用 [A7 重构边界](../../../../docs/architecture/foundation/a7-reconstruction-boundary.md)。

## Goals / Non-Goals

- 将现有 UI 源码、用户操作及其依赖的 DSH 前端组件迁入新包。已确定的导航、授权、归属与状态差异按各自正式设计接通。
- 第一批以原界面走完骨架。安全运营闭环交付时串起团队包、记录、待办、任务、证据和看板。后续继续对清单中的其余界面逐项交付。
- 制定逐页清单时，用户要求先整理文档。2026-11-22，用户随后授权[按同一基线实施完整重构](../2026-12-02-integrate-community-backend/design.md#开始实施)。各行以迁入的文件、接口、截图、实测和许可证登记进度。企业功能和已暂缓的第三方兼容服务沿用[实施条件](../../../../docs/architecture/implementation-conditions.md)。

## 2026-12-02 首版行为确认

项目负责人对编号 01–29 的整批建议明确回复「全部按建议，然后继续完成目标吧」。下表索引 01–23 的工作台决定。24–29 见[后端确认](../2026-12-02-integrate-community-backend/design.md#2026-12-02-首版补充决定)。实施和实际验证按[任务](tasks.md#3-全量页面分批接入)记录。

| 编号 | 决定                                                  |
| ---- | ----------------------------------------------------- |
| 01   | [一次交给多名员工](#一次确认交给多名员工)             |
| 02   | [提交前自动审稿](#提交前的自动审稿)                   |
| 03   | [首页主聊归档](#首页和助手小窗共用主聊的归档去向)     |
| 04   | [普通对话副本](#从普通对话创建副本)                   |
| 05   | [取回未被受理的草稿](#资料引用被拒时的草稿)           |
| 06   | [从任务准备对话草稿](#从任务详情准备对话草稿)         |
| 07   | [输入框选择应用连接](#在对话输入框选择应用连接)       |
| 08   | [接续指令如何显示](#对话中手动接续的记录)             |
| 09   | [按指令保存资料](#在私人主聊中通过指令保存资料)       |
| 10   | [更改员工工具授权](#在私人助手对话里更改员工工具授权) |
| 11   | [创建项目](#从私人助手对话创建项目)                   |
| 12   | [回看一轮文件差异](#一轮执行结束后的文件差异)         |
| 13   | [回看文件工具正文](#从原工具行查看私人助手的文件操作) |
| 14   | [用系统应用打开](#文件与目录的系统应用入口)           |
| 15   | [手动编辑本机偏好](#本地设置文件)                     |
| 16   | [交互式 HTML 预览](#开发者工具和-html-文件预览)       |
| 17   | [加入已有对话](#把已有对话加入项目)                   |
| 18   | [跨团队应用默认连接](#跨团队项目的应用默认连接)       |
| 19   | [关联项目的可见范围](#项目与协作群的显式关联)         |
| 20   | [在群消息中授予成果读权](#在群消息中授予成果读权)     |
| 21   | [暂不指定经办人](#群消息中暂不指定经办人)             |
| 22   | [员工工作日志来源](#员工档案的工作日志)               |
| 23   | [从团队移出普通技能](#从团队移出普通技能)             |

## Decisions

### 决策记录

| 问题与取舍                                              | 已确认的处理及来源                                                                                                                                                                                                                                                          | 确认人 / 日期            |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 以哪份界面为准。独立 React 应用是否意味着重画页面       | 取当前工作区的原页面、原交互和实际使用的 DSH 前端源码，后端与仓库按新架构重构。此前用户「以当前这个为标准」。本轮「逐页整理要迁移的 UI、交互和 DSH 前端源码」。依据见 D1 迁移基准                                                                                           | 用户，2026-11-22         |
| 全量清单与骨架如何划分                                  | 用户授权「同步到架构文档和 OpenSpec 重构计划里，先不改代码」。骨架按已确认的最短链路验收。全量另立本变更，由同一份页面清单提供证据位置。分册及任务分组是本轮整理方式                                                                                                        | 用户确认范围，2026-11-22 |
| 页面中的领域行为由谁提供                                | 沿用已定的 [12 类资源](../../../../docs/architecture/modules/c10-distribution/team-package-resources.md) 和 [C8](../../../../docs/architecture/modules/c8-business-data.md)。本轮用户「业务包和平台的职责边界也写清楚」。把作者定义、每团队设置与真实数据分别对应到页面操作 | 用户确认沿用，2026-11-22 |
| 市场详情具备公开账号与评价，但 C10 只安排了首版分发能力 | 在「首版接通服务」与「保留界面，服务后置」之间，用户选择「保留界面，公开评价后置（建议）」。据此更新[C10 官方目录](../../../../docs/architecture/modules/c10-distribution/official-catalog.md#公开评价)，评价服务不会成为首版离线浏览和添加的依赖                           | 用户，2026-11-22         |

### 已定差异如何落实

- 原员工页与业务页合到同一一级团队导航，保留两种进入方式及页内详情。旧分身草拟入口遵循单一私人助手。[导航](../../../../docs/product/user-workflows.md#33-导航) · [C3](../../../../docs/architecture/modules/c3-teloa-assistant.md)
- 工具审批、原权限预设、Node 文件/终端、同对话小窗和独立无工具侧聊，各自按 D1、A5、B2 对应契约。在原控件位置使用新数据和状态，证据见[对话逐页验收](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md)。
- 新版整包另建、原地更新及第三方订阅、IM/实时通话/员工电脑、第三方 DSH 前端跨端接入和完整观察面板按既有决定安排。保存其界面来源和触发条件，分开记录源码已迁、入口已启用和实际运行证据。[市场](../../../../docs/architecture/entrypoints/workbench-migration/market.md) · [设置](../../../../docs/architecture/entrypoints/workbench-migration/settings.md)

### 首页沿用旧版空态

2026-12-01，项目负责人确认「不要有什么“我想。。。”这种内容，首页这里与之前的teloa前端差不多保持一致就行」。此决定替代旧首页意图列表和三步引导，原有配置和建队能力由现有页面承接。[开箱条款](../../../../docs/product/community-edition.md#62-开箱内容已定) · [首页验收](evidence/first-work.md)

### 团队协调员工与交办表单

2026-11-25，T07 的业务负责人设置和团队名册继续沿用同一位协调员工。旧页面提示协调员工也是新工作的默认经办人。2026-11-26，项目负责人确认「预选协调员工，本人确认后才交办」。详见[交办表单](../../../../docs/architecture/modules/c1-workspaces-and-teams.md#手动交办时的协调员工)。计划或项目已经明确的经办人沿用原规则。[T07 来源和契约](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t07)

### 团队名称表单

2026-11-25，按项目负责人于 2026-11-14 确认的[通用团队定义](../../../../docs/product/concepts/teams-and-work.md#22-通用团队)，正式团队可按原身份改名。基准的 `BusinessSpaceForm` 提供弹窗布局、输入及取消交互，其「业务空间说明」属于原空间对象。团队名称采用新版平台的团队字段和独立修订，更新目录及助手输入框所见的名称。[T03 实测](evidence/team-names.md)

### 归档团队的恢复条件

2026-11-25，沿用项目负责人已确认的 [C1-D02](../../../../docs/architecture/modules/c1-workspaces-and-teams.md#归档期间如何接活c1-d02)。在原工作台「恢复接单」的展开区保留检查和配置历史入口。每项计划和采集沿用自己的执行条件，用户可在环境离线或工作空间暂停时恢复团队。[T07 联验](evidence/team-resume-preview.md)

### 首页和助手小窗共用主聊的归档去向

**已确认（03）。** 本人可归档首页与助手小窗共用的主聊，原历史按权限查阅。下次从任一入口发消息时，两处共用一段新主聊。恢复旧对话时作为普通对话打开。

### 从消息保存资料及核对原请求

2026-11-24，按已定 [L03](../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03) 接入从消息保存资料。本人确认标题、选段和资料目录，平台核对原消息后创建独立版本。团队采用沿用原有的资料授权。

2026-11-27，按既定的「结果不确定时先核对」规则补齐资料回执查询。工作台用原请求号和完整输入的摘要读取 `GET /api/material-library/from-message/requests/{requestId}?proof={digest}`。回执会带回请求号、输入摘要和受理状态，已保存的回执另带资料编号、版本和正文摘要。平台暂未查到回执时，本人可继续核对，也可明确选择按原内容和请求号重新提交。请求校验涵盖来源消息、选段、标题和目标目录，查询地址仅含编号与摘要。[逐页实测](evidence/message-materials.md)

### 在私人主聊中通过指令保存资料

**已确认（09）。** 本人明确指出原消息、标题和个人资料目录时可直接保存并回执，目标不清时先问。团队采用沿用既定流程。 [原注册与现状](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md)

工作台接收本人明确提交的保存指令，例如 `将上一条回复保存为「交接摘要」到「值班手册」`。`/save-material` 可以打开原消息选择。也可以用竖线分隔原消息编号、标题和目录来直接保存。平台核对选定原消息正文、目录和个人身份。原消息回执显示资料标题及固定版，Agent 离线时也可查阅。

### 从私人助手的回复找回团队包草稿

2026-11-27，按已确认的 C03、W09 迁移本人保存后查看原对象的交互。查询 `GET /conversations/{id}/draft-cards` 从草稿版次读取来源消息和选段，按本人的登录、对话及消息范围返回摘要；按需读取版本使用原有的草稿历史接口。原工具行须有单独的调用回执。具体行为见[工作台规范](specs/workbench-page-parity/spec.md#scenario-从助手回复找回已保存的团队包草稿)，界面、分页和离线结果见[草稿卡验收](evidence/reply-draft-cards.md)。

### 私人助手的默认预设

2026-11-25，按 [S03](../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s03) 迁入原设置卡片。AI 在已确认的私人助手范围内采用以下实现。平台在创建私人对话时写入本人保存的默认值。读取配置时，平台将请求交给该私人环境已配对的 Node，Node 只返回安装包发布的声明。用户目录、会话运行时的覆盖配置和密钥均不进入该响应。默认修改及草稿的真实回执见[设置入口验收](evidence/preset-settings.md#正式设置入口)。

## Risks / Trade-offs

| 实施时容易漏掉什么                                               | 以什么证据核对                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 界面能画出来，点击却访问旧 RPC，或空会话的插槽/动态页面从未挂载  | 用原入口和固定数据对照截图、录下点击结果。检查前端依赖图和网络请求。平台单独启动能读取已同步历史               |
| 把旧安全运营规则或账号留在组件里，使另一份团队包无法使用相同页面 | 用不同结构的包、同一包的两个团队和断网示例验证，核对定义、权限、数据和指标的归属                               |
| 接口尚未实现却把占位按钮记为验收通过                             | 每个交付页面附带实际请求、稳定业务编号或明确失败。只有受理动作和真实回执对得上才通过                           |
| 语言、焦点、草稿等只在组合加载时出现差异                         | 逐行记录所用样本、布局和条件，覆盖窄屏与键盘。日常五项走手机读屏。已暂停的能力复核关闭状态，开放时再验真实动作 |

本轮发现的公开评价范围已确认。后续若发现原操作与已定产品行为仍有冲突，记录具体入口、差异与影响，请用户决定受影响行。其他行可继续。

### 把已有对话加入项目

**已确认（17）。** 本人可以在项目中保存仅本人可见的原对话入口。原对话权限和上下文沿用；员工需要项目背景时从项目另开对话。

### 在群消息中授予成果读权

**已确认（20）。** 在成果页先选定版本与接收方并发布，再在群消息里引用。读取时同时检查两处读权。发群消息时额外授权后置。 [C4 群成果](../../../../docs/architecture/modules/c4-conversations-and-groups.md#群消息中的已发布成果) · [群成员打开与撤回](evidence/group-published-artifacts.md)

### 群消息中暂不指定经办人

**已确认（21）。** 尚未选择经办人的群消息交办保存草稿，本人选人并确认后才生成任务。 [团队与工作](../../../../docs/product/concepts/teams-and-work.md) · [任务上下文](../../../../docs/architecture/core/b4-context/task-context.md)

### 仅选团队时从任务目录交办

2026-12-02，项目负责人对 W04 只选团队时的目录交办确认「保留这个入口」。沿用原工作台的建任务表单，来源登记为「手动交办」，使这项工作在团队目录中可查。已选项目或从其他业务对象发起时保留各自的来源。方案已确认，团队路径待接入及验收。[任务来源](../../../../docs/product/concepts/teams-and-work.md#26-任务) · [项目内交办的实测](evidence/project-task-entry.md)

### 网页识别和应用登录

2026-11-25，S09 的独立网页识别服务按项目负责人当日决定启用 MiniMax 选项。原识别厂商选择、显式保存和凭据入口接平台，网页录音仍由用户主动开始。[确认范围](../2026-12-02-integrate-community-backend/design.md#网页录音可选-minimax)

2026-11-25，项目负责人已确认 S04 的登录和续期由平台完成。页面沿用原授权方式、回调地址和调用身份控件，接入范围与确认原文见[后端决定](../2026-12-02-integrate-community-backend/design.md#r07-团队应用的-oauth-登录)。[S04 页面范围](../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s04)

## 2026-11-26 交互和数据归属确认

项目负责人在本轮逐项选择了以下范围。

- W07「首版只用已有额度，批次上限控件暂不启用」。[补办额度](../../../../docs/architecture/core/b5-events/data-backfill.md#选中多条历史事项时的额度)
- S05「按环境保存为本人收藏」。[目录归属](../../../../docs/architecture/entrypoints/d1-conversation-environment.md#按环境收藏工作目录)
- S03「创造模式仅限本人助手」。该决定取代产品 5.4 旧举例。[使用者与授权](../../../../docs/architecture/foundation/a1-extension-compatibility.md#保留什么)
- C03「保留原面板，查看本次执行中可见的队友、状态和任务，继续交办回到主聊」。[队友面板](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#本次执行的临时队友)
- S06 和项目记忆的读取边界见[同期后端决定](../2026-12-02-integrate-community-backend/design.md#2026-11-26-令牌与记忆的范围)。

### 私人主聊中的员工提及

2026-12-02，项目负责人确认「这三条都按建议来」的第 2 条，采用 [C4 的默认参考及主动交付](../../../../docs/architecture/modules/c4-conversations-and-groups.md#私人主聊提及员工)。输入框的 `@` 候选按当前可见名册显示员工和团队。本人可从原消息打开交付面板，另行选择接收员工、消息片段和附件。平台核对选择后开一段员工对话，按原编号提供回执。[控件证据](evidence/employee-mention-reference.md)

### 在对话输入框选择应用连接

**已确认（07）。** 输入框只列承办人已获准使用的连接。显式选择随本次请求和由它发起的交办生效，执行前重新核对授权。 [账号绑定与操作权限](../../../../docs/product/concepts/skills-applications-and-approval.md#连接) · [应用连接的优先顺序](../../../../docs/architecture/modules/c9-capabilities/employee-readiness.md#对话和项目的应用连接)

### 一次确认交给多名员工

**已确认（01）。** 一次可选同团队多名员工，每人独立生成任务、交付及验收，原消息汇总进度。同一请求重试回到原任务组。 [原交办卡与现有验收](evidence/conversation-task-cards.md) · [来源对话的交办](../../../../docs/teams/conversation-environments.md)

### 本地设置文件

**已确认（15）。** 首版使用工作台设置，手动编辑本机偏好的文件入口后置。 [原控件与验收](evidence/local-settings-controls.md)

### 开发者工具和 HTML 文件预览

**已确认（16）。** 首版提供静态 HTML 预览与源码查看，执行脚本的交互预览后置。 [设置与诊断](evidence/local-settings-controls.md#在两台设备查看同一份诊断) · [现有 HTML 阅读器](evidence/environment-html-preview.md)

### 文件与目录的系统应用入口

**已确认（14）。** 确认浏览器与目标 Node 在同一台设备且具备打开能力时开放系统应用入口。其余场景沿用预览和下载。 [原入口与实测](evidence/desktop-open-actions.md)

### 资料引用被拒时的草稿

**已确认（05）。** 平台受理前被拒的草稿留在当前标签页，已受理后失败的消息可从原对话恢复。 [原面板和现行入口](evidence/prompt-rejection.md#资料引用失败后的原草稿)

### 查询任务操作的结果

2026-11-27，依照 [B3 故障接续](../../../../docs/architecture/core/b3-execution/recovery-and-retries.md#先核对再继续)，任务控制、报告交付和经办人变更共用同一条交互规则。平台从当前登录人的业务记录读取原操作，在各自写入地址之后提供 `GET requests/{requestId}?proof={digest}`。输入摘要沿用对应业务写入时保存的格式。工作台将已受理、暂未查到、回执无法核实分别处理，只有暂未查到时提供重新提交按钮。[任务目录与验收](evidence/work-directory-navigation.md)

### 提交前的自动审稿

**已确认（02）。** 保留原复核卡。首版由员工直接提交，你按版本验收。提交前额外调用模型审稿后置。 [原卡及浏览器验收](evidence/reviewed-delivery-card.md) · [定稿后的复核](../../../../docs/architecture/modules/c5-tasks-and-handoffs.md)

### 从任务详情准备对话草稿

**已确认（06）。** 任务详情可为本人助手或有读权的同团队员工准备草稿。发送由本人决定，发送时核对所选内容的读权。 [原注册位置](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md) · [对话与任务归属](../../../../docs/architecture/core/b0-domain-contract.md)

### 从普通对话创建副本

**已确认（04）。** 首版复制本人可见的私人助手聊天消息。附件沿用原读权，续聊使用新的独立 Node 会话。任务、审批和执行记录仍归原对话。 [现行普通对话操作](evidence/conversation-management.md)

### 对话中手动接续的记录

**已确认（08）。** 在原提问下登记本次手动接续及实际执行结果，历史可定位到原提问。 [Node 协议](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#查询原会话能否接续) · [接续回执](evidence/manual-continuation.md#本人核对后接续原执行)

### 一轮执行结束后的文件差异

**已确认（12）。** 默认关闭差异留存。本人为本轮显式开启后，原 Node 短期保存当轮差异，工作台按需读取。 [审阅界面](evidence/turn-file-review.md) · [NODE-D08](../../../../docs/architecture/foundation/a2-teloa-node/execution-and-data.md#本轮文件差异)

### 跨团队项目的应用默认连接

**已确认（18）。** 同项目按参与团队分别设置应用默认连接。未配置时沿用该团队的默认连接，实际调用检查承办员工的授权。 [成员的既有授权](../../../../docs/architecture/modules/c6-projects.md#成员参与团队和负责人) · [项目成果](evidence/project-outputs.md)

### 从对话办理持续计划的启停与修改

原 `plan-tools.ts` 支持在对话操作既有计划，现有计划详情已能管理同一实例。2026-12-02，项目负责人确认「这三条都按建议来」的第 1 条，采用 [C7 的对话操作与原消息回执](../../../../docs/architecture/modules/c7-plans-and-task-templates.md#从对话管理持续计划)。本人可从原消息核对所操作的计划。[对话卡验收](evidence/conversation-plan-cards.md#从同一个计划卡办理启用修改和暂停)

### 持续计划的归档入口

原 `ContinuousPage.tsx` 提供单项归档。2026-12-02，项目负责人同意第 1 条所含的[单个持续计划归档规则](../../../../docs/architecture/modules/c7-plans-and-task-templates.md#归档单个持续计划)。目的在于收起暂停的计划，同时保留历史和原链接。单项归档及移回目录待接入及验收。

### 项目与协作群的显式关联

**已确认（19）。** 有项目查看权的群成员可看关联项目的名称与状态。向全群分享摘要由本人单独发布。 [项目与协作群的产品边界](../../../../docs/product/concepts/teams-and-work.md#28-协作群) · [工作概览](evidence/group-task-assignments.md#在原群的工作概览核对任务)

### 在网页展开私人助手的 Shell 输入和输出

2026-11-28，C03 的原工具行能展开工具输入、结果。私人电脑上的 Shell 可输出用户文件和 CLI 登录信息。现行协议的调用状态只传工具名称、位置及结果状态，诊断包排除完整参数与结果。[工具行迁移范围](../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c03) · [B7 日志与导出](../../../../docs/architecture/core/b7-observability/logs-and-exports.md)

2026-11-28，项目负责人确认「本人从原对话点开时向原 Node 读取，平台不保存正文，Node 离线时提示重连」。仅本人主动展开私人助手原对话中的指定 Shell 调用才读取。审批、能力查询及员工资料继续沿用各自契约。[正式设计](../../../../docs/architecture/core/b7-observability/agent-observability.md#查看私人助手的-shell-调用)

### 在私人助手对话里更改员工工具授权

**已确认（10）。** 助手列出团队、员工和工具授权的增减，本人在原对话核对确认后生效。 [原工具卡](evidence/conversation-object-receipts.md) · [B2 资源修改授权](../../../../docs/architecture/core/b2-authorization/resource-authorization.md#编辑自己与扩大权限分开)

### 从原工具行查看私人助手的文件操作

**已确认（13）。** 本人从原对话的文件工具行展开时，向原 Node 读取当次内容。平台保存状态，Node 离线时提示重连。 [已定的 Shell 详情范围](../../../../docs/architecture/core/b7-observability/agent-observability.md#查看私人助手的-shell-调用)

### 从私人助手对话创建项目

**已确认（11）。** 助手在原对话列出项目和拟加入成员，本人确认后创建，并从原消息回执打开实际项目。 [项目成员](../../../../docs/architecture/modules/c6-projects.md#成员参与团队和负责人) · [原项目工具的两处回执](evidence/conversation-object-receipts.md#两处显示怎样验收)

### 员工档案的工作日志

**已确认（22）。** 保留员工工作日志页签和日期浏览，使用该员工已有的任务、验收和成果；额外的日结模型调用及群消息正文读取后置。 [记忆归属](../../../../docs/architecture/core/b4-context/memory-sources.md) · [T06 工作日志迁移范围](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t06)

### 永久清除团队时的 Node 数据

原 `TeamPurgeImpact.tsx` 提供目标及影响预览。2026-12-02，项目负责人确认「这三条都按建议来」的第 3 条，采用 [C1 平台内清除范围](../../../../docs/architecture/modules/c1-workspaces-and-teams.md#永久清除团队的数据范围)。将 Node 上的文件留给本人处理，避免清除平台记录时连带删除工作目录。[影响预览与确认后的验收](evidence/archived-team-impact.md)

## 从团队移出普通技能

**已确认（23）。** 可解除某个团队采用普通技能的关系，停止新调用。固定版原件、历史记录及其他团队的使用权保留。 [产品用词](../../../../docs/product/concepts/resources-and-versions.md) · [两团队的同版技能](evidence/team-extensions.md#同一版技能从哪个团队打开)
