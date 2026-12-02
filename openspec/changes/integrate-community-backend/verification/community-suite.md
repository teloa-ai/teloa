# 社区版回归和正式安装

2026-11-28 起的[发行候选整轮回归](community-suite-release-candidates.md)列出各平台的通过、失败、取消及跳过项。

后续候选分别记录在 [7e81277a](release-7e81277a.md)、[a23fa69f](release-a23fa69f.md)、[ea2c21a3](release-ea2c21a3.md)、[856eb8bc](release-856eb8bc.md)、[c14e9f94](release-c14e9f94.md)、[edfbb291](release-edfbb291.md)、[4905d9f5](release-4905d9f5.md)、[6686e054](release-6686e054.md) 和 [94be3e5f](release-94be3e5f.md)。

`7e1af449` 起的冻结提交、专项复验和发行包记录见[工作台消息与记忆分享回归](community-suite-workbench.md)。

在完成 `pnpm install --frozen-lockfile`、准备好测试所需的 Docker 和 Playwright 浏览器后，从仓库根目录执行。常规命令构建独立平台、工作台、Node 和 Worker，然后发现 `tests/community/` 直属的全部 `*.test.mjs`。两个正式安装用例在发行镜像准备好后单独运行。

```sh
pnpm test:community
pnpm test:community --shard=1/4
pnpm test:community --serial
```

本机同时运行浏览器、数据库和移动设备模拟器时，可用 `--serial` 逐个运行测试文件，仍执行同一份用例清单、超时和断言。正式安装始终逐个运行。2026-11-28，用串行入口从完整清单选取 [工具调用回执测试](../../../../tests/community/tool-activity.test.mjs) 所在单文件分片，3/3 通过，耗时 18.9 秒。

`--shard=1/4` 是 Node 测试运行器的第一个分片。CI 的四个工作台作业分别取 1 至 4，同一版代码分摊同一份文件清单。新增在该目录下的普通测试随下一次运行加入。分片中的用例失败，所在 CI 作业也会失败。[运行入口](../../../../tests/community/run-suite.mjs) · [CI 配置](../../../../.github/workflows/ci.yml)

四个工作台分片、发行作业和[两版 DSH 的升级验收](dsh-engine-upgrade.md#2026-11-29--发行-ci-对照)分别运行。发行作业先编译测试检出的社区包，再通过仓库的默认打包命令制作源码包，从归档构建镜像。它串行验证受管 CLI、本地 MCP 和技能的执行器，随后验证安装与恢复。2026-11-28 核对过的独立插件宿主作业随[团队插件暂缓](../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)退出本轮 CI。托管 CI 的结果以候选提交的实际运行为准。

正式安装使用本次要验证的三个镜像。与 Compose 构建使用同一组 `TELOA_PLATFORM_IMAGE`、`TELOA_NODE_IMAGE` 和 `TELOA_WORKER_IMAGE` 时，以下命令会依次运行本机 pnpm 首启，以及 Compose 安装后配对宿主电脑的流程。

```sh
export TELOA_PLATFORM_IMAGE=teloa-platform:acceptance
export TELOA_NODE_IMAGE=teloa-node:acceptance
export TELOA_WORKER_IMAGE=teloa-worker:acceptance
docker compose -f deploy/community/compose.yaml build platform node-identity worker
pnpm test:community --installers
```

验收源码包时，先在解压目录用冻结锁安装并构建，再在同一提交的开发检出安装冻结依赖，运行 `pnpm test:community --installers --release-dir /path/to/unpacked`。这个入口会先构建测试所用的本地协议包。两个用例从解压目录启动程序，浏览器、固定样例和检查清单由开发检出提供。CI 从同一份源码包构建平台、Node、Worker 和工具执行器四个镜像。[制作与安装](../../../../docs/deployment/release-versions.md)

同一检出中，等上面两个正式安装用例结束，再运行常规回归。本机安装第一次从 `pnpm community:start` 进入正常构建，Vite 会重写当前工作台的 `dist/assets`。常规回归中的浏览器正在从该目录读页面。并行跑两组时，为每组使用独立的检出、依赖目录和构建产物。CI 的安装和常规分片已经分别检出。[安装用例的首次启动](../../../../tests/community/native-installation.test.mjs) · [本机启动时的构建](../../../../deploy/community/native.mjs)

Docker 镜像完全断网时的首次开箱、全实例恢复、去掉 DSH 和模型账号后的 Node 协议检查、Temporal 历史重放各有独立入口。CI 保留这些检查。Android 真机及本地语音模型的专用用例按各自的设备和模型条件执行，TAP 结果会列出跳过数。读屏、真实模型调用和发布组合仍以对应专项的实际记录为准。[重放与恢复](../../../../docs/architecture/foundation/a7-refactor-plan/release.md) · [手机实测](../../migrate-workbench-interface/evidence/daily-work-accessibility.md)

## 2026-11-24 本机复验

当前目录包含 119 个常规测试文件和 2 个正式安装文件。用新命令单独选入团队归档、定稿后独立复核、项目定稿自动发布及协作群侧聊四个文件，6 项通过。另从根命令构建并运行第一个单文件分片，两条成果发布浏览器用例通过。用 `c744b76e` 的三个发行镜像跑安装分组，两项通过。

检查脚本用临时项目增加一个测试文件，再把它改为失败。两个分片合起来恰好各取一次，安装组只取两个安装文件，子进程的失败使入口返回失败状态。三项构建与清册脚本测试、八项质量工具测试及 OpenSpec 严格检查均通过。工作流 YAML 已核对四个常规分片和一次正式安装。上述结果来自本机；独立 CI 对正式候选提交的回执仍在 R09 跟踪。

### 在浏览器回归期间重建工作台

`3e2df6e9` 的两种安装均通过，断网首次打开示例得到三条虚构记录，正式团队初始记录和账号绑定均为零。同期从同一工作目录跑的常规回归是 198/199。失败发生在群聊用例首次进入已登录首页、等待输入框时。

另用独立检出从真实平台的工作台 HTTP 服务读取静态文件，同时构建同一目录的工作台。构建前入口脚本返回 200。构建期间两份入口脚本、对话、待办和协作群的延迟加载脚本共五个请求返回 404。构建完成后原脚本恢复 200。失败用例当时没有采集 HTTP 日志，无法把那一次超时单独归因于静态文件重建。

在 `2018a165` 上串行运行正式安装和常规回归。本机 pnpm、Compose 安装均通过。断网示例仍是三条，正式团队为空。常规回归通过 199/200。这次两标签页群聊已登录并看到了获准的消息，失败在点开附件后的正文。独立阻塞一次群历史读取，又在鼠标按下和松开之间触发权限复核，复现了按钮消失后未打开右栏的问题。[附件复核与修复](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#打开群附件时重新核对历史)

## `d24dcbee` 的安装和串行回归

2026-11-24 从同一签署提交的 Git 归档构建正式镜像，在干净工作区先完整运行本机 pnpm 与本机 Compose 两种安装，2/2 通过。断网、目录缓存为空时，新安装读到随附示例的 3 条虚构记录，添加的正式团队有 0 条业务记录、0 个来源绑定。浏览器外部请求为 0。

安装结束后串行切到工作台和社区回归。121 个测试文件中 202/202 通过，跳过 0。群附件在鼠标按下至松开的间隔发生权限复核时仍能取回获准的正文；撤权后收起原文，拖动取消保持有效。此组结果对应 `d24dcbee`，其后由新提交新增的测试另计。[群附件验收](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#打开群附件时重新核对历史) · [正式安装的验收范围](release-versions.md)

## `7961c2d3` 的安装和串行回归

2026-11-24 以该提交的 Git 归档重建平台、Node 和 Worker 镜像。本机 pnpm 和本机 Compose 安装 2/2 通过。断网、无目录缓存的浏览器首启读到随附示例的 3 条记录；正式团队的业务记录和来源绑定均为 0，浏览器对外请求为 0。

安装结束后，以同一检出运行全部 123 个常规测试文件，205/205 通过，失败、取消及跳过均为 0。本轮包含新增的原硬件、语音和 IM 设置入口；员工档案中的独立电脑入口在后续提交中验收。[设置入口](../../migrate-workbench-interface/evidence/optional-messaging-settings.md) · [员工档案电脑](../../migrate-workbench-interface/evidence/employee-device-entries.md)

## `969900d5` 的安装与两个浏览器失败

两项正式安装通过。无缓存断网首启得到 3 条示例记录，正式团队记录、来源绑定及浏览器外部请求均为 0。随后同一检出的 125 个常规测试文件共 221 项，219 项通过，2 项失败，跳过 0。其一是打开「新建分组」时初始对话的响应使菜单卸载，已用延迟响应稳定复现。其二是员工电脑测试在对话地址改变后立即导航，Firefox 报一个侧栏组件未载入。分别修复目录状态和测试的实际页面验收后，六个相关文件的 9 项全部通过。[分组菜单](../../migrate-workbench-interface/evidence/dialogue-folders.md#初次打开对话时保留目录菜单) · [电脑进入原员工对话](../../migrate-workbench-interface/evidence/employee-device-entries.md#电脑页在点对话时重新获得焦点)

## `6cd58be7` 的安装与社区回归

2026-11-24 从该提交的 Git 归档重建发行镜像。本机 pnpm 和本机 Compose 的两项安装均通过。断网、无目录缓存的新安装显示随附示例的 3 条记录，新建正式团队有 0 条业务记录、0 项来源绑定，浏览器对外请求为 0。

安装结束后，在同一检出运行 127 个常规测试文件，223/223 通过，失败、取消及跳过均为 0。上轮失败的分组菜单和员工电脑对话入口在这次回归中均通过。本轮也覆盖了员工获准版本的批量检索登记与回执丢失后的核对。[资料登记](../../migrate-workbench-interface/evidence/employee-search-batch.md) · [正式安装范围](release-versions.md)

## `b3b22c51` 的安装与社区回归

2026-11-24 从该提交的 Git 归档构建发行镜像，分别完成本机 pnpm 和 Compose 的全新安装。隔离外网且无目录缓存时，示例有 3 条记录；从随附包新建的正式团队有 0 条业务记录、0 项来源绑定，浏览器发出的外部请求为 0。

同一检出发现 130 个常规测试文件，233/233 通过，跳过、取消和失败均为 0。此轮包括正式资料检索管理、撤权后关闭原文、固定版本的 DSH 轨迹组件，以及已确认的归档收尾、定稿后独立复核、定稿才自动发布和群聊私下侧聊。[检索管理](../../migrate-workbench-interface/evidence/keyword-index.md) · [轨迹组件](../../migrate-workbench-interface/evidence/trajectory-views.md)

## `46cd4d2f` 的安装与社区回归

133 个常规测试文件共 238 项，237 项通过、1 项失败。失败出在 Firefox 员工记忆用例，等待重新选择的第 2 版资料正文超时。随后单独运行该用例通过。随后通过延迟授权读取重现，修复见[固定来源复核](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#查看员工记忆的固定依据时刷新授权)。

同一提交的本机 pnpm 和本机 Compose 两项全新安装均通过。断网安装验证了 3 条示例业务记录、0 条正式记录、0 项正式绑定和 0 次浏览器外网请求。服务器另使用修正取码提示后的签署提交验收。[服务器验收](server-compose.md)

## `01983b1e` 的安装与社区回归

从这一提交的 Git 归档构建镜像，本机 pnpm 与 Compose 的两项全新安装通过。断网打开随附包时，示例 3 条记录，正式团队 0 条记录、0 个已配账号，浏览器向外部发起 0 次请求。[首次办理](release-first-use.md)

同一检出运行 133 个常规测试文件，238/238 通过，失败、取消和跳过均为 0。Firefox 员工记忆用例在授权刷新后找回原来选定的第 2 版，撤权后关闭资料正文。[固定版本复核](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#查看员工记忆的固定依据时刷新授权)

## 2026-11-24 消息操作条复验

在 `4e8b8419` 的 133 个常规文件中运行 238 项，236 项通过，2 项超时。Firefox 在葡萄牙语助手小窗等候对话记录区时超时，员工电脑页在按下对话、刷新目录后等候页面跳转时超时。两个文件随后独立重跑，5 项全部通过。本次整轮保留两项失败，未凭独立复跑改记为全量通过。

## `c0243d0f` 的社区回归与团队包导入复验

本轮运行 135 个常规文件，241 项中 240 项通过，1 项失败，取消和跳过均为 0。团队导出用例在接收端等待「准备团队」时超时。旧用例从页面上任意一个文件输入框选文件；进入市场时，前一页的对话附件输入框也可能仍在页面中。复验从市场的「从本地文件导入」按钮打开系统文件选择器，用该选择器选取下载的原包。三个相关文件共 5/5 通过，涵盖 12 类资源、跨部署导入、版本另建和丢失回执。 [导入操作](../../../../tests/community/team-directory-actions.mjs) · [导出和接收](../../../../tests/community/team-export.test.mjs)

## `b8cc455b` 的社区回归

136 个常规文件共 243 项，240 项通过，3 项失败，跳过和取消均为 0。上一轮的团队包接收用例在本轮通过。两项 Firefox 失败发生在西班牙语悬浮助手入口和检索「更多」菜单，针对鼠标松手前入口移动、重新核对权限时菜单收起做了复现和修正，两个文件 6/6 通过。[前后对比](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#助手入口移动检索菜单刷新)

第三项是 Android Chrome 打开原对话时等待整页 load 超时，尚未开始录音。同一代码单独重跑后，Firefox 和 Android Chrome 均完成录音、核对草稿及取消。旧启动方式每次打开空白页，再另开测试页，专用模拟器积累了 46 个空白页。重复排查还遇到 Chrome 调试连接超时。现在打开并使用本用例自己的标签页，结束时关闭，等指定对话的环境选择器可用再开始录音。重启该模拟器的 Chrome 进程后，Android 冷启动 1/1 通过，随后 Firefox 和 Android 联跑 2/2 通过，联跑前后设备的页面数相同。[浏览器验收](../../../../tests/community/web-voice-browser.test.mjs)

## `0af3ff4c` 的社区回归

2026-11-24 运行 `pnpm test:community`，244 项中 243 项通过，1 项失败，跳过和取消均为 0。前次失败的助手小窗、检索菜单及 Android 语音用例均通过。

唯一失败发生在 Node 采集用例初始化 PostgreSQL 测试容器时。Testcontainers 从 Docker 读取主机端口映射时报告 `No host port found for host IP`，当时尚未创建平台。相同提交单独重跑该用例，采集、重连、分块交付和防重复断言通过。整轮仍登记为有一项失败。[用例](../../../../tests/community/node-collection.test.mjs) · [夹具](../../../../tests/community/protocol-fixture.mjs)

## `c12d28c1` 的社区回归

2026-11-24 从该提交运行 `pnpm test:community`，246 项中 245 项通过，1 项失败，跳过和取消均为 0。前一轮失败的 PostgreSQL 采集用例在本轮通过。唯一失败出在十种语言的快捷键用例，越南语界面等待编辑面板超时。保持同一提交单独复跑，该用例通过。随后让设置在按住鼠标期间完成加载，在 Firefox 重现面板未打开的现象。修正后，快捷键文件的 5 项用例通过。[快捷键面板复验](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在设置读取期间打开快捷键面板)

## `d53f5fad` 的社区回归

2026-11-24 在固定提交运行 `pnpm test:community`，248/248 通过，失败、取消和跳过均为 0。前轮超时的十种语言快捷键面板、本轮新增的设置延迟载入，以及两团队同名采集来源的深链复验均通过。用时 20 分 37 秒。[快捷键](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在设置读取期间打开快捷键面板) · [采集状态与团队范围](../../migrate-workbench-interface/evidence/source-schedule-status.md)

## `be3f51fb` 的社区回归和本机开箱

2026-11-24 运行 `pnpm test:community` 共 252 项，248 项通过、4 项失败，取消和跳过均为 0，用时 28 分 8 秒。三处页面失败发生在打开发布副本、展开证据表单和展开空首页的 12 个去处。分别控制数据读取或布局变化后复现了松手时控件移动或被替换的情况。三个文件的专项复验分别覆盖发布与证据 3/3、首页 2/2。[发布与证据](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#保存证据和打开发布副本时收到后台更新) · [首页展开入口](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#首页首次工作的展开入口)

第四项在等待定时计划产生员工报告时超时。同一提交单独运行定时计划文件，3/3 通过。随后将浏览器验收改为精确点击「恢复后续触发」，读到原团队、原计划的启用回执再关页。关页之后验证实际的 Temporal 触发、Node 执行、报告与 Worker 重启，三个用例均通过。旧失败日志未记录启用请求的结果，无法据此判定超时的原因。[定时计划](../../../../tests/community/scheduled-plans.test.mjs)

另从同一提交的干净检出以冻结锁文件安装，构建平台、Worker、Node 三个镜像。本机 pnpm 和 Compose 的首次安装均通过。阻断外网后，从发行包打开虚构示例可见 3 条记录；从同一份包另建正式团队后，实测是 0 条记录、0 个已绑定账号。期间浏览器外部请求数为 0。本轮安装结果覆盖上述两种本机方式。[首次使用与验收范围](release-first-use.md)

## `31759ddd` 的社区回归和独立安装

2026-11-24，固定此 Git 提交运行 `pnpm test:community`，255 项中 254 项通过，1 项失败，无跳过。员工跟进任务的数据库与 API 已有待补证原因，但 Firefox 打开执行后等待同一段正文超时。原用例在独立临时部署重跑 2/2 通过。随后专项复现了鼠标按下后上方内容变化导致该执行未展开，并核对修正后的实测。[任务执行入口](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在跟进任务中打开待补证的执行)

同一提交从 Git 归档开始，离线安装依赖并重新构建正式产物。原生 pnpm 和本机 Compose 的安装用例 2/2 通过。阻断外网并从空目录首次启动后，示例实际有 3 条记录，从随发行的同一包新建的正式团队有 0 条记录、0 个绑定账号，期间浏览器向外部地址请求 0 次。[开箱验收](release-first-use.md)

## `6fba57c2` 的社区回归与应用动作并发核对

2026-11-24，在固定的工作树运行 `pnpm test:community`，257 项全部通过，跳过 0 项，耗时 21 分 3 秒。此组包含打开跟进任务执行详情的 Firefox 回归。正式安装分组另行记录，本次运行覆盖常规分组。[任务详情修复](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在跟进任务中打开待补证的执行)

后续联跑时，有一次用例把另一个数据库连接等待来源行，当成了重复工单请求本身被阻塞。使用相同运行代码复现：一笔事务占住来源记录，另一个浏览请求取可用动作并等待这行，然后再请求同一已生效或待核对的动作。原断言提前失败。现在在来源仍锁定时等待该重复请求自己的 HTTP 回执，得到 409；解除来源锁后，旁观页面也正常返回。外部系统仍只有原本的一次写入和一次查询。固定两位请求方复跑 `tests/community/work-actions.test.mjs`，2/2 通过。[并发条件](../../../../tests/community/background/work-action-concurrency.mjs) · [真实工单流程](../../../../tests/community/work-actions.test.mjs)

## `d033f6d7` 的回归、安装与断网开箱

2026-11-24，固定提交运行 `pnpm test:community` 共 260 项，256 项通过、2 项失败、2 项跳过，耗时 28 分 1 秒。一次失败发生在群附件尚未接到鼠标按下时，另一次是采集进度返回已完成的任务及提交前的游标。两处分别复现并复验，群讨论与群历史 2/2 通过，采集与来源进度 2/2 通过。随后在同一固定提交接上 Android Chrome 与已准备的本机语音模型，原先跳过的两个场景随语音组 5/5 通过，跳过 0 项。[群附件按压](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#打开群附件时重新核对历史) · [采集完成时读取进度](../../migrate-workbench-interface/evidence/source-schedule-status.md#采集完成时读取进度)

从这一提交的 Git 归档重新安装冻结依赖并构建三个发行镜像。pnpm 与本机 Compose 两套首次安装 2/2 通过。断网首次启动，工作台可读取随包的 3 条虚构记录，新建的正式团队有 0 条记录、0 个账号绑定，浏览器外部请求为 0。[开箱验收](release-first-use.md)

## `1832f055` 的完整回归

固定该提交并接入 Android Chrome、本机 SenseVoice 模型与合成录音后，`pnpm test:community` 完成 263 项，262 项通过、1 项失败，跳过 0，耗时 26 分 25 秒。上次的群聊附件与采集进度均通过。此次失败发生在英文工作台，Firefox 等待已按下并移位的悬浮助手打开小窗时超时。同一版本单独复现后，测试已改用浏览器收到的原生按下事件核对实际控件，再改变布局并松开。修正后小窗与群聊浏览器用例 5/5 通过，十种语言的小窗用例再次独立运行通过。[悬浮助手按压与回执](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md)

## `bd2d60c3` 的社区回归

固定该提交运行社区回归，264 项中通过 263 项，失败 1 项，跳过 0 项，耗时 24 分 32 秒。此前失败的英文助手小窗通过。本轮 Firefox 在业务台账打开「已处理历史」时超时。随后在原工作台重现了切换团队留下重复控件，以及指针按下后页面改变宽度、点击未生效的情况。修订后在同样位置实际按下、移位和松开，能看到本团队的原修改记录。[业务台账历史](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在业务台账切换团队并打开修改历史)

## `3ffd06b2` 的完整回归和干净安装

在独立工作树运行 `pnpm test:community`，267/267 通过，失败、取消和跳过均为 0，耗时 29 分 59.945 秒。实际接入了 Android Chrome 和本机语音模型。上一轮失败的台账历史操作通过，团队归档后收尾、定稿后的复核、定稿自动发布及跨团队群的私人侧聊也均通过。此数字对应本节固定的代码版本。

从该提交的 Git 归档安装冻结依赖，构建平台、Worker、Node 三个发行镜像。本机 pnpm 和本机 Compose 两种正式安装均通过，跳过 0 项。另从空缓存、空团队、关闭外网的部署打开随附包，实际取得 3 条虚构示例记录；另建的正式团队有 0 条记录、0 个账号绑定，浏览器外部请求为 0。

第一次启动断网用例时遗漏了镜像参数，Compose 查找默认标签时失败，尚未启动产品。该脚本从命令行接受三种镜像标签。在相同归档用下面的命令复跑，得到上述结果。[断网开箱入口](../../../../tests/community/example/release.mjs)

```sh
node tests/community/example/release.mjs \
  --platform teloa-platform:accept-3ffd06b2 \
  --node teloa-node:accept-3ffd06b2 \
  --worker teloa-worker:accept-3ffd06b2
```

## `dbe28d0b` 的社区回归

在独立工作树固定该提交，运行 `pnpm test:community` 共 270 项，通过 267 项，失败 3 项，取消和跳过均为 0，耗时 25 分 27 秒。失败发生在首页展开简报、群消息引用到任务和群回复草稿保存后退回。三项均在 Firefox 中延迟真实平台响应复现。

`bdd1d35f` 修正了前两处在按下与松开之间重查权限导致的漏点。`5946df66` 让群回复等待读回刚保存的版本再办理。四个相关文件联跑 6/6 通过，双浏览器草稿用例另行复跑通过。[简报和群消息](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#首页简报与群消息重新核对权限) · [群回复草稿](../../migrate-workbench-interface/evidence/group-reply-drafts.md)

## `6336d4f3` 的社区回归

独立工作树运行 `pnpm test:community` 共 272 项，通过 269 项，失败 3 项，取消和跳过均为 0，耗时 26 分 7 秒。群消息回复草稿和首页简报在该提交已通过。失败的三项分别在群消息工具栏悬停、员工职责页等待计划和检索管理刷新后展开菜单。

`ef3f0ab7` 修正了收起工具栏的鼠标命中范围，并让员工页验收等到计划本身读回。四份相关文件共 8/8 通过。检索菜单的鼠标操作另在权限重查时复现并修正，检索、简报与群消息三个文件联跑 5/5 通过。[群消息与检索菜单](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md) · [员工职责](../../../../tests/community/employee-activity.test.mjs)

## `430f4fa1` 的社区回归

在独立工作树执行 `pnpm test:community`，274 项中通过 273 项，失败 1 项，取消和跳过均为 0，耗时 25 分 48 秒。检索、首页和群聊用例均通过。剩余失败发生在 Firefox 同时打开多个标签页后，测试没有等到选中发布副本的撤回确认。

`a58ce073` 让浏览器先激活原标签页，并核对实际接收鼠标按下事件的元素。测试仍在权限重查期间保持按下，松开后确认所选副本已撤回，其余副本仍可读取。相关的四个文件共 6/6 通过。[多标签页撤回核验](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md)

## `126d50d6` 的社区回归

在独立工作树运行 `pnpm test:community`，278 项全部通过，取消和跳过均为 0，耗时 29 分 24 秒。这轮包含真实工作台的多标签页撤回、指定对话停止、原快捷键，以及团队归档、定稿报告独立复核、定稿自动发布和群消息私人侧聊。[多标签页的操作与回执](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md) · [停止指定执行](../../migrate-workbench-interface/evidence/conversation-stop.md) · [四项决定](../design.md#团队交接发布和侧聊的四项补充)

后续提交的原生和 Compose 发行镜像另行核对。[`619fa63e` 的两种安装与断网开箱](release-versions.md)

## `619fa63e` 的社区回归

独立工作树运行 `pnpm test:community`，耗时 28 分 38 秒，280 项中 277 项通过，3 项失败，取消和跳过均为 0。

| 未通过的场景                                     | 复现与处置                                                                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 第二条消息已经排队，刷新后找不到第一轮的停止按钮 | 已接收的文字被恢复成草稿。`8c49f1bd` 改为按原请求号核对。与草稿、附件、多页对话、终端及看板联验 18/18 通过。[对话回执](../../migrate-workbench-interface/evidence/conversation-stop.md)          |
| 任务暂停后立即刷新，找不到继续按钮               | 浏览器尚未收到完整回执，此时应先核对原暂停请求。`1cfb7825` 明确验证这两步，任务目录和相邻行为 15/15 通过。[任务办理](../../migrate-workbench-interface/evidence/work-directory-navigation.md)    |
| 两个 Node 有同名目录，选择新环境后打开文件失败   | 延迟新环境读回时，旧目录仍可操作。修正后用同样的延迟核对了旧标签下载、新环境同名文件和撤销配对。[环境切换](../../migrate-workbench-interface/evidence/environment-file-tree.md#切换对话环境期间) |

## PostgreSQL 测试容器退出

在 `9036b202` 的独立回归中，Docker 已接受停止请求，紧接着删除同一测试容器时仍返回 409。该用例已记录失败，但其进程仍持有监听套接字；仅终止该用例进程后，原回归继续。测试夹具现在给 PostgreSQL 五秒正常退出，只对删除时仍在运行的冲突做有限重试。容器已移除可直接结束，其他冲突及连续三次失败按原错误报告。[夹具](../../../../tests/community/protocol-fixture.mjs) · [退出、已移除和失败分支](../../../../tests/community/fixture-cleanup.test.mjs)

故障注入 1/1 通过。真实 PostgreSQL、Temporal、两个配对 Node 和浏览器的委托审批用例单独重跑 1/1 通过，原来的来源限制仍生效。排查时另有一次单项运行在等待第二来源的员工申请时超时；后续两次诊断运行通过。这个超时与 Docker 清理错误单独记录。[委托审批验收](../../../../tests/community/delegated-approvals.test.mjs)

## `9036b202` 的社区回归

在独立工作树运行 `pnpm test:community`，282 项中 276 项通过，6 项失败，取消和跳过均为 0，耗时 32 分 29 秒。六项分别核对了产品行为、浏览器输入和测试容器的退出。[各项结果与复验](community-run-9036b202.md)

## `da94db08` 的社区回归

独立工作树运行 `pnpm test:community`，284 项中 282 项通过，2 项失败，取消和跳过均为 0，耗时 24 分 16 秒。委托审批、员工记忆和关键词检索均通过。员工执行详情沿用 [`d72f6051` 的复验](community-run-9036b202.md)。另一项只等到平台保存所选环境就发出终端快捷键，等待连接超时。再次运行时专门扣住环境读回响应，确认在此期间没有新终端；读回后，同一快捷键打开了目标 Node 的终端。[终端快捷键](../../migrate-workbench-interface/evidence/workbench-shortcuts.md)

## `d72f6051` 的社区回归

独立工作树运行 `pnpm test:community`，285 项中 284 项通过，1 项失败，取消和跳过均为 0，耗时 29 分 6 秒。草稿缩略图在鼠标按下和松开之间改变位置，原图未打开。`ef16c48d` 修复后，定向用例在按住期间切换窗口宽度，复验打开原图、用 Escape 返回和发送同一附件。该记录保留整套回归当时的结果。[草稿原图用例](../../../../tests/community/conversation-attachments-browser.test.mjs)

## 四项团队与协作行为联验

2026-11-25，在 `2ac03e8d` 的工作台和平台上串行运行下列四个文件，6/6 通过，耗时 1 分 18 秒。测试覆盖归档时停止接新工作并允许已接工作收尾、定稿后另建复核并保留第一次验收、只按已启用规则自动发布定稿，以及从群消息发起私人侧聊后只带回本人明确提交的片段。[团队归档](../../../../tests/community/team-archive.test.mjs) · [定稿后复核](../../../../tests/community/final-report-review.test.mjs) · [项目成果发布](../../../../tests/community/project-publication-rules.test.mjs) · [群消息侧聊](../../../../tests/community/group-side-chat.test.mjs)

## `b01e134d` 的社区回归

干净工作树运行 `pnpm test:community`，286 项中 285 项通过，1 项失败，取消和跳过均为 0，耗时 25 分 1 秒。草稿原图用例通过。唯一失败发生在员工资料用例，编辑入口移动后没有显示团队选择框。`439a2d82` 修复了原点击与等待读取时的取消，用员工、两支团队和两个版本复验。[资料编辑复验](../../migrate-workbench-interface/evidence/material-library.md#编辑资料时选择团队版本) · [同一提交的两种正式安装](release-versions.md)

## `da2303c5` 的社区回归

独立工作树冻结安装后执行 `pnpm test:community`。288 项中 287 项通过，失败 1 项，取消和跳过均为 0，耗时 22 分 47 秒。上一轮修复的资料编辑用例通过。此次失败发生在从资料关联跳到群消息之后，消息仍存在，后台刷新却让键盘焦点离开原文。在 `180358b5` 用可控刷新复现并修复，包括读者已切换到「查看范围」时保留该控件焦点。[复现与两项 Firefox 复验](../../migrate-workbench-interface/evidence/material-usage.md#群历史刷新后保留消息焦点)

## `180358b5` 的社区回归

独立工作树冻结安装后运行 `pnpm test:community`，289 项中 288 项通过，1 项失败，取消和跳过均为 0，耗时 23 分 46 秒。此前失败的群消息焦点用例通过。唯一失败发生在员工资料页离开团队版本选择时，Firefox 没有发出测试所等待的网络拦截事件。`f698b5b0` 在真实 HTTP 服务端观察取消与离页两种情况下的连接关闭，并核对后续编辑，三项定向联验通过。[两支团队的版本和复验](../../migrate-workbench-interface/evidence/material-library.md#编辑资料时选择团队版本)

## `f698b5b0` 的社区回归

干净工作树冻结安装后执行 `pnpm test:community`，290 项中 289 项通过，1 项失败，取消和跳过均为 0，耗时 29 分 22 秒。上轮失败的员工资料取消请求用例通过。本轮失败在员工档案的能力页，后台复查替换了鼠标正在按住的资料链接，松开后未进入资料页。`bdc7a5df` 修复后，同一按住流程分别核对了继续获准、期间撤权两种情况；另与资料编辑和两种方向的 Office 预览联跑 4/4 通过，耗时 1 分 7 秒。[员工档案复现](../../migrate-workbench-interface/evidence/employee-profile-activity.md#从员工能力页打开已获准的资料)

修复提交也从全新环境分别安装了本机 pnpm 和 Compose，并使用同批镜像断网开箱。[两种安装与离线开箱](release-versions.md#bdc7a5df-的两种安装与离线开箱)

## `bdc7a5df` 的社区回归

独立干净工作树冻结安装依赖后执行 `pnpm test:community`。292 项中 291 项通过，1 项失败，取消和跳过均为 0，耗时 27 分 20 秒。之前失败的员工资料取消与员工档案跳转均已通过。失败的员工代批用例等待一笔员工申请超时，另一次从同一提交独立启动时通过。定向复现定位到员工领取输入和审批详情读取阶段，修正后七项相邻用例通过。[代批与输入复验](delegated-tool-approvals.md#员工领取输入时的事务与审批详情读取)

## `37ad11cd` 的社区回归

独立干净工作树执行 `pnpm install --frozen-lockfile` 和 `pnpm test:community`。295 项中 294 项通过，1 项失败，取消和跳过均为 0，耗时 23 分 30 秒。员工领取输入、委托审批查询和此前的群消息回归均已通过。唯一失败发生在 Firefox 从市场进入应用模板的步骤。单独重跑当时的提交通过。后续对同一按钮验证了实际草稿响应在按下、松开之间到达时的行为。[模板入口复现与修正](../../migrate-workbench-interface/evidence/custom-mcp-applications.md#草稿列表加载期间切换到模板)

## `db4503b9` 的完整回归

独立干净工作树冻结安装依赖后执行 `pnpm test:community`，299 项中 298 项通过，取消和跳过均为 0，耗时 27 分。此前失败的市场模板导航已在本轮通过。Android Chrome 语音用例在测试清理阶段移除 ADB 反向端口时遇到 `protocol fault`。同一提交在同一模拟器上独立重跑 Android 用例，1/1 通过，耗时 24 秒。完整回归保留原失败记录。[Android Chrome 用例](../../../../tests/community/web-voice-browser.test.mjs) · [本次正式安装与离线开箱](release-versions.md#db4503b9-的两种安装与离线开箱)

修正移动端验收的端口清理后，测试会重新读取所选设备的转发表，核对两端地址。ADB 回执丢失或设备暂时离线时先核对现状，剩余映射仍属于本次测试才移除。端口清理使用独立测试收尾钩子。两个端口故障用例、Firefox 录音和 Android Chrome 录音联跑 4/4 通过，耗时 52 秒。结束后复查模拟器的反向映射为空。[清理回归](../../../../tests/community/android-port-cleanup.test.mjs)

## `2c394180` 的完整回归

在独立干净检出冻结安装依赖后运行 `pnpm test:community`。303 项全部通过，取消、跳过和待办均为 0，耗时 29 分 49 秒。Firefox 的市场模板入口和 Android Chrome 的录音及端口收尾在同一轮通过。本次结果对应业务结构 98。[市场模板入口](../../migrate-workbench-interface/evidence/custom-mcp-applications.md#草稿列表加载期间切换到模板) · [团队程序的固定版本授权](../../migrate-workbench-interface/evidence/skill-program-permissions.md)

## `a65b2f17` 的社区回归

独立检出运行完整社区用例共 305 项，301 项通过，两项浏览器断言超时，两项达到整项时限，耗时 55 分 48 秒。当时本机同时在构建三个镜像并启动独立 Linux 安装。在原检出结束这些并行操作后，仅串行复跑员工资料读写、员工档案、员工侧聊和项目对话目录四个受影响文件，5/5 通过，耗时 57 秒。这些结果分别记录，全套首次运行仍有四项未通过。[社区套件](../../../../tests/community/run-suite.mjs)

## `1b36dc08` 的完整回归

在独立干净检出冻结安装并运行 `pnpm test:community`。308 项中 305 项通过，3 项失败，取消、跳过均为 0，耗时 38 分 9 秒。

- 员工电脑页等待跳转超时。延迟登录响应可复现访客导航与员工工具栏按钮重名的问题，修复提交为 `b9cab0df`。[员工电脑入口回归](../../migrate-workbench-interface/evidence/employee-device-entries.md#首次打开员工电脑链接)
- 团队制作页在两页同时编辑时等待第四版草稿超时。在原独立检出单独重跑制作页与团队归档两个文件，3/3 通过，耗时 33 秒。加入请求跟踪后的 Firefox 用例也通过，尚未复现这个超时的原因。[两个标签页的实际保存与采用](../../../../tests/community/resource-drafts-browser.test.mjs)
- 归档补采样本在整套运行中被当成正常新工作，原用例的来源时间取自宿主，归档时间取自数据库。在修订的用例中，同一数据库给合成来源提供时钟，并单独断言该样本确实位于归档区间。两个归档场景 2/2 通过，分别核对历史由本人选办、恢复后正常派活，以及日历回调的去重。运行时的归档规则未作调整。[来源时间与办理结果](../../../../tests/community/team-archive.test.mjs)

## `2c88f1b0` 的中断记录

独立检出的日志停在第 105 项，整套没有结束统计。第 93 项在首页点「设置」后等不到「员工对外调用」入口。Firefox 单独控制登录响应和鼠标按下、松开顺序，复现了首页设置按钮被替换。[复现与两项入口复验](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#首次打开设置)

修正入口后，第一次联跑另在报告验收步骤等待超时。原外部工作文件单独重跑 1/1 通过，随后与员工电脑入口串行重跑 2/2 通过。此次超时的原因尚未复现。

## `853ba0d9` 的完整回归

独立干净检出冻结安装后执行 `pnpm test:community`。311 项中通过 310 项，失败 1 项，取消和跳过均为 0，耗时 25 分 14 秒。上一轮在外部派活页面遇到的入口和报告验收两步均通过。

失败来自独立打包平台的首次安装。测试故意留住首次身份响应，让用户从页头登录并创建密码；此时工作台只显示读取状态，用户无法打开登录。修复后，页头的登录按钮可在身份读取时打开，设置和工作内容等身份确认后再显示。验证同时释放原有的延迟响应，核对初始化得到的会话仍然有效。独立安装、员工电脑和外部派活三个 Firefox 用例串行 3/3 通过，耗时 38 秒。[独立安装用例](../../../../tests/community/workbench-login.test.mjs) · [工作台入口](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#首次打开设置)

## `ee0a8676` 的完整回归

独立干净检出执行冻结安装和 `pnpm test:community`。311 项中通过 310 项，失败 1 项，取消和跳过均为 0，耗时 31 分 39 秒。首次设密、旧身份响应释放和重新登录均走完，最后捕获到一次 Firefox 加载助手页面脚本失败。整套日志没有该次请求的 HTTP 状态。

用独立平台制品对助手脚本持续返回 HTTP 503，对照制品无法提供重试入口。修订后从原页重试，网络恢复即可使用原登录继续进入助手。首次安装、员工电脑和外部派活三个 Firefox 用例串行 3/3 通过，耗时 70 秒。[工作台恢复](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#登录后页面资源暂时无法读取)

## `f14bde91` 的完整回归

2026-11-25 在独立工作树冻结安装并运行 `pnpm test:community`。共 317 项，315 项通过，2 项失败，跳过及取消均为 0，耗时 27 分 26 秒。

- 在群消息「存成资料」中，测试重开面板后等待「核对未完成请求」超时。单独重跑选段用例 2/2 通过。随后在 Firefox 鼠标按下和松开之间挂起群历史复核，工作台重现了相同的缺失入口。修复后两个相关文件合计 3/3 通过。[触发条件和回执](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#在群消息复核期间找回已保存选段的回执)
- 工具申请已经存在时，另一事务锁住来源记录，重复请求在 10 秒内未取得预期的 409。单独重跑工具申请文件 2/2 通过。原全套日志没有记录是哪一个数据库连接在等待。[并发场景](../../../../tests/community/background/work-action-concurrency.mjs)

### 来源和任务正在更新时核对重复申请

同一制品重复跑工具申请，第二次重现超时。PostgreSQL 显示申请连接等待任务行，持有任务行的连接又在等待来源行。业务连接池上限为 10，当时尚有 5 个空闲连接。将这两个行锁固定在测试事务中，修复前的重复申请稳定超时。

平台先按本人、团队及任务读已提交的申请。相同请求和参数取得既有操作，修改同一编号的内容或换编号重复申请，分别得到对应的 409。全新的申请仍在获得任务锁与请求锁后重新核对。原批准所依赖的代批授权已经撤回时，沿用现有复核流程。[申请与核对](../../../../packages/teloa/platform/src/domains/work-actions/proposals.ts) · [批准状态](../../../../packages/teloa/platform/src/domains/approvals/store.ts)

同一事务持有任务及来源行锁期间，以上三项 HTTP 请求均取得预期响应。原外部服务仍共收到一次写入和一次结果查询。工具批准、MCP 结果核对、代批撤权与团队应用 OAuth 四个测试文件合计 5/5 通过。[双锁并发条件](../../../../tests/community/background/work-action-concurrency.mjs) · [三项响应及外部调用次数](../../../../tests/community/work-actions.test.mjs)

## `acbc9c13` 的完整回归

2026-11-25 在独立工作树冻结安装后执行 `pnpm test:community`，共 317 项，316 项通过，1 项失败，取消和跳过均为 0，耗时 25 分 39 秒。上一轮的群资料恢复与重复工具申请均通过。

失败发生在两个 Firefox 标签页撤回附件共享时。固定在鼠标按下与松开之间复核群历史，旧制品发出零次撤回。修订后，在原处松开发出一次请求，另一个已打开正文的标签页清除内容；移开鼠标再松手保留原共享。专项四项通过。[复现和修订后的实测](../../migrate-workbench-interface/evidence/workbench-interrupted-actions.md#撤回群附件时恰好复核历史)

## `662d92ec` 的完整回归

2026-11-25 在独立干净检出执行 `pnpm install --frozen-lockfile` 和 `pnpm test:community`，318/318 通过，失败、取消及跳过均为 0，耗时 24 分 54 秒。群附件跨标签页撤回、群选段存成资料、并发工具请求，以及双客户端核对原环境选择均通过。正式安装和冷恢复有各自的验收入口。[运行入口](../../../../tests/community/run-suite.mjs)

## `18168e8a` 的完整回归

2026-11-25，在独立检出用冻结锁文件安装并运行 `pnpm test:community`。318/318 通过，失败、取消和跳过均为 0，耗时 24 分 55 秒。此次还覆盖了项目目录筛选与任务进度。受管执行器的容器和回收由[专门的 Docker 用例](managed-tool-isolation.md)验收。

## `38aefbdc` 的完整回归

2026-11-25，独立检出冻结安装后执行 `pnpm test:community`，320 项中 319 项通过，1 项失败，取消与跳过均为 0，耗时 26 分 24 秒。失败发生在团队制作页打开第 2 版草稿。原检出单跑该用例通过。将助手建议稿的真实回包固定在鼠标按下和松开之间后，可以稳定复现按钮未展开。修订后的工作台通过三项相邻回归。[复现步骤和修订后的结果](resource-authoring.md#助手应答到达时打开草稿版本)

## `ad34a191` 的完整回归

2026-11-25，冻结安装后运行社区回归。323 项中 322 项通过，1 项失败，取消与跳过均为 0，耗时 28 分 15 秒。团队制作页和项目编辑通过。失败的员工档案用例在真正按住链接前暂扣了权限响应，修正顺序的签署提交为 `cc0d8550`，该用例连续两轮通过。[员工档案权限复查](../../migrate-workbench-interface/evidence/employee-profile-activity.md#从员工能力页打开已获准的资料)

## 测试数据库的端口映射

冻结版 `15562a6a` 的员工交接和手机资料目录用例分别在 Testcontainers 首次查 Docker 端口时遇到 `No host port found for host IP`。两项当时均未进入平台业务操作。测试现在给每个数据库独立命名，只在该错误下清理本次容器及其临时卷，最多重新启动两次。其他启动错误按原样返回。实际启动一个临时 PostgreSQL 后注入同一错误，已确认原容器被移除，新数据库通过 `pg_isready`。

2026-11-25，员工退役和交接、手机资料目录及容器清理等三份文件联跑 9/9 通过，用时 3 分 27 秒。[专用数据库夹具](../../../../tests/community/database-fixture.mjs) · [清理和重试范围](../../../../tests/community/fixture-cleanup.test.mjs)

## `15562a6a` 的完整回归

冻结安装后执行 `pnpm test:community`，325 项中通过 322 项，失败 3 项，取消和跳过均为 0，用时 35 分 32 秒。员工更正用例过早读取第二次请求，修订为等待原接口响应，见 `8fb66ed2`。员工退役和手机资料目录在测试数据库分配端口时停止，夹具修订为 `ab38e127`。[原决定回执](../../migrate-workbench-interface/evidence/record-change-review.md) · [数据库启动与清理](#测试数据库的端口映射)

## `1e49a060` 的完整回归

2026-11-25，在独立检出冻结安装后执行 `pnpm test:community`。330/330 通过，失败、取消和跳过均为 0，用时 31 分 4 秒。该版本覆盖团队隔离的扩展包原件、员工更正的请求回执和测试数据库启动时的端口核对。[社区回归入口](../../../../tests/community/run-suite.mjs)

## `1e49a060` 的发行组合

从签署提交的干净源码构建平台、Worker 和 Node 镜像。全新数据目录的 pnpm 与 Compose 两种启动验收 2/2 通过，用时 2 分 38 秒。两个部署均使用 PostgreSQL 16.15、业务结构 103、Node 日志结构 3、Temporal Server 1.32.2 和 DSH 0.2.1-rc.2。断网首次使用在只允许内部通信的网络上读取到三条示例记录，另建正式团队后记录和真实连接均为零，浏览器访问外部地址零次。[发行组合验收](release-versions.md)

## `e75c6d54` 的完整回归

2026-11-25，在独立检出冻结安装后运行 `pnpm test:community`。332 项中通过 330 项，失败 2 项，取消和跳过均为 0，用时 34 分 57 秒。「员工对外调用」在网页验收后等候 SDK 收到交付结果超时。「任务与计划」在点击暂停后等候填写原因的表单超时。在同一提交单独联跑这两份浏览器测试，2/2 通过，用时 18 秒。这两项在全量运行中的失败保留在本次记录。[原 API 工作](../../../../tests/community/external-employee-browser.test.mjs) · [任务目录](../../../../tests/community/work-directory.test.mjs)

### 任务详情重排时的两次操作

在同一份工作台构建中用 Firefox 按下任务详情的「暂停任务」或交付表单的「验收通过」，保持鼠标不动，让 390 像素的详情栏切换到桌面布局，确认原按钮已离开按下坐标再松开。旧实现两项均失败，前者没有打开原因表单，后者没有发出验收请求。两项在原全量运行中的现场没有记录指针坐标，此处记录的是可稳定重现的条件。

修正后，暂停会打开原任务的原因表单。验收向原任务提交了一次请求，版本号、决定和填写的原因均与按下时一致。主动把鼠标拖离按钮再松开时，请求数为零，外部调用方仍不能读取该稿。任务目录、外部员工网页、定稿复核、跨团队交接，以及员工外部调用与业务报告交付共 6 项通过；增加拖离检查后，员工网页用例再次通过。[任务操作](../../../../packages/teloa/workbench/src/client/work/TaskControls.tsx) · [报告验收](../../../../packages/teloa/workbench/src/client/work/TaskCompletion.tsx)

## `fe85def8` 的完整回归

2026-11-25，在独立干净检出上冻结安装并运行 `pnpm test:community`。333 项全部通过，失败、取消和跳过均为 0，运行时间 29 分 26 秒。上次全量运行中失败的两项均通过，另核对了按住任务确认按钮期间页面重排和主动拖离按钮的行为。[社区测试入口](../../../../tests/community/run-suite.mjs) · [任务目录](../../../../tests/community/work-directory.test.mjs) · [外部员工的交付与验收](../../../../tests/community/external-employee-browser.test.mjs)

## `badd5ce7` 的完整回归

2026-11-25，独立检出冻结安装后运行 `pnpm test:community`，333 项中通过 332 项、失败 1 项，跳过和取消均为 0，用时 33 分 16 秒。失败出现在团队 MCP 连接页，断开连接后重新打开连接设置超时。后来在 Firefox 按住同一按钮时让真实工具清单刷新，稳定重现按钮随页面重排移走的现象。修正提交 `8e499390` 的定向复验通过，重新连接后原员工的工具授权仍为空。[复现和修正](../../migrate-workbench-interface/evidence/custom-mcp-applications.md) · [浏览器与平台测试](../../../../tests/community/custom-mcp-applications.test.mjs)

## `caf3f8c4` 的完整回归

2026-11-25，独立检出冻结安装后运行 `pnpm test:community`，333 项中通过 332 项，失败 1 项，跳过和取消均为 0，耗时 33 分。失败出现在员工原回复的「工作概览」中，点击「资料来源」后等候同名手册的原文入口超时。同一提交单独运行这份测试时两项均通过。随后在 Firefox 暂缓一次概览响应，将数据到达时间固定在按下和松开鼠标之间，重现相同现象。修正后，原资料片段、分页、对话概览和资料被引用的去向共 4 项通过。[界面与复现](../../migrate-workbench-interface/evidence/dialogue-material-sources.md#概览加载时打开资料来源)

## `15d4f427` 的完整回归

2026-11-25，用独立干净检出冻结安装并执行 `pnpm test:community`，336 项中通过 335 项，失败 1 项，取消和跳过均为 0，耗时 33 分 30 秒。「资料来源」原回归通过。唯一失败是在团队名册返回目录后点击「按员工列」，等待员工出现超时。该提交单独运行原用例通过；让真实目录响应恰好在按下与松开之间到达，重现按钮向下移动 20 像素。给目录统计预留一行后，团队目录、名册、工作目录 7 项通过，耗时 1 分 27 秒。[返回名册时的布局复验](../../migrate-workbench-interface/evidence/team-directory.md#返回目录时的员工视图切换)

## `8cc1a240` 的完整回归

在这个固定提交的干净检出运行 `pnpm test:community`，共 342 项，341 项通过、1 项失败。耗时 31 分 15 秒，跳过和取消均为 0。上一轮失败的团队目录筛选通过，本轮失败发生在暂停后台工作的停止回执。

### 暂停后台工作时核对原模型回执

2026-11-25，固定提交 `8cc1a240` 的社区回归中，团队 Node 收到停止请求后，平台等待原模型调用结束超时。单跑原用例通过。随后让 PostgreSQL 的调度事务持有同一轮员工工作的行锁，同时送达 Node 的停止事件，观察两边等待的实际数据库锁，在旧实现中再次得到相同的超时。原全量运行没有保存数据库的锁日志。

平台现在只在 PostgreSQL 明确回滚事务后重试保存原事件。使用相同的锁交错，再联跑后台总开关、对话停止与平台关闭的 3 个测试文件，8 项通过，耗时 53 秒，跳过和取消均为 0。目标模型只启动一次，数据库只有一条停止事件，预算只登记一轮。随后重启 Temporal Worker，已暂停状态及待核对的外部操作仍可读取。[真实 Node 与 Worker 的并发验收](../../../../tests/community/background-control.test.mjs) · [持久事件入库](../../../../packages/teloa/platform/src/domains/executions/index.ts)

## `47a4fc2e` 的完整回归

2026-11-25，在固定提交的独立检出运行 `pnpm test:community`。共运行 194 个常规测试文件中的 347 项，全部通过，耗时 40 分 54 秒，失败、跳过和取消均为 0。上一轮失败的暂停后台工作用例在本次全量回归中通过，其中包括发出安全停止请求、保留待核对记录和重启 Worker。使用另一个固定提交进行的三套首次安装有各自的版本清单。[社区回归入口](../../../../tests/community/run-suite.mjs) · [三种安装的首次使用](release-first-use.md)

## 独立检出 `8e7034c9`

2026-11-25，从冻结依赖和独立构建运行 `pnpm test:community`。197 个常规测试文件共 351 项，通过 347 项、失败 4 项，跳过和取消均为 0，耗时 39 分 44 秒。另在同一检出用原断言串行运行涉及的四份文件，共 7/7 通过，耗时 60.4 秒。整轮结果保留四次失败。

| 失败的场景                    | 整轮观察与后续核对                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firefox 打开对话目录          | 第一次访问工作台时收到 `NS_ERROR_NET_RESET`，尚未办理目录操作。单独复验通过，首次重置原因尚未确定。[对话目录用例](../../../../tests/community/dialogue-folders.test.mjs)                                                  |
| 固定版 DSH 读取并修订员工资料 | 第三次模型请求期间停止，执行记录为 `assigned_work_incomplete`。同一检出复验完成了五次模型请求、撤权和原回执核对。首次中止原因尚未确定。[员工资料全链路](../../../../tests/community/employee-material-execution.test.mjs) |
| 从分类编辑返回市场            | 已看到恢复的用途筛选，立即计数时条目为 0。复验改为先等待同一个签名条目可见，再核对筛选结果恰好一项。目录、分类版本和两页编辑 3/3 通过。[分类与签名条目](../../../../tests/community/market-categories.test.mjs)           |
| 只读表格                      | 打开工作簿时首次检查发现一个可见的可编辑元素；当次只记录了数量。之后的独立用例还核对了双击工作表名的行为。[表格复验](../../migrate-workbench-interface/evidence/environment-spreadsheet-preview.md)                       |

## 独立检出 `79203cc5`

2026-11-25，从空目录冻结安装并运行 `pnpm test:community`。199 个常规测试文件共 354 项，通过 353 项、失败 1 项，跳过和取消均为 0，耗时 33 分 26 秒。上轮异常的登录后读取、固定版 DSH 资料执行、市场分类及只读表格均在本次整轮中通过。

未通过的是窄屏市场查找某团队的 MCP 应用。Firefox 在 10 秒内未找到对应的名称链接。该次日志未记录应用目录响应，无法确定当时是读取失败、条目加载未完成，还是页面表现异常。同一检出原样单跑这项测试通过，耗时 25.3 秒。

后续用例先核对正常响应中的团队号、应用号及实际链接，再令一次目录读取返回 503。在原页面重试后，打开的是同一团队的应用，原有授权、定义变化和撤权操作均通过。该次通过 1/1，耗时 10.5 秒。[市场读取、重试及员工授权](../../../../tests/community/remote-mcp-inventory.test.mjs)

## 独立检出 `00fe1c3c`

2026-11-25，从空目录冻结安装并运行 `pnpm test:community`。201 个常规测试文件共 360 项，通过 358 项、失败 2 项，跳过和取消均为 0，耗时 31 分 48 秒。上轮未通过的市场团队应用读取在本轮通过。

两项失败都发生在 Firefox 的项目页面。刷新后，有团队筛选的项目目录一度显示「全部团队」。在规则表单点保存，也曾等不到第 1 版回执。同一检出原样串行重试两项均通过，耗时 41.3 秒；首次规则保存的请求时序未留存。

在改动前的工作台延迟团队目录读取；另在新规则保存按钮按下与松开之间触发窗口焦点刷新。这两个用例均复现失败，耗时 31.7 秒。修正后与项目记忆联跑 7/7 通过，耗时 118.5 秒。用例核对列表读取期间的所选编号，以及保存后实际返回的第 1 版。[项目筛选](../../migrate-workbench-interface/evidence/project-directory.md) · [规则保存](../../migrate-workbench-interface/evidence/project-rules.md)

## 独立检出 `de78bbc7`

2026-11-25，从空目录检出该提交，使用 `pnpm install --offline --frozen-lockfile` 安装锁定依赖，运行 `pnpm test:community`。202 个常规文件共 **361/361 通过**，失败、跳过、取消均为 0，耗时 27 分 46 秒。工作台的团队筛选、规则保存以及按原版本重取证据在这一轮均通过。两个正式安装用例另行运行，最近的三种组合记录在[首次使用](release-first-use.md)。本次常规回归的代码基线早于团队首次建草稿的回执恢复及网页访问设置迁移。

## 独立检出 `743f665e`

2026-11-25，独立工作树离线安装冻结依赖，运行 `pnpm test:community`，363 项中通过 362 项，失败 1 项，跳过和取消均为 0，耗时 28 分 25 秒。首次创建团队资源草稿的回执恢复、网页访问设置的原入口及条件表单均通过。

失败项出现在资料阅读器，名单重试后找不到员工下拉框。在同一检出原样重跑，该项 15 秒通过。随后延迟交付名单，在用户已重新打开菜单时交付响应，稳定复现菜单消失。修正提交 `6ecb2e84` 的浏览器用例和权限、原文定位用例合计 3/3 通过。[复现与修正记录](../../migrate-workbench-interface/evidence/employee-search-batch.md#2026-11-25-名单重试期间重新打开菜单)

## 独立检出 `673e513f`

2026-11-25，独立工作树离线安装冻结依赖并运行 `pnpm test:community`，364 项中通过 362 项，失败 2 项，取消和跳过均为 0，耗时 28 分 9 秒。原预设界面的双屏宽检查通过。两处失败都发生在 Firefox。同一检出原样重跑草稿编辑及 Firefox、Android Chrome 网页录音，3/3 通过，耗时 81 秒。

- 资源草稿在第二位编辑者核对新版后仍禁用保存。用迟到的助手答复在鼠标按下与松开之间移动控件，复现了该错误。`f1e8524d` 保留按下时选中的版本，后续保存及采用的回归通过。[资源草稿联验](resource-authoring.md)
- 本地语音模型将合成短句中的编号写成了 `7,42`。工作台保留 Node 返回的原文。D3 的验收需要核对用户收到原文、能改正编号，并且只把本人最终发送的文本写入历史。[录音原文与人工修正](voice-and-terminal-return.md#录音草稿中的编号)

## 独立检出 `9cc02f6b`

2026-11-25，在冻结依赖的独立检出运行 `pnpm test:community`，367 项中通过 353 项，失败 14 项，耗时 31 分 37 秒，跳过和取消均为 0。11 项在对话刷新后找到了多个相同控件，另 3 项分别在附件、团队改名和六标签页对话中等待点击或刷新超时。

同一对话的环境选择与预设选择使用了相同的 React key。修正提交 `abb01d63` 后，分别复跑了涉及附件、环境、计划、员工资料、团队、终端、语音、快捷键和文件浏览的失败场景，均通过。原全量保留 14 项失败，后续固定提交另行统计。[会话控件与环境回执](../../migrate-workbench-interface/evidence/conversation-place-recovery.md) · [语音录音草稿](voice-and-terminal-return.md)

## 独立检出 `c1f3125b`

2026-11-25，在独立工作树安装冻结依赖后执行 `pnpm test:community`，370 项通过 369 项，失败 1 项，耗时 30 分 47 秒，跳过和取消均为 0。上轮 14 项失败在本轮全部通过。唯一失败发生在 Firefox 的项目记忆窗口，关闭依据后等不到原记忆的纠正按钮。同一检出原样串行重跑该文件，3/3 通过，耗时 50 秒。

另行暂停权限查询，在 Firefox 重现了来源窗口消失的情况。修复提交 `90884c27` 重新核对时隐藏正文并保留顶层窗口。项目记忆、员工来源撤权、七天提炼日历 5/5 通过。[复现步骤与修复验收](../../migrate-workbench-interface/evidence/project-context-memory.md#核对来源时用-escape-返回)

## 独立检出 `90884c27`

2026-11-25，独立工作树离线安装冻结依赖后执行 `pnpm test:community`。371 项中通过 368 项，失败 3 项，跳过和取消均为 0，耗时 34 分 34 秒。上轮的项目记忆窗口在本轮通过。

- 员工回复的来源用例在点击资料摘要时超时。同一检出原样重跑该文件 2/2 通过。另用视口变化复现了两次按下之间旧坐标失效的情况，提交 `93989573` 在发出每次真实按下时核对目标。[来源控件的两次按下](../../migrate-workbench-interface/evidence/dialogue-material-sources.md#两次按下分别核对目标)
- 报告跟进和资源草稿创建均在首次打开页面时等待 10 秒超时。发生时同机还有发行镜像在构建，两次均未进入业务断言。构建结束后在原检出串行重跑，2/2 通过，耗时 43.9 秒。该次日志不足以确定初次打开超时的原因。[报告跟进](../../../../tests/community/report-follow-up.test.mjs) · [草稿创建](../../../../tests/community/resource-draft-creation.test.mjs)

## 独立检出 `1d2dde25`

2026-11-25，在冻结依赖的独立检出运行 `pnpm test:community`，371 项中通过 369 项，失败 2 项，耗时 31 分 33 秒，跳过和取消均为 0。上轮的员工来源、报告跟进和资源草稿三项均在本轮通过。

- 关键词索引详情连续两次取数，第二次读到零行。控制一次刷新可复现相同的断言失败。用例改为分别检查重新查权时隐藏、授权读回后逐项匹配。[相同标题的索引行](../../migrate-workbench-interface/evidence/keyword-index.md#刷新时核对同名资料)
- 从巡检单点开一份固定版本的关联，目标标题未出现。同一检出原样重跑这两份失败用例，各自 2/2 通过。另在按住链接时暂缓一次实际查权，可重现原位置松开却没有导航的行为。[固定版本链接的操作与修复](../../migrate-workbench-interface/evidence/record-references.md#按下链接时重新核对读权)

## 独立检出 `7df07775`

2026-11-25，在签署提交的独立检出执行 `pnpm install --offline --frozen-lockfile` 后运行 `pnpm test:community`。共 374 项，372 项通过，2 项失败，零跳过、零取消，耗时 33 分 25 秒。此前失败的关键词索引用例本轮通过。

员工取消批量检索时的行数断言，在相同检出原样复跑通过。关联记录的读权回归在相同检出原样复跑时再次在按下前超时。分别控制真实权限查询的到达时间，两处均可复现。修正用例的读取和拦截时机后，两组交叉回归分别为 5/5 和 8/8。原全量结果保留，本次定向通过只覆盖上述操作。[批量登记](../../migrate-workbench-interface/evidence/employee-search-batch.md#撤销剩余登记后的权限刷新) · [关联记录](../../migrate-workbench-interface/evidence/record-references.md#按下链接时重新核对读权)

## 独立检出 `90b78d59`

2026-11-26，安装冻结依赖后运行 `pnpm test:community`，共 376 项，通过 372 项、失败 4 项，跳过、取消均为 0，耗时 38 分 7 秒。上轮的员工取消登记及固定版本关联记录已通过。此次全量有四项 Firefox 失败。

- 纯键盘办理在进入原消息时等待整页加载超时。六标签页终端在等 32 MiB 输出开始时超时。同一检出原样串行重跑这两项，2/2 通过，耗时 68 秒。分别控制被动资源加载和按键回执到达时间，核对了界面就绪及终端断线的处理。[键盘操作](../../migrate-workbench-interface/evidence/daily-work-accessibility.md#桌面纯键盘) · [终端输入](terminal-input-flow.md)
- 网页本地转写和可选 MiniMax 两项均在等「正在录音」时超时。同轮 Android Chrome 完成录音、编辑和取消，MiniMax 平台请求测试也通过。在原独立检出单跑 MiniMax 两项，平台通过、Firefox 仍卡在录音启动。测试使用合成音频和本地模拟的第三方接口。后续单独核对了时钟停住时的恢复及两种浏览器的正常录音。[麦克风复验](voice-and-terminal-return.md#已取得麦克风但音频时钟没有启动)

## 独立检出 `82924fd5`

2026-11-26，独立工作树离线安装冻结依赖后执行 `pnpm test:community`。382 项通过 378 项，失败 4 项，零跳过、零取消，耗时 39 分 16 秒。上轮的键盘、六标签终端和两条语音浏览器用例均通过。语音使用能提供合成音频的 Firefox 和本地模型服务。

- Node 离线拒收草稿后，网页清掉了原请求号，刷新时无法核对。提交 `9a4ec805` 保留可重试的原编号。离线再发、上下文改变、成功回执丢失、附件与草稿交叉回归 6/6 通过。[回执测试](../../../../tests/community/conversation-drafts.test.mjs)
- 群的权限复查会卸载历史行。全量在卸载的工具栏读到空样式。复验改为从仍挂载且能命中屏幕的行提取一次样式、另行断言透明度和指针命中；发群消息时核对真实 POST 回执。侧聊模拟丢回执时遇到连接重置，复验逐字节转发浏览器请求并等待平台已提交，再丢弃回包，核对重试参数完全相同且主聊只出现一条。两项 Firefox 用例通过，耗时 68 秒。[群与附件](../../../../tests/community/discussion-groups-browser.test.mjs) · [侧聊带回](../../../../tests/community/side-chats-browser.test.mjs)
- 已有任务的并发用例先锁来源再锁任务，与在途流程取锁顺序相反，PostgreSQL 中止了造场景的事务。复验先锁任务再锁来源，保留对另一读取方确实被阻塞、重复请求能立即核对、变更参数仍被拒和外部调用次数的断言。外部操作文件的两项测试通过。[并发装置](../../../../tests/community/background/work-action-concurrency.mjs) · [原目标核对](../../../../tests/community/work-actions.test.mjs)

## 独立检出 `b58e43b0`

2026-11-26，冻结安装后运行 `pnpm test:community`，共 383 项，381 项通过，2 项失败，零跳过、零取消，耗时 30 分 2 秒。上轮草稿重试、群工具栏、侧聊回执和并发核对均通过。

两项语音用例在连接测试用 Firefox 时收到 `EINVAL`。启动命令把一整条环境变量赋值语句传给了 Playwright。在同一检出改为读取实际回环 WebSocket 地址，确认地址格式后，串行运行两个原语音测试文件，四项全部通过，耗时 91.9 秒。录音为合成样本，识别服务为测试装置。[可选识别](../../../../tests/community/minimax-recognition.test.mjs) · [浏览器录音](../../../../tests/community/web-voice-browser.test.mjs)

## 独立检出 `4780fc46`

2026-11-26，独立工作树离线安装冻结依赖，核对语音测试浏览器的回环地址后运行 `pnpm test:community`。387 项中通过 386 项，1 项失败，零跳过、零取消，耗时 31 分 9 秒。两项语音用例均通过。唯一失败是员工资料页展开「关键词试搜与命中片段」后等待输入框超时。同一检出单独重跑原浏览器用例通过，耗时 28.3 秒。随后用真实指针和一次可控的权限刷新复现了这次点击丢失。[复现及修复验收](../../migrate-workbench-interface/evidence/keyword-index.md#展开试搜时刷新员工资料范围)

## 独立检出 `c1159125`

2026-11-26，新的独立工作树执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm test:community`，390/390 通过，失败、取消、跳过和待办均为零，耗时 30 分 13 秒。员工资料页的关键词试搜、跨项目记忆的读权核对和两项语音回归均通过。本次语音用了回环测试浏览器及合成音频。[关键词试搜](../../migrate-workbench-interface/evidence/keyword-index.md) · [项目记忆](../../migrate-workbench-interface/evidence/project-memory-sharing.md)

## 独立检出 `6d06cd16`

2026-11-26，离线冻结安装后执行 `pnpm test:community`。397 项中通过 391 项，失败 6 项，跳过、取消和待办均为零，耗时 30 分 29 秒。员工单聊仍按旧版工具清单断言。其余五项在打开文件栏后被执行小组浮层挡住，分别影响 HTML、图片、Office、PDF 和工作簿。两处修正后的专项结果单独记录。[员工工具与文件栏回归](../../migrate-workbench-interface/evidence/execution-team-panel.md#打开文件浏览器时的悬停)

## 独立检出 `bc270048`

2026-11-26，离线冻结安装后执行 `pnpm test:community`。401 项中通过 400 项，失败 1 项，跳过、取消和待办均为零，耗时 33 分 30 秒。上轮文件预览和员工工具的六项已通过。唯一失败发生在 Firefox 停止生成测试，它在订阅对话前等待了一段临时预览。后续提交 `410f6c86` 将有预览和无实时连接两种情形分别验收，四项专项通过。[停止生成与断线核对](../../migrate-workbench-interface/evidence/conversation-stop.md)

## 独立检出 `b312c5f3`

2026-11-26，在独立工作树离线安装冻结依赖，运行 `pnpm test:community`，402/402 通过，跳过、取消和待办均为零，耗时 31 分 25 秒。停止对话、员工脚本授权、每日记忆和六个标签页共用事件连接均通过。之后新增的程序分块传输和独立宿主回执单列验收。[员工脚本授权](../../migrate-workbench-interface/evidence/skill-program-permissions.md#刷新期间撤销员工的脚本许可) · [团队程序传输](team-program-transfer.md) · [宿主回执](team-executor-receipts.md)

## 独立检出 `56db7b1f`

2026-11-26，从冻结依赖运行 `pnpm test:community`，402 项中通过 400 项，失败 2 项，跳过、取消和待办均为零，耗时 39 分 8 秒。Firefox 打开员工名册和打开一条记忆的固定版依据分别超时。在同一提交上串行重跑这两个测试文件，3/3 通过，耗时 27.8 秒。[员工名册与招聘](../../../../tests/community/employee-hiring.test.mjs) · [员工记忆与依据](../../../../tests/community/memory-browser.test.mjs)

## 独立检出 `6bd6b446`

2026-11-26，离线冻结安装后运行 `pnpm test:community`，402 项中通过 400 项，失败 2 项，跳过、取消和待办均为零，耗时 36 分 24 秒。

- 每日简报用例期待额外一笔标题费用，实际只有记忆和简报两笔。任务执行记录不列入普通对话目录，也不会生成对话标题。`09dcf2bd` 的专项核对了实际模型请求与用量。[页头与辅助模型用量](../../migrate-workbench-interface/evidence/task-process-visibility.md#对话页头与辅助模型用量)
- Firefox 在第二次重建关键词索引后等待「刷新核对」超时。用同一冻结提交重跑该测试文件，2/2 通过，耗时 47.7 秒。该轮日志没有记录鼠标或索引刷新事件的顺序。[检索管理用例](../../../../tests/community/material-keyword-index.test.mjs)

## Ubuntu 发行候选 `2dd82e75` 的专项核对

2026-11-28，`pnpm --filter @teloa/worker replay` 对五份 Temporal 历史重放全部通过，耗时 1.26 秒。同一候选的扩展宿主与停用行为另有独立实测。[两个真实 DSH 宿主](isolated-dsh-extensions.md#ubuntu-上复验停用与实际宿主状态) · [发行包安装与恢复](community-source-package.md)

在同一 Ubuntu 发行检出中，以下三个使用实际容器的入口均以退出码 0 结束。

- `pnpm test:background` 通过真实 Temporal、人工批准、断线和结果核对。合成服务收到一次写入和一次核对；拒绝、撤权或过期的请求均未产生写入。
- `pnpm test:team-environments` 在助手与两个团队的三个环境中分别打开终端。同团队能读到共享文件，另一个团队读到的跨团队文件数为零。被撤销的接入请求遭到拒绝。
- `pnpm test:private-source` 核对了平台无法直接访问的数据源。团队 Node 重连后按原游标读到同一记录的新版本，一项工作只入队一次。另在浏览器关闭后验证了定时采集与暂停。[测试入口](../../../../tests/community/private-source-containers.mjs)

执行器的独立串行测试最初为 30/32。一次空闲 MCP 容器回收早于测试观察到的墙钟到期时间，另一次由 Node 发起连接时，清单检查返回失败。对照采样观察到测试虚拟机的墙钟在约一秒内相对单调时钟回退 311–839 毫秒；虚拟机同时启用了 NTP 和宿主对时。停用临时虚拟机里的 NTP、保留宿主对时后，在同一冻结提交重跑涉及的两个测试文件，5/6 通过。容器到期与两个方向的清单检查均通过，平台主动连接时的后续员工任务仍有一次等待报告超时。首次失败只记录了清单状态，无法据此确定原因。[空闲回收](../../../../tests/community/executor/application-mcp-session.test.mjs) · [员工实际调用与回执](../../../../tests/community/executor/paired-employee-local-mcp.test.mjs)

随后在同一冻结构建上运行补充失败详情后的两个测试文件，6/6 通过，用时 127.6 秒，零跳过。两个方向均完成了授权前读取、同一进程连续读取、按原回执核对和撤权后读取。空闲回收断言仍要求达到原许可截止时间，现在若提前回收会同时报告墙钟和单调时钟的实测间隔；清单检查若失败会报告平台返回的原因码。该轮通过只覆盖这六项。

在上述 Ubuntu 环境重新运行执行器的整组契约，将原有两处失败断言换为带详情的版本。核对了两轮测试名称及数量完全一致。32/32 通过，用时 507.4 秒，零跳过、零取消。

2026-11-28，macOS 候选 `7d92e664` 的春季跳时用例曾超过 90 秒。用当前 Worker 与真实 Temporal 单跑 `node --test --test-name-pattern='two missing spring times' tests/community/scheduled-plans.test.mjs`，macOS 1/1 通过（36 秒），独立 Ubuntu 1/1 通过（48 秒）。两个缺失的本地时刻按团队包规则合为一次补办或记为过期；重复检查同一窗口，事项编号与任务数均保持稳定。原全量超时的原因尚未确定。[日历回归用例](../../../../tests/community/scheduled-plans.test.mjs)

## 团队清除与只读查询并行 · 2026-12-02

独立检出 `e7f8de1a` 执行社区回归，应用程序权限读取返回 500，Firefox 的 OAuth 设置重载等待调用身份超时，保留该轮失败记录。团队范围查询当时使用的行锁与只读事务不兼容。改用事务级共享锁核对团队范围，永久清除用同一键的独占锁。团队生命周期行仍在实际清除事务里锁定。串行运行 `application-program-permissions`、`application-oauth-browser`、`team-purge`、`team-purge-preview`、`team-configuration-history` 和 `team-resume-preview` 六个测试文件，9/9 通过，零失败、取消和跳过。最终冻结源码另开全量回归。

## 4f56b345 的 Firefox 目录和独立窗口复验 · 2026-12-02

独立全量回归的第 115、116、135 项分别在首次目录、跨设备分组和员工独立窗口等待超时。原用例串行单跑时，目录的两次等待仍偶发超时，所等待的步骤随运行变化。使用测试仓库已有的回环直连 Firefox 和网页实际读取的登录结果确认进入测试页面。保持原有分组、快照及设备权限断言。带请求观测的同版运行三项全部通过。

一次扩大复验出现首次列表刷新时「加载更多」仍可见。单独观测该场景时收到了同一按钮的原生按下和点击，后续目录首段及分页读取返回 200，已加载项目保持。最终在同一产品产物串行执行 `dialogue-folders.test.mjs` 与 `employee-computer-browser.test.mjs`，5/5 通过，零失败、取消和跳过，用时 78.5 秒。变更只涉及测试的浏览器接线，首次活跃回归原始结果仍单列。[分组用例](../../../../tests/community/dialogue-folders.test.mjs) · [员工独立窗口用例](../../../../tests/community/employee-computer-browser.test.mjs)

## 协议 22 继续协商项目复盘能力 · 2026-12-02

签署候选 `4f56b345` 的全量回归在团队 Node 的两个连接方向都复现项目复盘工具缺失。实际项目已通过阶段验收，合成模型在下一轮收到的工具列表仍缺少复盘读写。Node 发给平台的版本候选最多八个，增加协议 22 后，引入复盘的协议 14 会被省略。修复后按最高候选版本与实际能力决定声明，平台继续依据实际协商版本校验。

重建 Node 后，串行执行 `project-milestone-node.test.mjs`、`node-protocol-versions.test.mjs` 和 `desktop-open-workbench.test.mjs`。12/12 通过，零失败、取消和跳过，用时 58.0 秒。两种连接方向均实际用 DSH 提交两版复盘，从原回复核对回执。旧版配对、回执与现代回环打开入口一并复验。[协议定义](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md) · [项目联验](../../../../tests/community/project-milestone-node.test.mjs)

## 独立全量回归及差异复验 · 2026-12-02

从 `4f56b345` 的签署源码独立检出并离线冻结安装，执行 `pnpm test:community`。TAP 计入子测试共 537 项，通过 529 项、失败 6 项、条件跳过 2 项，零取消，耗时 69 分 39 秒，原命令退出码 1。此处保留原始计数。

| 原始编号      | 现象与后续验证                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 115、116、135 | Firefox 在目录和员工独立窗口等待超时。保留界面和请求断言，使用测试的回环直连浏览器重新核对。`72aefc3a` 的 23 项专项包含三个原用例，全部通过。 |
| 330、331      | 两种连接方向遗漏 DSH 项目复盘能力。`72aefc3a` 修复版本声明，23 项专项包含两个原用例，均通过。                                                 |
| 508           | 发布构建有五处引用未定义的翻译键。`c0c427b3` 复用了工作台现有取消和草稿文案。重建后，翻译检查实际遍历的 2458 个键全部可解析。                 |
| 488、491      | 分别需要 Android Chrome 和预置的固定版 SenseVoice。用原 `4f56b345` 构建和合成录音逐项补验，手机录音与本机识别各通过 1/1。                     |

运行源码从 `4f56b345` 到 `c0c427b3` 的变化集中在 Node 的版本能力声明和工作台的五处文案引用。整套验收使用独立全量运行、所有异常的定向复验和最终候选的发行验证；这些运行的原始计数分开统计。[协议和浏览器专项](release-72aefc3a.md#协议和工作台回归) · [两项语音补验](release-4f56b345.md#手机浏览器录音) · [翻译键核对](../../../../tests/community/workbench-message-keys.test.mjs)
