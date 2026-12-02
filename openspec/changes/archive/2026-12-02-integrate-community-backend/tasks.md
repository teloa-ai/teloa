# 社区版后端实施与联验任务

依赖与批次出口见[重构总计划](../../../../docs/architecture/foundation/a7-refactor-plan/index.md)。每批在交付实际接口时一并提交契约测试、对应用户操作说明和本批正常/异常证据，按项目约定签署 Git 提交。[前端逐页任务](../2026-12-02-migrate-workbench-interface/tasks.md)只在原变更勾选，本文记录其与后端的交接。任务勾选代表未来实际完成。

## 1. R01 工程骨架交接

- [x] 1.1 从[已有 13 项任务](../2026-11-25-establish-execution-skeleton/tasks.md)和 [SK-01 至 SK-08](../2026-11-25-establish-execution-skeleton/acceptance.md)接收可运行的骨架。独立复查干净安装中真实流式回复、本人批准前后零/一次写入、断线核对、Temporal 历史重放及整组内存采样。记录能供下一批复用的契约、版本和样本，以及前端已走到的操作。

## 2. R02 团队与资源准备

- [x] 2.1 接通官方目录、文件预检、选资源和整包另建。校验来源、摘要和依赖，在同号中断、同号改参、新版另建三种情况下对比团队号、采用版本和已有实例数量。[团队资源准备](specs/team-resource-provisioning/spec.md) · [签名目录与版本联验](verification.md#r02-原官方目录与版本适配--2026-11-22) · [导入回执迟到与版本另建](../2026-12-02-migrate-workbench-interface/evidence/team-package-editions.md)
- [x] 2.2 建立团队、员工、默认容器、账号/模型/凭据绑定与准备状态，从市场、团队和设置页用同包两团队验证各自的连接、独立授权、暂停与启用。选用只含资料或模板的包验证零来源。[R02 验收](../../../../docs/architecture/foundation/a7-refactor-plan/team-preparation.md)
- [x] 2.3 提供团队、事实来源、固定版本和发生时间可未知的公开契约，准备相同外部编号、重复事件和时间未知的合成数据。让采集端与计划端各从自己的接口读回同一组标识，作为 R03/R04 的共同输入。[领域契约](../../../../docs/architecture/core/b0-domain-contract.md)

## 3. R03 业务数据、证据与查询

- [x] 3.1 接上首包所用的一种可回查来源，按团队、记录类型、来源实例提供同步进度和版本历史。用两个来源同号、中断后回查、普通缺失与来源明确撤回验证游标和当前记录数量。[业务记录](specs/business-record-tracking/spec.md) · [来源对账](verification.md#r03-来源对账--2026-11-22)
- [x] 3.2 接通证据存取与受控文件交付。实际中断再续传、发送重复分块和错误摘要，验证越权读取被拒、已提交报告的版本引用可追溯。[R03 验收](../../../../docs/architecture/foundation/a7-refactor-plan/business-data.md) · [报告与文件实测](verification.md#r03r04-正式报告与固定证据--2026-11-22)
- [x] 3.3 提供包驱动的记录查询、视图和看板下钻，从业务页用两个可见范围及两套不同的字段定义核对聚合与明细。向 R05 交付同一事实版本及覆盖证据。[记录与看板规范](specs/business-record-tracking/spec.md) · [实测记录](verification.md#r03-看板来源范围和证据--2026-11-22)

- [x] 3.4 接通 [C8 本地录入及业务修改](../../../../docs/architecture/modules/c8-business-data/record-storage.md)。在零外部来源的团队核对本人录入、固定版本、同请求重试、冲突草稿、看板与明细；分别验证员工直接录入权和待本人采用的业务修改。[本人写入、看板与冲突的实测](verification/local-business-records.md) · [员工新增、归档收尾与撤权](verification/employee-record-entry.md) · [待采用的本地更正与整组过期](verification/business-record-changes.md)

3.1 也覆盖了独立团队 Node 的手动同步、断线补读及[关闭浏览器后的周期采集](verification.md#r03-后台周期采集--2026-11-22)。5.3 继续验证团队包定义的补证与看板。

## 4. R04 任务、计划、批准与按版验收

- [x] 4.1 在 R01 编排上实现按次运行的后台任务、调度、并发排队、额度、暂停和恢复。重放真实 Workflow 历史，检查在途状态、总额度和各次模型调用。已关闭流程的长期记录从业务库读取。[定时计划与时区实测](verification.md#r04-无数据源的定时计划--2026-11-22) · [额度与用量](verification.md#r04-多项工作额度与用量回执--2026-11-22)
- [x] 4.2 接受 R02 事实或网页交办，应用计划与来源的生效点及团队声明的业务轮次。交换网页和条件事件的到达顺序，回放迟到、重复、暂停期间与未知时间样本，检查任务数及应由用户选取的补办项。[按轮次办理](specs/versioned-work-delivery/spec.md) · [实际联验](verification.md#r04-网页与计划交办--2026-11-22)
- [x] 4.3 接好业务批准、首包所需的外部写入与按原关联号查询结果的能力。从「需要你」办理拒绝、过期和批准，重试通知并在写入后断线。比较原目标的独立回执，确认改参被拒、已发生的写入不会再发。[R04 验收](../../../../docs/architecture/foundation/a7-refactor-plan/tasks-and-plans.md) · [团队应用回执实测](verification.md#r04-团队应用批准与回执核对--2026-11-22)
- [x] 4.4 按工作归属验证唯一验收方、退回和修订版。用无权验收和原任务两次提交验证报告版本、状态、依据及来源页一致，作为 R05 的交付接口。[按版本交付](specs/versioned-work-delivery/spec.md) · [指定员工与自动核验实测](verification.md#r04-团队-node-提交与验收--2026-11-22)

## 5. R05 首个可用的安全运营闭环

- [x] 5.1 用新架构制作并随发行提供一份正式团队包及虚构示例。按同一摘要验证断网首次打开和添加正式团队，接通可回查来源后比较示例与实际数据。用另一份通用资源包确认平台无安全运营专属规则。[断网开箱实测](verification.md#r05-断网开箱与同包另建--2026-11-22)
- [x] 5.2 在真实链路验证来源回查、第二个来源首次接入和网页/计划双入口派活，再以已配置的目标核对本人批准与断线后的唯一建单，同时跑无工单连接的分支。[来源、派活与独立回执](verification.md#r05-来源派活与原工单回执--2026-11-22)
- [x] 5.3 从看板下钻至已接受的报告和固定证据，逐个办理部分补证、补齐验收和明确结束追补。独立复核 A7 五个场景及前端第 2 组的实际操作。[首个可用里程碑复核](verification.md#r05-首个可用里程碑复核--2026-11-22)

## 6. R06 助手、知识与协作

- [x] 6.1 提供群成员、项目负责人、跨团队交接及事件通知。通过退群再加入、负责人移除、交接只发送指定内容、仅获授权的工具代批验证来源与待办。[协作上下文](specs/collaboration-context/spec.md) · [群、项目、交接和代批联验](verification/pre-release-review.md#r06-协作与工具代批) · [归档收尾与恢复](verification.md#2026-11-23--r06-归档期间收尾与恢复接活)
- [x] 6.2 提供资料版本、检索、记忆来源及成果发布。用两团队验撤权前后的搜索、补读和 Agent 上下文，验证没有可选记忆组件时基础链路可用。[资料授权与任务引用](verification.md#2026-11-23--r06-资料授权任务引用和团队改稿) · [记忆来源](verification.md#2026-11-23--r06-私人员工和项目记忆) · [定向发布与副本撤回](verification.md#2026-11-23--r06-定向发布与副本撤回) · [定稿自动发布](verification.md#2026-11-23--r06-项目定稿自动发布) · [从消息保存资料](../2026-12-02-migrate-workbench-interface/evidence/message-materials.md) · [可见索引的状态与重建](../2026-12-02-migrate-workbench-interface/evidence/keyword-index.md)
- [x] 6.3 接通助手草拟、用户核对、团队资源预览/采用/导出和部署内的个人偏好。从编辑页核对取消与重试、从接收端核对可分发定义与选中资料，凭据和实际授权留在原部署。[12 类资源分工](../../../../docs/architecture/entrypoints/workbench-migration/package-ownership.md) · [资源起草、采用及独立部署接收](verification/resource-authoring.md) · [设置与员工执行](verification.md#r06-本人基本设置与员工执行) · [团队显示设置、下钻与权限](verification/team-presentations.md)。
- [x] 6.4 接好四类平台辅助调用并按实际归属记账。对比仅有 Node 凭据、来源撤权、同一尝试重复回执以及每日简报重新投递时的可见范围、用量和原任务号。[平台辅助模型实测](verification.md#2026-11-23--r06-平台辅助模型与简报投递)
- [x] 6.5 在项目简报接入「不做什么」的独立字段。验证两个设备编辑时的版本冲突、原保存回执、同一员工在两个项目的对话内容，以及团队 Node 实际收到的任务约束。[项目管理定稿](../../../../docs/product/concepts/project-management.md#项目简报扩充) · [实际验收](../2026-12-02-migrate-workbench-interface/evidence/project-background.md#单独记录项目不做的事项)
- [x] 6.6 接通项目里程碑安排、选择任务归属、本人验收、调整申请和项目复盘。验收单里程碑与多里程碑、阶段成果与项目最终成果的状态、调整申请采纳后的版本，以及复盘经验经本人确认再进入资料或记忆。[C6 项目](../../../../docs/architecture/modules/c6-projects.md#直接对话和项目调整) · [安排与任务归属](verification/project-milestone-plan.md) · [阶段成果与本人验收](verification/project-milestone-delivery.md) · [项目设置调整](verification/project-adjustment.md) · [复盘提交与核对](verification/project-retrospective.md)

## 7. R07 环境、工具、扩展与运行诊断

- [x] 7.1 接通两种本机启动方式、配对、环境和目录选取。用个人电脑、助手容器与两个团队容器验证终端身份，切换目标后按原执行核对，检查真实宿主的首次提示。[对话选择与执行目录](verification.md#2026-11-23--r07-对话选择与实际执行目录) · [pnpm 和 Compose 实测](verification.md#2026-11-23--r07-本机-pnpm-启动与团队容器) · [Compose 配对宿主实测](verification.md#2026-11-23--r07-从工作台配对-compose-宿主)
- [x] 7.2 接工作台的文件树、预览和双向终端。六个标签页加一个慢终端，检查回压、撤权、掉线、文件目标与 SSE 补读，再在支持的 WS/WSS 组合核对身份和连接方向。[配对环境文件实测](verification.md#2026-11-23--r07-配对环境的文件浏览) · [交互终端实测](verification.md#2026-11-23--r07-工作台交互终端)
- [x] 7.3 接好应用、CLI、MCP 和技能的准备与运行，验证独立调用授权、隔离失败及撤权后的工具可用性。切换受支持的 Node/DSH 组合，重跑平台的既有公开契约。[环境能力](specs/environment-capability-binding/spec.md) · [私人主聊的文件和 Shell](verification.md#r07-私人主聊的文件和-shell-工具) · [组件版本与旧协议重连](verification.md#r07-已配对环境的组件版本) · [平台主动连接时的员工与助手报告](verification/listening-assigned-work.md) · [任务模板的固定版内容技能](verification/task-skills.md) · [技能目录导入](../2026-12-02-migrate-workbench-interface/evidence/local-skill-import.md) · [团队采用与跨部署技能引用](verification/local-skill-adoption.md) · [远程 MCP 清单与员工授权](verification/remote-mcp-inventory.md) · [MCP 业务动作的批准与原目标核对](verification/remote-mcp-actions.md) · [确认团队连接与跨团队接收](../2026-12-02-migrate-workbench-interface/evidence/custom-mcp-applications.md) · [团队资源的采用与环境状态](../2026-12-02-migrate-workbench-interface/evidence/team-extensions.md) · [同一平台更换 DSH](verification/dsh-engine-upgrade.md) [团队技能程序的文件与许可](../2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md) · [团队应用 OAuth 登录与续期](verification/application-oauth.md) · [受管工具的实际隔离与回收](verification/managed-tool-isolation.md) · [暂缓范围](../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围) · [本批交付核对](verification.md#团队受管工具交付核对)
- [x] 7.4 从设置页配置主模型和模型请求退避，关联平台用量、操作记录与 Node 诊断。模拟限流、同一尝试重复回报及用量缺失，按执行号核对结果和可见轨迹。[请求和诊断实测](verification.md#2026-11-23--r07-逐次模型请求与执行诊断)

## 8. R08 官方入口与工作台联验

- [x] 8.1 接入外部 API 和 SDK。用两个调用方查相同工作号，验证身份与限额、幂等受理、直接交付和需本人验收两种开放时点、旧版补取及签名回调重投。[按版本交付](specs/versioned-work-delivery/spec.md) · [已定场景联验](verification/external-employee-work.md)
- [x] 8.2 完成网页语音、助手小窗与无工具侧聊。从手机录音、修改、取消各做一次，验证原音处置和原草稿。从终端发起侧聊，关闭再打开并仅选一段带回。检查工具执行次数为零。[R08 验收](../../../../docs/architecture/foundation/a7-refactor-plan/entrypoints.md) · [消息和文件选段](verification.md#2026-11-23--r08-从消息与文件发起私人侧聊) · [终端选段](verification.md#2026-11-23--r07-工作台交互终端) · [跨页助手小窗](verification.md#2026-11-23--r08-助手小窗续写主聊) · [手机与桌面本地转写](verification.md#2026-11-23--r08-网页语音回到原草稿) · [手机口述编号及终端侧聊选段](verification/voice-and-terminal-return.md)
- [x] 8.3 接收[逐页变更](../2026-12-02-migrate-workbench-interface/tasks.md)按 53 行登记的来源、截图、真实回执和条件入口状态。独立核对五项日常工作在桌面键盘与手机读屏均可完成，记录工作台构建与平台可独立启动、十种语言和首屏实测。[页面交接](../../../../docs/architecture/foundation/a7-refactor-plan/workbench-handoffs.md) · [员工单聊及项目成员入口](verification/employee-dialogues.md) · [桌面与手机的五项工作](../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md) · [已登录首页实测](../2026-12-02-migrate-workbench-interface/evidence/first-screen.md) · [M01–M07 市场交接](../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/library-market-settings.md#市场) · [S01–S10 设置交接](../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/library-market-settings.md#设置)

## 9. R09 正式社区版交付

- [x] 9.1 固定社区版依赖、组件及数据库结构版本，从无旧数据的本机 pnpm、本机 Compose 和服务器 Compose 按正式开箱清单逐项复验，发布清单列出实际验证的系统与组合。[R09 验收](../../../../docs/architecture/foundation/a7-refactor-plan/release.md) · [本机两套安装的版本实测](verification/release-versions.md) · [同一发行包的三种开箱及版本清单](verification/release-first-use.md#48a74138-的三种空安装) · [从源码包安装](verification/community-source-package.md) · [首页空态、团队目录与首次交办](../2026-12-02-migrate-workbench-interface/evidence/first-work.md)
- [x] 9.2 在独立安装演练恢复全实例、内容、Node 数据、配置与凭据。对照业务记录、在途流程、Node 和原目标回执，记录恢复点、可恢复项和未知结果。为后续相邻正式版本留下升级起点。[A7 升级与恢复](../../../../docs/architecture/foundation/a7-upgrade-and-recovery.md) · [独立安装的冷备还原实测](verification/cold-recovery.md) · [兼容程序切换](verification/cold-recovery.md#在同一套数据上来回切换兼容候选) · [数据库迁移后的恢复](verification/cold-recovery.md#数据库已迁移时恢复升级前的快照)
- [x] 9.3 清理已替代的旧模块、入口、注册、依赖、部署接线及测试，自干净检出验证构建和主要链路。逐项对照审查复用记录与允许的引擎边界。[A7 重构边界](../../../../docs/architecture/foundation/a7-reconstruction-boundary.md) · [旧包清理实测](verification/legacy-package-retirement.md#重构分支移除旧源码与入口) · [复用出处](verification/legacy-package-retirement.md#旧部件去向)
- [x] 9.4 由独立开发者或 CI 复验本变更五份增量规范与各批证据，核对使用说明和实际组合，运行质量与规范检查，将差异、未验证项和签署提交号登记在[验证记录](verification.md#r09-独立交付复核--2026-12-02)。[社区回归与正式安装](verification/release-c0c427b3.md)

## Workflow follow-up

- 全部适用要求实施并验证后，按[开发流程](../../../../docs/development-workflow.md)同步实际符合的规范并归档。骨架和逐页变更各自循原任务收口。
- 某个变更先归档时，把总计划及其他活动变更中的链接指向实际归档位置，核对原任务号及证据仍可打开。
