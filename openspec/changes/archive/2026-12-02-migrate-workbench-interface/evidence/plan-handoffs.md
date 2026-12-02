# W06 持续计划交接负责员工

原工作台在计划详情中提供「交接负责员工」。在 `61192a3b` 的 `ContinuousPage.tsx` 选取本团队的接任人、填写说明并保存。对照图分别取自原组件和新版已登录的 Firefox，在 1366 和 390 像素宽的视口截取面板。新版沿用字段、顺序和按钮布局。保存后显示实际回执和版本历史。[原版桌面](skeleton-screens/original-plan-handoff-desktop.png) · [新版桌面](skeleton-screens/current-plan-handoff-desktop.png) · [原版窄屏](skeleton-screens/original-plan-handoff-narrow.png) · [新版窄屏](skeleton-screens/current-plan-handoff-narrow.png)

| 核对步骤                                           | 实际结果                                                                                                                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用本人、访客、其他团队员工和暂停员工分别尝试交接   | 本人可选同团队在岗员工。未登录返回 401，外团队员工返回 404，暂停员工返回 409。                                                                                             |
| 服务保存后丢失回执，从原表单重试                   | 两次请求使用同一编号，数据库只登记一次。刷新后可读到原员工、接任人、版本和说明。两份并发的不同交接只有一份成功。                                                           |
| 交接后用已过期的负责人版本或省略版本重新启用       | 计划保持暂停，旧版本的恢复请求返回 409。本人核对当前版本后可恢复。                                                                                                         |
| 核对原任务和新来源记录                             | 原任务仍归原员工。接任者缺少资料授权时无法接办。取得自己的授权后，手动交办和随后符合条件的新记录均由接任者办理。重新导出的团队包保留模板引用。                             |
| 从定时派活入口发送旧时点，两次送达新修订的同一时点 | 旧修订不产生任务，新时点只生成一项，负责人为接任员工。此项直接调用 Worker 使用的 Activity 服务，定时服务、日历和时区由相邻的[定时计划验收](plan-schedule-summary.md)覆盖。 |

[交接操作与规则](../../../../../docs/architecture/modules/c7-plans-and-task-templates.md#交接负责员工) · [工作台组件](../../../../../packages/teloa/workbench/src/client/work/PlanHandoff.tsx) · [浏览器、授权、并发与定时测试](../../../../../tests/community/plan-handoffs.test.mjs)

2026-11-24，用 Node 测试运行器并发 2 联跑交接、资料交办、定时派活、排期、工作目录、团队归档、团队授权及包导出 8 个文件，14 项全部通过。社区版原生构建、平台和工作台类型检查、53 行工作台来源检查、OpenSpec 严格校验均通过。

## 本人办理与员工视角

2026-11-28 复核计划接口时，发现工作台已在员工视角隐藏手动交办，部分服务端入口却只检查登录。计划办理、来源记录的交办入口，以及资源启停和绑定现统一检查本人视角。已登录本人带上 `asEmployee` 时返回 403，未登录返回 401。

在独立 PostgreSQL 中运行 `node --test --test-name-pattern='employee view cannot administer' tests/community/plan-handoffs.test.mjs`，1/1 通过。11 个入口分别核对这两种身份；随后取回计划的原配置、交接历史和交办请求记录，均与操作前一致。本人移除员工视角后可保存验收人，写入的配置由数据库读回。[计划入口](../../../../../packages/teloa/platform/src/domains/plans/index.ts) · [交接入口](../../../../../packages/teloa/platform/src/domains/plans/handoffs.ts) · [数据库与 HTTP 验收](../../../../../tests/community/plan-handoffs.test.mjs)

## 交接用例结束时等待拦截请求

2026-11-30，`4023ec56` 的 macOS 整轮中，Firefox 关闭时仍在运行拦截计划详情的回调，测试报告 `Request context disposed`。测试现先释放暂停的响应，等拦截回调完成后再关闭浏览器。原回执丢失、三次发送共用同一请求号、仅登记一次交接及更换授权的断言继续执行。

macOS 与独立 Ubuntu arm64 使用 `node --test --test-concurrency=1` 联跑 `plan-handoffs.test.mjs` 和 `project-milestone-delivery.test.mjs`，各通过 6/6，零失败、取消或跳过。[联验入口](../../../../../tests/community/plan-handoffs.test.mjs)

## 在 HTTP 服务端暂停计划详情

2026-11-30，`d23a687b` 的独立 Ubuntu 整轮第 273 项在测试拦截器回送计划详情响应时收到 Firefox 的 `Route is already handled!`。初次尝试在重新载入前移除浏览器路由，macOS 通过，Ubuntu 只记录到两次拦截请求。该次失败保留。

复验沿用真实 HTTP 夹具暂停计划详情，在用户按下重试按钮期间放行。交接写入的浏览器拦截保持注册，继续模拟首次响应丢失、第二次 503、刷新后取回原回执。三次请求使用完全相同的载荷，复查原交接版次、接任后的授权与原任务的办理人。改动仅在测试。macOS 工作树与独立 Ubuntu arm64 冻结构建的四项交接测试各通过 4/4，零跳过，分别用时 63.9 与 66.0 秒。[交接用例](../../../../../tests/community/plan-handoffs.test.mjs) · [HTTP 夹具](../../../../../tests/community/protocol-fixture.mjs)
