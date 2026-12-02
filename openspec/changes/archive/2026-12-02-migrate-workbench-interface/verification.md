# 规划核对记录

W09 与 C03 已核对从草稿回到首次选用的私人回复，覆盖不同回复正文相同、后续改稿和放弃草稿。[来源消息与键盘焦点](evidence/reply-draft-cards.md#从当前草稿回到首次选用的回复)

B01、C02 与 W05 的记录证据清单已从原对话和本人办理的报告核对。[空清单、读取身份和重试](evidence/record-conversation-input.md#空证据清单和报告读取身份)

C03 的工具过程组已按原主聊与执行接入，独立核对了固定版 DSH 的六次工具调用、历史回执及失败子调用的标题。[源码、回执和浏览器验收](evidence/tool-process-outcomes.md)

[按页查实际验收](evidence/source-inventory.md#按页查实际验收)可按 53 个原页面编号找到对应的操作、界面对照和回执。B06 的图片、CSV 和群消息见[看板分享](evidence/dashboard-sharing.md)。

S03 开发者工具的本人偏好已从两台设备的通用设置与执行诊断核对。[保存、失败与恢复](evidence/local-settings-controls.md#在两台设备查看同一份诊断)

T02 的项目规则已从原抽屉办理，并在员工对话和任务中核对实际收到的版本。[项目规则、并发编辑与撤回](evidence/project-rules.md) · [原书本入口的记忆和归档](evidence/project-context-memory.md)

## 市场、员工和凭据设置接入 · 2026-11-22

M01/M02 迁入当前工作区的市场卡片样式、四分类导航、`IndustryResourceBrowser`、准备面板以及详情页键盘切换。员工页沿用 `StaffRoster` 的名册、员工头像和状态标签。S04 沿用原 `SettingsLayout`，凭据输入、账号归属和授权清单改接平台。独立工作台直接构建。Firefox 操作了官方包、本地包、选技能、建立两支团队、绑定甲团队账号、授予和撤销工具，并核实乙团队没有该账号选项。[实际操作测试](../../../../tests/community/team-market.test.mjs) · [后端回执与拒绝用例](../2026-12-02-integrate-community-backend/verification.md)

本次覆盖这些页面上的上述操作。市场公开评价、员工档案其余栏目、设置页其余入口及全页视觉对照按[逐页清单](tasks.md)单独核验。

2026-11-22 在当前 `codex/openspec-workflow` 工作区检查。本轮验收对象为设计和任务计划。真实界面、平台契约、源码迁入、浏览器操作及许可证随实现核对。

## 基准与原始证据

- `git rev-parse --short HEAD` 在开工时返回 `c7d88108`。`git diff --exit-code 61192a3b HEAD -- packages config scripts pnpm-lock.yaml` 用于核对当前源文件与 D1 选定的界面基准。
- 路由取导航状态 `61192a3b:packages/client/ui-workbench/src/client/workbench-navigation-state.ts`、实际页面挂载 `61192a3b:packages/client/ui-workbench/src/client/WorkbenchFrame.tsx`、设置装配 `61192a3b:packages/client/ui-workbench/src/client/settings-integration.ts` 和独立入口声明 `61192a3b:packages/client/ui-workbench/package.json`。文件存在、视图可注册、服务实际可用分别核对。
- DSH 取[固定包版本](../../../../config/dsh-package-versions.json)、本机安装包的 `package.json#repository.directory`、`lib/types`、组件/`lib/client.js`、组合与停用项 `61192a3b:packages/bundle/cordis.patch.yml` 和补丁装配 `61192a3b:scripts/runtime/native-runtime.mjs`。固定源包中的组件可用来定位实现，不等于已经迁入前端或在该部署启用。
- 历史浏览器样本可从工作台测试目录 `61192a3b:packages/client/ui-workbench/tests` 定位，如 `attention-drawer.browser.test.ts`、`business-dashboard-live.browser.test.ts`、`employee-first-chrome.browser.test.ts`、`artifact-reading.browser.test.ts`、`market-share-import.browser.test.ts` 和 `guest-workbench.browser.test.ts`。它们描述原有操作，当前规划不引用其以往运行结果作为新实现的证据。

## 本轮检查结果

本节记录静态清单、文档质量及 OpenSpec 校验结果。待实施时按[任务清单](tasks.md)追加实际接口、运行环境、对照样本、执行结果和偏差。浏览器截图、移动读屏、Node、模型和 Temporal 联调尚待实施。

| 实际检查                                                                                                                                                                     | 结果                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git diff --exit-code 61192a3b HEAD -- packages config scripts pnpm-lock.yaml`，以及对上述基准执行 `git ls-tree -r --name-only`                                              | 前端及依赖输入与 D1 基准没有差异。基准工作台 client 目录共 1,251 个文件，已在源码索引标明完整取材范围                                                       |
| 用 Python 对照 `workbench-navigation-state.ts` 的视图、子模式与业务栏目，提取装配入口中 `settings.section` 的静态键，逐一在清单定位                                          | 11 个视图、8 个子模式值、9 个业务栏目、13 个静态设置节键均有去向。目录下 15 个名称以 `Page.tsx` 结尾的组件、14 个以 `Settings.tsx` 结尾的组件均能在清单定位 |
| 从逐页分册提取验收行、锚点、短源码指针，与工作区实际文件及 C10 正式表逐项比对                                                                                                | 53 个唯一验收行各有 UI、平台操作和可判定结果。清单的 196 个不同 Teloa TS/TSX 短文件名均存在。团队包 12 类资源名称和顺序与正式定义一致                       |
| 通过固定包清单与安装包元数据比对 DSH 的 `dsh-client-ui-*` 包，抽查模块声明，再核对当前装配清单所选界面补丁                                                                   | 57 个具名 UI 包可解析到固定版本，其中 39 个关键组件找到具体类型声明。3 份前端 `lib/client.js` 补丁均在本基准装配清单。发布包、启用状态和实际画面分别核对    |
| `openspec validate --all --strict --json`、`openspec status --change migrate-workbench-interface`、`openspec instructions apply --change migrate-workbench-interface --json` | 3 个活动变更及 1 份现行规范结构全部通过。新提案 4 份规划产物齐备，16 项实施任务完成 0 项                                                                    |
| 本地相对链接、Markdown 标题/行锚点、从 `docs/index.md` 的可达性和英文文件名。`pnpm check:quality --base c7d88108`、`git diff --cached --check`                               | 架构文档与两份关联计划的链接、锚点和文档导航通过。变更文件通过格式检查与 Git 差异检查                                                                       |

## 首批迁入的原访客界面 · 2026-11-22

S01 和 W01 的访客入口按 `61192a3b` 的 `packages/client/ui-workbench/src` 取材。迁入 `packages/teloa/workbench/src` 的组件与资源包括原 `guest.tsx`、导航、设置外壳、焦点处理、CSS、品牌图和语言目录。访客挂载、取消后保留输入、随浏览器切换外观的代码沿用原实现。导航视图类型和访客翻译接口提取为本地契约，显示名规范化函数取自同基线的 `packages/contract/src/personal-profile.ts`。原来只适用于 Mac 的执行位置提示改为所选环境。登录与首次设密走独立平台的账号服务。

`pnpm build:workbench` 的 Rollup 输入清单记录了 1,958 个文件，其中 127 个来自工作台源码，DSH 包为零。Firefox 在单独打包的平台上验证设密、刷新保持登录、退出及重新登录。复现命令在[骨架验证记录](../2026-11-25-establish-execution-skeleton/verification.md)。未据此勾选整页、登录后主工作台或完整的源码盘点。

### 助手主聊的编辑、临时文字与确认正文 · 2026-11-22

本批从当前基准迁入助手问候、员工头像与会话页头。输入框沿用固定版 DSH 的 `DraftEditor`、`ComposerContentEditable`、`DecoratorPortals` 及编辑器与会话样式。确认正文与临时文字使用迁入的 `ui-primitives/src/markdown/MarkdownText`、其直接引用的组件和原聊天样式。会话编号、已确认消息、执行变化和临时文字通过平台 HTTP 与共享 SSE 取得。[迁入的会话源码](../../../../packages/teloa/workbench/src/client/conversation) · [随工作台发行的许可](../../../../packages/teloa/workbench/public/licenses/deepseek-harness.txt)

Firefox 实测包括原输入框发送、跨页流式显示、Markdown 正文、刷新读回、不同对话的页面过滤及撤销后的清屏。[骨架验证记录](../2026-11-25-establish-execution-skeleton/verification.md)登记命令和运行条件。富草稿引用、附件、对话管理、右栏和其余逐页验收仍在各自任务中。

### 业务台账、数据源与看板 · 2026-11-22

B01–B03 已接入原业务工作区页签、来源摘要、看板目录、十二列卡片、详情和返回路径。迁移取材于当前基准的 `BusinessWorkspace`、`BusinessDataSourceSummary`、`BusinessDashboardList`、`BusinessDashboardGrid`、`BusinessLedger` 和 `BusinessRecordPage`，工作台通过 Teloa 接口读写。Firefox 已从两套团队字段与两种记录范围完成下钻和固定证据回查。制作、趋势组件、后续补办与成果关联按各自的逐页任务继续验收。[迁入源码](../../../../packages/teloa/workbench/src/client/business) · [R03 证据](../2026-12-02-integrate-community-backend/verification.md#r03-看板来源范围和证据--2026-11-22)

### 助手交办与原审批面板 · 2026-11-22

骨架复用了固定 DSH 的 `ui-approval/ApprovalPanel`、`Button`、`StateDot`、原样式及键盘/输入法处理。面板的待办、完整参数和本人决定来自平台的审批接口。实际 Firefox 从同一段对话发起交办，核对目标、账号与参数，点击「允许一次」。Node 下线后刷新仍可查看决定和待核对原因，再次上线能从原对话读到唯一结果。关联编号见[骨架真实交办证据](../2026-11-25-establish-execution-skeleton/evidence/background-result.json)。工作页其他类型的待办和任务详情按逐页清单继续验收。

### W03 需要你与团队应用审批 · 2026-11-22

来源为原 `TaskPage` 的需要你目录、筛选按钮、来源箭头、`ContextDrawer`、`AttentionDecisionCard` 的来源栏及前述审批面板。目录与侧栏共用同一工作台事件连接。Firefox 从工作台页签打开待办，核对申请员工、实际连接、账号、固定记录版本和完整参数，处理后从来源箭头进入原记录。两页同时查看同一事项时，拒绝与过期状态可补读。该项仅覆盖已有的任务报告与工具批准，W01–W09 其他来源和交互继续按逐页清单验证。[团队应用批准实测](../2026-12-02-integrate-community-backend/verification.md#r04-团队应用批准与回执核对--2026-11-22)

## W04–W07 任务和计划目录 · 2026-11-22

任务列表沿用原 `TaskPage`、`TaskList` 的表格、左右详情和键盘行导航。计划列表沿用原 `ContinuousPage` 的筛选、计划行和启停按钮。复用了 `DirectoryFilterPopover`、焦点管理、`CollectionFooter` 和补办清单样式。工作台从平台读取两支团队的真实记录，任务、计划、执行和报告版本均可按编号回查。

Firefox 从计划详情选中一条历史变化。平台受理后，测试中断浏览器的响应；重新打开计划并核对原确认，任务目录只有一条新增任务。用户能从该任务回到当时的来源版本，填写原因暂停任务，刷新后看到「继续任务」。验证覆盖了所列操作。通用建任务表单、从目标草拟新计划、跨团队交接和全页视觉对照继续按[逐页任务](tasks.md)核验。[任务和计划联验](../../../../tests/community/work-directory.test.mjs)

## 业务看板与任务详情的补证入口 · 2026-11-22

Firefox 从原业务看板的「待补证」进入同一统计时点的明细，打开关联任务，再进入当前任务办理。承办人给第二项缺口选择证据，提交后由本人验收。另一轮从任务页选择无法取得的材料并填写原因，用户可重新查阅报告和结束记录。测试支持通过 `TELOA_UI_EVIDENCE` 保存看板及已验收证据的截图。[浏览器步骤与断言](../../../../tests/community/report-follow-up.test.mjs) · [后端核对](../2026-12-02-integrate-community-backend/verification.md#r05-补证看板与调查单--2026-11-22)

## 从原首页打开示例并另建团队 · 2026-11-22

在无市场缓存、仅有内部网络的社区版 Compose 中，Firefox 从原首页登录，点「看看示例」进入原业务看板，再从示例固定的版本进入原市场的「准备团队」。正式团队的业务记录和账号绑定均为零，两次采用的包摘要相同。用本机浏览器另验移除示例、重复移除以及正式团队仍可访问。[开箱步骤](../../../../tests/community/example/release.mjs) · [本次机器结果](../2026-12-02-integrate-community-backend/evidence/offline-first-use.json)

## 市场目录的浏览与添加 · 2026-11-22

M01、M02 沿用原分类导航、团队卡片、资源列表及准备面板，在 Firefox 复验了按类型与「全部」查找、打开未适配版本详情、更新目录和从已适配版本另建团队。市场直接从平台读取展示字段。[两版同名条目的页面及接口验收](../../../../tests/community/market-compatibility.test.mjs) · [官方目录与版本联验](../2026-12-02-integrate-community-backend/verification.md#r02-原官方目录与版本适配--2026-11-22)

2026-11-30，按所属团队包和导航中的资源类型搜索，均能返回对应条目。[两种视口的搜索和返回](evidence/market-directory-navigation.md#按团队包名称和资源类型搜索)

## 报告和附件的原成果阅读器 · 2026-11-22

Firefox 核对同一补证任务的两个已验收版本。当前版打开值班记录，切回第一版只能打开该版的时间线；回到业务记录和员工看板后读到相同摘要。撤掉证据读取权后，已打开页面中的原下载被拒绝，再开面板也取不到正文。替换受控测试响应的字节后，阅读器显示校验失败。四项相关浏览器测试、前端类型和改动质量检查通过。[首个闭环逐页证据](evidence/first-delivery-pages.md)

## L01、L02 资料目录与并发编辑 · 2026-11-22

Firefox 从正常导航导入一份 UTF-8 文本，用两个标签页制造并处理编辑冲突，再从第一版设置团队固定阅读。正文、三个版本、分发状态和团队采用版本由平台接口复核。迁入原 Markdown 编辑器、阅读器标题和资料目录样式。目录收藏、文件跟踪和对话引用仍按各自清单验收。[接口与浏览器实测](../2026-12-02-integrate-community-backend/verification.md#r06-资料原件团队检索与版本授权--2026-11-22)

## 第 2 组团队包职责联验 · 2026-11-22

| 情形                       | 从工作台和独立数据源核对的结果                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同包两团队，断网首次使用   | 示例三条，另建的正式团队零条，账号与授权各自配置。同一请求回到原团队。[断网开箱](../2026-12-02-integrate-community-backend/verification.md#r05-断网开箱与同包另建--2026-11-22) · [相同团队包](../../../../tests/community/team-market.test.mjs)                           |
| 甲有两个来源，查看不同范围 | 两个来源的同号记录分别计数，查看人的授权同时限定看板及下钻；后台办理和本人批准各有独立回执。[看板](../../../../tests/community/business-data.test.mjs) · [派活与外部回执](../2026-12-02-integrate-community-backend/verification.md#r05-来源派活与原工单回执--2026-11-22) |
| 预览、下载、接收           | 在原导出面板预览每项资源、版本和依赖。另一套部署从下载文件重建 12 类定义，读取选定版正文；绑定和真实数据留在发送方。[发送端与接收端](../2026-12-02-integrate-community-backend/verification.md#r05r06-团队包导出与独立接收--2026-11-22)                                   |
| 只有资料的包               | 接收方用同一市场另建团队。团队没有来源和记录定义，业务页给出对应空态，未出现台账、看板或来源标签。[同一浏览器用例](../../../../tests/community/team-export.test.mjs)                                                                                                      |

## 前端第 2 组骨架交接 · 2026-11-22

在 Firefox 从空首页打开「需要你」，再办理任务、打开自动化、续读另一段对话，返回首页提交私人问题。平台返回一项正式任务、一项计划和一名在办员工，示例团队和空对话对这些数字贡献为零。个人问题只在主聊写入一次，两段对话分别有一问一答。窄屏完成同一待办入口，六标签页仍共享一条 SSE。[桌面与窄屏截图、原组件及真实模型回执](evidence/skeleton-pages.md)

工作台构建、前端类型检查通过。运行 `node --test --test-concurrency=2 tests/community/work-home.test.mjs tests/community/workbench-chat.test.mjs tests/community/workbench-login.test.mjs tests/community/work-actions.test.mjs tests/community/work-directory.test.mjs`，六项通过。另在原库的独立抽屉用例中重开、换版并提交批准，一项通过。第一组的全量清册和第三组的页面完整度继续逐项登记。

## C07 群目录、成员与历史 · 2026-11-22

从原版 `SavedCollaborationPage.tsx` 和 `GroupMembersPanel.tsx` 迁入目录、群标题、会话正文、成员选择和设置布局及样式。新入口经平台查询群、成员和消息。两个 Firefox 标签页观察同一个群，在已打开的附件上撤回共享，旧页随即收回正文，并覆盖窄屏从群返回自己的会话。当前证据覆盖群历史和资源引用；话题、员工回群、其他面板与全页视觉对照继续在 3.1 跟踪。[R06 验收](../2026-12-02-integrate-community-backend/verification.md#r06-协作群历史与任务引用--2026-11-22)

## T01、T02 项目与负责人入口 · 2026-11-22

以原 `ProjectOverviewPage.tsx`、`ProjectWorkspace.tsx` 项目卡及 `ProjectForm.tsx` 的字段和布局接入平台项目接口。Firefox 已查验创建、成员编辑、跨页冲突保留草稿、待办深链、团队入口及窄屏取消归档。项目交付与里程碑单独验收。[R06 记录](../2026-12-02-integrate-community-backend/verification.md#r06-项目负责人和版本编辑--2026-11-22)

## T02 与 W04 项目任务往返 · 2026-11-22

项目详情沿用当前基线 `ProjectWorkspace.tsx` 的任务分组、任务列表和已迁入的样式。通过项目派活接口新增工作，再按项目号读取任务目录。Firefox 从两个团队参与的项目向一名在岗成员派活，打开新任务、核对验收标准并返回原项目。用例纳入 `pnpm test:projects`，包括窄屏归档对话框及同一项目的跨标签页编辑。[工作台用例](../../../../tests/community/project-directory-browser.test.mjs) · [员工办理及版本验收](../2026-12-02-integrate-community-backend/verification.md#r06-项目直接交办与本人验收--2026-11-22)

## W05 与团队记录的交接入口 · 2026-11-23

任务详情接入跨团队交接表单，可勾选共享字段、固定版报告正文及附件，从交接详情返回原任务或打开接手任务。原记录页展示接手方提交的版本、当前授权内的证据、验收决定和原因。Firefox 已验证从任务页交办、撤回附件、跳到接手任务，以及在窄屏原记录页接收新成果并在撤权后收起正文。[浏览器用例](../../../../tests/community/team-handoffs-browser.test.mjs) · [R06 验收](../2026-12-02-integrate-community-backend/verification.md#r06-本人发起跨团队交接--2026-11-23)

### 交接详情返回另一任务

2026-12-01，在同一派出团队建立两笔实际交接。旧构建读取第一笔交接的列表时，若收到另一任务的清单，会显示另一笔交接的标题。新版在列表核对当前任务与团队，在详情核对交接号和双方的任务、团队。用相同交接号回放另一任务的详情时，也要拦住其材料、链接和撤回操作。重试后仍打开原交接，可从派出任务和接手任务两侧查同一固定版材料。[Firefox 回归](../../../../tests/community/team-handoffs-browser.test.mjs)

通过 `pnpm --filter @teloa/workbench typecheck` 和 `pnpm --filter @teloa/workbench build`。以 `node --test --test-reporter=tap --test-concurrency=1` 串行运行 `tests/community/` 下的 `team-handoffs-browser`、`final-report-review` 和 `task-succession`。macOS 和独立 Ubuntu arm64 各通过 6/6，零失败、跳过和取消，用时 102.3 秒和 110.8 秒。Ubuntu 核对工作台构建及三个测试文件的归档摘要后，在 `46ef030b` 的后端构建上复验。两次都是本次交接相关的专项检查。

## W02、W05 从需要你处理交接补证 · 2026-11-23

Firefox 从补证待办进入原任务的指定交接，按版本和文件选择补充材料。来源提醒可打开具体版本、保留已共享版或选择新版的一部分补充，派出方的内部理由只保存在该提醒。工作台分别显示交接的共享次数和来源的实际版次。[补证与来源变化](../2026-12-02-integrate-community-backend/verification.md#r06-接手员工申请补证与来源变化--2026-11-23)

## 团队编辑与团队包交接依赖预览 · 2026-11-23

团队页沿用现有协作列表的发送岗位、方向和接收岗位样式。Firefox 从规则编辑、预览走到本地接收员工绑定，验证的是实际保存及导出的定义。团队包在目录和导出页共用同一份规则预览。[对应验收](../2026-12-02-integrate-community-backend/verification.md#r06-团队交接规则定义和本地绑定--2026-11-23)

## W02 员工的一次性交接申请 · 2026-11-23

「需要你」沿用原有列表及详情抽屉。用户能核对将发送的字段及版本、选择接手员工，仅批准这一次，或接手原任务。Firefox 验证打开抽屉期间撤权，原字段移除，恢复授权后才可批准。任务完成这一决定后关闭抽屉，可以继续办理下一项。[两团队联验](../2026-12-02-integrate-community-backend/verification.md#r06-员工派活与跨团队验收--2026-11-23)

## 2026-11-23 · 员工可见资料与任务固定版本

在原资料目录、阅读器和任务详情中接入了按员工预览、关键词命中片段、团队版本编辑与任务引用。Firefox 实测两份同名资料只命中获准的一份，撤权使已打开的正文消失；本人可在多团队资料中选择编辑目标。任务固定的旧版保留原内容，可撤下并再次引用。[浏览器验收](../../../../tests/community/employee-material-browser.test.mjs) · [操作说明](../../../../docs/teams/material-editions.md)

这些用例覆盖 L01–L03 和任务详情的上述操作。消息引用、登记本地文件持续跟踪及 L04 成果发布分别保留在对应的整页验收中。

## 2026-11-23 · 员工记忆纠错与原文

从员工目录选择员工，现可打开记忆、核对固定版来源、保存纠错或撤回。Firefox 验证两处编辑保留本人草稿、来源撤权后关闭详情、重新授权时由用户主动打开。此轮涉及 T06 的记忆操作，并接通项目详情和设置的「关于你」入口。[浏览器验收](../../../../tests/community/memory-browser.test.mjs) · [实际来源与权限](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r06-私人员工和项目记忆)

## 2026-11-23 · 对话下一步建议、模型设置与私人记忆提炼

从当前工作台迁入输入框灰字展示、按键路由和样式，沿用当前输入焦点与 IME 组合输入规则。建议由平台返回，按 Tab 只写入原对话草稿。Firefox 从设置修改工作空间模型和重试次数，核对实际请求、费用行和原对话消息数，并从来源消息提炼可撤回的私人记忆。[用例](../../../../tests/community/auxiliary-browser.test.mjs) · [平台联验](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r06-平台辅助模型与简报投递)

## 2026-11-23 · 顺着模型调用核对原执行

对话的「模型调用记录」沿用侧栏抽屉。Firefox 在同一抽屉内看到了等待重试、断线和重新连接，完成后仍可展开原执行并核对引擎会话号。任务详情在既有执行列表中提供同一诊断入口。[浏览器测试](../../../../tests/community/model-receipts.test.mjs) · [计量与诊断实测](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-逐次模型请求与执行诊断)

## 2026-11-23 · 从成果阅读器和资料目录办理发布

L04 沿用原工作台的发布面板、目录筛选、核对、撤回和失去回执后的恢复入口。Firefox 从任务、业务记录及对话文件分别发布选定内容，检查在阅读器中打开副本再关闭仍回到原版本，并核实接收员工已打开的页面在撤回后收起正文。群内成果的完整入口和逐页视觉对照继续在第 3 组跟踪。[平台和浏览器记录](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r06-定向发布与副本撤回)

## C04 对话输入框的团队、环境和目录 · 2026-11-23

Firefox 在原输入框位置从个人电脑切到助手容器，从两个实际目录选择项目并发送消息。另一个标签页同步显示环境和目录，未发送的草稿仍在。刷新后可见原选择和已确认的回复。检查了同机系统账号提示、固定员工目标、过期的页面版本，以及与引擎实际读到的文件一致性。[后端与固定 DSH 的验收记录](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-对话选择与实际执行目录)

## C05 对话右侧的文件树与预览 · 2026-11-23

文件树迁自固定 DSH 前端 `dsh-client-ui-sidebar-files` 的 `FilesBody` 及目录行样式，沿用已迁入的文件类型图标。文件标签按实际环境和路径区分，可用方向键切换。Firefox 核对了目录展开、Markdown 预览、源码、下载、跨环境同名文件及撤权后的显示。复杂文档预览、终端和逐页视觉对照仍分别跟踪。[迁入源码与许可证](../../../../packages/teloa/workbench/src/client/files/) · [实际验收](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-配对环境的文件浏览)

## L02 本地 Markdown 的登记和来源状态 · 2026-11-23

沿用当前基线资料添加菜单的文件登记、草稿核对及阅读器的来源、复制、保存版本入口。新增配对环境选择，以实际 Node 身份替换原平台读取本机文件的接线。Firefox 验证刷新找回确认回执、保存独立副本、回来源修改以及停止跟踪后在 Teloa 维护。[操作与实测](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r06-跟踪本人登记的-markdown)

## C06 消息和文件的私人侧聊 · 2026-11-23

非模态窗口沿用当前基线 `AssistantMiniChat.module.css` 的面板、消息和输入框样式；私人侧聊使用独立的历史和选段确认。Firefox 验证键盘选择消息和文件原文、关闭后找回及同一分享重试。跨页助手小窗仍需单独验证与原主聊共用消息号。[本批用例与结果](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-从消息与文件发起私人侧聊)

2026-11-30，另在 macOS 和 Ubuntu 验证多页侧聊目录的重试、撤权，以及发送期间编辑下一条问题。[复现步骤与结果](evidence/private-side-chat-history.md)

## C05 交互终端与 C06 终端选段 · 2026-11-23

对话右侧沿用固定 DSH 前端的终端标签、图标和配色，使用 xterm 显示原环境的 PTY。可选择目标上已安装的 Shell、改名、调整面板宽度或接管输入。Firefox 验证了六页共用一条对话事件流、慢终端期间批准工作，以及切换环境后重新打开原终端。选中终端原文提问，关闭侧聊再从原会话找回。主聊历史没有自动收录这段选文。[迁入源码与许可证](../../../../packages/teloa/workbench/src/client/terminals/) · [平台与容器实测](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-工作台交互终端)

## 团队详情中的本机准备命令 · 2026-11-23

在用 pnpm 启动的平台中，Firefox 打开「员工」，选中尚未准备容器的团队并展开原有提示。界面展示该团队编号和本次安装实际使用的状态目录，包括目录名中的空格及单引号。该命令用于本机操作人员准备团队容器。[本机与 Compose 验收](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-本机-pnpm-启动与团队容器)

## S05 执行位置与宿主机配对 · 2026-11-23

「设置 → 执行位置」沿用原设置导航及执行位置列表的行、按钮、路径和删除确认样式。Firefox 在确认前核对了真实机器名、账号和同机权限，取消后查到的配对数量不变。确认后可下载配对文件、检查 WS 提示、显式选择电脑，在原文件侧栏打开本机终端，最后回到原设置撤销。样式来源 `61192a3b:packages/client/ui-workbench/src/client/WorkspaceSettings.module.css` · [配对用例与结果](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r07-从工作台配对-compose-宿主)

## C06 跨页助手小窗 · 2026-11-23

从当前基线迁入松鼠入口、十张原始 WebP、拖动与避让、键盘位置调整、表情选择和小窗组件。保留原来默认隐藏、由左栏显式打开的交互。新工作台从平台读取主聊身份、可见历史和执行进度。Firefox 检查了相同消息号、回执丢失、分页、草稿交接、退出清理及十种语言的入口。逐页前后截图与手机读屏仍由整体验收负责。原素材出处 `61192a3b:packages/client/ui-workbench/src/brand/companion/README.md` · [运行证据](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-助手小窗续写主聊)

2026-11-30，macOS 与 Ubuntu 的小窗和对话目录测试分别 8/8 通过。临时读取失败保留当前内容，权限失效则清除历史。[原地重试用例](evidence/companion-and-guest.md#翻查更早消息时原地重试)

## 2026-11-23 · C08 与悬浮助手的网页录音

保留原工作台语音留言的开始、完成、取消、限时、提示和麦克风采集代码。主输入框和悬浮助手使用同一个平台转写接口。本轮覆盖 Firefox 和 Android Chrome 的草稿修改、权限拒绝、取消、切换对话和本人发送。完整对照行还有会话诊断、引用和条件页面项目。[本轮用例及环境](../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-网页语音回到原草稿)

## R08 员工接入设置和对外工作详情

S04 和 W08 已用 Firefox 操作签发、验收、续办恢复和撤销，原密钥抽屉、任务与来源会话入口可在同一部署核对。[命令、场景与复用来源](../2026-12-02-integrate-community-backend/verification/external-employee-work.md)

## R06 待办抽屉里的工具代批

W03、C03 的原待办抽屉和参数预览接入了本人委托。Firefox 实际展开参数、选范围、填写条件和期限，从同一抽屉核对处理人及回执。此项覆盖该操作的桌面与键盘行为。[原批准抽屉](evidence/skeleton-screens/original-approval-component.png) · [员工工具的委托表单](evidence/skeleton-screens/current-delegation-form.png) · [助手决定和应用回执](evidence/skeleton-screens/current-delegation-approved.png) · [平台联验](../2026-12-02-integrate-community-backend/verification/delegated-tool-approvals.md)

## R06 团队搭建与资源草稿

2026-11-23。W09、B05 和 M05 的制作入口接入本人草稿与正式采用。沿用本分支原 `BusinessBuilderDirectory` 卡片、`BusinessBuilderPanel`、`BusinessSetupManualEditor` 样式、`IndustryResourceBrowser` 详情及离开草稿弹窗，桌面对照原双栏，窄屏切换「对话」「预览」。Firefox 在 1360 × 900 核对已有资源、字段与看板引用，在 390 × 844 从团队手工添加一名员工。两页发生冲突时保留各自输入，关闭预览可继续编辑。[桌面看板草稿](evidence/skeleton-screens/current-resource-preview.png) · [接收端及采用回执](../2026-12-02-integrate-community-backend/verification/resource-authoring.md) · [工作台入口代码](../../../../packages/teloa/workbench/src/client/resource-drafts)

## S02 个人资料和私人记忆入口

2026-11-23。保留原 `PersonalProfileSettings` 的名称与头像并排布局、设置表单和保存反馈。Firefox 在 1320 × 860 编辑和取消基本设置，核对另一页先保存的字段，刷新后再次打开个人资料。工作语言是给助手和员工的偏好。界面语言、主题与快捷键继续在 S02 核对。[桌面设置截图](evidence/skeleton-screens/current-owner-profile.png) · [员工执行与私人记忆联验](../2026-12-02-integrate-community-backend/verification.md#r06-本人基本设置与员工执行)

## B05 已有团队的显示设置

2026-11-23。「业务」复用原业务配置抽屉 `BusinessConfigurationSurface` 的宽度、设置导航与窄屏布局，手工表单复用原 `BusinessSetupManualEditor` 样式。Firefox 核对当前生效的卡片和本次修改，实际查看字段及所用视图，并在 390 × 844 设置筛选。桌面与手机均从原业务页面打开。[桌面卡片核对](evidence/skeleton-screens/current-team-presentation.png) · [手机筛选核对](evidence/skeleton-screens/current-team-presentation-mobile.png) · [设置历史与接收端](../2026-12-02-integrate-community-backend/verification/team-presentations.md)

## S02 外观、字体、界面语言与关于

同尺寸原版与新版分别核对了桌面通用设置和手机关于页，并检查修改字号后的正文、代码与当前终端。[对照和回执](evidence/display-settings.md)

## S02 快捷键速查与编辑

2026-11-23。工作台复用原版面板和物理按键录制，通过新平台操作当前对话的终端。已接命令、原版尚待接入的入口和四组 Firefox 验收见[快捷键对照](evidence/workbench-shortcuts.md)。

## C01 对话目录、消息定位和任务来源

本人可在 Node 离线后从原目录查到平台已经保存的对话。任务产生的内部运行从任务详情查看。目录创建重试、双端操作及尚待迁移的入口见[目录验收](evidence/conversation-directory.md)。

从员工对话交办和从外部 API 派活均可追到原任务及本轮执行；浏览器、平台事件和私人记忆的实际核对见[对话与任务执行联验](evidence/task-process-visibility.md)。

## C01、T02、T04 员工与项目成员对话

2026-11-23。沿用当前基准的员工名册、项目成员表、员工头像与对话页头。Firefox 从员工和项目分别打开同一个人，发送消息后从原入口续聊，并在项目对话目录中单独新建。对照了员工目录选中状态、项目名称、刷新和窄屏返回。[员工目录截图](evidence/skeleton-screens/current-employee-dialogues.png) · [执行回执与可见范围](../2026-12-02-integrate-community-backend/verification/employee-dialogues.md)

W02、C01、T02 共用的任务详情可按来源消息号定位。员工对话内复用任务字段、详情抽屉和返回焦点，实际操作及断线重试见[对话交办联验](../2026-12-02-integrate-community-backend/verification/dialogue-assignments.md)。

### 对话与群的分组

2026-11-23。从桌面的对话目录和手机的群目录移动条目，核对搜索、折叠、撤销未提交的操作与恢复草稿、重复请求和同一分组的并发改名。[分组验收与截图](evidence/dialogue-folders.md)

### 普通对话改名与归档

2026-11-23。Firefox 从两端核对名称冲突、归档回执丢失、原页阅读及撤销。目录、工作执行与原消息的关系见[验收记录](evidence/conversation-management.md)。

## C09 本人核对后把回复发回原群

2026-11-23。原版和新版均用 Firefox 打开群回复编辑器。新版已验证两端改稿、退回、员工预览及丢失发送回执后定位唯一群消息。[编辑前后对照及实际回执](evidence/group-reply-drafts.md)

## W01 从全局搜索打开对象后返回原位

Firefox 从原搜索框进入群、指定员工、市场固定版本、团队资料和正文命中的消息。后退恢复第二页中的原条目及滚动位置。撤回团队资料后重开深链，阅读器收到拒绝，搜索只保留本人原件。[来源对照、截图和验收](evidence/workspace-search.md)

## W01、T03 团队目录、名册与侧栏固定页

从同源的两支团队进入业务页、员工档案和文字对话，按当前对象核对来源数量和归属。Firefox 两个标签页在没有 Web Locks 时同时固定不同团队页面，刷新后仍能打开原看板和名册。市场目录在新团队建成后再次刷新，页面保留已完成的创建回执。[源码、截图与操作证据](evidence/team-directory.md) · [市场回执用例](../../../../tests/community/market-compatibility.test.mjs)

## 53 项页面的原入口、插槽和构建输入

从基准 Git 对象和固定 DSH 提交逐文件追踪来源，按行核对实际构建输入。可查看每个原生插槽的注册位置及条件，区分类型导入和可执行依赖。截图、条件面板接入与各页动作继续在原验收行登记。[实际结果与复查命令](evidence/source-inventory.md)

## M07 官方条目的条件评价面板

原面板和独立工作台用同一合成账号核对评分、署名、确认与取消，桌面和窄屏的面板截图分别一致。正式工作台在没有公开评价服务时照常查看目录和另建团队，全程没有公开评价请求。[操作、源码和证据](evidence/market-reviews.md)

## S08 市场分类和 M01 行业用途筛选

原版与新版分别在桌面和 390 像素宽的 Firefox 打开分类清单。真实 PostgreSQL 与两个标签页验证了分类保存、冲突草稿、丢回执重试和原筛选返回。发行快照中的 114 个版本逐条保留发布方声明和原摘要。[对照截图和用例](evidence/market-categories.md) · [M01/M02 浏览固定版、刷新与返回](evidence/market-directory-navigation.md)

## C08、S07 会话诊断下载

2026-11-23。原版和新版均从实际工作台打开会话选项。新版在 Node 离线后从平台取得脱敏文件，Firefox 实测取消和换会话两种情况。同一菜单中的工作成果在执行确认交付后可读取和发布。[界面对照、诊断内容与验收](evidence/conversation-diagnostics.md)

## S07 平台与执行环境的组件状态

从原设置入口核对平台模块和所选环境的实际安装版本。已配对的真实 Node、旧协议 Node 与脚本化团队 Node 验证了当前报告、离线保留和无报告三种状态。[两种窗口和实测记录](evidence/component-status.md)

## W05 任务详情的使用技能

从桌面和窄屏任务详情打开本团队的技能版本、核对步骤并返回，参见[任务引用的技能](../2026-12-02-integrate-community-backend/verification/task-skills.md)。

## M04 独立技能目录

工作台已接入原技能导入表单和本地内容详情。前后截图、丢失回执和损坏文件的复验记录见[独立技能目录](evidence/local-skill-import.md)。

### 市场创建应用、分享与团队连接

在桌面和窄屏 Firefox 对照旧抽屉，实际下载同版模板给另一团队采用，验证两队连接和员工授权独立。操作、异常分支与计数见[M04 创建远程 MCP 应用](evidence/custom-mcp-applications.md)。

## M06 团队扩展与技能安装记录

从原市场入口在桌面和窄屏核对整页布局，分别验证甲乙两支团队的扩展依赖、配对状态、技能目录及待准备程序。来源、截图与实测见[安装记录](evidence/team-extensions.md)。

## M06 团队包新版另建与导入回执

在原团队有授权和在办任务时导入 2.0 包，另建后从两个团队分别核对员工、权限和任务。覆盖回执丢失、请求未送达、并发建队和切走页面后回执才到。员工模板比较组件另按原布局取样。[操作、截图和用例](evidence/team-package-editions.md)

## D1 日常工作与首页

2026-11-23，Firefox 纯键盘和 Android 模拟器的 TalkBack 分别办完派活、查进度、看证据、审批和验收。两端都从原目标核对了工单写入次数和报告版本。[日常工作的操作与回执](evidence/daily-work-accessibility.md) · [首屏实测](evidence/first-screen.md)

2026-12-01，从 `a7667f3b` 发行包再次跑通五项日常工作的桌面键盘和手机读屏验收。[同版两端复验](evidence/daily-work-accessibility.md#2026-12-01--a7667f3b-的发行包复验)

## W02 首次使用

早期在首页空态接入三步引导，核对模型账号、默认模型、助手问答和本人采用团队。2026-12-01 的首页决定及新版的桌面、窄屏取样见[首页空态与首次工作](evidence/first-work.md)。

## L01 资料目录与个人浏览记录 · 2026-11-24

从原版目录和独立工作台分别截取了桌面和窄屏空态。两个独立的本人登录会话核对了收藏、最近访问、文件夹内查找和返回位置；服务端另验请求重放、并发版本和读取范围。[界面对照和回执](evidence/material-library.md)

## W06 定时计划的下一次触发 · 2026-11-24

原调度摘要已接入工作台。用同一计划在两个时区的真实 Temporal 排期核对桌面和窄屏的显示，另验归档、暂停及调度读数过期的情况。[原组件、截图和运行证据](evidence/plan-schedule-summary.md)

## 对话与任务的跨页回归 · 2026-11-24

同一基线的整组测试暴露了收起菜单后的快捷键和从报告返回任务时的重复入口。修正后先复验 16 项，再在同一提交通过 173 项常规回归、两种安装及断网首次使用。[复现与整组验收](evidence/workbench-navigation-regression.md)

## T04 员工档案与职责 · 2026-11-24

从名册编辑同一模板招出的两名员工，在真实对话、已交办任务和外部调用方核对各自使用的职责版本。原版与新版的桌面和窄屏编辑器已留图。[员工档案验收](evidence/employee-profiles.md)

## T04 名册与实际经办人 · 2026-11-24

从两个入口按未结束的工作或员工的暂停状态筛选。实际 PostgreSQL 分页、本人接手、归档、Firefox 的键盘与窄屏返回已核对。员工相关的八个测试文件共 15 项通过。[名册验收](evidence/team-directory.md#按员工状态筛选)

## T04 员工的工作、协作与能力 · 2026-11-24

从同名员工各自的档案核对手头工作、实际协作群、共同办理的任务和可读资料。一次工作退回再提交，两份报告可按版本分别打开，合作次数仍为一。Firefox 已核对键盘切换、复制链接、窄屏返回和邀请回执丢失。[档案页签验收](evidence/employee-profile-activity.md)

## T04 从名册添加员工 · 2026-11-24

本人可以把团队的招聘说明准备到助手输入框、手动起草或从市场选择员工模板。已用两个团队核对保存后断线、确认前后人数、固定模板版本和新员工的实际授权。[招募入口与截图](evidence/employee-hiring.md)

## W06 持续计划交接负责员工 · 2026-11-24

已在真实浏览器把计划交给同团队在岗员工，核对回执丢失后的重试、暂停后的恢复、旧任务与新轮次经办人。[页面对照与回执](evidence/plan-handoffs.md)

## 会话菜单、录音与发布规则恢复 · 2026-11-24

用可控的会话信息延迟和真实数据库写入重现三处间歇失败。修正后，三个测试文件在 Firefox 和 Android Chrome 上共 6 项通过。[复现时序和核对结果](evidence/workbench-navigation-regression.md#会话菜单录音入口和发布规则回执)

## B06 看板模板升级与恢复预览 · 2026-11-24

用同一份设备看板样本对照原版和迁入组件，核对不同宽度下的布局、候选版本摘要、逐项选择和待确认回执。产品首版仍走另建团队的导入流程。[截图和测试](evidence/dashboard-template-review.md)

## W04、W06 任务和计划目录 · 2026-11-24

已在桌面和窄屏核对筛选深链、跨标签页打开详情和返回焦点。真实导入的 51 条计划用于复验刷新后返回第二页。[操作与结果](evidence/work-directory-navigation.md)

## 报告预览与市场历史的延迟响应 · 2026-11-24

在 Firefox 分别延后团队资料与当前草稿的响应，核对报告阅读器、发布恢复和已放弃草稿的历史。[复现和回归结果](evidence/workbench-navigation-regression.md#报告预览和市场草稿历史)

## T06 员工交接前核对职责 · 2026-11-24

本人可从员工详情核对未完成的承办任务和当前负责的计划。真实接手或交接后，两项清单反映新的负责人。[操作、公开查询和范围](evidence/employee-responsibilities.md)

## 交接重试、规则恢复、目录返回与录音入口 · 2026-11-24

整组运行有四项间歇失败，随后在控制响应顺序的浏览器测试中逐一复现。计划和发布规则的恢复已核对原始请求与实际数据库记录。[复现及专项结果](evidence/workbench-interrupted-actions.md)

## T06 从员工档案调整在岗状态 · 2026-11-24

暂停和恢复使用准备页的同一权限与就绪检查。真实测试还核对了旧会话、另一团队与丢失回执后的核对。[原版界面与实际收据](evidence/employee-status.md)

## L03 员工资料与 W06 第二页计划 · 2026-11-24

浏览器在按下和松开之间复核资料权限或刷新分页计划，依然打开本人点选的对象。撤权后的资料正文和旧命中同时消失。[同名资料与第 51 项的复现、核对及回归范围](evidence/workbench-interrupted-actions.md#点开员工资料或第二页计划)

## 对话首次进入与员工资料复核 · 2026-11-24

从市场打开私人会话、等待原消息加载、复核期间开资料及固定任务引用均做了中断试验，13 个文件的 26 项通过。[对话入口](evidence/workbench-interrupted-actions.md#首次打开对话与历史加载) · [资料输入与撤权](evidence/workbench-interrupted-actions.md#资料复核时松开鼠标)

## T06 从员工档案办理退役 · 2026-11-24

按原界面核对员工的姓名、交接和在办执行，刷新后可继续核对同一退役请求。[Firefox 操作和 PostgreSQL 回执](evidence/employee-retirement.md)

## 对话草稿与网页语音 · 2026-11-24

在延迟历史读取时恢复当前草稿，分别核对两段对话和语音追加的换行。真实浏览器联跑共 18 项通过。[问题复现与结果](evidence/workbench-interrupted-actions.md#返回已写有草稿的对话)

## W03、W05 从待交接事项回到原任务 · 2026-11-24

普通任务已接通原版接任表单。Firefox 实测了从「需要你」打开任务、改派以及丢失回执后刷新核对。真实 Node、Temporal 与 PostgreSQL 覆盖在途员工完成原提交、按原版本验收和撤权后拒绝交接。[操作、截图和可重复用例](evidence/employee-task-handoffs.md)

## W05 刷新后核对任务操作和报告 · 2026-11-24

任务暂停、取消、提交报告、按版验收各自成功写入后，给浏览器返回一次失败，再刷新并从另一任务往返。已核对原请求、数据库中的动作次数、报告版本和验收记录。[Firefox 复验](evidence/workbench-interrupted-actions.md#任务控制与报告的回执)

## L03 从对话保存资料 · 2026-11-24

从原群选段存入指定文件夹，刷新后用原请求找回版本，并在两种宽度打开原消息。[接口、截图和回执核对](evidence/message-materials.md)

## 记忆提炼与群预览的刷新 · 2026-11-24

[触发步骤、数据库记录和浏览器结果](evidence/workbench-interrupted-actions.md#提炼记忆时重新读取依据)

### 2026-11-24 · 原报告预览和计划重试

成果预览在相邻内容载入时仍打开按下的报告版本，主动拖出按钮仍可取消。按住鼠标的三种加载顺序、键盘验收和计划故障后的实际服务回读均已复验。[操作及完整回归差异](evidence/workbench-interrupted-actions.md#在任务详情载入期间打开原报告)

## L03 关键词命中的原文片段 · 2026-11-24

在团队和员工资料目录核对了同名资料、较长正文、标题命中、固定版本、检索资格和员工撤权。原版组件和新版工作台的两个视口使用同一段原文。[界面图、接口及回执](evidence/retrieval-excerpts.md)

## C08、L03 员工对话的工具来源 · 2026-11-24

从员工原回复核对同名资料、多个片段、断线读取和撤权。两种视口、分页及实际 DSH 工具调用均有回执。[来源按钮与右栏原文](evidence/dialogue-material-sources.md)

员工在对话里保存团队改稿后，原回复可按实际版次打开正文，团队 Node 离线时也可读。旧链接仍受原员工和项目的现行权限约束。[资料改稿卡与已保存的版本](evidence/dialogue-material-sources.md#从原回复核对员工保存的团队稿)

## C07 群附件复核期间的点击 · 2026-11-24

[鼠标松开、主动拖出、键盘打开及跨页撤回](evidence/workbench-interrupted-actions.md#打开群附件时重新核对历史)均已在 Firefox 验证。

## 2026-11-24 · S09/S10 条件界面

Firefox 在桌面和窄屏分别核对设备配对、语音设置和员工电脑的原界面与迁入组件。正式工作台的已登录会话也验证了服务未接入时的入口行为。[基准、操作与验收范围](evidence/optional-voice-and-device-interfaces.md)

## 2026-11-24 · S09 IM 渠道设置

新版和基准的渠道配置、个人与群绑定、剪贴板拒绝及正式工作台的关闭条件已在浏览器核对。硬件、语音及 IM 的原设置菜单和直达地址保留，各页说明当前可用状态。[操作、服务边界及对照图](evidence/optional-messaging-settings.md)

## 2026-11-24 · 员工档案的电脑和工作邮箱

从两个团队的同名员工分别打开独立电脑页，已核对所属团队、返回详情、对话接收方、归档及访客访问。桌面与窄屏的工作邮箱抽屉保留原未接入状态。[操作、关闭条件与截图](evidence/employee-device-entries.md)

## 2026-11-24 · S09 员工与助手通话条

两种屏宽的原版与迁入通话条逐像素一致。已在 Firefox 核对键盘移动、回原会话、未预约时取消和缺失关闭回执后的重试，在模拟媒体连接上核对录音与播放行为。[15 项用例与第三方声明](evidence/voice-call-panel.md)

## 2026-11-24 · L03 员工资料批量加入检索

四个社区测试文件共 5 项通过，覆盖登记、员工检索、固定版本、编辑冲突及 Firefox 对取消和回执丢失的处理。两种屏宽下对照了原组件及迁入版本。[范围、接口和截图](evidence/employee-search-batch.md)

## 2026-11-24 · S10 浏览器提示和右栏详情

迁入的两个条件组件在桌面和窄屏与原界面逐像素一致。六项用例覆盖状态、键盘切换、迟到响应与授权收回。[截图、操作和接入范围](evidence/inspection-views.md)

## 2026-11-24 · S10 固定版 DSH 轨迹视图

在合成的同一份执行上比较原组件与迁入组件的普通和空记录，两种屏宽下均逐像素一致。时间投影和 Firefox 交互用例通过，实际 Node 面板接入沿用 B7 的条件。[证据与范围](evidence/trajectory-views.md)

## L03、S06 资料检索的状态和试搜 · 2026-11-24

本人可从原抽屉按团队核对已登记版本、重建索引，员工范围可试搜并回读授权原文。PostgreSQL 和 Firefox 验证了缺失段落的恢复、版本冲突、重复请求、回执丢失与撤权。两套视口保留原版和新版的操作样本。[逐项证据](evidence/keyword-index.md)

## C02 已确认消息的复制与时间 · 2026-11-24

2026-11-26 另核验了提交时平台拒收、成功后浏览器丢回执及切换会话后三种情形，详见[输入框的拒收提示](evidence/prompt-rejection.md)。

2026-11-27，从已受理消息中核对了 11 次附件交付失败，分别在桌面和窄屏复制、恢复及翻页。[从原对话恢复文字](evidence/prompt-rejection.md#从原对话恢复已受理消息的文字)

六个标签页通过同一事件流接收消息，临时片段转为已确认消息后可复制原文。桌面和窄屏分别核对原组件、发送时间、剪贴板失败与重试。[浏览器证据](evidence/message-actions.md)

## C02 主聊附件 · 2026-11-24

选文件、恢复草稿、发送时丢回执和离线下载已在窄屏工作台核对。图片支持单独发送。附件条分别与固定版两种视口的原组件比较。[界面与操作证据](evidence/conversation-attachments.md)

## 2026-11-24 主聊任务卡和审批参数

两种视口核对原任务卡，两个标签页对照同一长参数申请的完整正文、摘要和决定。65 项独立交办逐页核对原任务号。[对话内的任务和回执](evidence/conversation-task-cards.md)

## 2026-11-24 对话的工作概览

在正式工作台从原对话读取当前任务、已结束任务、报告、文件和资料来源，复验离线读取、版本选择、下载及授权变化。成果卡用相同主题与数据取样，原图与迁入图的摘要一致。[来源、截图和可运行的验收](evidence/conversation-work-overview.md)

2026-11-26，已登记的执行附件还可从原回复预览、下载，离线回读、同名跨轮、迟到登记及列表分页均有回执。[逐轮文件卡](evidence/reply-files.md)

## 2026-11-24 对话中的持续计划

确认采用后，两个同名持续计划从原回复分别打开各自的正式实例；团队归档后历史卡仍可读。相同数据下，迁入前后的消息卡截图一致。[实测与数据库升级范围](evidence/conversation-plan-cards.md) · [原消息等候调度生效](evidence/conversation-plan-cards.md#在原对话等候新排期生效)

## 2026-11-24 归档团队清理影响

本人在归档团队核对本队记录、其他接收方持有的副本及未结束任务。两支团队切换、慢请求、归档期验收与恢复均已复验。[页面、来源对照和实际结果](evidence/archived-team-impact.md)

## 2026-11-24 数据源的采集状态和原链接

来源的周期设置、团队归档和全局后台开关分别核对。Firefox 验证刷新和返回找回同一来源，打开错团队的链接会收起详情，新增来源后能打开平台刚创建的规则。[来源页验收及截图](evidence/source-schedule-status.md)

## W03、B01 本地台账修改的审阅抽屉 · 2026-11-24

从「需要你」正文、业务台账及其历史列表查看同一份建议。Firefox 已核对两个视口，以及采用决定的回执中断后刷新原入口。两条台账的版本和业务决定分别在 PostgreSQL 对照。[原版与新版截图、操作结果](evidence/record-change-review.md)

## B04 业务任务清单与固定成果

团队业务页和记录详情使用同一份按归属读取的任务清单。已核对负责人、按轮次办理、21 项任务续页、固定报告和来源跳转。[基准、两个视口与实测](evidence/business-task-list.md)

## L02 资料阅读器的引用去向 · 2026-11-24

本人从资料的「页面信息」打开原回复、群内的固定版本、原任务及实际采用员工。权限变动、原消息位于上一页及浏览器返回的验收见[引用去向](evidence/material-usage.md)。

## T02 项目共享固定资料版本

项目页可以选择原版、回看具体版本、移除项目关联，并从个人资料查回原项目。成员退出、原版更新、同号重试和旧分享链接的结果见[项目资料实测](evidence/project-materials.md)。

在同一项目的上下文抽屉也可分享一版记忆，比较和采用新版，核对依据撤权后的实际 Node 输入。[项目记忆分享实测](evidence/project-memory-sharing.md)

## C07 本地文件与员工授权 · 2026-11-25

从原群输入框选文件到另一标签页撤回，分别核对本人、已授权员工和未授权员工的访问。原版与新工作台各留存两种视口的文件预览。[交互、回执和截图](evidence/group-local-files.md)

## C07 群消息发起新任务 · 2026-11-25

原群消息的任务抽屉已接入团队交办。本人在两步之间可收起草稿，明确确认后可从任务详情回到原消息。[对照图和真实回执](evidence/group-task-assignments.md)

2026-11-27，另从「工作概览」按原群编号打开已交办的任务。两个同名群、两个视口、分页及改看员工历史的结果见[群概览联验](evidence/group-task-assignments.md#在原群的工作概览核对任务)。从较早的来源连续翻页见[长群历史回归](evidence/group-task-assignments.md#从任务来源翻阅群历史)。

## W04 项目任务的创建与核对 · 2026-11-25

本人从已选项目的任务目录交办工作，确认后可从回执直接进入实际任务。已覆盖误触取消、两项目草稿、失联前后两种结果、同一请求号和返回原筛选。[原表单、两个视口和真实回执](evidence/project-task-entry.md)

## S04 查看通用凭据的使用位置

在设置里按实际绑定核对共享和团队连接，并从撤销后的凭据找回待修复的连接。[浏览器操作、接口拒绝与迁移对照](evidence/credential-connections.md)

## L04 发布与撤回的回执

来源面板、资料发布目录及副本阅读器共用只读核对入口。两类写操作均覆盖请求未送达与答复丢失的情形。[操作、实际回执及前后截图](evidence/publication-recovery.md)

## B01 台账选项和看板筛选

两支团队为同名字段定义不同选项。手工录入、来源读数、历史更正、看板分组和下钻分别按本团队定义核对。在 Firefox 改看板筛选，预览后读到原数字，确认后才读到新结果。[双视口表单和逐项结果](evidence/record-choices.md)

## S09 网页录音的识别来源

新安装默认使用本地识别。Firefox 用例从保存凭据、选用服务一直走到转写文字回到原草稿，并实测了录音中途改选时的行为。MiniMax 接口联验使用受控服务，本地识别使用固定版 SenseVoice。[桌面、手机和 9 项语音验收](evidence/minimax-recognition.md)

## B01 台账的关联记录

巡检单可以关联一条或多条设备记录。设备改名后，巡检单仍能打开当时所见的版本。团队导入、来源补采和员工撤权的核验见[关联记录的四张对照图与操作回执](evidence/record-references.md)。

### S04 团队应用登录

从团队资源打开 OAuth 设置，核对授权范围、登记回调、登录、撤销并换用服务账号。[原组件、双视口截图与业务回执](../2026-12-02-integrate-community-backend/verification/application-oauth.md)

## W08 本人验收和续办外部工作

在桌面与手机宽度分别从同一任务打开第一版已交付报告和原会话。续办回包丢失后刷新并核对成功，进入第二轮时原任务的版本记录仍可追溯。[原面板、双视口与验收回执](evidence/external-work-detail.md)

两系统专项核对了验收后收到旧的工作详情时，原已交付版本仍能打开。[旧响应复现及复验](evidence/external-work-detail.md#已交付后收到旧版工作详情)

## W07 按时间范围预览、核对和补办

Firefox 以设备时区预览单个边界时点，打开固定来源版本，返回原计划后仍保留范围。预览新增任务为零，显式补办丢失回包再核对后只有一项任务。[原组件、双视口与数据库核对](evidence/plan-history-preview.md)

读取失败后可用键盘按原条件重试，后来才提交确认的补办仍沿用原回执恢复规则。[预览失败与复验](evidence/plan-history-preview.md#用原条件重试历史预览)

## C04 输入栏丢失环境选择回执

两个客户端先后改变同一对话的目标。原标签页核对先前操作后保留最新目标和草稿。平台尚无回执时，由本人选择是否按原内容重试。[输入栏对照与实际请求](evidence/conversation-place-recovery.md)

2026-11-26，环境读取、双标签回执和私人助手预设联跑 9/9 通过。最终文案在桌面和窄屏再跑 1/1 通过。键盘可重试原对话，读取期间已保存的历史和草稿仍可查看。[读取失败和恢复](evidence/conversation-place-recovery.md#对话输入框的读取和重试)

## T01 项目目录、筛选和进度

真实 Firefox 核对桌面与窄屏的同名项目、跨团队入口、编辑冲突和归档恢复。工作台卡片的进度和待本人处理的任务数随真实交办、提交和验收更新。[原版对照及行为验收](evidence/project-directory.md)

同一标签页分别从三个入口找回草稿，两个标签页逐字段确认冲突。成功和未送达的请求均从原编号查询，本轮联跑 3/3 通过。[草稿和回执](evidence/project-directory.md#关闭刷新和找回原项目)

## C07、L04 群成果和来源消息

Firefox 从群输入框发送已发布的报告，分别在桌面和窄屏打开固定副本并返回来源。报告与对话文件均可用原权限读取。[界面对照、两个团队及离线文件](evidence/group-published-artifacts.md)

## L01–L04 资料、检索与成果

已核对历史版本的来源、团队采用后的可见信息及丢失保存回执的两种结果。[原版界面对照和实际验收](evidence/material-copies.md)

同名资料、团队版本与并发编辑冲突已在 Firefox 核对，包含返回内容摘要正确但资料编号有误的情形。[所选资料和版次的核对](evidence/material-library.md#所选资料和版次的核对)

## B03 读取失败和返回原团队

两份团队的看板经过实际读取、损坏响应、重新读取和返回目录核对。业务联验 33 项通过。[旧版操作与新平台验收](evidence/dashboard-layout.md#看板暂时读不到时)

## W09、M05 草稿的离线分享 · 2026-11-25

从已保存的草稿勾选技能与资料，核对实际文件后由另一份空部署接收，发送方团队、员工和计划数量保持原值。草稿版本、传输摘要、取消和显示设置缺项已用 PostgreSQL 与 Firefox 复验，4 份测试共 8 项通过。[逐项回执和桌面、窄屏对照](evidence/draft-file-sharing.md)

## B02 来源概览与成功同步时间

对一个团队的来源空读、重读、修正和撤回后，另一团队的同名来源仍保留自己的记录和接收时间。两列卡片的布局、实际接收时间和成功同步时间均在正式入口核对。四份相关测试共 5 项通过。[来源卡片、两种视口和失败复验](evidence/source-schedule-status.md#当前记录和最近接收时间)

## B07 从来源记录核对同一份证据

原卡片和实际平台的桌面、窄屏对照已登记。工作台核对文件摘要、处理暂时离线并按员工授权重新读取，关闭后回到原卡片。五份测试共 7 项通过。[证据卡、文件和读取回执](evidence/record-evidence-preview.md)

## S01–S10 设置页与条件入口复验

S01–S10 的正式入口与条件状态已分组复验。设置页实际回执、两端运行范围及待确认入口见[设置逐页验收](evidence/page-acceptance/library-market-settings.md#设置)。

## S05 连接与运行环境的网页访问设置

原设置入口和直达地址都可打开。条件表单已用同一份样本在桌面、窄屏和基准逐字节对照，正式工作台显示当前部署的关闭状态。[原表单、关闭状态与请求记录](evidence/web-access-settings.md)

## S03 预设的原界面与引擎适配试验

在真实原工作台核对卡片及两个阅读器。独立工作台的组件联验覆盖新会话选择、已开始会话的只读标记、仅起草入口和失效原因。两轮原生执行另用固定 DSH 的预设注册服务核验。[界面对照及适配范围](evidence/preset-settings.md)

## 53 项原界面的取样验收 · 2026-11-25

逐行从基准源码追到公开入口、条件挂载点和独立工作台的目标文件，并核对原操作、桌面和窄屏两张图。全部 53 行有样本，五种缺失、重复、损坏或误用同一张图的对照输入均被拒绝。C01 的目录键盘回归 13/13 通过，M02 的固定内容加载夹具单项通过。各模块的实现和全量交付仍按后续任务登记。[源码、逐页证据和复查命令](evidence/source-inventory.md#按页查实际验收)

## 同一页的迁前和迁后图片 · 2026-11-26

使用 `pnpm check:workbench-sources --samples <逐页索引目录> --dsh <固定引擎检出> --json` 读取 53 行，每行都有两种视口的迁前、迁后图片。212 处引用指向 208 个 PNG 文件，W09 和 M05 共同使用草稿分享的四张图。逐行复核四张图和实际取样记录的关联。最初查询 M02 只返回原图，现在可以同时取得正式导入的两个新图及其实际尺寸。覆盖历史索引、错用原图、缺少窄屏图以及已有构建和来源检查的五份测试文件共 7/7 通过。[逐页对照入口](evidence/source-inventory.md#按页查实际验收)

## T02 私人偏好的编辑与回执 · 2026-11-26

通过两个项目核对编辑中关闭、换项目续写、依据复查、版本冲突及保存中断。命令、实际结果和接口边界见[私人偏好浏览器验收](evidence/project-context-memory.md#从另一个项目找回私人偏好草稿)。

## C03、C05、S03 原轮文件改动对照 · 2026-11-27

固定版 DSH 的文件卡和审阅页已在两种宽度独立取样。分栏、换行、选择文件、拒绝错版和切换原轮的结果均可复查。正式对话的留存和读取仍按设计事项办理。[原版与迁入后的画面及操作](evidence/turn-file-review.md)

## C03 员工改稿的原工具行 · 2026-11-28

[协议、真实引擎与浏览器回执](evidence/dialogue-material-sources.md#从原工具行核对改稿)覆盖员工改稿的原调用和回复末尾两个入口。其他对象继续按[原工具清册](evidence/conversation-object-receipts.md)逐项核对。

## C03 私人助手的 Shell 原文 · 2026-11-28

[实际操作与来源核对](evidence/tool-process-outcomes.md#在原工具行查看私人-shell-输入与输出)覆盖按次读取、分两页查看、禁止缓存、关闭后重读、离线提示和重连。权限、旧版协议与无法核实的记录各按自身条件返回。其他工具仍按 C03 的逐项迁移清单验收。

## 团队扩展的使用入口与管理详情 · 2026-11-28

市场和设置页分别显示本团队固定版本的启用选择和实际运行状态。[启停验收记录](../2026-12-02-integrate-community-backend/verification/isolated-dsh-extensions.md#停用后等待重启)

## 团队准备和应用详情的连接设置 · 2026-11-28

[Firefox 验收](evidence/custom-mcp-applications.md#从团队准备核对连接变更)覆盖同一远程应用的两个入口、查看撤权范围、取消和确认。

## M03、M04 同名应用读取失败 · 2026-11-30

[Firefox 在两支团队的实测](evidence/team-extensions.md#同名应用的读取与重试)覆盖详情和连接设置的 HTTP 503、原地键盘重试、准确的团队配置及返回目录后的焦点。macOS 与独立 Ubuntu arm64 各通过 2 项专项，工作台类型检查、仓库质量检查、文档路径检查和 OpenSpec 严格校验均通过。

[从团队资源进入连接设置的复验](evidence/custom-mcp-applications.md#重试读取凭据与已有连接)也覆盖了读取凭据和已有账号失败。重试后保留已填地址，平台仍等待本人确认。两端各通过 2 项。

在 `b2ee6ddd` 的工作台构建上，macOS 运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/remote-mcp-inventory.test.mjs`，3/3 通过。覆盖平台主动连接的节点核对、工具分页、变更时收回对应授权，以及连接事务回滚后继续核对。

## T02 项目对话翻页与后台刷新 · 2026-11-30

[Firefox 受控分页](evidence/project-conversations.md#第二页重试期间刷新第一页)让后台刷新和手动重试相遇，核对原来请求的范围、两个确切的对话编号及失去读取权限后的表现。

## C03 私人 Shell 详情的键盘焦点 · 2026-11-30

[在原工具行读取末页及重连重试](evidence/tool-process-outcomes.md#键盘继续查看和重连后重试)覆盖桌面和 390 像素窄屏。重建后，macOS 和独立 Ubuntu arm64 的三个相关用例均通过。

## C03 能力查询重试的键盘焦点 · 2026-11-30

[能力卡和原工具输出的重试](evidence/capability-tool-card.md#用键盘重试原结果)覆盖关联编号不符后的恢复。原清单重新显示后，焦点仍在这次调用的结果区域。

## T04 员工档案的活动分页 · 2026-11-30

[协作群第二页的重试和刷新](evidence/employee-profile-activity.md#员工活动第二页的重试与刷新)覆盖真实成员身份、HTTP 503 后的键盘重试及第 21 行的原群链接。

[名册载入时打开原档案](evidence/employee-profiles.md#名册载入时打开员工档案)覆盖按下后页面移动的真实鼠标操作。恢复后从原入口继续编辑同一员工的档案。

## T02 项目简报的不做事项 · 2026-11-30

[简报独立字段验收](evidence/project-background.md#单独记录项目不做的事项)覆盖项目编辑、冲突选取、原保存回执和实际成员工作输入。项目里程碑、调整申请和复盘继续按 [R06 实施任务](../2026-12-02-integrate-community-backend/tasks.md#6-r06-助手知识与协作)推进。

[项目详情中的里程碑安排](../2026-12-02-integrate-community-backend/verification/project-milestone-plan.md#从项目详情确认和交办)覆盖窄屏确认、丢失回执后重读以及指定阶段交办。

[项目阶段成果和「需要你」](../2026-12-02-integrate-community-backend/verification/project-milestone-delivery.md#工作台打开原成果和验收)覆盖固定报告版本、逐条核对，以及刷新后找回原验收回执。

## C03 原回复打开阶段成果 · 2026-12-01

阶段成果沿用项目域的固定版本和验收入口。[原回复、固定依据和验收结果](evidence/conversation-object-receipts.md#从项目原回复打开已送审成果)

## C03 原回复打开调整和复盘 · 2026-12-01

项目域保留调整申请和复盘的原编号，工作台用同一编号打开「需要你」的详情。[三类项目回执和历史版次验收](evidence/conversation-object-receipts.md#从项目原回复打开申请和复盘)

## C03 从项目工具行打开回执 · 2026-12-01

macOS 和独立 Ubuntu arm64 各通过 11 项。验收覆盖原工具行、同名调用指向不同申请、卡片关联歧义、Node 离线和协议降级后重连补发。[固定版 DSH、浏览器与协议用例](evidence/conversation-object-receipts.md#从项目原工具行打开确切回执)

## 公开契约样本 · 2026-12-01

八组公开接口已完成样本核验。十份测试覆盖 19 项，17 项首次通过，两项测试夹具在标准工作区复验通过。另校正草稿回到首次保存回复的场景归属。[接口及复验记录](evidence/platform-contracts.md#a7667f3b-的公开接口联验)

## M01–M07 市场 · 2026-12-01

独立 Ubuntu 两组市场实测共 23 项通过，零失败或跳过。已核对官方兼容目录、本地导入、固定版本、团队使用位置、跨安装接收和评价关闭条件。结果用于 3.6 已确认范围的验收，普通技能移出等待单独决定。[运行命令、场景与证据](evidence/page-acceptance/library-market-settings.md#市场)

## W01–W09 任务与计划路径 · 2026-12-01

独立 Ubuntu 串行运行 13 个测试文件，21 项通过，零失败、取消和跳过。固定基准的来源检查再次确认 53 行各有迁入目标和两版截图，仓库检查 25 项全部通过。当前结果用于 W01–W09 已开放路径的验收，3.1 仍保留目录直接交办的待定范围和原计划工具回执的差异。[复验范围与命令](evidence/page-acceptance/work-and-conversations.md#工作)

## C01–C09 对话路径 · 2026-12-01

独立 Ubuntu 的十份用例共 21 项通过。六标签页与慢终端用例在整组中等待聊天回复超时，同一构建单项复验 2/2 通过。Android Chrome 录音依设备条件跳过。保留整组原结果，3.2 继续核对上述超时和待确认的入口。[运行记录和范围](evidence/page-acceptance/work-and-conversations.md#对话)

## T01–T07 团队、项目和员工路径 · 2026-12-01

独立 Ubuntu 分两组执行 20 个测试文件，共 40 项通过，零失败、取消和跳过。验证了项目成员和员工资料归属、团队状态变更及原恢复请求。T07 实测到清除影响预览，实际确认清除的 Node 范围仍待定。3.3 保留未确认的入口。[逐页证据](evidence/page-acceptance/teams-and-business.md#团队与项目) · [团队清除的待确认边界](design.md#永久清除团队时的-node-数据)

T01、T02 补验跨项目的迟到归档回执。原问题可在 Firefox 复现，修正后项目详情和目录联跑 2/2 通过。[复现与实际回执](evidence/project-directory.md#浏览另一项目时收到归档回执)

## W01 按住市场条目时重新布局 · 2026-12-01

在原构建复现从窄屏放宽窗口后松开鼠标无法打开按住的市场条目。普通搜索结果复用已有的按压处理后，macOS 和独立 Ubuntu 的搜索用例各通过 4 项。核对了原编号和版本、重新打开及返回第二页的选中项和滚动位置。[复现及复验](evidence/workspace-search.md#按下市场结果时改变窗口宽度)

## C02、C05 慢终端期间补读回复 · 2026-12-01

复现历史读取返回 503 时丢失已登记的补读，修复后从原会话找回固定回复，Node 只执行一次。macOS 相关回归 8/8，Ubuntu 联跑有 6 项通过及两项超时，两项随后独立复跑通过。保留整组及单项记录，原偶发超时是否同因仍待核实。[复现、构建和各轮结果](evidence/message-actions.md#慢终端期间重新读取已确认的回复)

正式候选 `a23fa69f` 的独立 Ubuntu 复验 12/12 通过，包括六页共用事件流、持有页关闭后接手、慢终端期间的历史补读和批准，以及停止执行后的原回执核对。[候选运行命令及场景](evidence/message-actions.md#a23fa69f-的独立-ubuntu-对话复验)

## C03 同一候选的对话对象回执 · 2026-12-01

macOS 在 `cf92ae44` 冻结构建通过 7 项能力查询、原任务与批准、项目工具及回复卡复验。覆盖跨标签页、长参数、历史分页、两种 Node 连接方向及离线查看。[范围和命令](evidence/conversation-object-receipts.md#cf92ae44-的对话对象回执复验)

在 Firefox 复现同一轮两笔项目调整的回执位置互换。工作台现在核对原工具记录和项目摘要中的对象编号，冲突时提供只读重试。macOS 和独立 Ubuntu 上两种 Node 连接方向均通过。[复现与验证](evidence/conversation-object-receipts.md#同类调整申请的回执位置不一致)

团队资料改稿卡经两端复验，可识别相邻页面为同一次调用返回的不同版次。冲突时停止展示，重试从原工具行打开真实回执。此项补充 3.2 的 C03 证据，其他原工具行及条件入口仍按逐页任务核对。[复现及两端结果](evidence/dialogue-material-sources.md#两页回执给出不同版本时重试)

## D1 同一发行包的桌面键盘与手机读屏 · 2026-12-01

在 `cf92ae44` 的正式源码包构建验证五项日常操作。macOS Firefox 纯键盘用例与十种语言目录联跑 2/2，专用 Android 15 实例以 Chrome 和 TalkBack 实测 1/1。两端均核对任务、审批、证据和验收回执。同一包另测 Chrome 和 Firefox 已登录首页的首次有效按键。[电脑键盘](evidence/daily-work-accessibility.md#2026-12-01--cf92ae44-的正式包桌面复验) · [手机读屏](evidence/daily-work-accessibility.md#2026-12-01--cf92ae44-的正式包手机读屏) · [首屏样本](evidence/first-screen.md#2026-12-01--cf92ae44-的正式包首屏)

## 7e81277a 同版工作台复验 · 2026-12-01

独立检出与正式包的 701 个工作台文件一致。macOS 复验 11/11 通过，涵盖独立登录、桌面纯键盘、跨标签页原审批、报告版本、项目原工具回执和十种语言的已装应用。重新检查了 53 行来源与截图，逐页接入和独立整轮继续跟踪。[运行命令、结果和剩余入口](evidence/release-7e81277a-workbench.md)

## C02 原输入框的应用连接选择 · 2026-12-01

核对了原 `application-target-source.ts` 和 `application-access.pg.test.ts`。新工作台可从[团队与应用入口](../../../../packages/teloa/workbench/src/client/TeamDirectory.tsx)配置连接。本次消息选择尚待产品决定，未做输入框联验。[范围和待选方案](design.md#在对话输入框选择应用连接)

## T07 归档团队的清除预览核对 · 2026-12-01

清除影响预览在响应团队或生命周期版本与当前页面不同时提示冲突，可从原按钮重新读取。macOS 的归档、配置历史和全局搜索联跑 8/8 通过，独立 Ubuntu 的归档与恢复预览 2/2 通过。永久清除的数据范围另见迁移设计。[旧构建的复现及两端结果](evidence/archived-team-impact.md#核对当前归档版本) · [待确认范围](design.md#永久清除团队时的-node-数据)

## 4905d9f5 的桌面、手机和平台独立复验 · 2026-12-01

独立 Ubuntu 核对十种语言的首页、外观设置和纯键盘五项日常工作，8/8 通过。macOS 复验手机网页读屏和冷、热缓存的首页可用时间。另从脱离工作区依赖的生产平台目录启动，关闭原 Node 后仍可从原对话读回已确认的历史。以上分别用于 4.1 与 R08.3 的对应检查，逐页验收与发行整组回归仍按各自任务登记。[桌面与手机](evidence/daily-work-accessibility.md#2026-12-01--4905d9f5-的桌面键盘和十种语言) · [首屏样本](evidence/first-screen.md#2026-12-01--4905d9f5-首页复验) · [平台独立启动](../2026-12-02-integrate-community-backend/verification/dsh-engine-upgrade.md#4905d9f5-的平台独立启动)

## W04 核对同一项目的交办回执 · 2026-12-02

Firefox 复现误接收同一项目的旧交办回执。按原请求编号核对后，错回执会保留原草稿，只读重查仍指向原请求，查无记录后由本人决定是否重发。macOS 和独立 Ubuntu 的构建及类型检查均通过，四份社区回归各 4/4。另通过 W04 来源检查和仓库用例 25/25。[复现、接口和命令](evidence/project-task-entry.md#核对同项目的另一笔回执)

同日复查打开表单前的两个项目读取位置。错项目响应会提示重试，原项目、团队筛选和任务目录均保留。两端工作台构建和类型检查通过，相关回归各 4/4。[错误项目响应的复现和验收](evidence/project-task-entry.md#加载交办表单时核对所选项目)

## W04 仅选团队时的手动交办设计 · 2026-12-02

以 `92990181` 为基线，更新了[正式任务来源](../../../../docs/product/concepts/teams-and-work.md#26-任务)和[逐页验收场景](specs/workbench-page-parity/spec.md#scenario-仅选团队时从任务目录手动交办)。`openspec validate --all --strict` 通过 7 项，`pnpm check:quality --base 92990181`、`git diff --check` 及现行文档的 Markdown 锚点检查通过。团队目录的交办仍待实施与运行验收。

## W06、C02 与 T07 设计确认 · 2026-12-02

以 `9b4322aa` 为基线，记录了持续计划的对话操作及单项归档、私人主聊的员工提及、归档团队的清除范围，补充四个工作台验收场景。`openspec validate --all --strict` 通过 7 项，`pnpm test:repo` 通过 25 项。`pnpm check:workbench-sources --slots`、`pnpm check:quality --base 9b4322aa`、现行文档 Markdown 锚点检查及 `git diff --check` 均通过。上述四项为设计确认，实施和运行验收另记。[实施任务](tasks.md#3-全量页面分批接入)

## 主聊归档和团队目录交办 · 2026-12-02

本轮以 `27deb613` 为基线，记录[首版 29 项确认](design.md#2026-12-02-首版行为确认)。主聊与普通对话管理、首页的现有浏览器回归共 9/9。平台及工作台构建、工作台类型检查和分支质量检查通过。

加入团队目录手动交办后，运行 `node --test --test-concurrency=1 --test-name-pattern='team-filtered task directory|project-filtered task directory|after archiving the primary chat' tests/community/{project-task-entry,assistant-quick-chat}.test.mjs`，3/3 通过。Firefox 从已打开的小窗和首页继续同一段新主聊，再恢复旧对话并核对其历史。任务目录实际确认所选团队及经办人，回执丢失后从原编号核对，只有一项任务。项目原交办路径同轮复验。余下入口按各批次继续实施与验证。

## 计划归档、对话副本与项目入口 · 2026-12-02

以 `ab74584d` 为基线，平台和工作台构建及工作台类型检查通过。运行下列社区回归，使用本地测试数据库、Firefox 及测试 Node：

- `assistant-quick-chat`、`conversation-plans`、`work-directory` 共 9/9。单项计划归档后从原对话可打开，恢复为暂停。修正新增筛选控件的顺序后，原目录筛选通过。私人助手副本沿用附件读权，HTTP 回执丢失后找到同一副本，续聊经不同的 Node 会话。
- `employee-activity`、`project-conversation-directory` 共 4/4。修正选择器的无障碍名称及更新页签键盘断言后，员工日志按日浏览并能打开任务；项目中仅本人可见的对话入口指向原对话，移除入口保留消息。`project-tasks` 另验 1/1，日志实际读取工作执行、提交与验收时间，按页返回且没有正文。
- `project-conversation-directory`、`group-message-tasks`、`daily-memory-schedule` 共 8/8。群成员只在有项目读权时获得关联项目名称和状态，撤权后立即隐藏。每日整理测试覆盖当地时间触发、读权撤回以及排队后重新检查读权与额度。

计划在原对话中的启用、调整和暂停仍需单独验收；本条仅记录已运行的路径。

## 原对话手动接续 · 2026-12-02

以 `1926ddff` 为基线。平台和工作台构建、工作台类型检查通过。首次联验发现浏览器请求路径与平台注册不一致，修正后通过；同时修正测试对可编辑输入框和消息外层的定位。运行 `node --test --test-concurrency=1 tests/community/{dsh-continuation,session-continuation,conversation-turn-outcomes,conversation-stop}.test.mjs`，13/13 通过。浏览器使用原输入框按钮，真实 DSH 接续的结果留在原问题下；回执丢失后只发生一次有效接续，离线恢复、原草稿和停止生成回归通过。[核对过程](evidence/manual-continuation.md#从输入框接续并在原问题下查结果)

同一基线的 `prompt-rejection`、`reviewed-delivery-card`、`desktop-open-control` 定向验收 3/3，分别覆盖草稿保留、独立复核卡及系统应用控件。最后一项使用单独的控件样本，正式工作台入口仍需验证。

## 从群消息一次交办给多名员工 · 2026-12-02

以 `1b9742e6` 为基线，运行 `node --test --test-concurrency=1 tests/community/group-message-tasks.test.mjs`，5/5 通过。早期新增用例的两次失败分别来自选中了同一个测试员工、把消息回执当成正文。修正测试数据后复验成功。390 像素的 Firefox 从群消息选择同团队两名员工，确认前没有任务，写入回执丢失后重查原编号，仍只提交一次。真实 Temporal Worker 分别推动两项工作，仅交付所选群消息。验收第一份报告后，原消息显示第一项已完成、第二项仍待验收。跨团队候选、重复员工、员工身份读取回执和改变已确认请求均被拒绝。

平台和工作台构建、工作台类型检查、质量检查、OpenSpec 严格校验及 `git diff --check` 通过。本条验收从群消息发起的入口。

## 从普通对话一次交办给多名员工 · 2026-12-02

以 `a62bdd9d` 为基线。串行运行 `tests/community/{dialogue-assignments,group-message-tasks}.test.mjs`，8/8 通过。项目对话中同团队的非项目成员未列为候选，直接提交也被拒绝。Firefox 从一条原消息确认两人，回执丢失后再次操作只查询原编号，两张任务卡留在原消息下。真实 Temporal Worker 分别提交两份报告，两个任务仅收到确认的工作要求。追加的私人助手用例确认切换团队后的经办人目录、拒绝旧上下文版本和两项任务的来源链接；包含该项的定向用例复验 1/1。

平台和工作台构建、工作台类型检查、OpenSpec 严格校验及质量检查通过。宿主注册清单的待决项按已确认范围更新。源码审计先发现手动接续控件仍标记为只迁入源码，修正映射后 `pnpm check:workbench-sources --slots` 通过，2340 处文档链接校验均有效。

## 从原对话办理持续计划 · 2026-12-02

以 `a56d4dab` 为基线，平台和工作台构建及工作台类型检查通过。运行 `node --test --test-concurrency=1 tests/community/{conversation-plans,work-directory}.test.mjs`，3/3 通过。Firefox 从原计划卡操作同一个正式计划，核对同名团队的归属、只读预览、已提交但回执丢失、修改日程及暂停。真实 Temporal 计算改后的每周触发时间。计划归档、恢复、原链接和目录筛选同时复验。[对话卡证据](evidence/conversation-plan-cards.md#从同一个计划卡办理启用修改和暂停)

另运行 `tests/community/{plan-handoffs,plan-schedule-summary}.test.mjs`，6/6 通过。仓库用例 25/25，源码注册、质量检查、OpenSpec 严格校验及现行 Markdown 链接检查均通过。

## 从任务详情准备对话草稿 · 2026-12-02

以 `4784f67d` 为基线。本人从任务详情选接收对话和要带入的任务名称、工作目标或验收标准。Firefox 实测追加到已有私人草稿，发送前历史为空，只交付选中的目标。另一笔草稿指向有权限的同团队员工，准备后移出其项目成员资格，发送被拒且原草稿仍在，Node 未收到消息。不同团队或越权调用的候选和直接写入同样被拒。

初次类型检查发现共用任务详情的侧栏还需传入草稿归属，补齐入口后通过。修正测试里「工作目标」的定位后，串行运行 `tests/community/{dialogue-assignments,conversation-drafts,prompt-rejection,conversation-stop,dsh-continuation}.test.mjs`，14/14 通过，包含真实 DSH 接续、停止生成、草稿和回执回归。

## 从原工具行读取文件操作 · 2026-12-02

以 `639f5c47` 为基线，平台、Node、DSH 适配器和工作台构建、工作台类型检查通过。串行运行 `tests/community/{personal-environment-tools,node-protocol-versions}.test.mjs`，10/10 通过。Firefox 展开原文件读取后看到当次内容，随后改过的磁盘文件与该历史无关。真实 DSH 的成功写入、成功编辑和失败编辑均返回原参数及结果。原 Node 离线时提示重连，重连后在 390 像素视口读取原结果。版本 19 不请求文件正文，Shell 及降级回归通过。核对平台执行事件、消息和工具状态存储均无这些文件操作的合成正文。

## 移出单个团队采用的普通技能 · 2026-12-02

以 `7a158702` 为基线，平台和工作台构建、类型检查通过。串行运行 `node --test --test-concurrency=1 tests/community/{skill-edition-usage,local-skill-adoption,task-skills}.test.mjs`，6/6 通过。Firefox 在 390 像素视口确认目标团队和固定版，回执丢失时只查询原请求。原团队随后的技能目录和步骤读取拒绝，另一团队的采用、来源和历史回执继续可读。重新采用同一固定版恢复该团队的使用。

## 私人主聊保存资料与既有入口回归 · 2026-12-02

以 `9db726da` 为基线，协议、平台和工作台构建及工作台类型检查通过。串行运行 `tests/community/{message-materials,material-library}.test.mjs`，6/6 通过。窄屏 Firefox 实测：只有来源、标题和目录明确时直接从本人输入办理；缺少来源会打开选择，写入成功但回执丢失后能按原请求找回，刷新后从实际选中的助手原回复看到固定版本。没有新的模型请求。员工身份不能查询本人保存回执。从群消息手动保存、固定版本及目录回归通过。

同轮串行运行 `tests/community/{group-published-artifacts,group-message-interactions,external-employee-work,external-employee-browser,employee-hiring}.test.mjs`，8/8 通过。覆盖群内已发布成果按原接收方与当前群历史共同校验，外部调用凭据按员工限制且只读已交付固定版，以及本人从团队目录确认独立员工草稿和市场采用入口。按同版模板重复采用、新工作号换承办尚需各自专项断言。

## 同一团队再次采用同版模板 · 2026-12-02

在市场成功采用后重新预览，用新请求号确认同一固定版。团队仍只有原来的员工编号。团队名册明确确认独立员工草稿的入口同轮通过。另复验两个团队采用的普通技能，移出、读权和重新采用通过。串行运行 `tests/community/{employee-hiring,skill-edition-usage}.test.mjs`，4/4 通过。

## 在私人助手原回复创建项目 · 2026-12-02

以 `dc1b6db1` 为基线，协议、平台、DSH 适配器和工作台构建及工作台类型检查通过。串行运行 `tests/community/{project-directory-browser,project-conversation-directory,capability-tool-card,dsh-continuation}.test.mjs`，8/8 通过。固定版 DSH 经合成本地模型服务返回建议。390 像素的 Firefox 先查看草案，再改名称、换成员并确认。确认前没有正式项目，回执丢失后读回同一个项目，刷新后可从原回复打开。错误来源摘要、员工读本人回执与新请求号重复确认均拒绝。既有项目编辑、历史和 DSH 接续一并复验。

## 群消息交办保留未分派草稿 · 2026-12-02

从原群消息清空经办人并修改目标，关闭后从同一消息重新打开，当前页面保留目标和未分派状态。平台尚无任务。本人选人并确认后才生成任务，丢失回执时仍回到一项任务。定向运行 `group-message-tasks` 对应浏览器用例，1/1 通过。

## 在本人原对话确认员工工具授权 · 2026-12-02

协议、平台、DSH 适配器、工作台构建及工作台类型检查通过。串行运行 `tests/community/{team-access,application-oauth-work,project-directory-browser}.test.mjs`，6/6 通过。390 像素的 Firefox 核对原回复内的团队、员工和两项授权变化。查看建议、伪造摘要和旧授权已撤回后确认均未生效。本人重新核对后同时授予一个工具并撤回另一个。HTTP 写入回执丢失后读回同一结果，无法用新请求号重复批准。员工视角无法查看预览。既有工具授权、短期 OAuth 凭据和项目创建入口同时复验。

## 私人助手提及员工与选段交付 · 2026-12-02

以 `699f1a3f` 为基线，协议、平台和工作台构建及工作台类型检查通过。串行运行 `node --test --test-concurrency=1 tests/community/{conversation-attachments-browser,conversation-attachments,employee-dialogues,conversation-drafts}.test.mjs`，11/11 通过。390 像素的 Firefox 从私人主聊提及员工，Node 先只收到助手对话。本人选中一句原文和一个附件并确认后，目标员工收到精确选段与独立附件副本。越权身份和伪造附件版本被拒。模拟确认回执丢失时查询原发送结果，目标仍只有一次执行。原私人消息和两个附件继续完整可读。

## 按轮留存并查看文件差异 · 2026-12-02

以 `3be6fc8f` 为基线。固定版 DSH 工作树差异组件仅在标准私人主聊明确开启时载入，平台、Node、DSH 适配器和工作台构建及工作台类型检查通过。串行运行 `node --test --test-concurrency=1 tests/community/{personal-environment-tools,node-protocol-versions,file-change-review,prompt-rejection,conversation-drafts}.test.mjs`，15/15 通过。窄屏验收修正了工具栏遮挡和原文件菜单落到模态窗外的问题。正式对话同时核对 Git 内 Shell 写入、文件工具变更、按轮消耗开关、历史不随磁盘更新、原 Node 离线、越权拒绝及正文未存平台。既有工具详情、版本降级、侧聊和丢回执草稿一并复验。[实测](evidence/turn-file-review.md#从正式对话打开本轮差异)

## 选择本轮应用连接与各团队项目默认连接 · 2026-12-02

以 `e360f4a2` 为基线。Firefox 在 390 像素视口选择承办员工获准的连接，核对请求回执和派生任务。两个参与团队独立设置项目默认连接，更新其中一项并模拟 HTTP 回执丢失，工作台只查回原保存结果。此前任务继续使用原目标。越权连接、员工视角读设置、同请求换目标和撤权后再次选择均被拒。`tests/community/{application-connection-selection,dialogue-assignments,project-directory-browser}.test.mjs` 串行 7/7 通过。早期测试发现选择器与同级输入区复用了 React `key`，为两者固定各自的键后重试通过。

HTTP 补验让真实团队 Node 向一个已单独授权的备用端点发出一次写入并查回原操作。批准后、实际发出前撤回回查工具在该连接的授权，合成外部服务收到零次操作。远程 MCP 单独核对备用服务的工具清单，不覆盖团队默认连接的清单。备用端点写入、回查、定义变化撤权及原默认工具清单保留实际通过。`tests/community/{remote-mcp-actions,remote-mcp-inventory,custom-mcp-applications,application-oauth-work}.test.mjs` 串行 7/7 通过。[连接与工具授权](../../../../docs/architecture/modules/c9-capabilities/employee-readiness.md#对话和项目的应用连接)

## 同机系统应用打开 · 2026-12-02

工作台在原私人 Node 与浏览器完成回环双向证明后显示目录与文件入口。平台托管的成果副本仍由页面取用。[协议与回环边界](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#同机系统应用入口) · [旧控件对照与联验](evidence/desktop-open-actions.md)

Firefox 实测回环挑战、登录会话绑定、篡改拒绝、窄屏打开文件位置及单次许可重复提交拒绝。模拟远程浏览器仍可预览与下载，容器和离线 Node 无打开入口。测试使用记录型宿主启动器，系统应用弹窗待实机抽查。另复验 Node 旧协议、文件树、静态 HTML 与旧控件。

## 归档团队永久清除 · 2026-12-02

以 `0581067a` 为基线，平台、工作台、协议及 Worker 构建通过。串行复验原预览、平台清除、窄屏取消和原回执查询、Worker 重启后回收定时计划共 4 项，全部通过。使用 PostgreSQL、Firefox、真实 Temporal 和合成数据。原 Node 离线仍可办理平台操作，接收团队持有的已发布报告与附件仍可读取。此验证覆盖 [T07 集中的清除证据](evidence/archived-team-impact.md#确认清除及核对原请求)。

## 4f56b345 的逐页核对与五项日常工作 · 2026-12-02

用固定 DSH 源码运行 `pnpm check:workbench-sources --dsh <固定版源码> --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens`，53 行均有实现目标、迁移前画面及迁移后画面。W01–W09、C01–C09 和 T01–T07 按前述原请求及真实回执完成专项核对。团队清除与只读访问并行的修复专项 9/9 通过。[逐页档案](evidence/page-acceptance/work-and-conversations.md) · [项目、团队和业务](evidence/page-acceptance/teams-and-business.md) · [资料、市场与设置](evidence/page-acceptance/library-market-settings.md) · [只读兼容复验](../2026-12-02-integrate-community-backend/verification/community-suite.md#团队清除与只读查询并行--2026-12-02)

签署源码的独立检出、发行源码包与 Linux 平台镜像的 723 个工作台构建文件逐项一致。平台从安装包独立启动。凭据设置在十种界面语言的真实页面检查通过。桌面纯键盘、手机浏览器 TalkBack 的五项日常工作各 1/1 通过。首屏按正式源码包在 Firefox 和 Chrome 各测三次冷缓存与热缓存，记录了可输入时间与传输量。4.3 的独立全量回归另行记录。[页面与源文件清册](../../../../config/workbench-migration-targets.json) · [桌面和手机复验](evidence/daily-work-accessibility.md#2026-12-02--4f56b345-的桌面和手机复验) · [首屏实测](evidence/first-screen.md#2026-12-02--4f56b345-正式包首页)

## 72aefc3a 独立检出与发行产物复验 · 2026-12-02

从签署的 `72aefc3a` 独立检出、冻结安装及构建，复核 723 个工作台文件在独立构建、发行源码包的构建及平台镜像中逐项一致。与上一轮逐页截图、读屏及首屏测量使用的工作台产物相同。平台从发行镜像独立加载上游 Cordis。[发行包验收](../2026-12-02-integrate-community-backend/verification/release-72aefc3a.md)

独立跑社区契约、工作台和 Node 的八个测试文件，23/23 通过。覆盖原对话与分组目录、两端目录分页、员工独立窗口、原 Node 文件对比、主聊与无工具侧聊、项目复盘，以及刷新后查询已清除团队的原回执。Firefox 用原有的回环直连装置确认网页实际读取了登录结果，再进入目录及员工页面。最初超时与其后复验分别留档。对打开系统应用的检查记录了发送给系统启动器的动作和路径，实际桌面应用窗口未验。[全量运行与复验](../2026-12-02-integrate-community-backend/verification/community-suite.md) · [系统应用专项](evidence/desktop-open-actions.md)

## c0c427b3 交付复核 · 2026-12-02

签署的最终运行候选复用了四处取消和一处项目草稿的产品文案。独立检出和正式包实测 723 个工作台文件的 SHA-256 一致，2458 个源码实际调用的翻译键均可解析。独立测试保留各处原行为，覆盖交办、计划、草稿、团队技能及十种语言的首页。标准运行时有两处浏览器等待超时，使用原产品构建的回环直连复验两项均通过。[最终候选、首次结果与复验](../2026-12-02-integrate-community-backend/verification/release-c0c427b3.md#工作台差异复验)

逐页对照覆盖 53 行，实际平台镜像可独立加载上游 Cordis。独立轮的源文件、样本、桌面键盘、手机 TalkBack 与首屏计时分别留存基线。按已确认条件关闭的入口见[逐页状态](evidence/source-inventory.md#按页查实际验收)；九批后端联验和异常复验见 [R09](../2026-12-02-integrate-community-backend/verification.md#r09-独立交付复核--2026-12-02)。
