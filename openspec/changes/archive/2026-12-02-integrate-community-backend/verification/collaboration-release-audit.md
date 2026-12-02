# 2062c129 的协作可见范围验收

按 [协作可见范围、资料和记忆](../specs/collaboration-context/spec.md) 的 13 项要求、53 个场景核对当前发行候选。`2062c129` 与 `cf92ae44` 的产品源码一致。涉及真实 DSH、浏览器回执和两种 Node 连接方向的既有专项与本轮复验分别登记。[候选版本与整轮回归](community-suite-release-candidates.md#2062c129-的整轮测试源码)

## 本轮复验

在 macOS 用冻结候选的构建和源码，分别以 `node --test --test-concurrency=1 --test-reporter=tap` 串行运行两组专项。资料、记忆、发布与代批的 13 个测试文件通过 23/23，零失败、取消和跳过。团队、群和项目的 12 个文件首轮 21/23 通过，复盘和改名页面各有一处超时，保留首轮结果。

复盘用例原先向窗口发送 `focus`，原入口打开的是「需要你」，该页监听平台事件。测试改为从另一个请求真实创建项目，等 `projectChanged` 触发浏览器读取采纳目标。仍在真实成功回包暂扣时断言按钮不可用，继续核对丢回包及原编号。整轮第 147 项的员工脚本授权用例原来只扣第一次读取，重读可能提前显示第二名员工的结果。现暂扣该员工范围内所有成功读取，再核对数据尚未送达时的两种标签均不出现。[复盘用例](../../../../../tests/community/project-retrospective.test.mjs) · [脚本授权用例](../../../../../tests/community/employee-script-grants.test.mjs)

保持冻结的产品产物和原运行目录，另从临时目录运行修订的两个测试文件及原改名用例。macOS 和独立 Ubuntu 均通过 5/5，零跳过、失败或取消，分别用时 107 秒和 59 秒。原改名超时发生在首次打开业务页后等待按钮出现，同版复跑从原深链完整通过，根因未确认。两端完整回归仍按候选版本分别登记。

## 团队和协作群

- **正式团队改名，1 个场景。** 通用团队沿用同一团队号。两个浏览器分别保存时，平台从原请求返回当时及当前的名称与修订，拒绝用过期修订覆盖新名称。[改名接口](../../../../../packages/teloa/platform/src/domains/teams/name.ts) · [双浏览器与原回执](../../../../../tests/community/team-names.test.mjs)
- **可选的协调员工，3 个场景。** 名册按当前团队及员工身份、职责版本和在岗状态核对候选人。暂停后可读原选择，另一设备修改或同号重试均能核对原回执，无新增任务和授权。[协调员工接口](../../../../../packages/teloa/platform/src/domains/teams/responsibility.ts) · [版本与跨团队用例](../../../../../tests/community/team-responsibility.test.mjs)
- **群与项目的上下文，11 个场景。** 按成员现行可见范围交付公告、入群后的消息、原文引用及有权读取的附件。交办固定到原群消息或项目及承办人的团队，私人草稿和侧聊只在本人明确提交后把所选内容带回。分别核对同一员工的名册和项目对话、跨队复核固定报告、定稿后另建复核，以及按项目只读查回原交办。[群说明和公告](../../../../../tests/community/group-information.test.mjs) · [重入后的历史](../../../../../tests/community/discussion-groups.test.mjs) · [早于入群的引用](../../../../../tests/community/group-message-interactions.test.mjs) · [群附件与撤权](group-files.md) · [群内交办](../../../../../tests/community/group-message-tasks.test.mjs) · [私人回复草稿](../../../../../tests/community/group-reply-drafts.test.mjs) · [私人侧聊](../../../../../tests/community/group-side-chat.test.mjs) · [员工对话](employee-dialogues.md) · [跨团队交接](listening-handoffs.md) · [定稿复核](../../../../../tests/community/final-report-review.test.mjs) · [项目交办回执](../../2026-12-02-migrate-workbench-interface/evidence/project-task-entry.md)
- **归档后收尾已有工作，3 个场景。** 归档暂停新交办和计划触发，已有任务仍可验收。恢复条件按接入方式、Node 实际连接和当前资源状态读取。暂停项仍暂停，归档期间未办动作由本人选做，原请求回执与当前团队状态分别可查。[归档和日历触发](../../../../../tests/community/team-archive.test.mjs) · [恢复条件](../../../../../tests/community/team-resume-preview.test.mjs) · [操作记录](team-lifecycle-receipts.md)

## 项目安排、验收和复盘

- **项目简报，2 个场景。** 「不做什么」单独保存。两个设备更新同一字段时保留未交草稿，原请求可找回。员工的对话及任务只接收相应项目的约束，仍保留任务自己的目标和标准。[项目简报](../../../../../packages/teloa/platform/src/domains/projects/background.ts) · [双视口及不同项目](../../../../../tests/community/project-background.test.mjs)
- **里程碑安排，5 个场景。** 从首份安排的同号重试到项目任务归入阶段，核对同一修订。首次提交验收前可以调整安排。中间阶段提交后只允许修改未提交阶段。最后一阶段提交后整份安排固定，退回也沿用原安排。[首份安排](project-milestone-plan.md) · [按阶段冻结的用例](../../../../../tests/community/project-adjustment.test.mjs)
- **阶段成果按版验收，3 个场景。** 独立成果固定所附报告版次和每项标准。中间阶段与最终成果都进入「需要你」，仅最后阶段待验收时改变项目状态。实际 DSH 按负责人、项目和报告读权经两种 Node 连接提交，可从原工具行找回相同结果。[版本和验收](project-milestone-delivery.md) · [原工具行复验](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#cf92ae44-的对话对象回执复验)
- **调整申请，2 个场景。** 本人采纳时一并写入项目修订、意见与待办回执。已有其他修订时可查看及退回，采用旧申请返回冲突。[应用事务](../../../../../packages/teloa/platform/src/domains/projects/adjustments.ts) · [原值、变更及冲突](project-adjustment.md)
- **复盘及采纳，2 个场景。** 已完成项目的复盘按版回查。提交本身没有资料或记忆写入。本人选中的原段与原版次才会进入目标团队或在岗项目员工的范围，重试查回同一记录。[项目复盘](project-retrospective.md) · [采纳接口](../../../../../packages/teloa/platform/src/domains/projects/retrospective-adoptions.ts)

## 本人设置、资料、成果及代批

- **本人共享基本设置，2 个场景。** 员工领取时固定四项基本设置，下一次助手主聊读取最新值，私人记忆仍限本人。两个编辑端的字段与修订能分别核对，保存原请求可重取。[角色设置与执行](../../../../../tests/community/owner-profile.test.mjs)
- **资料和记忆来源，10 个场景。** 独立副本和消息选段都有原版本及原摘要。监听团队 Node 改稿只写同一团队版本，途中撤权即拒绝。员工视角、批量加入检索、重建段落与跟踪文件分别核对当前范围。记忆分享按每位接收人的依据授权，按日整理只覆盖本人所选私人对话，处理中撤回范围时不写入。[资料副本](../../../../../tests/community/material-copy.test.mjs) · [监听 Node 改稿](employee-dialogues.md) · [员工读权](../../../../../tests/community/employee-material-browser.test.mjs) · [取消及回查批量登记](../../../../../tests/community/material-search-batch-browser.test.mjs) · [检索与重建](../../../../../tests/community/material-keyword-index.test.mjs) · [消息选段](../../2026-12-02-migrate-workbench-interface/evidence/message-materials.md) · [跟踪文件](../../../../../tests/community/tracked-materials.test.mjs) · [依据撤权](../../../../../tests/community/memory-boundaries.test.mjs) · [跨项目分享](../../../../../tests/community/project-memory-shares.test.mjs) · [每日范围](../../../../../tests/community/daily-memory-schedule.test.mjs)
- **发布固定成果，6 个场景。** 本人核对的报告、业务字段和已登记的对话文件，分别保存接收范围和附件。原回执未知时先查再明确重发，裁撤一份副本不影响其他接收人。自动规则只发布验收定稿。群内打开副本时核对原消息和副本范围。[副本源校验](../../../../../packages/teloa/platform/src/domains/publications/sources.ts) · [网页回执核对](../../2026-12-02-migrate-workbench-interface/evidence/publication-recovery.md) · [自动发布](../../../../../tests/community/project-publication-rules.test.mjs) · [来自群的发布副本](../../2026-12-02-migrate-workbench-interface/evidence/group-published-artifacts.md)
- **私人助手代批，3 个场景。** 仅有效委托和同一已核验操作可交助手。过期、撤销、摘要不符、本人已决定及必须亲批各按原操作号核对。批准后的实际写入最多一次。[决定校验](../../../../../packages/teloa/platform/src/domains/approvals/delegation-state.ts) · [委托与原目标](delegated-tool-approvals.md)
