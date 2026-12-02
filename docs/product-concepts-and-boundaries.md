# 产品概念与边界梳理

这里是 Teloa 产品设计的正式入口。下列专题保存产品条款原文、章节编号和确认依据。[定稿摘要](product-concepts-summary.md)适合快速定位，要实现某项行为时，再查对应条款和后续决定。

## 本文约定

- 「已定」表示用户确认的产品行为。历史实现、调研和当时提出的备选方案按各自标注阅读。
- 术语条目说明名称、定义、相邻概念、旧称及代码标识。文中的旧代码名和实现数量来自 2026-11-14 对 `ccfdb5eb` 的盘点，有单独标注日期的按其基线阅读。改名和重构按[架构设计](architecture-design.md)与[开发流程](development-workflow.md)落实。
- 用户流程按用户要做的事整理，供入口设计和用户文档参考。首页以 [6.2 开箱约定](product/community-edition.md#62-开箱内容已定) 为准。术语定稿后，同步到文档站《界面用词对照》和界面用词测试。
- 遇到新旧记录不一致，沿[产品决议](product/decisions/architecture-alignment.md)查明哪项决定已被替代。运行能力以对应变更的验证记录为准。

## 入门与工作流程

- [产品原则与定稿摘要](product/principles.md)
  - <a id="74-第-1-样产品原则已定"></a>[7.4 第 1 样：产品原则](product/principles.md#74-第-1-样产品原则已定) · <a id="74-第-2-样定稿摘要已汇总以已定原文为准"></a>[7.4 第 2 样：定稿摘要（已汇总，以已定原文为准）](product/principles.md#74-第-2-样定稿摘要已汇总以已定原文为准)
- [从用户要做的事找到入口](product/user-workflows.md)
  - <a id="3-使用决策图v01已定"></a>[3. 使用决策图](product/user-workflows.md#3-使用决策图v01已定)
  - <a id="31-我想"></a>[3.1 我想……](product/user-workflows.md#31-我想)
  - <a id="32-交给谁"></a>[3.2 交给谁](product/user-workflows.md#32-交给谁)
  - <a id="33-导航"></a>[3.3 导航](product/user-workflows.md#33-导航)
  - <a id="34-在对话里改资源已定"></a>[3.4 在对话里改资源](product/user-workflows.md#34-在对话里改资源已定)
- [社区版开箱与部署](product/community-edition.md)
  - <a id="本地和云端部署互通"></a>[本地和云端部署互通](product/community-edition.md#本地和云端部署互通)
  - <a id="6-社区版开箱内容议题-6已定"></a>[6. 社区版开箱内容（议题 6，已定）](product/community-edition.md#6-社区版开箱内容议题-6已定)
  - <a id="61-现在的样子"></a>[6.1 旧版开箱情况](product/community-edition.md#61-旧版开箱情况)
  - <a id="62-开箱内容已定"></a>[6.2 开箱内容](product/community-edition.md#62-开箱内容已定) · <a id="从示例团队开始正式工作"></a>[从示例团队开始正式工作](product/community-edition.md#从示例团队开始正式工作) · <a id="网页工作台的首批验收"></a>[网页工作台的首批验收](product/community-edition.md#网页工作台的首批验收) · <a id="网页语音输入"></a>[网页语音输入](product/community-edition.md#网页语音输入)
- [功能取舍与参考依据](product/feature-scope.md)
  - <a id="5-参考产品对比议题-11已定"></a>[5. 参考产品对比（议题 11，已定）](product/feature-scope.md#5-参考产品对比议题-11已定)
  - <a id="51-三个产品的思路"></a>[5.1 三个产品的思路](product/feature-scope.md#51-三个产品的思路)
  - <a id="52-和-teloa-对照"></a>[5.2 和 Teloa 对照](product/feature-scope.md#52-和-teloa-对照) · <a id="员工电脑"></a>[员工电脑](product/feature-scope.md#员工电脑)
  - <a id="53-要加的已定8-项都做"></a>[5.3 要加的（已定，8 项都做）](product/feature-scope.md#53-要加的已定8-项都做)
  - <a id="54-要舍的已定"></a>[5.4 要舍的](product/feature-scope.md#54-要舍的已定)
  - <a id="55-不跟的"></a>[5.5 不跟的](product/feature-scope.md#55-不跟的)
- [重构边界、功能调整与准备流程](product/reconstruction.md)
  - <a id="4-后续议题"></a>[4. 重构与功能调整](product/reconstruction.md#4-重构与功能调整)
  - <a id="41-本次重构边界与新架构目标"></a>[4.1 本次重构边界与新架构目标](product/reconstruction.md#41-本次重构边界与新架构目标)
  - <a id="42-讨论中定下的功能改动"></a>[4.2 讨论中定下的功能改动](product/reconstruction.md#42-讨论中定下的功能改动)
  - <a id="43-议题-5准备流程要不要一键安装已定"></a>[4.3 议题 5：准备流程要不要一键安装](product/reconstruction.md#43-议题-5准备流程要不要一键安装已定)

## 核心概念

- [团队、对话与工作](product/concepts/teams-and-work.md)
  - <a id="2-核心术语表v01"></a>[2. 核心术语表](product/concepts/teams-and-work.md#2-核心术语表v01)
  - <a id="21-业务团队"></a>[2.1 业务团队](product/concepts/teams-and-work.md#21-业务团队)
  - <a id="22-通用团队"></a>[2.2 通用团队](product/concepts/teams-and-work.md#22-通用团队)
  - <a id="23-未加入团队的资源"></a>[2.3 未加入团队的资源](product/concepts/teams-and-work.md#23-未加入团队的资源)
  - <a id="24-项目负责人"></a>[2.4 项目负责人](product/concepts/teams-and-work.md#24-项目负责人)
  - <a id="25-对话"></a>[2.5 对话](product/concepts/teams-and-work.md#25-对话)
  - <a id="26-任务"></a>[2.6 任务](product/concepts/teams-and-work.md#26-任务)
  - <a id="27-项目"></a>[2.7 项目](product/concepts/teams-and-work.md#27-项目)
  - <a id="28-协作群"></a>[2.8 协作群](product/concepts/teams-and-work.md#28-协作群)
  - <a id="29-持续计划"></a>[2.9 持续计划](product/concepts/teams-and-work.md#29-持续计划)
- [项目管理中的五个概念](product/concepts/project-management.md)
  - <a id="210-可借用的项目管理概念"></a>[2.10 可借用的项目管理概念](product/concepts/project-management.md#210-可借用的项目管理概念) · <a id="项目简报扩充"></a>[项目简报（扩充）](product/concepts/project-management.md#项目简报扩充) · <a id="里程碑"></a>[里程碑](product/concepts/project-management.md#里程碑) · <a id="验收标准"></a>[验收标准](product/concepts/project-management.md#验收标准)
  - <a id="调整申请"></a>[调整申请](product/concepts/project-management.md#调整申请) · <a id="复盘"></a>[复盘](product/concepts/project-management.md#复盘)
- [使用者、助手和员工](product/concepts/people-and-identity.md)
  - <a id="211-谁在干活"></a>[2.11 谁在干活](product/concepts/people-and-identity.md#211-谁在干活) · <a id="你"></a>[你](product/concepts/people-and-identity.md#你) · <a id="teloa-助手"></a>[Teloa 助手](product/concepts/people-and-identity.md#teloa-助手) · <a id="ai-员工"></a>[AI 员工](product/concepts/people-and-identity.md#ai-员工)
  - <a id="分身已取消并入-teloa-助手"></a>[分身（已取消，并入 Teloa 助手）](product/concepts/people-and-identity.md#分身已取消并入-teloa-助手) · <a id="执行小组执行助手"></a>[执行小组、执行助手](product/concepts/people-and-identity.md#执行小组执行助手)
  - <a id="214-多用户与多租户预留"></a>[2.14 多用户与多租户（预留）](product/concepts/people-and-identity.md#214-多用户与多租户预留)
- [技能、应用、平台扩展与审批](product/concepts/skills-applications-and-approval.md)
  - <a id="212-技能应用和扩展"></a>[2.12 技能、应用和扩展](product/concepts/skills-applications-and-approval.md#212-技能应用和扩展) · <a id="技能"></a>[技能](product/concepts/skills-applications-and-approval.md#技能) · <a id="应用"></a>[应用](product/concepts/skills-applications-and-approval.md#应用) · <a id="连接"></a>[连接](product/concepts/skills-applications-and-approval.md#连接)
  - <a id="账号"></a>[账号](product/concepts/skills-applications-and-approval.md#账号) · <a id="工具"></a>[工具](product/concepts/skills-applications-and-approval.md#工具) · <a id="平台扩展"></a>[平台扩展](product/concepts/skills-applications-and-approval.md#平台扩展) · <a id="渠道"></a>[渠道](product/concepts/skills-applications-and-approval.md#渠道)
  - <a id="对外接口"></a>[对外接口](product/concepts/skills-applications-and-approval.md#对外接口)
  - <a id="213-审批原则已定"></a>[2.13 审批（原则已定）](product/concepts/skills-applications-and-approval.md#213-审批原则已定)
- [资料、业务数据与工作台](product/concepts/knowledge-and-business-data.md)
  - <a id="215-资料记忆和成果"></a>[2.15 资料、记忆和成果](product/concepts/knowledge-and-business-data.md#215-资料记忆和成果) · <a id="资料"></a>[资料](product/concepts/knowledge-and-business-data.md#资料) · <a id="附件本地文件工作目录"></a>[附件、本地文件、工作目录](product/concepts/knowledge-and-business-data.md#附件本地文件工作目录) · <a id="记忆"></a>[记忆](product/concepts/knowledge-and-business-data.md#记忆)
  - <a id="成果"></a>[成果](product/concepts/knowledge-and-business-data.md#成果)
  - <a id="216-业务数据看板额度和需要你"></a>[2.16 业务数据、看板、额度和「需要你」](product/concepts/knowledge-and-business-data.md#216-业务数据看板额度和需要你) · <a id="业务数据"></a>[业务数据](product/concepts/knowledge-and-business-data.md#业务数据) · <a id="业务记录记录类型"></a>[业务记录、记录类型](product/concepts/knowledge-and-business-data.md#业务记录记录类型) · <a id="业务数据和业务记录的边界已定"></a>[业务数据和业务记录的边界](product/concepts/knowledge-and-business-data.md#业务数据和业务记录的边界已定)
  - <a id="数据源"></a>[数据源](product/concepts/knowledge-and-business-data.md#数据源) · <a id="业务视图业务动作"></a>[业务视图、业务动作](product/concepts/knowledge-and-business-data.md#业务视图业务动作) · <a id="看板"></a>[看板](product/concepts/knowledge-and-business-data.md#看板) · <a id="业务修改"></a>[业务修改](product/concepts/knowledge-and-business-data.md#业务修改)
  - <a id="执行记录执行过程"></a>[执行记录、执行过程](product/concepts/knowledge-and-business-data.md#执行记录执行过程) · <a id="额度"></a>[额度](product/concepts/knowledge-and-business-data.md#额度) · <a id="需要你"></a>[需要你](product/concepts/knowledge-and-business-data.md#需要你) · <a id="工作台"></a>[工作台](product/concepts/knowledge-and-business-data.md#工作台)
- [资源、版本和状态](product/concepts/resources-and-versions.md)
  - <a id="217-收尾清单已定"></a>[2.17 收尾清单](product/concepts/resources-and-versions.md#217-收尾清单已定)
  - <a id="218-添加版本和状态的用词议题-4已定"></a>[2.18 添加、版本和状态的用词（议题 4，已定）](product/concepts/resources-and-versions.md#218-添加版本和状态的用词议题-4已定)
  - <a id="219-复核时补的词73"></a>[2.19 复核时补的词（7.3）](product/concepts/resources-and-versions.md#219-复核时补的词73) · <a id="工作空间已定"></a>[工作空间](product/concepts/resources-and-versions.md#工作空间已定) · <a id="任务模板已定"></a>[任务模板](product/concepts/resources-and-versions.md#任务模板已定) · <a id="员工模板已定"></a>[员工模板](product/concepts/resources-and-versions.md#员工模板已定)
  - <a id="操作记录已定实施优先级低"></a>[操作记录（已定，实施优先级低）](product/concepts/resources-and-versions.md#操作记录已定实施优先级低) · <a id="通知已定"></a>[通知](product/concepts/resources-and-versions.md#通知已定)

## 产品复核

- [安全运营场景与产品复核](product/review/work-scenarios.md)
  - <a id="7-复核还没讨论到位的地方议题-14讨论中"></a>[7. 产品复核与已定结论](product/review/work-scenarios.md#7-产品复核与已定结论)
  - <a id="71-用安全运营走一遍"></a>[7.1 用安全运营走一遍](product/review/work-scenarios.md#71-用安全运营走一遍)
  - <a id="72-要定的规则claude-提出10-条都已定"></a>[7.2 十项规则及其正式结论](product/review/work-scenarios.md#72-十项规则及其正式结论)
  - <a id="73-还没写进术语表的词claude-提出五个都已定词条在-219"></a>[7.3 已补入术语表的五个词](product/review/work-scenarios.md#73-已补入术语表的五个词)
  - <a id="74-给软件架构设计准备的两样东西claude-提出待讨论"></a>[7.4 产品原则与定稿摘要](product/review/work-scenarios.md#74-产品原则与定稿摘要)
  - <a id="75-这次顺手改掉的前后不一致"></a>[7.5 这次顺手改掉的前后不一致](product/review/work-scenarios.md#75-这次顺手改掉的前后不一致)
  - <a id="76-逐条讨论"></a>[7.6 逐条讨论](product/review/work-scenarios.md#76-逐条讨论)
- [任务验收、交接、归属与状态](product/review/task-acceptance.md)
  - <a id="第-1-条自动派出的任务谁验收已定"></a>[第 1 条：自动派出的任务谁验收](product/review/task-acceptance.md#第-1-条自动派出的任务谁验收已定) · <a id="第-2-条跨团队交接和回流已定"></a>[第 2 条：跨团队交接和回流](product/review/task-acceptance.md#第-2-条跨团队交接和回流已定) · <a id="第-3-条没选团队时对话和任务算哪个团队的已定"></a>[第 3 条：没选团队时，对话和任务算哪个团队的](product/review/task-acceptance.md#第-3-条没选团队时对话和任务算哪个团队的已定) · <a id="第-4-条工作的状态怎么叫已定"></a>[第 4 条：工作的状态怎么叫](product/review/task-acceptance.md#第-4-条工作的状态怎么叫已定)
- [资源共用、员工归属、额度与用户接手](product/review/resources-and-ownership.md)
  - <a id="第-56-条资料能不能几个团队共用共用的东西被一个团队改了怎么办已定"></a>[第 5、6 条：资料能不能几个团队共用，共用的东西被一个团队改了怎么办](product/review/resources-and-ownership.md#第-56-条资料能不能几个团队共用共用的东西被一个团队改了怎么办已定) · <a id="第-7-条员工能不能换团队已定"></a>[第 7 条：员工能不能换团队](product/review/resources-and-ownership.md#第-7-条员工能不能换团队已定) · <a id="第-8-条额度请求谁批已定"></a>[第 8 条：额度请求谁批](product/review/resources-and-ownership.md#第-8-条额度请求谁批已定) · <a id="第-9-条由我接手以后谁来做已定"></a>[第 9 条：「由我接手」以后谁来做](product/review/resources-and-ownership.md#第-9-条由我接手以后谁来做已定)
  - <a id="第-10-条社区版部署在云端时是不是只给一个人用已定"></a>[第 10 条：社区版部署在云端时，是不是只给一个人用](product/review/resources-and-ownership.md#第-10-条社区版部署在云端时是不是只给一个人用已定)
- [工作空间、模板、操作记录与通知](product/review/workspace-and-activity.md)
  - <a id="73-第-1-个词工作空间已定"></a>[7.3 第 1 个词：工作空间](product/review/workspace-and-activity.md#73-第-1-个词工作空间已定) · <a id="73-第-23-个词任务模板员工模板已定"></a>[7.3 第 2、3 个词：任务模板、员工模板](product/review/workspace-and-activity.md#73-第-23-个词任务模板员工模板已定) · <a id="73-第-4-个词操作记录已定保留实施优先级低"></a>[7.3 第 4 个词：操作记录（已定：保留，实施优先级低）](product/review/workspace-and-activity.md#73-第-4-个词操作记录已定保留实施优先级低) · <a id="73-第-5-个词通知已定"></a>[7.3 第 5 个词：通知](product/review/workspace-and-activity.md#73-第-5-个词通知已定)

## 议题、决议与历史依据

- [产品议题与确认状态](product/topic-status.md)
  - <a id="讨论顺序"></a>[产品议题及确认状态](product/topic-status.md#产品议题及确认状态)
- [产品初始决议](product/decisions/product-baseline.md)
  - <a id="决议记录"></a>[历次决议记录](product/decisions/product-baseline.md#决议记录)
- [架构讨论后的产品决定](product/decisions/architecture-alignment.md)
- [历史用词与实现盘点](product/history/terminology-baseline.md)
  - <a id="1-现状盘点"></a>[1. 现状盘点](product/history/terminology-baseline.md#1-现状盘点)
  - <a id="11-已有的用词规则"></a>[1.1 已有的用词规则](product/history/terminology-baseline.md#11-已有的用词规则)
  - <a id="12-一个对象多种叫法"></a>[1.2 一个对象，多种叫法](product/history/terminology-baseline.md#12-一个对象多种叫法)
  - <a id="13-规则之间已有冲突"></a>[1.3 规则之间已有冲突](product/history/terminology-baseline.md#13-规则之间已有冲突)
  - <a id="14-业务包分支带来的新词"></a>[1.4 业务包分支带来的新词](product/history/terminology-baseline.md#14-业务包分支带来的新词)
  - <a id="15-和内部定稿文档的出入"></a>[1.5 和内部定稿文档的出入](product/history/terminology-baseline.md#15-和内部定稿文档的出入)
