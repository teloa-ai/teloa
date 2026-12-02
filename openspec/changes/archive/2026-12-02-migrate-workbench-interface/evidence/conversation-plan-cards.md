# 从对话打开已采用的持续计划

本人从私人助手的回复起草团队资源，在预览中选定持续计划并确认采用后，原消息出现计划卡。卡片打开接收团队的正式实例。只采纳同包里的任务模板时，该包里已有的持续计划仍留在原处。反复确认同一采用请求或再次选取同一实例，原消息只展示一张卡。[从助手回复制作资源](../../../../../docs/teams/resource-drafts.md) · [采用时登记来源](../../../../../packages/teloa/platform/src/domains/resource-drafts/preview.ts)

对话标题上的时钟只列这段对话关联的持续计划。一项时直接打开详情，多项时用团队名称区分同名持续计划。团队归档后原消息保留卡片，停止展示下次运行时间。接收方仍在接活的持续计划可从标题时钟打开。定时执行的时间由平台向 Temporal 核对，卡片和详情使用同一读取方式。[平台查询](../../../../../packages/teloa/platform/src/domains/work-directory/conversation-plans.ts) · [消息卡与时钟](../../../../../packages/teloa/workbench/src/client/conversation/ConversationPlanCard.tsx)

## 本人暂停后台工作后查看同名计划

2026-11-28，用 Firefox 打开一段对话，标题的时钟菜单列出两个团队的同名计划。一个计划已启用且有排期，另一个已暂停。从另一登录请求暂停后台工作后，保持菜单打开。在 `ec52e765` 的工作台上，消息卡已收起下次运行时间，菜单里已启用的计划却始终没有显示后台暂停原因。

修正后，原对话收到后台状态变更就重读相关计划。时钟提示和菜单同时显示计划本身已启用、后台工作已暂停，另一团队原本暂停的计划保留自己的状态。本人恢复后台工作后，菜单清除后台暂停提示，原消息卡重新显示平台核实的下次运行时间。运行 `node --test --test-concurrency=1 tests/community/conversation-plans.test.mjs tests/community/plan-schedule-summary.test.mjs`，3/3 通过，工作台构建和类型检查通过。[对话回归](../../../../../tests/community/conversation-plans.test.mjs) · [排期与暂停回归](../../../../../tests/community/plan-schedule-summary.test.mjs)

在独立 Ubuntu arm64 环境，从签署提交 `5b529dbe` 取出新包，执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native`。同一组三项回归全部通过，耗时 63 秒。本机另用固定 DSH 源码和正式工作台构建运行来源清点，53 行均找到迁入目标及原、新两套桌面和窄屏截图。[逐页来源检查](../../../../../scripts/architecture/workbench-source-inventory.mjs)

## 原对话的三种计划回执

固定迁移基线 `61192a3b` 的 `conversationTurnPlanIds` 只认同一轮里调用编号匹配的成功结果。同轮多次操作同一计划只显示一张卡。以下区分已迁入的业务操作和仍缺的原消息回执。

| 原工具               | 新工作台可做的事                                                                       | 原对话还需验收                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `teloa_plans_create` | 本人选择并采用助手起草的计划后，平台把正式团队实例和来源消息一起登记，新计划默认暂停。 | 现有验收覆盖资源草稿采用。员工日程创建的工具回执仍需按原调用与对应计划核对。                                                     |
| `teloa_plans_change` | 本人在计划详情启用或暂停后，原有卡片可读到实例的当前状态。                             | 发起启停的另一条消息应有自己的成功回执；失败或结果未核实时不得生成成功卡。单个计划的归档规则已确认，待接入。                     |
| `teloa_plans_update` | 计划卡和详情从平台读取排期。已采用计划能继续从创建消息打开。                           | 原工具支持修改目标、资料范围、交付、通知和日程。逐项核对本人确认、版本冲突和变更发生的消息；只刷新创建卡不能证明这些操作已迁完。 |

验收时使用两项同名计划，在同一轮发起两次调用，分别覆盖成功、失败和重收同一回执。卡片须打开成功回执中的正式计划，原对话文字和计划标题均不足以确定目标。[计划领域](../../../../../docs/architecture/modules/c7-plans-and-task-templates.md) · [单个计划归档决定](../design.md#持续计划的归档入口)

2026-11-28，另从同一回复采用两个同名计划，用平台返回的两页回执复验。恢复读取时让第二页再交付一次第一页的计划。修复前，回复下的三个计划编号中有两个相同。修复后，该回复按计划编号各显示一次，两张卡分别打开各自团队的计划；标题栏的时钟在团队归档后只列出仍可办理的计划。`node --test tests/community/conversation-plans.test.mjs` 在 macOS 通过 1/1（28 秒），Ubuntu 通过 1/1（37 秒）。[同名计划、重试和归档](../../../../../tests/community/conversation-plans.test.mjs)

## 画面与操作核对

| 核对项                   | 实测                                                                                                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一份暂停的持续计划     | 原组件和新组件均以 500 像素宽度、相同主题与数据渲染，按钮宽度均为 498 像素。两张 PNG 的 SHA-256 一致。[原组件截图](skeleton-screens/original-comparison-plan.png) · [新组件截图](skeleton-screens/current-comparison-plan.png)                                                     |
| 两支团队采用同名持续计划 | 第一支复用已登记的实例，第二支从选定资源创建自己的实例。关闭私人 Node，刷新原对话，从菜单或消息分别打开对应团队和计划号。按 Escape 收起菜单后焦点回到时钟。[实际工作台菜单](skeleton-screens/current-conversation-plan-menu.png)                                                   |
| 正式启用与归档           | 为第一支团队明确设置东京时区，工作台显示每天 09:30 及平台核对过的下一次时间。归档后卡片显示停止接活，时钟仍可打开第二支团队的持续计划。                                                                                                                                            |
| 旧版准备记录             | 在隔离测试库内回到缺少来源关联的数据库结构，再执行前向升级。整包新建或准备记录中能证实为直接选择的新实例可重建关联。旧版部分采用时，已复用实例的逐项选择没有记录，这部分历史保持空缺。[迁移依据](../../../../../packages/teloa/platform/src/domains/storage/conversation-plans.ts) |

2026-11-24 运行 `node --test --test-concurrency=1` 联验 `conversation-plans`、`conversation-overview`、`resource-drafts` 和 `plan-schedule-summary`。4 个文件共 6 项通过。新增用例也验证了未登录、越权视角、无权读取的对话、分页及错误游标；修改未设置时区的显示后重新通过。 [浏览器、数据库与 Temporal 验收](../../../../../tests/community/conversation-plans.test.mjs)

## 在原对话重试读取计划卡

2026-11-27，在 `cc2557e3` 的独立工作台断开私人 Node，再让两张卡所在对话的计划查询返回 503。原消息仍能读到，页面没有提示，也没有原组件提供的重试按钮。

修复后，Firefox 在原对话显示计划读取失败。本人用 Enter 重试，平台返回两支团队原有的计划编号和同一个原消息编号。卡片恢复，错误提示消失；重试期间向计划、资源草稿和对话消息写入均为零。随后仍能用标题时钟打开正确团队的计划。与设置回执、工作总览、资源采用及计划时间联跑，六份测试 9/9 通过，用时 130 秒。[浏览器重试与真实回执](../../../../../tests/community/conversation-plans.test.mjs)

## 在原对话等候新排期生效

在基线 `097fcc5d`，启用定时计划后先保持 Worker 停止。平台已返回 `pending`，同一计划在详情里提示等待调度服务，在原对话卡上却显示暂时无法核对。Firefox 等待正确提示 30 秒后超时。

工作台现共用计划详情的调度状态文字。重新验证时，原消息先显示「正在等待调度服务应用配置」，没有显示下次时间。启动真实 Worker 后，保留在同一页的卡片自动显示了与平台返回值相同的下次触发时刻，同时保留计划设置的东京时区。暂停后台工作或归档团队后，原卡收起该时刻，并说明原因。[对话操作与回执](../../../../../tests/community/conversation-plans.test.mjs) · [详情及失效排期验证](../../../../../tests/community/plan-schedule-summary.test.mjs)

本机重建工作台后运行 `node --test --test-concurrency=1 tests/community/conversation-plans.test.mjs tests/community/plan-schedule-summary.test.mjs`，3/3 通过，零跳过，用时 39 秒。

### 重读期间保留同一计划的重试入口

`509a8173` 的独立 Ubuntu 整轮在等待原卡显示排期状态时超时。该用例独立复跑时，Firefox 在按 Enter 重试前记录到原按钮从页面移除。控制复现使用真实工作变更通知，在收到另一计划的结果之后暂扣该计划的最新读取。原构建在最新读取完成前移除重试入口，浏览器实际数到零个按钮。

同一个计划的错误和重试入口保留至当前读取完成。刷新期间只显示已核对的定时状态，另一计划的结果和已过时的预测时间都不会显示。浏览器回归暂扣后台读取，在原卡按 Enter，释放读取后核对待生效状态及同一个计划编号。[排期读取](../../../../../packages/teloa/workbench/src/client/work/use-plan-schedule.ts) · [实际回归](../../../../../tests/community/conversation-plans.test.mjs)

修复后从同一个工作台构建在 macOS 与独立 Ubuntu 串行运行 `conversation-plans`、`plan-schedule-summary` 和 `plan-handoffs`，两端各 7/7 通过，分别耗时约 171 和 134 秒。工作台类型检查与构建通过。

## 按住时钟期间团队被归档

2026-11-30，用两支团队的同名计划打开原对话。在按下时钟并准备打开列表后，通过真实团队接口归档第一支团队，等时钟上只剩一项计划，再在原控件松开鼠标。`6255e60a` 的工作台直接跳到了第二支团队的计划，第二支团队从未被选中。

时钟现在在按下时记住是打开列表还是进入某个具体计划。团队状态同步到页面后，若松开时对应的操作已变，本次保持在原对话。Firefox 分别在鼠标和空格按住期间通过另一请求归档团队，两次均保留原地址，键盘焦点仍在时钟。随后明确按 Enter 才打开剩余的正式计划，页面核对了原计划号。团队归档的历史卡仍显示暂停接活，继续核对 Temporal 排期及离线工作概览。[对话回归](../../../../../tests/community/conversation-plans.test.mjs)

macOS 和独立 Ubuntu 用摘要相同的工作台源码和浏览器用例重建，串行运行 `conversation-plans`、`plan-schedule-summary` 和 `conversation-overview`，各 4/4 通过，用时均约 88 秒。工作台类型检查、`pnpm check:quality` 和 OpenSpec 严格校验通过。

## 已展开的菜单随团队归档收起

2026-12-01，在 `9a9ffcbe` 的构建上打开两支团队的同名计划，用键盘将焦点移到其中一项。从真实团队接口归档该团队后，菜单收起。恢复团队后，之前的菜单自行打开。新增断言在原构建失败。

归档使时钟只剩一个计划时，工作台清除菜单的展开状态。原焦点在菜单内时回到时钟。恢复团队后，可以从时钟重新打开列表。用例继续核对原归档卡的暂停状态、按住鼠标和空格时的列表变化，以及主动打开的计划与实际团队编号。[Firefox 验收](../../../../../tests/community/conversation-plans.test.mjs)

使用生产构建串行运行 `conversation-plans.test.mjs` 和 `plan-handoffs.test.mjs`。macOS 与独立 Ubuntu 各通过 5/5，零跳过或取消，用时 84.1 秒和 69.6 秒。Ubuntu 逐项核对 699 个工作台产物与两份测试文件的摘要，再使用本机 Firefox、PostgreSQL 和 Temporal 运行。工作台类型检查和构建通过。

## cf92ae44 的原计划与排期复验

2026-12-01，在 macOS 从 `cf92ae44` 的冻结源码运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{conversation-plans,plan-schedule-summary}.test.mjs`。3/3 通过，零失败、跳过或取消，用时 76.5 秒。原对话在回执丢失或 Node 离线后继续指向所采用的团队与计划，正在重读时保留同一条重试路径。核对 Temporal 按计划时区返回的实际排期、暂停和归档显示，以及过期排期结果无法覆盖另一条规则。上一轮 `509a8173` 的 Ubuntu 第 66 项是本次复验的对话用例。同版 Ubuntu 的整轮仍待完成。[冻结源码与构建](../../2026-12-02-integrate-community-backend/verification/community-suite-release-candidates.md#cf92ae44-的冻结构建与复验准备)

## 连续控制错误响应与后台刷新

在 `c14e9f94` 的 Ubuntu 第 4 分片，原对话计划卡在人工重试前已经收起重试按钮。原用例先撤销错误响应的拦截，再安装用于挂起下一次刷新的拦截，两次操作之间可能收到真实调度状态。现在由同一拦截器切换状态，先确认错误及重试入口已显示，再挂起之后的后台读取。在挂起期间用键盘操作原重试，确认界面没有显示未经核对的下次时间。工作台代码保持原有行为。

在 macOS 从本轮工作树执行 `pnpm build` 和 `node --test --test-concurrency=1 --test-reporter=tap tests/community/conversation-plans.test.mjs`，1/1 通过，零失败、跳过或取消，用时 97.6 秒。[原用例](../../../../../tests/community/conversation-plans.test.mjs) · [原分片记录](../../2026-12-02-integrate-community-backend/verification/release-c14e9f94.md#常规回归四个分片)

Ubuntu 的定向复验在更早的计划列表重试步骤发现另一处竞争。测试提前恢复列表读取后，后台刷新可能在 Enter 生效前移走错误提示。测试现等到该按钮实际触发点击才放行列表读取，保留两页回执、相同计划去重和无写入的断言。

macOS 使用新拦截方式再次运行同一文件，1/1 通过，零失败、跳过或取消，用时 134.3 秒，退出码 0。

独立 Ubuntu 的同一修订及冻结构建结果见 [edfbb291 复验](../../2026-12-02-integrate-community-backend/verification/release-edfbb291.md#独立-ubuntu-的原对话计划复验)。

## 从同一个计划卡办理启用、修改和暂停

2026-12-02，在两支同名计划的原对话中选定第一支团队，仅可操作该团队的原计划。切换团队后，之前预览的确认被拒绝。打开检查和改日程表单期间，平台保持原配置。一次启用写入后丢失浏览器回执，工作台按原编号查询，仍显示同一次启用。随后在原卡把规则改为每周一 UTC 11:20，真实 Temporal 返回相应的下一次触发。暂停后日程仍可核对，刷新原对话即可看到暂停回执。用旧启用请求查回原结果，计划仍为暂停。[真实浏览器和调度用例](../../../../../tests/community/conversation-plans.test.mjs)
