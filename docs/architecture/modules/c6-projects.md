# C6 项目

[架构总览](../../architecture-design.md) · [产品原文 2.7](../../product/concepts/teams-and-work.md#27-项目) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

**C6 已按产品原文定稿（2026-11-19）。** 成员、负责人、直接交办和版本冲突的工作台操作见[使用说明](../../teams/projects.md)。

前置议题：[B2](../core/b2-authorization-and-approval.md)、[B3](../core/b3-execution-runtime.md)、[B4](../core/b4-context-and-memory.md)。

## 成员、参与团队和负责人

用户手动添加成员。参与团队由成员归属决定，不设主办团队。跨团队只共享明确放入项目的资料和资源。成员继续使用自己获得的应用授权，项目资料和项目记忆按项目可见范围使用。 项目可按参与团队分别配置[默认应用连接](c9-capabilities/employee-readiness.md#对话和项目的应用连接)。[产品 2.1](../../product/concepts/teams-and-work.md#21-业务团队) · [产品 2.7](../../product/concepts/teams-and-work.md#27-项目) · [B4 记忆归属](../core/b4-context/memory-sources.md)

已有对话的私人入口及协作群关联沿用[工作台 17、19 项决定](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/design.md#2026-12-02-首版行为确认)。项目成员对话继续经项目单独建立并按当前成员关系核对。

用户从有效成员中指定一位 AI 员工任项目负责人，只有一位成员时默认由该员工担任。还没有成员时由用户直接负责。负责人被移出项目、停用或所在团队被归档时，项目交回用户，「需要你」提醒指定新负责人。[产品 2.4](../../product/concepts/teams-and-work.md#24-项目负责人)

## 负责人何时出手

成员交付成果、任务超期、结论冲突、成员偏离项目目标或用户提问时，负责人跟进。按事件触发，无需定时巡检。负责人可按验收标准检查自己派出的任务、退回返工。负责人身份不授予代批高影响操作的权限。里程碑成果、项目最终成果和用户直接交办的任务由用户验收。[产品 2.4](../../product/concepts/teams-and-work.md#24-项目负责人)

## 直接对话和项目调整

用户可以从项目页与任一成员单独对话，包括负责人。用户的指示优先。成员据此调整工作后，负责人只收到写明「改了什么、为什么」的调整记录，对话正文留在原对话。用户可将要长期生效的纠正存为项目规则。[产品 2.4](../../product/concepts/teams-and-work.md#24-项目负责人)

项目简报写明目标、范围和验收标准。负责人提出修改目标、范围、截止日期、里程碑或成员时，提交调整申请，由用户确认后生效。中间里程碑待验收时项目保持「进行中」，最后一个里程碑交给用户验收时项目才转为「待验收」。项目结束时由负责人写复盘。[产品 2.10](../../product/concepts/project-management.md#210-可借用的项目管理概念)

阶段安排的可修改范围取决于各阶段的提交验收记录。[里程碑调整规则](../../product/concepts/project-management.md#里程碑)
