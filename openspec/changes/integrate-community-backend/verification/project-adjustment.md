# 项目设置的调整申请

2026-11-30，使用两个合成项目，通过平台服务以项目负责人身份提出设置调整。申请固定原值、调整原因、影响的任务及额度说明，项目目标和范围继续沿用现行修订。不同成员关系和其他项目的任务均被拒绝。原请求重试取得同一申请。

本人从平台「需要你」的数据入口能定位到同一申请。经过本人接口采纳后，项目目标、排除项和截止日期按批准值写入，未申请调整的范围保留。重复采纳返回同一回执，已办待办仍可原址查阅。另一个基于旧项目修订的申请仅可核对或退回，采纳返回修订冲突。[调整申请回归](../../../../tests/community/project-adjustment.test.mjs)

macOS 与独立 Ubuntu arm64 均执行 `pnpm --filter @teloa/platform... build`，然后串行运行 `project-adjustment`、`project-members` 和 `project-editor-recovery`。两端各通过 4/4，零失败、取消和跳过。

负责人在项目对话中通过固定版 DSH 提出设置调整。两种 Node 连接方向均覆盖本次执行的能力协商、申请主体和项目归属。正式项目在本人采纳前保留原设置。申请工具限定在负责人所在的项目对话。[双向 Node 用例](../../../../tests/community/project-milestone-node.test.mjs)

在窄屏 Firefox 从项目的「调整申请」进入同一「需要你」记录，核对旧值、申请值、影响说明和原任务入口。采用后丢失响应，刷新并核对原请求，界面显示已采纳并可回读实际生效修订。项目更新后，工作台限制采纳旧申请，退回入口继续可用。

macOS 与独立 Ubuntu arm64 均重建平台、Teloa Node、DSH 适配器和工作台，串行运行 `project-adjustment`、`project-milestone-node`、`project-milestone-delivery`、`listening-employee-dialogue`，各通过 6 项。

整理共用的项目回执校验后，两端重建工作台并通过类型检查，分别复跑 `project-adjustment` 和 `project-milestone-delivery`，各通过 3 项，零失败、取消和跳过。

## 首次送审前的里程碑调整

2026-12-01，用现有调整申请提交按新顺序排列的阶段。平台在申请时保存原安排及任务归属，Firefox 的原审核入口显示调整前后对照。期间向原阶段追加任务后，旧申请无法采纳，重新提交的申请包含新增任务。本人采纳后，保留仍使用的阶段编号、验收标准的新值及已确认的任务归属。移除阶段后的任务仍属于原项目，归入待归类列表。还验证了拒绝其他项目的任务、未登记的阶段和重复归属，以及同一申请回执复用。

运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/project-adjustment.test.mjs tests/community/project-milestones.test.mjs tests/community/project-milestone-delivery.test.mjs tests/community/project-milestone-node.test.mjs`。开发目录生成的 JavaScript 和工作台制品在 macOS 与 Ubuntu 均通过 7/7，零跳过。分别用时 275.4 秒和 248.2 秒。两种 Node 连接方向均由固定版 DSH 在原项目对话提交建议，提交阶段成果后普通设置申请仍可办理。增补原阶段任务保留的断言后，两端单独复跑调整用例均通过 1/1。[调整与回执](../../../../tests/community/project-adjustment.test.mjs) · [双向 Node 的实际提请](../../../../tests/community/project-milestone-node.test.mjs)

此前开发目录的检查在 TypeScript 返回错误后仍运行了生成的 JavaScript。随后从 `1e0bfb2d` 的干净发行源码包构建时，平台的可选里程碑编号触发 `TS2345`，本机完整构建与 Worker 镜像构建均被拒绝。对齐可选编号类型后，带失败即停的 `pnpm --filter @teloa/platform... --filter @teloa/node... build` 通过。

已有送审记录时的调整规则仍待产品确认。首份确认、独立成果验收和普通项目设置调整沿用各自的正式入口。
