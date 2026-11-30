# 项目设置的调整申请

2026-11-30，使用两个合成项目，通过平台服务以项目负责人身份提出设置调整。申请固定原值、调整原因、影响的任务及额度说明，项目目标和范围继续沿用现行修订。不同成员关系和其他项目的任务均被拒绝。原请求重试取得同一申请。

本人从平台「需要你」的数据入口能定位到同一申请。经过本人接口采纳后，项目目标、排除项和截止日期按批准值写入，未申请调整的范围保留。重复采纳返回同一回执，已办待办仍可原址查阅。另一个基于旧项目修订的申请仅可核对或退回，采纳返回修订冲突。[调整申请回归](../../../../tests/community/project-adjustment.test.mjs)

macOS 与独立 Ubuntu arm64 均执行 `pnpm --filter @teloa/platform... build`，然后串行运行 `project-adjustment`、`project-members` 和 `project-editor-recovery`。两端各通过 4/4，零失败、取消和跳过。

负责人在项目对话中通过固定版 DSH 提出设置调整。两种 Node 连接方向均覆盖本次执行的能力协商、申请主体和项目归属。正式项目在本人采纳前保留原设置。申请工具限定在负责人所在的项目对话。[双向 Node 用例](../../../../tests/community/project-milestone-node.test.mjs)

在窄屏 Firefox 从项目的「调整申请」进入同一「需要你」记录，核对旧值、申请值、影响说明和原任务入口。采用后丢失响应，刷新并核对原请求，界面显示已采纳并可回读实际生效修订。项目更新后，工作台限制采纳旧申请，退回入口继续可用。

macOS 与独立 Ubuntu arm64 均重建平台、Teloa Node、DSH 适配器和工作台，串行运行 `project-adjustment`、`project-milestone-node`、`project-milestone-delivery`、`listening-employee-dialogue`，各通过 6 项。

整理共用的项目回执校验后，两端重建工作台并通过类型检查，分别复跑 `project-adjustment` 和 `project-milestone-delivery`，各通过 3 项，零失败、取消和跳过。

里程碑调整等待产品确认已有送审记录时的处理规则。
