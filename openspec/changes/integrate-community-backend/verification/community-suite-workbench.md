# 工作台消息与记忆分享回归

`0d164e09` 起的独立全量结果和失败用例复验见[工作台操作与回执](community-suite-and-workbench-receipts.md)。

## 冻结提交 `7e1af449`

2026-11-26，在独立工作树离线安装冻结依赖，运行 `pnpm test:community`。403 项中 401 项通过，失败 2 项，耗时 33 分 59 秒。跳过、取消和待办均为零。上轮的任务标题计费和关键词索引重建用例均通过。[前一轮](community-suite.md#独立检出-6bd6b446)

| 全量中的失败                                         | 同一提交的单独复验                | 后续核对                                                                                                                                                                                                                   |
| ---------------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 从跨项目记忆的分享表单重试，等待表单关闭超时         | 原 Firefox 用例 1/1 通过，18.3 秒 | 固定“按下重试后刷新项目”这一顺序，可以复现点击被吞。`42973060` 核对了原请求号、版本、接收方及分享份数。[操作与修复](../../migrate-workbench-interface/evidence/project-memory-sharing.md#分享表单刷新时保留所选版本和项目) |
| 全局搜索翻到市场资源第二页，点击条目后等不到它的标题 | 该文件 4/4 通过，90.3 秒          | 此轮缺少点击时的条目编号和落地页内容，原因仍待定位。[搜索验收](../../migrate-workbench-interface/evidence/workspace-search.md)                                                                                             |

## 冻结提交 `42973060`

2026-11-26，在新的独立工作树离线安装冻结依赖后执行 `pnpm test:community`。407 项中 406 项通过，1 项失败，耗时 34 分 26 秒，跳过、取消和待办均为零。上轮失败的跨项目记忆分享和全局搜索在这次整套运行中均通过。

Firefox 在“原发送结果未知时编辑草稿”用例等待原回执超时。原日志没有记录当时是否已出现核对提示。同一提交单独重跑该用例，1/1 通过，耗时 11.5 秒。后续签署提交 `24e891a5` 以实际可见的核对提示为测试起点，相关三文件 8/8 通过。[原发送与回执核对](../../migrate-workbench-interface/evidence/prompt-rejection.md#丢失回执后编辑草稿的浏览器时序)

## 冻结提交 `eba00b28`

在离线安装冻结依赖的独立检出运行 `pnpm test:community`，410/410 通过，耗时 36 分 40 秒，零跳过、零取消、零待办。跨项目分享重试、从全局搜索第二页打开市场条目，以及原发送结果未知后的回执核对均在本轮通过。

2026-11-26，从干净检出制作一份含 9 个组件的发行源码包。包的 SHA-256 为 `f4d4205c7044955cf7522e349803d6e14addb796a258c0180474fb319195a012`。解压后核对了锁文件和随附团队目录的摘要，分别构建本机安装与三个容器镜像。[发行包组成](community-source-package.md)

两种本地安装从空状态运行，2/2 通过，耗时 3 分 2 秒。本机 pnpm 重启后保留数据库和 Node 身份，本机 Compose 中可以配对、选择和解除配对个人电脑。同一组镜像在两个内部网络中断网开箱，虚构示例有 3 条记录，新建的正式团队有 0 条记录和 0 个实际绑定，浏览器外部请求数为 0。两种安装报告的平台代码与工作台资源摘要分别相同，业务库版本为 126，Node 本地数据库版本为 3。[安装用例入口](../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../tests/community/example/release.mjs)

## 冻结提交 `c6ac2a62`

在干净检出执行 `pnpm test:community`，410 项中 406 项通过，4 项失败，耗时 38 分 9 秒。跳过、取消和待办均为零。小窗、评审抽屉和从员工消息交办均在等待页面 `load` 时超时。另一项跨团队群用例已提交登录表单，随后等待首页输入框超时，原日志没有记录当时的页面状态。四个受影响文件在验收修订 `1dc952dd` 中串行复验的结果见下方「Firefox 的页面就绪条件」。

2026-11-26，从这次检出制作 9 个组件的发行包，SHA-256 为 `e44b43336195fa907ffafa903fab25dc4930c8bead69d90e1e7aaa9b7452b50d`。核对归档、锁文件、团队目录和提交号后，从两份解压目录分别构建本机程序和 Compose 镜像。两种空安装通过 2/2 项，耗时 2 分 56 秒。两份安装报告的平台代码、工作台资源和数据库版本逐项一致。外网断开时，示例看板三个数字为 1、1、0。另建的正式团队有 0 条记录和 0 个绑定，浏览器发往外部的请求为 0。[安装用例](../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../tests/community/example/release.mjs)

用同一组镜像备份和还原 11 个卷。业务库和 Temporal 恢复后能读回已验收的报告第 1 版、70,016 字节对话正文和原团队环境。缺少原密钥时，读取受保护凭据返回 503。第二个卷摘要正确但无法解包时，已创建的卷均回收，随后可在同一项目名下重试。[冷恢复用例](../../../../tests/community/recovery/acceptance.mjs)

Worker 成功重放 5 份 Temporal 历史。源码包、构建产物及工作台来源检查 6/6 通过。用固定 DSH 提交核对了 74 个上游包，其中 59 个用于逐页检查。53 行都有进入实际构建的目标和原桌面、窄屏两份图片。66 处原注册的具体接入程度在[工作台来源清册](../../migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)。

单独从空目录运行无 DSH 的协议验收，四个测试文件均在导入 `database-fixture.mjs` 时失败。将该文件随已有辅助文件一起复制后，从仓库正式入口 `pnpm test:node-protocol` 重跑，5/5 通过，耗时 37.5 秒。独立安装核对了模型凭据和 DSH 均未进入测试环境。[独立协议验收入口](../../../../tests/community/run-node-offline.mjs)

### Firefox 的页面就绪条件

十种语言的小窗、待验收报告抽屉和从员工消息交办三个用例都曾在 `page.goto` 等待 `window.load` 时超时。另在小窗和报告页各暂扣一张隐藏图片，旧用例分别在 10 秒和 12 秒超时。调整后，两个用例都能在图片仍待加载时找到原按钮，再完成各自的后续操作。两项定序复验通过，耗时 86 秒。报告用例在窄屏刷新前还会确认原报告的验收按钮已经出现。

一次单独联跑还在点击小窗入口后等不到「继续对话」。该次日志没有记录点击时的页面状态。另一次完整核对覆盖十种语言的小窗、两个视口的原报告、从员工消息交办及跨团队群撤权。四份文件串行运行 8/8 通过，耗时 2 分 52 秒，零跳过、零取消。[助手小窗](../../../../tests/community/assistant-quick-chat.test.mjs) · [报告抽屉](../../../../tests/community/attention-report-browser.test.mjs) · [从消息交办](../../../../tests/community/dialogue-assignments.test.mjs) · [群聊](../../../../tests/community/discussion-groups-browser.test.mjs)

## 冻结提交 `efde5dcd`

在独立检出单独运行 `pnpm test:community`，410 项中 409 项通过，1 项失败，耗时 30 分 23 秒。零跳过、零取消、零待办。上轮超时的小窗、报告抽屉、从消息交办和跨团队群聊均通过。唯一失败的是 Firefox 群附件用例，已打开授权的固定版文件并核对源文本，随后等待浏览器发出下载事件超时。该轮日志未记录当时的附件读取和群刷新顺序。[群附件用例](../../../../tests/community/group-files-browser.test.mjs)

另用该提交的工作台固定「开始下载、收到普通群消息、重新查权」的顺序，重现了超时。修正后正常刷新可以保存，另一标签撤回则不再交付。群内及对话相关测试 13/13 通过。[两种顺序的回执](../../migrate-workbench-interface/evidence/group-local-files.md#下载期间收到新消息或撤回)

2026-11-26，逐项比对这份源码包与 `c6ac2a62` 的 1,848 个条目，包括文件内容、类型、权限和符号链接目标。唯一变化是 `release-manifest.json` 里的提交号。该包已在三个空安装中办理首次工作。[三种部署的实际操作和回执](release-first-use.md#同一发行提交的三种安装)

从源码包构建本机安装与容器镜像。第一次运行两个安装测试时，测试检出尚未构建，原生用例加载辅助文件时缺少协议包，Compose 用例通过。构建测试检出后，使用相同发行包重跑，2/2 通过，耗时 1 分 48 秒。断网开箱另验两个内部网络、3 条示例记录、0 条正式记录、0 个正式绑定和 0 次浏览器外部请求。[可从干净检出运行的入口](community-suite.md) · [断网开箱](../../../../tests/community/example/release.mjs)

## 冻结提交 `41b1792a`

在干净检出离线安装冻结依赖后执行 `pnpm test:community`，410/410 通过，用时 38 分 1 秒，跳过、取消与待办均为零。上次失败的第 139 项在这次整套运行中完成了群附件选取、粘贴、拖放、重试与分享。[附件用例](../../../../tests/community/group-files-browser.test.mjs)

2026-11-26，从独立检出制作含 9 个组件的源码包，SHA-256 为 `89803daecb08139f1f863fbc97faff22baefd868882caff406777817ad633658`。对照上一份 `efde5dcd` 归档，两份均有 1,848 项。类型、权限、符号链接和文件内容逐项比较，差异限于发行清单、对话进度提示及翻译、群消息与附件的两处控件，共 5 个文件。将归档解到空目录，执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native` 均成功。[进度读取失败时的提示](../../migrate-workbench-interface/evidence/conversation-stop.md#读取进度失败时保留待核对状态) · [下载期间的群消息和撤回](../../migrate-workbench-interface/evidence/group-local-files.md#下载期间收到新消息或撤回)

从这份解压目录构建平台、Node 和 Worker 镜像。以 `node tests/community/run-suite.mjs --installers --release-dir <release>` 验证本机 pnpm 和本机 Compose，2/2 通过，用时 1 分 51 秒。断网开箱另测到三个示例看板数字为 1、1、0，正式团队为 0 条记录和 0 个绑定，浏览器外部请求数为 0。[安装测试](../../../../tests/community/run-suite.mjs) · [断网首次使用](../../../../tests/community/example/release.mjs)

两份运行清单的平台、Node 和工作台资源摘要分别一致。业务库版本为 126，Node 本地数据库版本为 3，Temporal Server 为 1.32.2。Worker 的 9 个 JavaScript 文件中，只有 `workflow-bundle.cjs` 的内嵌调试映射有差异。去掉各自的一条映射后，两份工作流程序的 SHA-256 均为 `37e3f1fbaa85a4c902b5b77813e17d78b13dee6b4f53379edaafea135f54abf8`。该提交的 Worker 通过 5/5 份历史重放。[版本清单](release-versions.md) · [历史重放用例](../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 冻结提交 `d27c6c34`

在独立干净检出运行 `pnpm install --offline --frozen-lockfile` 和 `pnpm test:community`。411 项中 410 项通过，1 项失败，用时 33 分 53 秒，零跳过、零取消。新增的助手交办列表通过了读取 65 项任务、第二页失败后重读和切换对话的检查。[交办列表](../../migrate-workbench-interface/evidence/conversation-task-cards.md#输入框里的本会话交办)

失败的是第 140 项群附件撤回。按 HTTP 请求和浏览器下载事件复现后，在 `4c5bf986` 把普通群刷新和撤权分成可控制的请求顺序，独立复跑该浏览器用例三次均通过。该冻结版本的整轮结果保留为 410/411。[撤回顺序与实测](../../migrate-workbench-interface/evidence/group-local-files.md#下载期间收到新消息或撤回)

## 冻结提交 `a5c45f64`

2026-11-26，在干净检出离线安装锁定依赖，运行 `pnpm test:community`。411/411 通过，耗时 39 分 14 秒，零跳过、零取消、零待办。第 140 项完整走过群附件下载及撤权。这份代码已包含团队 OAuth 续期被拒后保留原因的修复。[群附件](../../../../tests/community/group-files-browser.test.mjs) · [团队授权续期](application-oauth.md)

从同一提交打出 9 个组件的源码包，SHA-256 为 `dac3efd6dca4a6ab2803960d155cea68e0b5344d9c6af6fcf51eb77b1e2f96fc`。从解压目录进行本机 pnpm 和 Compose 空安装，2/2 通过，耗时 3 分 6 秒。另在断网的 Compose 安装打开示例，读到 3 条记录，看板数字是 1、1、0。从同一份包另建正式团队，记录与绑定均为 0，浏览器站外请求为 0。[安装用例](../../../../tests/community/run-suite.mjs) · [断网用例](../../../../tests/community/example/release.mjs)

运行 `compare-release-modes.mjs` 比对两种安装的实际清单及 Worker 程序，通过。两边均为 PostgreSQL 16.15、业务库版本 127、Node 本地库版本 3、Temporal Server 1.32.2，工作台资源 SHA-256 均为 `91192986559df13183df2259d1ff70c831e492ac5e1e7c454057a7c5c335e323`。本次在同一台 Mac 验证两种启动方式，服务器 Compose 的最近一次开箱另有对应提交。[比对命令和清单来源](release-versions.md#ci-如何比对两种安装) · [三种部署的开箱记录](release-first-use.md#同一发行提交的三种安装)

## 九项已确认决定的联跑

使用 `282cd369` 的工作台构建，把九项决定对应的 15 个测试文件串行运行。28/28 通过，耗时 5 分 53 秒，零跳过、零取消。覆盖团队应用令牌时限、补办额度、宿主回执与员工许可、协调员工预选、记忆分享读权、目录收藏、创造模式、每日整理与本次执行的队友面板。各项的实际入口与待验范围见[交接清单](pre-release-review.md#2026-11-26-已确认事项的交接)。

`661ceb8e` 在仅含九个新包的独立检出中完成本机构建，再用 `node --test --test-reporter=tap --test-concurrency=1` 串行运行 18 份测试。31/31 通过，耗时 10 分 17 秒，零跳过、零取消、零待办。结束时工作树干净。平台主动连接和 Node 主动连接均完成员工清点，丢失回执后用原编号核对，每次任务只执行了一次。Firefox 在原回复上重新打开了已经结束的队友清单；跨项目共享的记忆在网页和实际交给员工的输入中都按依据读权筛选。[员工工具回执](managed-application-programs.md#员工等待工具回执时保持-dsh-会话) · [历史队友清单](../../migrate-workbench-interface/evidence/execution-team-panel.md) · [接收人的依据读权](../../../../tests/community/project-memory-shares.test.mjs)

`42973060` 发行包的两种本地安装和断网首次使用见[发行版本核对](release-versions.md#42973060-的两种安装与断网开箱)。

## 冻结提交 `619374d3`

2026-11-26，在独立的稀疏检出中，`packages/` 仅包含 `teloa/` 下的 9 个新包。执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm test:community`。411/411 通过，用时 36 分 53 秒，失败、取消、跳过和待办均为零。验完后 Git 工作树干净。[检出范围与 CI 命令](pre-release-review.md#ci-如何在没有旧包时验收) · [测试入口](../../../../tests/community/run-suite.mjs)

这轮包含同名团队容器的目录收藏、切换后迟到的保存回执、HTTP 密钥窗口和六标签页读取同一条确认消息。其后加强的弹窗键盘焦点测试另有记录。上述次数取自本机该提交的常规社区回归，发行安装与独立 CI 各自登记。[收藏回执](../../migrate-workbench-interface/evidence/registered-project-folders.md#切换环境期间收到较早的回执) · [HTTP 密钥窗口](external-employee-work.md#用-http-打开一次性密钥窗口)

## 冻结提交 `b7c2723d`

2026-11-26，在仅检出九个新包的独立目录中离线安装冻结依赖并运行 `pnpm test:community`。413 项中通过 410 项，失败 3 项，耗时 37 分 2 秒。取消、跳过和待办均为零。三项失败都用同一提交和同一构建单独重跑过。

| 场景                 | 整套运行中的现象                                                     | 独立复核                                                                                                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 从项目内对话交办任务 | Firefox 首次导航等待 `DOMContentLoaded` 超过 12 秒，当时表单尚未操作 | 同一用例 1/1 通过，用时 20.4 秒。未复现首次导航超时。[原消息与交办回执](../../../../tests/community/dialogue-assignments.test.mjs)                                                                                            |
| 打开项目记忆的依据   | 按回车后无法打开「查看记忆依据」                                     | 原用例单跑 1/1，用时 13.5 秒。把授权刷新放在同一次激活中后复现了本项目及接收项目的条目收起，修复为 `ec227901`。[受控复现与撤权](../../migrate-workbench-interface/evidence/project-context-memory.md#展开条目时重新核对读权)  |
| 从文件栏查看图片     | 点击页头按钮后未出现「文件」页签                                     | 原用例单跑 1/1，用时 10.2 秒。让后台状态在鼠标按下和松开之间移开按钮后复现了点击丢失，修复为 `250bbbc9`。[页头变化时打开文件栏](../../migrate-workbench-interface/evidence/environment-image-preview.md#页头变化时打开文件栏) |

## 独立检出 `250bbbc9`

2026-11-26，只检出九个新包，离线安装冻结依赖后运行 `pnpm test:community`。414 项中通过 411 项，失败 3 项，用时 40 分 43 秒。取消、跳过和待办均为零。测试结束后 Git 工作树干净。上一轮有失败的项目交办、记忆展开和文件栏图片在本轮均通过。

- 已完成回复的分工面板在简体中文等待按钮超时。相同提交单独运行又在日语等待面板标题超时，两次超时的共同原因尚未证实。`8f881013` 按实际响应核实已载入原消息、对应分工和目标语言，十种语言均已通过。[逐种语言登录](../../migrate-workbench-interface/evidence/execution-team-panel.md#十种界面语言)
- 群文件预览在重新核对授权时移除了下载按钮。`cd64fd76` 补上了激活下载前发来普通群消息和期间撤权两种时序，另验证图片在读权复查前后收起及重新解码。[源文本与图片](../../migrate-workbench-interface/evidence/group-local-files.md#已选源文本或图片期间重新核对读权)
- 任务执行详情引用了词典里缺失的 `status.unknown`。`6d48418d` 修正通用词条，并将空值合并和逻辑或表达式中的后备文案纳入检查。[构建输入中的固定词条](../../migrate-workbench-interface/evidence/display-settings.md#检查页面实际使用的文案)

## 独立检出 `bd9fba9d`

2026-11-26，在只含九个新包的干净检出离线安装冻结依赖，运行 `pnpm test:community`。416 项中通过 414 项，失败 2 项，耗时 38 分 59 秒。取消、跳过和待办均为零，检出在测试后保持干净。上一轮的执行分工面板、群文件和固定文案检查本轮均通过。

| 全量中的失败                                                                                                                                       | 同提交串行复验                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 十种语言的快捷键测试打开设置页时，在页面的 `load` 事件处等待 13 秒后超时。[快捷键测试](../../../../tests/community/workbench-shortcuts.test.mjs)   | 逐种登录，打开面板和按键录入器，十种语言通过。                       |
| Firefox 登录后打开文件浏览器时，12 秒内没有找到预期的 `project` 目录按钮。[文件树测试](../../../../tests/community/working-files-browser.test.mjs) | 在两个配对环境中浏览、预览和下载，解除配对后收起对应文件，全部通过。 |

两项单独复验沿用原脚本、断言和超时，共 2/2 通过，耗时 40.9 秒。全量运行当时没有保留页面加载资源和首次目录查询的回执，两次超时的根因仍待核实。该检出早于交付卡、逐轮任务输入和来源对话额度三项后续改动。

## 独立检出 `ac32f86c`

2026-11-26，在独立检出 `ac32f86c55e45e0a8c2cf9949264ca926737a5eb` 中，`packages/` 仅有社区版的 9 个新包。执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm test:community`。421/421 通过，测试耗时 37 分 44 秒，失败、跳过、取消和待办均为零。结束后 Git 工作树干净。上一轮超时的十种语言快捷键和环境文件浏览用例均在这次整套运行中通过。[测试入口](../../../../tests/community/run-suite.mjs) · [快捷键](../../migrate-workbench-interface/evidence/workbench-shortcuts.md) · [文件浏览](../../migrate-workbench-interface/evidence/environment-file-tree.md)

在同一独立检出切换到 `1a9ccd77`，离线安装并重建 9 个新包后，串行复验其后三项改动涉及的 4 份测试文件。7/7 通过，用时 66 秒，工作树干净。[原对话交办的暂停与恢复](../../migrate-workbench-interface/evidence/conversation-task-cards.md#从交办卡停止继续和核对原执行) · [系统应用菜单](../../migrate-workbench-interface/evidence/desktop-open-actions.md) · [市场版本撤下后保留私人草稿](../../migrate-workbench-interface/evidence/market-directory-navigation.md#草稿确认期间撤下市场版本)

## 独立检出 `80c1fbcb`

2026-11-26，在签署提交 `80c1fbcb3c2faee1f3e2df65b1c23339e2833b5a` 的独立检出中，只保留 `packages/teloa/` 下的 9 个新包。离线冻结安装后执行 `pnpm test:community`，426/426 通过，耗时 37 分 5 秒，失败、跳过、取消和待办均为零。结束时再次核对了检出提交及工作树，两者与开跑时一致。[社区回归入口](../../../../tests/community/run-suite.mjs)

随后在同一检出切换到 `855bcd18`，离线安装并执行 `pnpm build:community-native`。通过普通员工任务、平台或 Node 发起连接、原件核验以及工作台许可的 7 项复验，用时 67.2 秒。另验员工授权与撤销 1/1 通过，用时 13.0 秒。两组无跳过、取消或待办，结束时工作树干净。[员工任务](../../../../tests/community/executor/employee-scripts.test.mjs) · [配对连接](../../../../tests/community/executor/paired-skill-authority.test.mjs) · [程序许可](../../../../tests/community/skill-program-permissions.test.mjs) · [员工授权](../../../../tests/community/employee-script-grants.test.mjs)

## 独立检出 `cbc8f989`

2026-11-26，在只检出九个新包的独立目录对签署提交 `cbc8f98952a8b3679b84c048beb47fe283d2e2e6` 运行 `pnpm test:community`。427 项中 425 项通过、2 项失败，用时 40 分 42 秒，取消、跳过和待办均为零。结束时工作树干净。[社区回归入口](../../../../tests/community/run-suite.mjs)

- **第 266 项，私人偏好编辑。** 原页面在刷新读权时卸下了前台表单。暂停读取可复现。修复保留窗口并按读权收起已保存的私人正文，提交 `ed590180` 的四份相关测试 6/6 通过。[复现与核对](../../migrate-workbench-interface/evidence/project-context-memory.md#权限刷新时用-esc-收起偏好编辑器)
- **第 292 项，草稿版本。** 松开指针后立即读取展开状态时得到收起。单独复验未复现。提交 `1b1e6c6a` 调整浏览器验收的等候条件，草稿相关三份测试 4/4 通过。[版本展开与原文](resource-authoring.md#助手应答到达时打开草稿版本)

## 独立检出 `1b1e6c6a`

2026-11-26，在仅含九个新包的独立检出运行 `pnpm test:community`。签署提交为 `1b1e6c6ac4d2b2cf2de235530fedb141ec7c059a`。428 项中通过 425 项，失败 3 项，耗时 42 分 26 秒，取消、跳过和待办均为零。结束时工作树干净。[社区回归入口](../../../../tests/community/run-suite.mjs)

- **第 11 项，群消息中的文件预览。** 权限刷新时，按下的入口可能先于鼠标松开消失。用真实 HTTP 读权刷新复现，`435226dd` 修复。[预览和撤回的核对](../../../../tests/community/artifact-publications-browser.test.mjs)
- **第 56 项，核对消息发送回执。** Firefox 等待整个页面加载超过 12 秒，当时尚未发送消息。验收改为等文档就绪及编辑器可见。保留回执丢失、正文改写、重查原请求和消息实际数量的检查。[消息回执](../../../../tests/community/conversation-receipt-review.test.mjs)
- **第 142 项，为定稿另建复核。** 独立重跑原用例通过。让鼠标按下和松开跨过窄屏与桌面布局变化，同样出现复核表单打不开。修复后静止松开能打开原任务的表单，移开再松开仍取消。提交复核后，原报告和首次验收记录逐项一致。[定稿复核](../../../../tests/community/final-report-review.test.mjs)

修复后，以上三份测试文件串行运行 4/4 通过，耗时 41.4 秒。该结果只涵盖本次专项复验。

## 检索管理连续两次重建

独立检出 `dab2429c` 的第 204 项在 Firefox 等待「重建索引」可见时超时，单项随即重跑通过。在上一次重建之后、下一次鼠标按下之前插入一次正常的状态刷新，稳定复现了同一超时。测试原先扣住了让按钮恢复显示的读取，却要等按下按钮才会放行该读取。

现在先让前一次刷新返回，实际按住菜单里的按钮，再扣住按下期间发起的第二次刷新。仍然验证了松开前零写入、失去响应后只多一次写入、后来加入的资料没有被误重建，以及撤权后的员工无法看到旧命中。整个关键词索引文件 2/2 通过，耗时 22.4 秒。[浏览器验收](../../../../tests/community/material-keyword-index.test.mjs)

## 独立检出 `dab2429c`

在只含九个新包的独立检出运行 `pnpm test:community`，433 项通过 431 项，失败 2 项，耗时 37 分 17 秒。取消、跳过和待办均为零，检出结束时工作树干净。第 204 项检索管理的修复见上节。[社区回归入口](../../../../tests/community/run-suite.mjs)

第 409 项发现员工授权页显示停用账号时引用了未登记的翻译键。单独运行原测试复现同一缺失，组件改用已有的完整翻译键后，重新检查整个构建产物引用的字面量翻译键，1/1 通过。[工作台翻译键检查](../../../../tests/community/workbench-message-keys.test.mjs)

## 独立检出 `7964e4ea`

只检出九个新包，离线安装冻结依赖后运行 `pnpm test:community`。434 项中 433 项通过，耗时 40 分 46 秒，零取消、零跳过、零待办。检索连续重建和翻译键检查均通过，测试结束后工作树干净。

第 41 项在切换窗口宽度后尝试滚动已经离开页面的重试按钮。修复提交 `52dccbfe` 在当前视口重新定位按钮，并在桌面和窄屏连续三轮通过原用例。该提交晚于本次独立检出。[复现和三轮实测](../../migrate-workbench-interface/evidence/conversation-place-recovery.md#两种宽度都能操作重试按钮)

## 独立检出 `50256ed0`

仅检出九个新包，执行 `pnpm test:community`，435 项中 433 项通过，2 项失败，用时 55 分 1 秒，零取消、零跳过、零待办。测试结束时工作树干净。

- 第 274 项在另一项目打开私人偏好时等不到草稿正文。在本人列表读取期间从另一标签页写入，可以再次观察到正文没有打开。修复提交 `0d164e09` 已通过这个时序的浏览器测试。[复现与修复](../../migrate-workbench-interface/evidence/project-context-memory.md#在另一个标签页打开抽屉期间收到草稿)
- 第 348 项在登录后十秒内找不到「看看示例」。在独立测试环境与私人偏好用例一起复验，两项均通过。`0d164e09` 对应的本地构建再跑离线示例也通过。此次超时的原因尚未确定。[离线示例用例](../../../../tests/community/team-example.test.mjs) · [同一发行包的开箱实测](community-source-package.md#50256ed0-的本机安装与受管程序)

## Ubuntu 临时目录中的离线 Node 协议

2026-11-28，在冻结候选 `d217219e` 上，平台测试 8/8 和 Temporal 历史重放 5/5 通过。随后无 DSH、无模型凭据的独立协议验收在离线安装时报缺少 PostgreSQL 测试依赖的归档。工作目录位于 ext4，临时目录位于 tmpfs。实测 pnpm 从这两个目录启动会选择不同的包存储。验收入口现将原工作区已填充的存储位置明确传给临时安装。安装完成后还发现数据采集用例引用的 `compose-project.mjs` 缺失，现随清单复制。[离线入口](../../../../tests/community/run-node-offline.mjs)

在 Ubuntu 和 macOS 分别从空的临时目录运行。两边均确认没有安装 DSH，使用验收入口清除模型凭据后的环境完成 5/5 项，用时分别为 18.7 秒和 31.7 秒。断点上传、采集结果唯一入库、配对后补回执、控制消息大小和后台写入核对均通过。

## 测试数据库启动时清理服务失联

2026-11-28，Ubuntu 在冻结提交 `d217219e` 的整轮第 208 项报告 `Failed to connect to Reaper`。堆栈停在 Testcontainers 连接既有清理服务的步骤，此时测试尚未验证团队技能。保留该次失败，在同一提交单独运行 `local-skill-adoption.test.mjs`，两项通过，用时 23.2 秒。

测试数据库现在遇到这条启动错误时沿用端口映射失败的恢复方式。每次只清理本次命名的数据库容器，最多尝试三次。故障注入先在旧夹具复现了直接退出，再在新夹具核对清理顺序、连续三次失败和无关错误原样返回。夹具与真实团队技能用例联跑 4/4 通过，用时 43.1 秒。[启动夹具](../../../../tests/community/database-fixture.mjs) · [故障注入](../../../../tests/community/fixture-cleanup.test.mjs) · [实际采用](../../../../tests/community/local-skill-adoption.test.mjs)

该提交的 Ubuntu 整轮最终用时 95 分 12 秒，489 项中 486 项通过、1 项失败、2 项按环境条件跳过，零取消。唯一失败是上述第 208 项。跳过项分别需要 Android Chrome 录音环境和准备好的本地 SenseVoice 模型及合成音频。
