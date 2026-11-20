# C3 Teloa 助手

[架构总览](../../architecture-design.md) · [产品原文 2.11](../../product/concepts/people-and-identity.md#teloa-助手) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c1-c2-c3-c6-modules/design.md#决策记录)

**C3 已按产品原文定稿（2026-11-19），待实施。**

前置议题：[B2](../core/b2-authorization-and-approval.md)、[B4](../core/b4-context-and-memory.md)、[B5](../core/b5-events-scheduling-and-notifications.md)。

## 私人助手、记忆和代批

主助手与分身合并为每位用户唯一的 Teloa 助手，各入口使用同一身份。它归用户本人，用用户的账号和授权办事，不加入团队或项目，也不担任项目负责人。助手起草的回复、意见和材料交给用户核对后再发。[产品 2.11](../../product/concepts/people-and-identity.md#teloa-助手)

「关于你」仅供私人助手使用，用户可以查看。群和员工不自动取得私人记忆，助手分享私人对话内容前先问用户。员工共用的基本设置是称呼、时区、语言和工作时间。[B4 记忆归属](../core/b4-context/memory-sources.md)

代批须单独授权，写明替谁审批、哪些工具、什么范围和有效时间。助手不能自批，遇到越界或拿不准的申请交回用户。代批保留申请、决定与结果记录。[产品 2.13](../../product/concepts/skills-applications-and-approval.md#213-审批原则已定) · [B2 助手代批](../core/b2-authorization/delegated-approval.md)

## 派活、长期跟进和搭团队

助手可以选择多个获准的个人执行环境，并在其中选择项目工作区。在对话中选择团队只改变业务上下文。交给员工后，接手方在自己的团队环境办理，只接收获准共享的内容。[默认工作环境](../foundation/a2-teloa-node/default-environments.md)

有负责这块业务的员工时交给该员工，其余工作先由助手承接。同类工作反复出现，又有自己的资料、规则或时间表时，助手建议招员工，用户确认后才加入相应团队。长期跟进使用持续计划和任务，有进展或需要决定时联系用户。每日简报在用户选择的时间汇总各团队进展、「需要你」里的事和风险。[产品 3.2](../../product/user-workflows.md#32-交给谁) · [产品 5.3](../../product/feature-scope.md#53-要加的已定8-项都做)

首次搭团队时，助手先问用户做什么业务、用哪些系统，准备员工、应用、技能和看板供核对。安装前列清要加的资源及所需账号和授权，新员工和持续计划先暂停，需填密钥或登录的项留待用户配置。团队配置沿用 B1 的分阶段实施条件，旧分身数据按 A7 的重构边界不迁入新助手。[产品 4.3](../../product/reconstruction.md#43-议题-5准备流程要不要一键安装已定) · [B1 初期开发边界](../core/b1-resource-versioning.md#初期开发边界) · [A7 重构边界](../foundation/a7-reconstruction-boundary.md)
