# C03 从一条工具回执打开业务对象

原工作台在工具行显示对象卡，也在本轮对话结束后汇总这些卡。两处共用一份清单。核对基准 `61192a3b` 的 `conversation-object-receipts.ts` 及其导入，得到 55 个互不重复的工具名。下表省略共同前缀 `teloa_`。第二列可以逐项对照旧代码，第三列可定位新平台的事实和已有页面验收。

在该提交中，`conversationObjectToolNames` 直接列出 43 个名字，另展开 `applicationManagementToolNames` 的 7 个、`conversationProjectToolNames` 的 2 个和 `conversationTaskConfigurationToolNames` 的 3 个。原消息已可打开关联任务、本人保存的团队包草稿和员工保存的团队资料稿。员工改稿的原工具行按平台保存的版次和匹配的成功调用定位，其余工具行与回复汇总分别验收。[交办卡](conversation-task-cards.md) · [草稿卡](reply-draft-cards.md) · [员工改稿](dialogue-material-sources.md#从原回复核对员工保存的团队稿)

| 操作                   | 原工具名                                                                                                                                                                                                                              | 新平台从哪里核对                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 项目（2）              | `projects_create`、`projects_change`                                                                                                                                                                                                  | `/api/projects` 保存项目和变更回执。卡片要能按原项目号打开，包括两个项目同名的情况。[项目目录](project-directory.md)                                                                                                                                     |
| 任务（3）              | `task_configuration_create`、`task_configuration_save`、`task_materials_add`                                                                                                                                                          | `/api/work/tasks` 读取任务。已接到原消息的交办卡可打开同一任务和报告。原配置工具也能保存尚未执行的任务，需单独核对配置或资料版本。[已接入的交办卡](conversation-task-cards.md)                                                                           |
| 员工（4）              | `employees_create`、`employees_profile`、`employees_update`、`employees_lifecycle`                                                                                                                                                    | 以团队号和员工号读取档案。名册、档案变更和在岗状态分别有平台记录。[员工档案](employee-profiles.md) · [在岗状态](employee-status.md)                                                                                                                      |
| 协作群和群资源（5）    | `groups_create`、`groups_change`、`group_work_change`、`group_resources_save`、`group_resources_withdraw`                                                                                                                             | `/api/groups` 管理群及成员。群消息交办、成果发布或撤回各有原始记录。用群号、消息号和对应版本定位。[群信息](group-information.md) · [群内工作](group-task-assignments.md) · [群内成果](group-published-artifacts.md)                                      |
| 制作草稿（6）          | `create_draft`、`create_revise`、`method_reuse`、`create_drafts`、`create_preview`、`create_apply`                                                                                                                                    | `/api/resource-drafts` 区分创建、修订、预览和实际采用。原列表查询可以只返回候选项，只有指向特定草稿的回执才能打开该草稿。[创建与找回](builder-draft-creation.md)                                                                                         |
| 员工应用（7）          | `employee_application_connections`、`employee_application_get`、`employee_application_binding`、`employee_application_permissions`、`employee_application_default`、`employee_application_selection`、`employee_application_discover` | 由团队应用连接和员工授权分别提供事实。旧工具的连接列表本身不产生单个员工对象卡。绑定变化要回查所选员工及连接。[员工授权](skill-program-permissions.md) · [团队应用登录](../../2026-12-02-integrate-community-backend/verification/application-oauth.md)  |
| MCP 连接（4）          | `mcp_save`、`mcp_connection_connect`、`mcp_disconnect`、`mcp_update`                                                                                                                                                                  | `/api/mcp-applications` 管理自定义应用定义，采用后的连接在所在团队读取。卡片需区分已保存的定义和当前可用的连接。[定义、连接及调用](custom-mcp-applications.md)                                                                                           |
| 资料、目录和版本（10） | `resources_create`、`resources_update`、`library_create_folder`、`library_rename`、`library_move`、`library_save`、`library_apply`、`library_withdraw`、`library_revise`、`library_restore`                                           | `/api/materials` 及团队资料接口核对原件、目录和版次。阅读、改稿和分享分别受相应授权约束。[资料库](material-library.md) · [选定版本的复制](material-copies.md)                                                                                            |
| 技能（6）              | `skill_get`、`skill_edit`、`skill_availability_preview`、`skill_availability_change`、`skill_selection_get`、`skill_selection_change`                                                                                                 | `/api/skill-library` 读取本地定义，团队另存采用的版本、准备状态和员工授权。卡片应能区分改了一份定义和已让指定员工使用。[本地定义](local-skill-import.md) · [团队采用](../../2026-12-02-integrate-community-backend/verification/local-skill-adoption.md) |
| 扩展（1）              | `extensions_set`                                                                                                                                                                                                                      | 该工具保留为原 UI 的来源记录。团队采用 DSH 插件已[暂缓](../../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)，本轮无需接入该回执。                                                                                        |
| 员工工具授权（2）      | `role_tools_get`、`role_tools_change`                                                                                                                                                                                                 | 卡片目标是指定团队的具体员工，读取该员工实际获准的工具和账号。[员工工具清单](skill-program-permissions.md)                                                                                                                                               |
| 群内 Agent 授权（2）   | `group_agent_grant_get`、`group_agent_grant_change`                                                                                                                                                                                   | 原卡目标是群。新平台可核对群成员及其可见历史，群成员资格、员工工具授权与资料分享均有各自的依据。该组旧工具的授权回执仍待逐项对应。[群成员与历史](group-information.md)                                                                                   |
| 业务连接（3）          | `connector_instances_get`、`connector_instances_authorize`、`connector_probe`                                                                                                                                                         | 旧卡区分数据源、执行工具和 MCP。新版按团队的实际资源及连接读取绑定和就绪状态，探测一次不授予员工调用权。[数据源和同步](../../../../../docs/architecture/modules/c8-business-data/sources-and-sync.md) · [工具授权](skill-program-permissions.md)         |

## 两处显示怎样验收

基准解析器识别 13 种对象回执。`project`、`task`、`role`、`group` 是项目、任务、员工、群。`draft`、`skill`、`extension`、`mcp`、`connector` 用于草稿、技能、扩展和连接。`knowledge`、`knowledge-node`、`work-resource`、`work-resource-draft` 用于资料及其目录、工作资源和草稿。团队包另有自己的[资源定义](../../../../../docs/architecture/modules/c10-distribution/team-package-resources.md)。

- **工具行**核对调用编号、执行、成功回执及目标对象。有可见回执时可从原位置打开。失败、未知回执或只有模型文字时，保留可核对的状态。员工应用的连接列表和草稿目录查询要覆盖成功返回多项的情形。
- **对话末尾**在同一轮按对象类型和编号合并重复回执，保留最后一次结果。用两个同名对象、一个对象连续修改两次、两轮分别修改同一对象来核对。打开详情时由平台按当前可见范围读取，保留原回执指向的版本或请求。
- **已核对的边界**包括从指定消息打开原交办、从任务返回来源、由本人保存消息选段后核对资料版本。`teloa_capabilities` 和 `teloa_knowledge_save_message` 各在独立插槽注册，单独计数。其余条目的领域页面和原消息卡片分开验收。[交办卡](conversation-task-cards.md) · [能力查询](capability-tool-card.md) · [保存消息](message-materials.md)

## 原消息下的交办回执归并

员工团队稿的回执也按原回复和资料编号归并。2026-11-28，在真实员工改稿后，让相邻两页各交付一次同一份第 2 版回执。修复前，Firefox 在回复末尾显示两张卡。修复后回复末尾只有一张，展开原工具行仍能打开该次调用保存的版本。撤权后，两个入口均收起。运行 `node --test tests/community/employee-dialogues.test.mjs`，macOS 4/4 通过（134 秒），Ubuntu 4/4 通过（86 秒），两端均无跳过或取消。[浏览器与固定版 DSH](../../../../../tests/community/employee-dialogues.test.mjs)

用一次员工对话交办 65 项合成任务，其中两项同名。Firefox 先在第二页遇到 503，重试后让后一页重复交付前页最后一个任务的最新回执。修复前原消息显示两张指向同一任务的卡。现在按原消息和任务编号归并，最后收到的回执决定卡片内容。实测原消息显示 65 张卡，两项同名任务各占一张，逐张按 Enter 打开后地址均指向对应任务，返回时仍可找到原卡。先前标题已消失，全程未新增交办。对话卡及交办回归 6/6 通过。[分页、同名与原消息](../../../../../tests/community/conversation-task-cards.test.mjs) · [从交办返回原消息](../../../../../tests/community/dialogue-assignments.test.mjs)

在独立 Ubuntu 环境使用 `ebe37b17` 的发布构建，联跑交办卡、对话交办、团队安装清单与扩展许可四个测试文件。首轮 9/10 通过，测试收尾时仍有拦截器向已关闭的服务转发请求。改为回放从原接口读取的两页后，又验证出后台刷新可能抢先解除测试设置的 503。现在直到本人从原卡按下「重试」才返回第二页，打开同名任务前恢复真实接口。四个文件重跑 10/10 通过，零跳过，耗时 154 秒。

2026-12-01，macOS 的 `46ef030b` 整轮第 76 项在 Playwright 回放分页回执时收到 `Route is already handled!`。原拦截函数要先等待页面返回「重试」状态。修订后的夹具由原按钮的点击事件主动通知测试进程，拦截函数直接按已记录的状态回应，结束回放时等待已有拦截完成。第二页的 503、真实键盘重试、重复任务回执、同名任务和零新增写入的断言保持。[分页与收尾](../../../../../tests/community/conversation-task-cards.test.mjs)

两端复用 `46ef030b` 的平台和工作台产物，在独立用例目录串行运行 `conversation-task-cards` 和 `dialogue-assignments`。macOS 6/6 通过，用时 155.6 秒。Ubuntu 5/6 通过，用时 152.5 秒。改动的分页用例两端均通过。Ubuntu 的另一项长参数审批用例在刷新时等待原消息 12 秒超时，尚未进入恢复任务卡的断言。保留该失败，同版单跑时仅增加失败诊断，原时限和断言不变，1/1 通过，用时 26.7 秒。该次未复现超时。

## 从项目原回复打开已送审成果

2026-12-01，实际 DSH 负责人从项目对话提交引用第 1 版报告的成果。不属于本项目的报告提交被拒绝。主动连接用例在平台提交后丢弃响应并重送原请求，原回复仍只有一份成果回执。API 核对原回复、执行、项目、员工和成果版本，员工身份查询、无效游标及其他对话均按范围处理。本人验收后将团队 Node 停止。Firefox 在原回复下读到同一份已验收的成果，并从卡片打开正文和任务第 1 版报告入口。注入其他执行号时卡片隐藏并提供重试，重新读取后恢复。[两种连接方向和视口](../../../../../tests/community/project-milestone-node.test.mjs)

平台、协议、DSH 适配器和工作台构建通过。在实际 PostgreSQL 上从 `6c3b009b` 的业务 schema 147 升到 149，再启动一次，迁移历史连续。旧成果正文、作者、固定编号和版次均按原接口原样读取，旧成果没有被关联到新对话。本人直接提交、阶段成果验收和项目调整共 3 项回归在两端通过。首轮浏览器夹具的拦截被后台刷新覆盖，卡片和报告的定位也有误。修正夹具后另行复验。

修正后的 `project-milestone-node.test.mjs` 在 macOS 和独立 Ubuntu arm64 各 2/2 通过，无失败、跳过或取消，用时 151.1 秒、93.9 秒。Ubuntu 核对了平台、Node、协议、适配器、工作台构建产物和最终测试文件的摘要，并使用自己的 PostgreSQL 与 Firefox。桌面和窄屏均通过键盘从卡片进入实际成果，链接指向同一个任务报告第 1 版。

签署提交 `5a71c133` 的最终测试文件使用浏览器窗口的 DOM 常量。按同样方式复验，macOS 和独立 Ubuntu 各 2/2 通过、零跳过，分别用时 84.4 秒和 97.7 秒。

## 从项目原回复打开申请和复盘

2026-12-01，固定版 DSH 负责人在同一轮提出两项不同的调整申请并提交一份阶段成果。平台按同一原回复交付三个业务编号，分别显示，分页从原成果或申请编号继续。另在两段项目对话分别保存第 1、2 版复盘。同一项目的新版本没有进入上一段对话。关闭团队 Node 后，用 Firefox 从原回复打开指定调整，核对申请理由和拟改范围，再从第一段复盘对话打开已经结清待办的第 1 版。打开详情后项目设置保持原值。两种连接方向分别覆盖桌面和窄屏。[用例](../../../../../tests/community/project-milestone-node.test.mjs)

在真实 PostgreSQL 以 `5a71c133` 的源码包写入本人提交的复盘，再从 business schema 149 升到 150 并重启。原正文、作者和版次可按原地址读回，原记录没有取得对话执行编号。平台、协议、Node 适配器和工作台均构建通过。首轮 Firefox 用例按整行纯文本匹配拟改范围，忽略了页面的字段前缀。修正为分别核对申请理由和拟改值，实际页面仍使用原组件。

修正后的 `project-milestone-node.test.mjs` 在 macOS 和独立 Ubuntu arm64 分别通过 2/2，零失败和跳过，耗时 74.8 秒和 40.9 秒。Ubuntu 核对同一套编译产物和最终用例摘要，使用自己的 PostgreSQL 与 Firefox。相邻的项目设置、里程碑验收和复盘留存另各通过 4 项。仓库回归 25/25 通过，工作台 53 行的迁入目标和前后截图均可定位。

## 从项目原工具行打开确切回执

2026-12-01，在同一轮使用固定版 DSH 提交阶段成果和两项调整，再在两轮分别保存复盘第 1、2 版。断开 Node 后，从浏览器的原工具行打开阶段成果和指定报告版次，逐一打开两个同名工具调用对应的调整申请，再打开原复盘第 1 版。跨项目的失败调用无卡片。人为制造两行指向同一申请的歧义后，这两行收起对象入口，回复末尾仍可打开平台已保存的申请。不带工具位置参数的旧客户端继续收到原结构。[项目与浏览器用例](../../../../../tests/community/project-milestone-node.test.mjs)

从协议 19 降到 18 后，Node 等重新协商到 19 才补发原编号的未确认事件，确认后停止补发。更新平台、工作台、Node 和 DSH 适配器后，运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/node-protocol-versions.test.mjs tests/community/project-milestone-node.test.mjs`。macOS 和独立 Ubuntu arm64 各通过 11 项，零失败、跳过或取消，耗时 35.2 秒和 48.1 秒。Ubuntu 核对了构建产物与最终用例摘要，使用自己的 PostgreSQL 和 Firefox。[协议用例](../../../../../tests/community/node-protocol-versions.test.mjs)

### 重读回执时的键盘焦点

2026-12-01，在 Firefox 展开成功提交阶段成果的原工具行，把焦点放在卡片。平台发布工作更新时暂扣本次读取，卡片因结果待核对而收起。修复前焦点丢失。修复后焦点回到该次工具调用的行。放行读取后，按 Tab 找回同一张卡，再按 Enter 打开原成果及固定版依据。用实际 Node 和固定版 DSH 走两种连接方向，macOS 2/2 通过，用时 86.3 秒，零跳过。工作台类型检查与构建通过。[浏览器步骤](../../../../../tests/community/project-milestone-node.test.mjs)

独立 Ubuntu arm64 按摘要核对同一套构建产物与测试源，使用独立的 PostgreSQL 和 Firefox 重跑两种连接方向，2/2 通过，零失败、跳过或取消，用时 190.6 秒。

### 同类调整申请的回执位置不一致

2026-12-01，复用固定版 DSH 在一轮内提交两笔不同的项目调整。Firefox 读取项目回执摘要时，测试让两笔申请的工具位置互换，申请本身与执行编号不变。修复前，原工具行显示另一笔申请。原消息下仍能打开两份各自的业务记录。[浏览器复现](../../../../../tests/community/project-milestone-node.test.mjs)

工作台读取项目对话的工具记录时显式请求该次调用保存的回执类型与编号，两者与项目摘要都相符才显示卡片。有冲突时隐藏对应工具卡，在原工具行提供只读重试。两份申请仍可从原回复查看，不修改申请或项目状态。未请求附加字段的工具记录沿用原格式。[平台读取](../../../../../packages/teloa/platform/src/domains/conversations/tool-activity.ts) · [工作台工具行](../../../../../packages/teloa/workbench/src/client/conversation/tool-activity/ChatToolGroup.tsx)

macOS 构建及工作台类型检查通过。串行运行 `tests/community/project-milestone-node.test.mjs`，两种 Node 连接方向各通过一项，共 2/2，零失败、取消或跳过，用时 113.5 秒。用例从两个原工具行分别核对编号，发现冲突时检查两笔原业务记录仍可读，再用键盘重试并从原工具行打开指定申请。

macOS 另外串行运行 `tool-activity-browser`、`tool-activity` 与 `node-protocol-versions`，15/15 通过，零失败、取消或跳过。包括暂挂页的历史、嵌套调用、原能力查询结果和协议降级后未确认的原回执。`pnpm test:repo` 25/25 通过。

独立 Ubuntu 26.04.1 arm64 从已核验的 `a23fa69f` 源码包加入 `8868128a` 的代码和测试补丁，逐一核对补丁摘要，离线按锁文件安装并重新构建。工作台的 701 个文件路径及 SHA-256 与 macOS 一致。工作台类型检查通过，串行运行 `project-milestone-node`、`tool-activity-browser` 和 `tool-activity`，8/8 通过，零失败、取消或跳过，用时 174.9 秒。包含两种连接方向的回执换位、原回复保留和键盘重试。[项目回执测试](../../../../../tests/community/project-milestone-node.test.mjs) · [浏览器相邻回归](../../../../../tests/community/tool-activity-browser.test.mjs)

### 摘要缺少调用位置时重读原工具行

2026-12-02，在 Firefox 保留两笔成功调整、各自的工具记录和原回复，只让项目回执查询省去其中一笔的调用位置。修复前，该笔的原工具行失去卡片，也找不到重试按钮。现在等本轮摘要读完后，在原工具行提示重读。另一笔调整的工具卡和原回复里的两笔记录仍可查看。键盘触发重试后，工作台按原对话、执行、调用及回执编号重新核对，打开原申请详情。[浏览器用例](../../../../../tests/community/project-milestone-node.test.mjs) · [原工具行](../../../../../packages/teloa/workbench/src/client/conversation/tool-activity/ChatToolGroup.tsx)

运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/project-milestone-node.test.mjs`。macOS 和独立 Ubuntu arm64 各 2/2 通过，零失败、取消或跳过，分别用时 38.1 秒和 48.8 秒。两端各用自己的 PostgreSQL、平台、固定 DSH 和 Firefox，Ubuntu 逐项核对了 701 个工作台文件与测试源码的 SHA-256。macOS 串行复验 `tool-activity-browser`、`capability-tool-card` 和 `project-milestone-delivery`，4/4 通过。工作台构建与类型检查通过。

### 历史成果返回另一版时重试

2026-12-01，独立 Ubuntu 的 `46ef030b` 整轮第 315 项已从工具卡进入原成果地址，等待正文时超时。原构建专项复验中，同一连接方向通过。另在两个真实验收版本间回放读取，从历史打开第 1 版时返回第 2 版。旧构建不显示正文，但一直提示读取中。新版提示关联不符并开放重试，期间不显示下一版的报告和验收入口。重试仍从原编号打开第 1 版，并核对它引用的原报告。[版本历史与回执测试](../../../../../tests/community/project-milestone-delivery.test.mjs)

工作台类型检查和生产构建通过。用 `node --test --test-reporter=tap --test-concurrency=1` 联跑 `project-milestone-delivery`、`project-milestone-node` 和 `project-private-preferences`。Ubuntu 核对同一工作台构建和测试文件的归档摘要，5/5 通过，用时 173.8 秒，其余组件沿用 `46ef030b`。macOS 联跑 3/5 通过，两个问题分别是另一项工具回执夹具提前解除错误，以及撤回完成后的刷新超时。工具回执夹具现等浏览器从原控件按 Enter 才放行有效回执。

修正夹具后，以同一工作台构建重跑 `project-milestone-node.test.mjs`。macOS 和独立 Ubuntu 两种连接方向各 2/2 通过，零失败、取消或跳过，用时 54.9 秒和 51.9 秒。两次均从工具行的对应卡片打开原成果和第一版报告依据。

## cf92ae44 的对话对象回执复验

2026-12-01，macOS 从 `cf92ae44` 冻结源码及其工作台构建运行以下三个测试文件，使用 Firefox 和本地测试数据，7/7 通过，零失败、跳过或取消，用时 131.1 秒。核对原能力查询、两个标签页中的同一批准及完整参数、历史任务卡翻页和对话切换，以及阶段成果、两条调整和复盘的原工具行。两种 Node 连接方向下，关闭执行 Node 后均可从原位置打开实际的项目对象及固定版本。该轮覆盖这些已有回执，其他原工具仍按上表逐项核对。[冻结构建](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#cf92ae44-的冻结构建与复验准备)

首轮 TAP 已输出全部结果，外层记录脚本随后因使用 Zsh 的只读变量 `status` 未能保存退出码。更换外层变量后在同一构建按原范围复跑，再次 7/7 通过，零失败、跳过或取消，用时 123.2 秒，退出码为 0。

```sh
node --test --test-concurrency=1 --test-reporter=tap tests/community/{project-milestone-node,conversation-task-cards,capability-tool-card}.test.mjs
```

同类用例在独立 Ubuntu 的新发行候选上与私人 Shell、无工具侧聊和过程组一起复验。[a23fa69f 的 9 项结果](../../2026-12-02-integrate-community-backend/verification/release-a23fa69f.md#原对话中的工具和任务回执)
