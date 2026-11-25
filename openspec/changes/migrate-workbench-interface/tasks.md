# 工作台逐页迁移任务

本表追踪未来的实现。[逐页清单](../../../docs/architecture/entrypoints/workbench-migration/index.md)中的每一行都有验收操作。骨架和首个可用里程碑可先验其中的必要流程，整行尚有操作未验时记录已覆盖的部分。此后按依赖开展第 3、4 组，各组可以分批交付。功能是否启动以正式实施条件为准。

## 1. 固定迁移来源和公共契约

按[53 项页面与后端交接表](../../../docs/architecture/foundation/a7-refactor-plan/workbench-handoffs.md)定位每个原入口所需的服务和联验批次。

- [ ] 1.1 按[当前 UI 基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)生成页面和动态插槽的可达源码清册，记录原入口、文件、依赖、条件及目标文件。为各行取桌面/窄屏原图和操作样本，核对 11 个视图键、设置和条件入口。[原入口索引](../../../docs/architecture/entrypoints/workbench-migration/index.md) · [已核对的源码及仍需取样的范围](evidence/source-inventory.md)
- [ ] 1.2 按[固定 DSH 源码](../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)迁入各批实际使用的 TS/TSX、样式、素材、翻译和许可，逐项核对包版本和界面补丁。用构建输入和导入限制检查独立工作台的闭包，断开 DSH 宿主后能挂载对应页面。保留目的文件清册。
- [ ] 1.3 按[平台接口分工](../../../docs/architecture/entrypoints/workbench-migration/platform-interfaces.md)为即将迁移的页面确定请求/响应、权限、版本、失败与重试。由各领域公开入口提供契约，旧前端调用只用于核对行为。用成功、越权和数据过程中的离线样本验证页面状态。

## 2. 接入工程骨架及首个可用里程碑

- [x] 2.1 与[工程骨架 SK-01 至 SK-06](../archive/2026-11-25-establish-execution-skeleton/acceptance.md)共用原外壳、首次登录、助手输入/回复、工具审批及断线恢复。[七个入口的验收步骤](evidence/skeleton-pages.md)列出模拟与真实链路、界面对照、回执和逐页剩余范围。
- [x] 2.2 按[安全运营首次交付](../../../docs/teams/security-operations/workflow.md)串起包预览/另建团队、告警回查、记录/证据、调查任务、本人批准、看板下钻。逐步在 M01–02、T03–05、B01–04/B07、W03–05、L04 行留下原入口和实际对象回执。核对一次真实外部效果，仓库内只存可公开的合成样本和脱敏证据。[逐步操作与回执](evidence/first-delivery-pages.md)
- [x] 2.3 用同一包的两个团队、一个无数据源包、两个独立来源和断网虚构示例执行[团队包职责验收](../../../docs/architecture/entrypoints/workbench-migration/package-ownership.md)。核对 12 类资源哪些可分发、哪些须重新绑定、哪些数据留在部署内，以及看板数字和明细是否一致。[四种情形的实际结果](verification.md#第-2-组团队包职责联验--2026-11-22)

## 3. 全量页面分批接入

- [ ] 3.1 迁入[工作台 W01–W09](../../../docs/architecture/entrypoints/workbench-migration/work.md)，补齐目录、搜索、需要你、任务详情/交接、计划与历史、API 交付和草稿创建。在列表、详情和来源页交叉核对状态，重复提交无额外动作。[W01 全局搜索、返回原位与撤权](evidence/workspace-search.md) · [六项主导航和侧栏固定页](evidence/team-directory.md) · [W02 首次使用与团队起草](evidence/first-work.md) · [W06 日历排期与暂停状态](evidence/plan-schedule-summary.md) · [W06 交接负责员工](evidence/plan-handoffs.md) · [W07 历史事项预览和补办](evidence/plan-history-preview.md) · [W04、W06 筛选和返回](evidence/work-directory-navigation.md) · [W04 已选项目中的交办](evidence/project-task-entry.md)
- [ ] 3.2 迁入[对话 C01–C09](../../../docs/architecture/entrypoints/workbench-migration/conversations.md)，覆盖主聊、协作群、草拟回复、小窗/侧聊及文件、终端、语音转写和可见轨迹。核对目标切换、源权限、离线补读，以及慢终端与六标签页共享事件流。[C01 目录检索、定位和任务来源](evidence/conversation-directory.md) · [目录分组跨设备联验](evidence/dialogue-folders.md) · [普通对话改名和归档](evidence/conversation-management.md) · [员工单聊及项目成员入口](../integrate-community-backend/verification/employee-dialogues.md) · [C09 原群消息的私人回复草稿](evidence/group-reply-drafts.md) · [会话及执行诊断下载](evidence/conversation-diagnostics.md) · [员工回复的来源](evidence/dialogue-material-sources.md) · [停止原执行](evidence/conversation-stop.md) · [C05 文件树刷新与暂停](evidence/environment-file-tree.md)
- [ ] 3.3 迁入[项目、团队与员工 T01–T07](../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md)，在目录、详情、引用抽屉和个人偏好间完整往返。验证跨团队项目成员、不同团队员工身份、权限与配置不串用。[T01 项目目录、筛选和进度](evidence/project-directory.md) · [T03 目录、名册和同名员工](evidence/team-directory.md) · [T04 员工档案、职责版本与对话身份](evidence/employee-profiles.md) · [档案中的电脑和工作邮箱](evidence/employee-device-entries.md) · [名册待办筛选](evidence/team-directory.md#按员工状态筛选) · [档案内的工作、协作和能力](evidence/employee-profile-activity.md) · [招募及选择团队](evidence/employee-hiring.md) · [T06 员工待交接工作](evidence/employee-responsibilities.md) · [员工暂停与恢复](evidence/employee-status.md) · [退役、在办工作与原回执](evidence/employee-retirement.md) · [T02 项目的固定资料](evidence/project-materials.md) · [T02 项目成员对话和重取原草稿](evidence/project-conversations.md)
- [ ] 3.4 迁入[业务 B01–B07](../../../docs/architecture/entrypoints/workbench-migration/business.md)及制作、导出、处置页。用不同字段和动作的团队定义检验通用渲染，分别核对来源明确撤回、查不到、重试、预览取消和查询失败。[B06 看板模板版本比较与恢复预览](evidence/dashboard-template-review.md) · [B01 与 W03 审阅台账修改](evidence/record-change-review.md) · [B01 台账选项与看板筛选](evidence/record-choices.md) · [B01 从台账打开固定版关联记录](evidence/record-references.md) · [B04 业务任务清单和定稿](evidence/business-task-list.md) · [B03 卡片布局与固定版本下钻](evidence/dashboard-layout.md) · [B03 日期范围与缺口](evidence/dashboard-time-range.md) · [分类统计与时间趋势](evidence/dashboard-groups.md) · [数值指标与参与计算的记录](evidence/dashboard-measures.md)
- [ ] 3.5 迁入[资料和成果 L01–L04](../../../docs/architecture/entrypoints/workbench-migration/library.md)，验证目录/收藏、编辑冲突、资料引用、来源撤权以及 Node 临时文件和已发布版本的不同读取结果。[L01 目录、收藏与最近访问](evidence/material-library.md) · [L03 消息选段与原消息](evidence/message-materials.md) · [检索命中与固定原文](evidence/retrieval-excerpts.md) · [员工资料批量加入检索](evidence/employee-search-batch.md) · [检索管理与试搜](evidence/keyword-index.md) · [L02 原消息和关联工作的引用去向](evidence/material-usage.md) · [L04 从群消息和成果目录打开副本](evidence/group-published-artifacts.md)
- [ ] 3.6 迁入[市场 M01–M07](../../../docs/architecture/entrypoints/workbench-migration/market.md)，覆盖官方和本地两个入口、选资源、整包另建、单项准备、资源使用位置和扩展管理。公开评价保留界面，首版验关闭条件与目录独立可用。其他暂缓项按登记条件查验。[M07 评价原界面和正式市场的关闭条件](evidence/market-reviews.md) · [市场分类、保存冲突与目录筛选](evidence/market-categories.md) · [M04 独立技能的目录导入与读取](evidence/local-skill-import.md) · [团队 MCP 连接与员工授权](../integrate-community-backend/verification/remote-mcp-inventory.md) · [工作台批准与目标回执](../integrate-community-backend/verification/remote-mcp-actions.md) · [创建、分享与团队采用 MCP 应用](evidence/custom-mcp-applications.md) · [各团队的应用、技能及扩展安装记录](evidence/team-extensions.md) · [团队包版本、员工模板比较与导入回执](evidence/team-package-editions.md) [M04 固定版程序许可](evidence/skill-program-permissions.md)
- [ ] 3.7 迁入[设置和条件页 S01–S10](../../../docs/architecture/entrypoints/workbench-migration/settings.md)。逐节验证可见状态和实际归属，覆盖访客外壳、本人资料、供应商/本地模型、凭据、环境、检索、组件、市场分类和可选接入。未开放服务不应被界面当作可用。[S02 显示设置和关于](evidence/display-settings.md) · [快捷键与实际命令](evidence/workbench-shortcuts.md) · [市场分类、保存冲突与目录筛选](evidence/market-categories.md) · [会话及执行诊断下载](evidence/conversation-diagnostics.md) · [平台与所选环境的组件状态](evidence/component-status.md) · [设备配对、语音设置与员工电脑对照](evidence/optional-voice-and-device-interfaces.md) · [IM 渠道设置与配对提示](evidence/optional-messaging-settings.md) · [员工和助手通话条](evidence/voice-call-panel.md) · [S10 浏览器提示和右栏详情](evidence/inspection-views.md) · [固定版 DSH 轨迹视图](evidence/trajectory-views.md) · [S06 检索模型的确认与首版入口](evidence/retrieval-model-settings.md) · [S03 本地模型与执行环境](evidence/local-model-environments.md) · [S04 通用凭据和连接引用](evidence/credential-connections.md)

## 4. 逐页验收与交付

[按页查实际验收](evidence/source-inventory.md#按页查实际验收)可定位全部 53 行对应的操作和回执。

- [ ] 4.1 对每行留存来源/版本、主题语言、数据与入口、迁前迁后截图、关键动作与真实回执、失败/恢复、差异及依据。覆盖刷新和深链、键盘焦点及窄屏返回。按 [D1](../../../docs/architecture/entrypoints/d1-web-workbench.md)用桌面纯键盘和手机读屏办完五项日常工作，实测首屏。[五项操作与回执](evidence/daily-work-accessibility.md) · [首屏计时与传输量](evidence/first-screen.md)
- [ ] 4.2 清点全部行、间接依赖和条件面板。已启用、仅迁入源码、待功能启动、有差异待确认分别登记，首批骨架证据只用于其已验步骤。对照 [A6](../../../docs/architecture/foundation/a6-rewrite-package-boundaries.md)验证无旧包/DSH 浏览器运行依赖。旧前端清理随整体重写收尾另验。
- [ ] 4.3 由另一位开发者或独立 CI 从正式入口复验对应契约、浏览器操作、可访问性、构建与质量检查。更新[验证记录](verification.md)、对应架构及使用说明，实际符合的增量规范再同步、归档。用签署的 Git 提交交付，记录命令、版本、未验证项和提交编号。
