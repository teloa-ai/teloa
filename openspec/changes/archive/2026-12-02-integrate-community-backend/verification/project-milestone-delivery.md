# 项目阶段成果与本人验收

2026-12-01，签署候选 `1ee7ae1f` 在 macOS 和独立 Ubuntu 串行复验阶段成果、项目里程碑和 Node 负责人交付。两端各通过 6/6，零失败与跳过。验收覆盖负责人单独提交阶段成果并固定所选任务报告、本人逐条验收、项目未拆阶段时验收最终成果，以及两种 Node 连接方向。用时分别为 152.8 秒、122.3 秒。[阶段成果](../../../../../tests/community/project-milestone-delivery.test.mjs) · [Node 负责人](../../../../../tests/community/project-milestone-node.test.mjs) · [项目里程碑](../../../../../tests/community/project-milestones.test.mjs)

2026-11-30，平台使用独立的阶段成果编号和版次。提交时固定阶段验收标准、提交人及所选的任务报告版次。后续读到的报告标题、版次和出处仍指向当时保存的版本。混入其他项目的报告会回滚整次提交，项目修订和待办均未写入。

使用合成项目模拟在岗负责人，经平台服务提交阶段成果。其他员工不能提交，本人接口也不能冒用员工身份。本人负责的项目可通过正式 HTTP 入口提交唯一的最终成果。「需要你」按同一成果编号返回项目与成果，结清后从原待办地址仍可打开。本人逐条验收。未核对完整的通过请求被拒绝，退回后可提交新版本，原版和验收记录可回查。

中间阶段送审时项目仍在推进，最终阶段送审时为待验收，全部阶段验收后才标为完成。重复提交或验收原请求返回同一回执。保存结果不明时可用请求号核对到确切的成果编号与版次。[项目阶段成果用例](../../../../../tests/community/project-milestone-delivery.test.mjs)

macOS 与独立 Ubuntu arm64 均执行 `pnpm --filter @teloa/platform... build`，并串行运行 `project-milestone-delivery`、`project-milestones` 和 `project-outputs`。两端各通过 5/5，零失败、取消和跳过。测试从空 PostgreSQL 建库，并连带复验原工作台里程碑安排、按阶段交办和固定版任务成果。

## 工作台打开原成果和验收

在 390 像素宽的 Firefox 中从「需要你」打开送审版本。界面在缺少一项验收确认时禁用通过按钮。保存通过意见后让响应断开，刷新再用原请求号核对，两项勾选和验收意见均可回读。验收后的持久地址仍能打开原成果，已办的待办从默认列表移出。

在原项目的第一阶段打开「成果版本」，查看退回的第一版。它仍链接到任务报告的第一版，即使原任务已提交第二版。[工作台验证](../../../../../tests/community/project-milestone-delivery.test.mjs) · [使用说明](../../../../../docs/teams/projects.md#提交和验收里程碑成果)

macOS 与独立 Ubuntu arm64 重建平台及工作台，各复验上述三组共 5 项，全部通过。工作台类型检查也在两端通过。

## 负责人从项目对话提交

同一用例分别让 Node 主动连接平台和平台连接只监听的团队 Node。在固定版 DSH 中，用合成模型先取得该项目的里程碑及交付版次，再尝试引用另一项目的报告，最后提交选定的原报告。只有正确的提交写入，正文、负责人身份、报告版次和本人待办可回读。监听用例阻断 Node 反向访问平台，仍能提交。主动连接用例丢弃一次已提交的 HTTP 响应，重送原请求后仍只有一个成果版本。员工直聊的模型工具列表没有这项能力。[固定版 DSH 用例](../../../../../tests/community/project-milestone-node.test.mjs)

macOS 与独立 Ubuntu arm64 重建平台、Node 和 DSH 适配包，串行运行 `project-milestone-node`、`listening-employee-dialogue`、`employee-dialogues` 和 `project-milestone-delivery`。两端各通过 9/9，含一个 Firefox 子用例，零失败、取消和跳过。

macOS 另以签署提交 `cc4d8424` 的平台迁移到 schema 138，登记一条已存项目，再以本轮平台升到 140。项目标题、范围、排除项和修订均保持原值。重入迁移后仍为 140，已有对话对新工具权限使用默认值 `false`。

## 本人负责项目时提交成果

从原项目的「成果版本」进入提交表单。同一项任务已有两版报告，显式选择第一版并提交修订成果。提交后丢失响应，刷新后从原里程碑核对原请求，重新打开已保存的第二版阶段成果。它仍引用任务报告第一版。用原接口验收该版后项目完成。[本人提交回归](../../../../../tests/community/project-milestone-delivery.test.mjs)

macOS 与独立 Ubuntu arm64 均完成工作台构建和类型检查，并将该流程连同项目里程碑安排、报告回查串行复验，两端各通过 5/5。

## 8787c231 的联合复验

2026-11-30，在独立 Ubuntu arm64 核对候选的工作台及测试改动并重建后，执行 `node --test --test-concurrency=1 tests/community/project-milestone-delivery.test.mjs tests/community/project-milestone-node.test.mjs tests/community/project-adjustment.test.mjs tests/community/project-retrospective.test.mjs`。6/6 通过，用时 148.5 秒，零跳过。覆盖负责人两种连接方向、项目内的固定版任务报告、本人按项验收、回执丢失后核对、项目设置调整和完成后的复盘采纳。[项目和工作台验收索引](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/teams-and-business.md#团队与项目)

已有送审记录的里程碑怎样修改或移除，仍待确认。[调整范围与验证](project-adjustment.md)

## 翻页选择成果和报告版本

2026-11-30，独立 Ubuntu 整轮发现成果版本列表和任务报告选择器缺少「下一页」翻译。两处的「上一页」也误用了组件版本页的「上次报告」。在原构建中，每处都能复现翻页按钮无正确名称。两处现共同使用十种语言的翻页文案。

Firefox 以平台返回的真实版本构造一页一版，分别在成果列表和报告选择器使用「下一页」和「上一页」。打开旧成果会看到原版报告链接，跳到旧报告页后仍能把指定报告写入新成果。macOS、独立 Ubuntu 重新构建并通过工作台类型检查。使用 `node --test --test-concurrency=1` 联验 `project-milestone-delivery.test.mjs`、`workbench-message-keys.test.mjs`、`daily-work-keyboard.test.mjs`，两端各通过 4/4，并检查了 2,386 个静态文案键。[翻页与交付用例](../../../../../tests/community/project-milestone-delivery.test.mjs)

## 960c338a 源码包复验

从候选的完整 Git 归档取测试，在 macOS 和独立 Ubuntu arm64 使用同一提交源码包所构建的平台、Node、DSH 适配器和工作台。测试工具使用仓库锁定的开发依赖。串行执行 `project-milestone-delivery.test.mjs`、`project-milestone-node.test.mjs` 和 `project-milestones.test.mjs`，两端各通过 6/6，零跳过。macOS 用时 112.0 秒，Ubuntu 用时 73.6 秒。

负责人送审时固定所选报告版本，原任务出现新版后仍能查回第一版。本人在「需要你」逐条核对。另验了未拆分阶段时提交唯一的最终成果、两种 Node 连接方向、首份里程碑安排及按阶段交办。[产品决定](../../../../../docs/product/concepts/project-management.md#里程碑) · [候选源码包与镜像](community-source-package.md#960c338a-的消息搜索候选)

## 389f0979 发行候选复验

2026-12-01，在 macOS `389f0979` 和独立 Ubuntu arm64 `687ae3df` 的冻结检出中，按上节的命令串行运行三个测试文件，各通过 6/6。两者的产品源码、部署配置、锁文件及这三个测试文件相同。macOS 用时 181.0 秒，Ubuntu 用时 161.7 秒，均零失败、取消和跳过。

复验覆盖在「需要你」逐条验收、从退回的原成果打开固定版任务报告、验收响应丢失后按原请求取回结果，以及未拆阶段时提交和验收唯一的最终成果。负责人从项目对话送审的两种 Node 连接方向均通过。送审后调整里程碑的规则继续由[项目设置的调整申请](project-adjustment.md)跟踪。[发行候选](community-source-package.md#389f0979-的员工工具授权候选)
