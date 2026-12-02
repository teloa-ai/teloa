# 按验收行核对原工作台和独立前端源码

基准为 `61192a3b`。从原工作台的插件入口和独立访客入口出发，逐文件追踪静态导入、字面量动态导入、相对样式和素材。类型导入单列。页面编号和主要文件来自七份正式逐页清单，新工作台的入口按 Vite 实际构建输入校验。[逐页清单](../../../../../docs/architecture/entrypoints/workbench-migration/index.md) · [新工作台目标文件](../../../../../config/workbench-migration-targets.json)

查询单行时，`targets` 给出实际进入工作台构建的文件，`retainedSources` 给出已按条件迁入、留作后续启用的源码。清册同时核对源码存在及其打包状态。[员工模板比较组件的独立验收](team-package-editions.md#员工模板比较界面)

## 固定版 DSH 迁入文件的去向

用 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --row C05` 可查文件预览和终端的原文件、固定包版本、当前目的路径及构建状态。`--package @deepseek-ai/dsh-client-ui-sidebar-documentpreview` 按上游包查看同样的文件对照。共享文件的 `pages` 列出适用的验收行。

2026-11-30，从固定版 DSH 核对 [66 个文件的去向](../../../../../config/workbench-dsh-sources.json)。其中 54 个已进入现行构建，包含附件与工具过程、审批、执行小组、终端、只读文件预览、预设和快捷键的源码、样式或词条。另外 12 个是留存的文件差异审阅和完整轨迹面板文件。工具同时核对源码包版本、适用的原补丁，以及实际构建随附的上游 MIT 许可。全量来源检查覆盖 74 个上游包、66 处宿主注册和 53 行前后截图。页面可操作状态继续按各行验收记录核对。

分别在临时样本中去掉附件样式的构建输入、改动产物中的 MIT 许可，以及把原附件组件改指不存在的路径，检查均拒绝对应样本。恢复后，逐页和按包查询通过。[检查入口](../../../../../scripts/architecture/workbench-source-inventory.mjs)

右栏分栏迁入固定版 `ui-dockkit` 的布局、拖动、焦点、样式和类型，共 22 个文件。构建输入包括其中 19 个文件，其余 3 个是类型。图标、菜单和提示复用工作台已有组件。右栏的文件路径与 Node 标识保留在 Teloa 的页签适配层。[DockKit 目的文件](../../../../../config/workbench-dsh-sources.json) · [MIT 许可](../../../../../packages/teloa/workbench/src/client/files/LICENSE)

## 从空检出单独构建工作台

2026-11-30，在 `479d17af` 的干净检出中执行 `pnpm install --offline --frozen-lockfile` 后直接运行 `pnpm build:workbench`，Vite 无法解析尚未编译的 `@teloa/protocol`。同一提交按 CI 原有顺序执行 `pnpm typecheck`、`pnpm check:workbench-sources` 则成功，因为 `pretypecheck` 已构建全部新包。[仓库脚本](../../../../../package.json)

修正后，根命令先构建协议包，再构建工作台。分别从只含这两个包的干净检出和含九个新包的检出构建，`dist` 的 695 个文件逐一比对 SHA-256，全部相同。另用容器构建使用的锁文件裁剪工具只保留前两个包的依赖，临时根清单仅保留待测命令。离线安装后核实依赖目录中没有 DSH 和 dsh-context，再运行同一命令，695 个文件仍逐字节相同。3,459 个构建输入中，仓库包只涉及工作台和协议。[构建输入检查](../../../../../scripts/architecture/workbench.vite.mjs) · [隔离安装使用的工具](../../../../../deploy/community/isolate-build.cjs)

从该工作台构建核对了 74 个固定版上游包、66 处原宿主注册、53 行页面的迁入目标及前后截图。另在九包检出中，用 Firefox 向独立打包的平台完成设密、登出和重新登录。仓库入口和来源检查的 9 项测试通过。CI 现先执行独立构建和源码核对，再运行全仓类型检查。这次在本机完成复验。[登录流程](../../../../../tests/community/workbench-login.test.mjs) · [CI 步骤](../../../../../.github/workflows/ci.yml)

### 独立平台上挂载 11 个视图

2026-11-30，从 `0a2b8c42` 仅提取工作台和协议包，用裁剪后的锁文件离线安装。依赖目录没有 DSH 或 dsh-context。构建的 699 个产物路径和 SHA-256 均与完整工作区相同，3,488 个实际构建输入的仓库包归属均为工作台或协议。基于同一版构建复核了 74 个上游包、88 个迁入文件、66 处原宿主注册和 53 行前后截图，15 个迁入文件按条件单独保留。[DSH 文件对照](../../../../../config/workbench-dsh-sources.json)

Firefox 从独立打包的平台重新登录，逐个进入首页、需要你、对话、员工、团队、市场、资料、任务、计划、项目和设置，并核对各自的界面。平台安装中无法解析 DSH、DSH 配套 Cordis 或 Node 引擎适配包，测试进程也未启动 Node。macOS 和 Ubuntu 各通过 1/1，均无取消或跳过。各页的业务操作、Node 联动及条件面板仍按逐页清单验收。[独立打包和路由测试](../../../../../tests/community/workbench-login.test.mjs)

## 按页查实际验收

2026-11-29，核对 `7ed997d6` 解压构建的工作台。整个 `dist` 目录与执行来源检查的构建逐文件相同。使用固定 DSH 源码及 `--require-current-screens` 复查，74 个上游包、53 行原图和迁后图均可定位，每行都有已迁目标。66 处原宿主注册中 42 处已接入，14 处部分接入，8 处仅迁入源码，宿主内部和其他版本各 1 处。各项操作的回执与条件见下列逐页记录。[三种安装的同版工作台](../../2026-12-02-integrate-community-backend/verification/release-first-use.md#7ed997d6-的发行包与运行版本)

在 `1a9ccd77` 的发行构建上使用 `--slots` 核对了全部 66 处原宿主注册。39 处已接入、13 处部分接入、12 处仅迁入源码，另有 1 处属于宿主内部，1 处属于其他版本。最新逐项状态见[原注册清单](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)。以下 53 行按用户实际操作登记，包含原版与新版截图、启用条件和回执。

- [工作与对话](page-acceptance/work-and-conversations.md)
- [团队、项目与业务](page-acceptance/teams-and-business.md)
- [资料、市场与设置](page-acceptance/library-market-settings.md)

2026-11-27，在 `78785545` 的发行构建上重新核对了 66 处原注册。42 处已接入，14 处部分接入，8 处仅迁入源码，另有宿主内部和其他版本各 1 处。53 行的原版与新版桌面、窄屏图片共 212 处引用。核对过程中发现两处交办入口遗漏了同一个待决定事项，已在[交办卡清单](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md)中标明。[一次确认交给多名员工](../design.md#一次确认交给多名员工)

每行可以并排打开同一项操作的原版和新版桌面图，也可以切换到两张窄屏图。2026-11-26 核对全部 53 行，共 212 处图片引用。每组四张图都能在该行链接的同一篇取样记录中找到。B06 的看板模板比较、M06 的员工模板比较、S09 的语音设置和 S10 的右栏页签展示独立组件。M07 使用虚构评分展示条件面板，M02 对照原加载表单与新版正式导入的版本核对。各页的开放条件和真实操作回执见同一行的记录。

2026-11-25 完成原界面取样。上面三个目录的每一行都可直接打开「原桌面」和「原窄屏」，并沿同一行查看数据、操作和取样方式。53 行共 106 个图片引用。W09 和 M05 共用从资源草稿打开分享预览的原组件。M06 选取员工模板版本比较，M07 选取公开评价确认。每页的新平台回执和首版启用条件仍在对应行单独登记。

本轮重新取样了 C01 的搜索结果和 M02 的本地包加载。C01 在两种视口中命中同一段合成回复。M02 的原表单在加载前列出一个员工和一个技能，点击加载后才向宿主提交。[C01](conversation-directory.md#正文命中和目录切换) · [M02](team-package-editions.md#本地包加载前的原界面)

## 逐页清点与待接入操作

2026-11-26，提交 `03974648` 对 53 行执行带固定 DSH 检出、两种视口样本和发行构建输入的来源检查。每行都有原入口、迁入目标和四张对照图。按文件去重，逐页表指向 252 个已进入构建的文件、25 个单独保存的条件组件或依赖。基准工作台两个入口、各页主要源码及 74 个上游包的检查均没有未解析的相对运行时导入。按包查询还能看到固定版 DSH 自己的 248 处注册声明，分布在 56 个包；其中包括原部署关闭的上游计划页和实验插件。[固定版的取材范围及启用条件](dsh-browser-packages.md)

基准 Teloa 插件的 66 处注册另按实际去向核对。36 处已接入、18 处部分接入、11 处仅迁源码、1 处属于旧宿主内部。29 处仍有后续工作的行都列出了操作、依据和下一步。17 处只待实现或复验，5 处只随既定条件开放，4 处只等产品决定。另有 2 处既有可独立推进的工作也有条件入口，1 处既有可迁入的操作也涉及拒收草稿的保存范围。通过 `--slots` 可从每条原声明找到相应的页面和决定。[原注册清单](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)

在仅有 9 个新包的浅检出 `619374d3` 中构建，Vite 记录了 3,381 个输入。其他工作区包和已安装 DSH 包进入工作台的文件数均为 0。来源图、逐页截图和原注册的三项检查通过。OpenSpec 4.2 记录本轮清点；每个操作能否在正式工作台办完，仍在第 3 组逐页验收。[隔离检出的构建验证](../../2026-12-02-integrate-community-backend/verification/pre-release-review.md#ci-如何在没有旧包时验收) · [工作台构建输入检查](../../../../../scripts/architecture/workbench.vite.mjs)

此后迁入了 C02 的原请求恢复面板。再查同一份清单，独立保存的源码增至 26 个，已进入构建的逐页目标仍为 252 个。[面板源码与两种视口的原版对照](prompt-rejection.md#资料引用失败后的原草稿)

接回输入框的绑定提示后，逐页进入构建的目标增至 253 个。对照相邻的原注册也查明，订阅提示只在旧商业宿主内显示。66 处注册中，37 处已接入、16 处部分接入、11 处仅迁源码、1 处属于宿主内部、1 处属于其他版本。[两种提示的原件与实测](conversation-place-recovery.md#对话输入框的读取和重试)

2026-11-26 对照原插件后，将「复核后交付」单列为仅迁源码。原卡显示模型参与审稿后的正文，任务详情的本人验收处理随后提交的固定版本。重新检查 66 处原注册，37 处已接入、15 处部分接入、12 处仅迁源码，另有 1 处宿主内部标记和 1 处其他版本入口。[原卡与迁入后的浏览器对照](reviewed-delivery-card.md)

2026-11-30，在 `5af5198a` 分别执行 `pnpm check:workbench-sources`、`pnpm check:workbench-sources --slots` 和 `pnpm test:repo`。53 行都有迁入目标。66 处原注册中，42 处已接入、14 处部分接入、8 处仅迁源码、1 处属旧宿主内部、1 处属其他版本。按「后续安排」计数，11 处仍标为接入或复验，14 处标为待产品确认，5 处按既定条件开放，同一处可有多个标记。仓库测试通过 25/25，零失败和跳过。本次使用仓库已登记的上游清册，逐页实测范围仍以各行回执为准。[原注册及条件](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)

### 389f0979 的来源与逐页样本复核

2026-11-30，以与发行包逐文件一致的工作台构建和固定版 DSH Git 对象执行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`，并用 `--slots` 单独复核原注册。11 个原视图、1,254 个原宿主文件、74 个上游包、88 个迁入的 DSH 文件均可定位。53 行各有迁入目标和前后样本，66 处原注册仍为 42 处已接入、14 处部分接入、8 处仅迁源码、宿主内部和其他版本各 1 处。本轮核对的是源码、发行构建和留档样本的对应关系。页面操作及开放条件查各行的实际回执。[发行候选](../../2026-12-02-integrate-community-backend/verification/community-source-package.md#389f0979-的员工工具授权候选)

### 4905d9f5 候选的逐页来源复核

2026-12-02，在 `8cb5dd75` 检出复核 `4905d9f5` 候选的工作台来源。两个提交的工作台代码、来源配置及核对脚本一致。以 `61192a3b` 和固定 DSH `687f282e` 核对 11 个原视图、74 个上游包和 88 个已迁入的 DSH 文件。53 行都能找到迁入目标及新旧两种视口截图。66 处原注册的状态仍为 42 处已接入、14 处部分接入、8 处仅迁源码，宿主内部和其他版本各 1 处。后续安排中有 11 处须接入或复验、14 处有产品待决项、5 处按既定条件开放，部分注册有多项安排。

执行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json` 和 `pnpm check:workbench-sources --slots --json`，均退出 0。`pnpm test:repo` 25/25 通过，零失败、取消或跳过。逐页操作回执及余项仍按[工作台任务](../tasks.md)核验。[发行候选的安装及回归](../../2026-12-02-integrate-community-backend/verification/release-4905d9f5.md)

### C03 待决条件核对

2026-12-02，复查 C03 三处只标「待接入或复验」的注册。在原工具行及原回复中展示创建项目、修改员工工具授权的结果，都依赖原对话能否执行相应写入。文件读写工具展示当次正文也需沿已登记的决定。这三处已分别链接到原待决项。现有项目回执、团队改稿、能力查询和私人 Shell 均沿用已确认的入口。[对象回执](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/work-cards.md) · [对话工具](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md)

重跑 `pnpm check:workbench-sources --slots --json`，66 处注册的迁移状态未变。17 处涉及待决事项。11 处标为待接入或复验的注册均同时有待决条件。此处计数按注册，同一个产品决定可以影响多个注册。原注册的测试 1/1 通过。

### 6686e054 发行构建的来源核对

当前工作台构建与 [6686e054 正式包](../../2026-12-02-integrate-community-backend/verification/release-6686e054.md)的 701 个文件逐项相同。用 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json` 核对，53/53 行均有构建目标及原版、新版两种视口的截图索引。全部 74 个固定 DSH 上游包、88 个迁入文件与 66 处原注册可定位。`pnpm test:repo` 25/25 通过，无失败、取消或跳过，用时 18.0 秒。截图所对应交互的实际回执见[逐页验收](#按页查实际验收)。

## 复查一页

```sh
pnpm build:workbench
pnpm check:workbench-sources
pnpm check:workbench-sources --row C05
pnpm check:workbench-sources --slots
pnpm check:workbench-sources --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens
pnpm check:workbench-sources --dsh .runtime/upstream/dsh --package @deepseek-ai/dsh-experimental-client-ui-agent-team
```

按行可看到原组件、依赖文件、宿主插槽、运行时包和已进入新版构建的组件。`--slots` 列出每处注册的文件、行号、注册名和在源码中可见的条件。内联函数或按运行数据装配的入口保留原注册位置。需要固定版 DSH 代码时，把本机的上游检出传给 `--dsh <目录>`。检查器从固定的 Git 对象读取，即使工作目录已切到其他版本也能复核。全量逐文件结果用 `--json` 输出，文件名与组件的对应关系可直接检索。

`--samples` 按行核对 PNG 的版别、文件和实际裁图尺寸。加上 `--require-current-screens`，缺任一张迁后图会报出对应行号。查询只留原图的历史索引时可省略这个选项。与 `--row C01` 或 `--json` 合用可以取得两套图的路径和尺寸。原工作台有 11 个视图键、183 个主要文件和 1254 个宿主可达文件。

### 2062c129 发行候选的来源对照

以 `diff -rq` 核对本次检查使用的工作台与冻结候选，701 个产物一致。用固定版 DSH Git 对象运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`，53/53 行都有原图、新图和实际构建目标。74 个上游包和 88 个已迁入的 DSH 文件均可定位，15 个文件按条件单独保存。[冻结构建](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#2062c129-的整轮测试源码)

另用 `--slots` 核对 66 处原宿主注册。42 处已接入、14 处部分接入、8 处仅迁源码、宿主内部和其他版本各 1 处。11 处仍标有接入或复验工作，其中 8 处还涉及待定行为。其余 3 处分别为 C03 的原工具行对象卡、对话末尾对象汇总和工具过程细节。界面图和构建目标用于核对来源，实际操作仍以相应行的回执为准。[原宿主注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md) · [C03 对象回执](conversation-object-receipts.md) · [工具过程](tool-process-outcomes.md)

2026-11-26，在本机运行 CI 的来源核对步骤，从官方仓库只取固定的 DSH 提交，核对 74 个上游包、66 处宿主注册及 53 行的两套截图。构建、清册与发行脚本测试通过 7/7。在临时索引中移除 W08 的两张新图，同一检查准确报出 W08；历史读取报告 53 行有原图、52 行有新图。远程 CI 的正式候选回执仍由 R09 跟踪。[CI 步骤](../../../../../.github/workflows/ci.yml) · [截图索引测试](../../../../../scripts/tests/workbench-source-graph.test.mjs)

2026-11-25 重新核对原插件。早先的 65 处显式注册之外，`NativeProcessOutcomeFlow.tsx` 还接收了作为函数参数传入的插槽服务，登记一个空渲染器以通知宿主刷新过程标题。当前检查器从两个原入口找到全部 66 处注册声明。同一声明可按多个键启用。按逐项证据登记时，30 处已接入，23 处部分接入，5 处仅迁源码，7 处待迁入，1 处为原宿主内部标记。`--slots` 和按页查询可看到各自的证据与差异。漏行、重复、目标文件与发行构建不符都会导致检查失败。[原注册对照](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md)

`--package` 可按包名核对固定版入口、包内依赖、宿主注入服务及补丁作用的文件。逐页清单引用了 59 个上游包。按发行版本清单再查，另有 15 个面板、宿主和测试包，共核对 74 个包、1184 个包内可达文件。按页查阅仍只列该页使用的源码系列。[其余 15 个包及各自用途](dsh-browser-packages.md)

## 2026-11-23 的源码核对

| 核对对象                       | 实际结果                                                                                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teloa 基准                     | 11 个视图键，53 个验收行，183 个不同的主要源文件。插件入口和访客入口的静态依赖合计 1254 个文件。按行读取时均能从固定 Git 对象解析出本地文件。                                                                               |
| 动态装配                       | 找到 65 处显式插槽注册；其中 46 处可直接对应一个导入的组件文件。其余记录回调或动态注册位置，页面是否在实际条件下出现还要按行操作。                                                                                          |
| 固定版 DSH                     | 在 `687f282e8625c6b8d11ff58211a90524be2e4317` 核对 59 个界面、条件面板及其公共包的版本和客户端入口。许可证与独立工作台随附的上游文本一致。旧前端三份适用补丁的摘要一致，对应会话标题区、会话目录和 Agent 预设。             |
| 基准中未从两入口导入的主要文件 | W06 的 `PlanScheduleSummary`、T03 的 `BusinessSpaceForm`、B02 的 `BusinessDataSourceSummary`、B04 的 `BusinessReassignment`、S03 的 `ConversationBudgetSettings` 均有源码。对这些行还需在对应页面核对实际承担该操作的控件。 |

固定版 DSH 的清册包括按条件提供的面板。第三方 `dsh-context` 单列为组合依赖。新旧路径进入同一行，只表明能定位需要对照的代码。页面是否可用，仍以对应的浏览器操作、前后截图、回执和启用条件为准。当前各行是否有新入口由检查命令实时列出。[DSH 取材范围](../../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md) · [逐页验收进度](../tasks.md)

## 插槽装配的逐页源码

在基准 `61192a3b` 的 66 处宿主注册中，原工作台有些控件通过局部函数或插槽选项传入。清单现能从 C02 找到任务创建提示 `TaskCreationNotice.tsx`，从 C03 和 L04 找到文件卡 `ProducedFileCards.tsx` 及其原样式。在 53 行页面清单中可定位的宿主文件从 1,068 个增至 1,121 个，涵盖宿主入口可达的全部 383 个 TSX 文件。

用固定 DSH 源码运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens --json`，核对了 74 个上游包和 53 行页面的新旧截图索引。完整输出保留了宿主的 1,254 个源文件。尚未归到具体页面的 133 个文件包括 132 个 TypeScript 文件和由宿主入口加载的品牌图标 `teloa-mark.svg`。检查会报告失去页面归属的原 TSX 视图。逐页操作结果继续按验收清单单独记录。

源码图与宿主注册的四项测试通过，覆盖两个同名局部渲染函数、通过选项传入的组件、对象属性简写和原样式追踪。

## 从原页面查用过的本地接口

旧项目有些页面由宿主传入接口对象。例如 T01 的 `ProjectOverviewPage.tsx` 通过 `import type` 引用 `project-api.ts`。此前逐页清单略过了相对路径的类型引用。现在每行的 `typeSources` 列出该页原有运行时源码直接引用的本地类型文件，涵盖类型导入、类型重导出和 `import(...).Type`。路径按基准提交的文件树解析。运行时代码、样式及素材的清单继续按实际导入核对。[来源分析](../../../../../scripts/architecture/workbench-source-graph.mjs) · [类型与运行时代码的回归样本](../../../../../scripts/tests/workbench-source-graph.test.mjs)

2026-11-30，使用固定版 DSH、两种视口的截图和实际构建输入核对全部 53 行及 74 个上游包，各行本地类型引用均成功解析。53 行合计引用 253 个不同的本地类型文件。原宿主单独装配的 133 个文件中，98 个能从具体页面查到类型引用，余下 35 个可从完整 JSON 的 `outsidePageSourcesWithoutTypeReferences` 定位。逐行比对修正前后的运行时文件、运行时包、未解析的运行时导入和插槽声明，53 行全部一致。

核对新版时，T01 的原项目接口对应项目页对 `/api/projects` 的查询。W04 的类型清单可定位原 `task-run-api.ts`，任务列表与交办的现行职责见平台接口分工。类型引用可以定位旧接口，具体动作仍按对应页的行为和回执验收。[新项目页](../../../../../packages/teloa/workbench/src/client/projects/ProjectsPage.tsx) · [平台接口分工](../../../../../docs/architecture/entrypoints/workbench-migration/platform-interfaces.md)

### 从插槽追到局部辅助函数

2026-11-30，原插槽的渲染函数有时调用另一层局部函数，选项也可通过辅助函数返回组件。清册现在按当前文件的词法绑定跟进函数及简单别名，并处理递归引用。测试先在原扫描器复现遗漏的正文和页头组件，再核对修正后的完整来源；同名的另一处插槽仍各自归属。[扫描实现](../../../../../scripts/architecture/workbench-source-graph.mjs) · [回归用例](../../../../../scripts/tests/workbench-source-graph.test.mjs)

从 `61192a3b` 和固定 DSH 源码重跑，66 处注册、53 行前后截图和 74 个上游包检查均通过。仍是 1,254 个宿主文件，其中可以具体归到页面的文件从 1,121 增至 1,133。留在页面之外且没有直接类型引用的文件从 35 减至 31。新定位的路径包括业务记录带入输入框、首页能力及原调用结果解析。这些路径只说明原代码从哪里进入页面；功能状态按各行的操作证据登记。

在 `8903c7b0` 的工作台上重新运行同一检查。53 行都有实际构建目标和新旧截图，74 个固定上游包可核对。66 处原注册中，42 处已接入、14 处部分接入、8 处仅迁源码，另有原宿主内部和其他版本各一处。余下 31 个未归到页面且没有直接类型引用的文件中，10 个属于原壳、启动和语言装配，另有对话会话与草稿 7 个、输入引用 3 个、项目与任务接口 3 个、成果与回执辅助 5 个、市场 1 个、台账与办理流程 2 个。清查按各文件在原宿主的实际引用定位，仍需按对应入口核对功能。`pnpm test:repo` 共 25 项通过。[原宿主注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md) · [逐页验收任务](../tasks.md)

2026-11-30，在签署提交 `4023ec56` 运行本节的来源与截图校验，53 行均有迁入目标和两种视口的前后图，固定的 74 个上游包、66 处原注册均可追溯。单独运行 `--slots`，得到 42 处已接入、14 处部分接入、8 处仅迁源码、原宿主内部及其他版本各一处。11 处仍需实施或复验，14 处带产品决策，5 处带开放条件，分类可以重叠。`pnpm test:repo` 25 项通过。真实操作和启用条件见[逐页验收任务](../tasks.md)。

### 从页面查原宿主的目录和回执处理

2026-12-01，按基准 `61192a3b` 中的实际调用，补齐四行的原源码入口。[C01 对话目录](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#c01)包括目录分页与连接恢复后的刷新。[W05 任务详情](../../../../../docs/architecture/entrypoints/workbench-migration/work.md#w05)包括从原任务发起后续核验时对原请求和回执的检查。[T02 项目详情](../../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02)包括成员列表、修改回执及成果发布规则。[L04 成果面板](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l04)包括从原会话选取消息以及保存、发布的恢复记录。各行的新版实际操作以平台回执验收。

带固定 DSH 源码和两种视口的新旧截图重跑清册。增加七个主要源文件和相应依赖，1,254 个原宿主文件中归到页面的从 1,133 个增加至 1,141 个，页面外且没有直接类型引用的从 31 个减至 23 个。其余页面的运行时来源逐行核对一致。全部 53 行仍有构建目标和前后截图，74 个上游包、66 处原注册均通过。仓库工具测试 `pnpm test:repo` 25/25 通过。

在独立 Ubuntu 的 `a23fa69f` 冻结构建串行复验四行的已有操作。共 10/10 通过，零失败、取消或跳过，退出码 0，用时 254.1 秒。目录核对了离线定位、读取中切换和原创建回执。项目核对成员移出后交回负责人、只发布验收定稿，以及按原规则版次重试。任务测试从原看板下钻补证并核对各轮结果，成果测试在 Firefox 查回原发布、撤下指定副本及恢复阅读器。[目录用例](../../../../../tests/community/conversation-directory.test.mjs) · [成员用例](../../../../../tests/community/project-members.test.mjs) · [发布规则](../../../../../tests/community/project-publication-rules.test.mjs) · [报告补证](../../../../../tests/community/report-follow-up.test.mjs) · [成果发布](../../../../../tests/community/artifact-publications-browser.test.mjs)

### 核对全部原宿主文件

继续从原入口查到七行的接线。W01 的布局和 W05 的任务技能记录分别回到外壳及任务详情。C01 包含初次打开、从业务对象恢复和副本的原接线，C02 包含草稿、附件及输入引用来源，C04 包含按业务环境打开日常对话。M02 登记单项技能导入预览，S02 登记主题应用和 DSH 设置及侧栏的词表。对话复制、员工提及等操作的实际边界继续按[迁移设计中的决策记录](../design.md)逐页核对。

从同一 Git 基准和固定 DSH 源码重跑，1,254 个原宿主文件全部定位。1,160 个进入某页的运行时闭包，89 个由页面的本地类型引用定位，余下 5 个是[跨页接线](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md#原宿主的跨页接线)。本次新增了 19 个可定位的运行时文件，其中 18 个之前也没有直接类型引用。核对了 53 行新旧两种视口的截图、原注册、实际构建入口和保留源码。逐行比较确认七行外的运行时闭包相同。

在独立 Ubuntu 从 `a23fa69f` 正式包核对 701 个工作台文件后，串行运行五份接线相关用例。12/12 通过，零失败、取消或跳过，退出码 0，用时 296.8 秒。用例确认切换对话保留原草稿，切换环境时核对原回执，单项技能导入可回读原文件与固定版，以及外观设置可跨浏览器更新。最后从独立平台登录并核对 11 个视图，无须启动 DSH 或 Node。[草稿](../../../../../tests/community/conversation-drafts.test.mjs) · [环境选择](../../../../../tests/community/conversation-environments-browser.test.mjs) · [技能导入](../../../../../tests/community/local-skills.test.mjs) · [外观与账户](../../../../../tests/community/workbench-display.test.mjs) · [平台登录](../../../../../tests/community/workbench-login.test.mjs)

### 区分原注册表与跨页源码表

对照 `ea2c21a3` 的发行构建执行 CI 的完整清册检查时，旧脚本把导航页里的 `client/index.ts` 当成注册声明，导致校验失败。增加同一文件和其他 Markdown 文件里混用两类表格的测试，复现相同错误。解析器只在首列为「基准文件及行」的表格内读取注册，同时继续拒绝缺失、重复、错误的行号及无效证据。跨页源码的用途说明仍保留在导航页。[检查实现](../../../../../scripts/architecture/workbench-host-registrations.mjs) · [回归用例](../../../../../scripts/tests/workbench-host-registrations.test.mjs)

以同一发行构建的 701 个文件核对摘要后，运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens`。检查通过，并核对 53 行的目标及新旧截图、66 处原注册、74 个 DSH 上游包以及 1,254 个原宿主文件的去向。实际操作仍按[逐页验收记录](#按页查实际验收)办理。[候选构建与专项](../../2026-12-02-integrate-community-backend/verification/release-ea2c21a3.md)

## 工作台构建随附的第三方声明

2026-11-27，以 `--dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens` 运行 `pnpm check:workbench-sources`，核对了 74 个固定版上游包。随工作台分发的 DeepSeek MIT 许可逐行等于固定提交的 `LICENSE`。构建目录中实际存在 DeepSeek、DOMPurify、PDF、表格四份许可文件。发行声明中的六个本地链接均能打开。原有 641 行依赖表和收录的许可原文与改动前逐一相同，表中 `0.2.1-alpha.1` 的记录来自 10 月 8 日的扫描。[社区版工作台与 Node 的第三方声明](../../../../../THIRD_PARTY_NOTICES.md#community-workbench-and-teloa-node)

## 独立第三方插件 dsh-context

2026-11-24 核对了基准工作台采用的 `dsh-context@0.65.0`。npm 发行记录的 `gitHead` 与上游标签 `v0.65.0` 指向同一提交 `65d1c77ac95a6d4fc16b1613bccf4446cab9b325`。发行压缩包的 SHA-512 与 pnpm 锁文件的 integrity 相同。解包后的 `lib/client.js` 与基准安装逐字节相同（661293 字节，SHA-256 为 `070e82d3e5933471a058ee15e082683e44be6c9ce36a2e680cdc08eb1aca3a71`）。许可证与该提交的 Apache-2.0 原文一致。[固定发行记录](https://registry.npmjs.org/dsh-context/0.65.0) · [固定源码及许可证](https://github.com/bowenliang123/dsh-context/tree/65d1c77ac95a6d4fc16b1613bccf4446cab9b325)

原界面的 TypeScript 位于该提交的 `src/client/`。从 `index.ts` 可定位对话标签、右侧栏、概览、设置和 `/context` 命令。npm 发行包仅含编译后的客户端。后续复核面板或适配 Node 时使用同一源码版本；当前跨端接入范围见 B7。[原界面入口](https://github.com/bowenliang123/dsh-context/blob/65d1c77ac95a6d4fc16b1613bccf4446cab9b325/src/client/index.ts) · [Agent 可观测性](../../../../../docs/architecture/core/b7-observability/agent-observability.md)
