# C2 员工和员工模板

[架构总览](../../architecture-design.md) · [产品原文 2.19](../../product/concepts/resources-and-versions.md#员工模板已定) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

**C2 已按产品原文定稿（2026-11-19）。** 两个团队从同一模板招出的员工已在名册、档案编辑和实际执行中核对归属与版本。[员工档案验收](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/employee-profiles.md)

前置议题：[B1](../core/b1-resource-versioning.md)、[B2](../core/b2-authorization-and-approval.md)。

## 从模板招员工

员工模板只保存职责、负责范围、运行设置、建议使用的技能、应用和资料，以及预设的任务模板和持续计划。账号绑定、工具授权、凭据和员工记忆均不随模板分发。标「未加入团队」时，模板不能对话或接任务。同一份模板加入几个团队，就分别招出独立的员工，各自使用自己的账号和授权。新员工先暂停，员工状态沿用「在岗」「已暂停」「已退役」。[员工模板](../../product/concepts/resources-and-versions.md#员工模板已定) · [工作状态](../../product/review/task-acceptance.md#第-4-条工作的状态怎么叫已定)

## 模板更新

修改一位员工只影响本人。模板有新版本时可提示版本变化，首版可用新版招一位独立的新员工。现有员工继续使用自己的设置、授权和记忆。对现有员工应用新版模板留待用户明确需要时再实施，届时由用户决定，按原模板、新模板和员工当前设置做三方比较，保留用户改动。[首版导入边界](c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03) · [产品 7.3 员工模板](../../product/review/workspace-and-activity.md#73-第-23-个词任务模板员工模板已定)

## 复制到另一个团队与退役

在目标团队新建一位员工，复制职责、技能和工作方式设置，资料页注明从哪个团队的哪位员工复制。在新团队重新绑定账号、授予工具权限，原团队资料留在原处。员工记忆默认不复制。用户挑选前先提示记忆可能含原团队业务内容，只带用户选中并确认的条目。

原员工可以继续在原团队工作。选择退役时，先转交在做的任务，改派其负责的持续计划。历史任务、身份和审批记录仍可追溯。[产品 7.6 第 7 条](../../product/review/resources-and-ownership.md#第-7-条员工能不能换团队已定)
