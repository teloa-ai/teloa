# 团队、项目与业务的逐页验收记录

团队和业务动作使用当前团队包的实际定义。首包的原页面与独立业务回执见[首次交付联验](../first-delivery-pages.md)。 下列每行指向原页面要求，并列出已覆盖的操作或相应测试。前后截图的视口和取样范围以所链接的记录为准。

## 团队与项目

- [T01 项目目录与归档](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t01)。从不同入口回到同一项目，两个浏览器同时改项目时保留冲突草稿。 [项目目录及冲突](../../../../../tests/community/project-directory-browser.test.mjs) · [成员和负责人](../../../../../tests/community/project-members.test.mjs)
- [T02 项目详情](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02)。从项目交办并查看原任务，移除负责人后待办交回本人。已验收成果的自动发布只投递给已确认接收方。 [项目交办](../../../../../tests/community/project-tasks.test.mjs) · [定稿发布与重试](../../../../../tests/community/project-publication-rules.test.mjs) · [项目固定版资料与撤回](../project-materials.md) · [项目对话与未发送的说明](../project-conversations.md)
- [T03 团队目录与总览](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t03)。两支团队有各自的员工和资源，按员工筛选并返回保留位置。同名员工仍能回到原团队。 [总览与名册](../team-directory.md) · [跨页筛选](../../../../../tests/community/team-roster.test.mjs)
- [T04 员工档案与职责](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t04)。姓名、职责版本与当前经办人一致，调整一位员工的职责不影响模板或同名员工。 [档案与固定版本](../employee-profiles.md) · [招募和选择团队](../employee-hiring.md) · [原电脑与邮箱入口](../employee-device-entries.md) · [按员工授权新增台账记录](../../../integrate-community-backend/verification/employee-record-entry.md)
- [T05 员工权限和协作](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t05)。从档案核对群、相关任务及当前可读资料，员工调用应用需有本团队账号与本人授权。 [档案入口](../employee-profile-activity.md) · [发现工具与授予员工](../../../integrate-community-backend/verification/remote-mcp-inventory.md)
- [T06 员工资料与生命周期](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t06)。核对当前员工的待交接工作，暂停、恢复和退役后按原身份读取历史。 [工作及交接](../employee-responsibilities.md) · [退役及原回执](../employee-retirement.md)
- [T07 团队配置与恢复](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t07)。归档只让已有工作收尾，恢复后按原来源补数据，补派历史工作由本人选择。清理影响按当前团队核对，永久清除和恢复回执待验。 [清理预览及原画面对照](../archived-team-impact.md) · [归档和恢复时点](../../../../../tests/community/team-archive.test.mjs) · [团队本地配置](../../../../../tests/community/team-presentations.test.mjs)

## 业务

- [B01 业务台账](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b01)。来源和团队分别约束可读记录，按固定版本打开证据，明确撤回后仍可回查历史。 [手工录入、重试与两页并发更正](../../../integrate-community-backend/verification/local-business-records.md) · [台账和历史版本](../first-delivery-pages.md) · [另一团队的定义和范围](../../../../../tests/community/business-data.test.mjs) · [从员工录入的记录追到原任务](../../../integrate-community-backend/verification/employee-record-entry.md) · [审阅员工的本地台账更正](../record-change-review.md)
- [B02 数据源与同步](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b02)。核对来源各自的进度、Node 恢复后补读，以及没有来源的正式团队。按团队归档或全局暂停回读原规则。[来源状态、链接与接入回执](../source-schedule-status.md) · [来源断线和回执](../../../../../tests/community/node-collection.test.mjs) · [空团队](../../../../../tests/community/team-example.test.mjs)
- [B03 看板与下钻](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b03)。用两种团队定义分别对账卡片与明细，安全运营看板按同一时点统计已验收与待补证的记录。 [两类看板](../../../../../tests/community/business-data.test.mjs) · [处置统计](../../../../../tests/community/report-follow-up.test.mjs)
- [B04 业务动作与执行](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b04)。本人核对目标和参数，遇写入后掉线时向原目标查询。页面区分拒绝、待核对和已写入。 [业务任务清单、定稿与来源](../business-task-list.md) · [首包处置页](../first-delivery-pages.md) · [独立目标回执](../../../../../tests/community/work-actions.test.mjs)。在第二版来源记录中打开第一版派发的任务，Firefox 曾只列出第二版的证据。修订后能选择第一版证据并验收报告，在原任务核对固定依据、下载原文，或从任务返回派发时的记录。把任务号放入另一条记录的链接时页面隐藏办理入口。调查派发、报告和补证联跑 3/3 通过。[固定依据和实际验收](../../../../../tests/community/record-delivery.test.mjs)
- [B05 团队制作和预览](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b05)。两端编辑同一看板，预览、取消和确认均保留目标团队、修订号和另一团队原设置。 [正式界面及两种包](../../../integrate-community-backend/verification/team-presentations.md) · [冲突和恢复](../../../../../tests/community/team-presentations.test.mjs)
- [B06 导入、导出和版本](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b06)。预览导出的定义、显式选择的资料版本和真实依赖，在干净安装接收。看板模板另有可取消的版本比较。 [跨安装导出与接收](../../../../../tests/community/team-export.test.mjs) · [模板比较](../dashboard-template-review.md)
- [B07 安全运营处置](../../../../../docs/architecture/entrypoints/workbench-migration/business.md#b07)。从虚构告警读依据、查看批准和外部回执，再在替代团队包核对它自己的业务字段。 [安全运营闭环](../first-delivery-pages.md) · [固定依据与验收](../../../../../tests/community/record-delivery.test.mjs)
