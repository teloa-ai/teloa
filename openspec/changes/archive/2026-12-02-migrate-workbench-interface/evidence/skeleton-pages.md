# 工程骨架的工作台操作与回执

2026-11-28 补验 W01/S01 的浏览器标签。基准宿主加载的 `teloa-mark.svg` 已迁入独立工作台，图形和跟随系统明暗主题的填色规则逐字节相同。运行 `pnpm --filter @teloa/workbench build` 后，用 `node --test tests/community/workbench-login.test.mjs` 在 macOS Firefox 验证：访客打开页面时即可从平台读取原 SVG，完成设密进入对话后仍沿用同一地址。独立打包的登录测试通过 1/1。

基准为当前工程中 `61192a3b` 的工作台源码和锁定的 DSH。原站和独立工作台分别启动，浏览器使用中文、浅色、空个人资料和合成业务数据。首页按相同的 1366 × 900 和 390 × 844 视口取图。下表覆盖前端任务 2.1 在 SK-01 到 SK-06 中的步骤。

| 入口                      | 沿用的组件和实际操作                                                                                                      | 回执                                                                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W01、S01 外壳与登录       | 原品牌、导航、字体和访客输入框。在独立平台首次设密、登录、刷新、退出，全程可关闭 Node。                                   | [原访客页](skeleton-screens/original-guest.png) · [现访客页](skeleton-screens/current-guest.png) · [部署登录](skeleton-screens/current-login.png) · [登录测试](../../../../../tests/community/workbench-login.test.mjs)                                                                     |
| W02 首页                  | 原 `WorkHome` 的待办条、最近工作、空状态及自动化入口接入平台。打开记录后回到首页，向私人助手发送一次。                    | [原桌面](skeleton-screens/original-desktop-home.png) · [现桌面](skeleton-screens/current-desktop-home.png) · [原窄屏](skeleton-screens/original-mobile-home.png) · [现窄屏](skeleton-screens/current-mobile-home.png) · [首页端到端测试](../../../../../tests/community/work-home.test.mjs) |
| C01、C02 主聊与正文       | 从首页打开既有对话，使用迁入的 Lexical 编辑器、聊天行和 Markdown 正文。切换对话、刷新、Node 离线后均从平台读历史。        | [原对话目录](skeleton-screens/original-conversations.png) · [模拟 Node 的已确认正文](skeleton-screens/current-confirmed-chat.png) · [六标签页共享订阅](../../../../../tests/community/workbench-chat.test.mjs)                                                                              |
| W03、C03 需要你与工具批准 | 原来源抽屉与固定版 DSH 的批准面板接平台决定接口。查看目标、账号、参数和摘要，在两个标签页办理同一事项，按原操作查看回执。 | [原批准抽屉的独立组件样本](skeleton-screens/original-approval-component.png) · [现工作台的团队工具申请](skeleton-screens/current-tool-approval.png) · [跨页决定和原目标回查](../../../../../tests/community/work-actions.test.mjs)                                                          |

真实链路沿用已签署的工程骨架实测。Firefox 从正式工作台向固定 DSH 和已确认的 DeepSeek 官方模型发送合成对话，收到九个临时片段。另一次明确交办经本人批准，独立目标留下一个对象、一次写入和一次按原关联号核对。拒绝、过期或撤权的动作在目标端均为零次写入。公开回执列有任务、执行、批准和流程编号。[真实模型和独立目标](../../2026-11-25-establish-execution-skeleton/evidence/file-transfer-background-result.json) · [骨架复验](../../2026-12-02-integrate-community-backend/verification.md#r01-骨架交接--2026-11-22)

原完整工作台在本次测试中从首页切换「需要你」曾触发 React #310，堆栈指向原 `TaskPage`。原批准视图另用仓库已有的浏览器用例运行实际组件，核对关闭、重新打开及参数换版重新确认。新版在完整工作台完成同一入口的跳转和办理。原抽屉测试 `61192a3b:packages/client/ui-workbench/tests/attention-drawer.browser.test.ts`

两组首页截图保留了当前差异。新版增加了「看看示例」和后台工作开关。全局搜索、对话目录整理、执行环境、模型选择和语音等控件按各自批次迁入，继续在[逐页任务](../tasks.md)验收。

## S01 首次登录时获取初始化码

在独立 Linux Compose 安装上首次设密时，登录弹窗原先给出的 `pnpm platform setup-code` 与发行入口不符。弹窗现在可以展开查看本机 pnpm 和 Compose 的两条实际命令。[安装命令](../../../../../docs/deployment/local-startup.md)

在 390 像素宽的 Firefox 中展开说明，两条命令均可完整阅读。使用本次安装的一次性码完成设密，刷新、退出，再用同一密码登录原工作空间。运行 `node --test tests/community/workbench-login.test.mjs`，1 项通过。[登录验收](../../../../../tests/community/workbench-login.test.mjs)

## S01 多个标签页同时退出

2026-11-28，六个 Firefox 标签页共用一条事件流。关闭持有连接的标签页，由另一页接手后，通过平台接口注销该登录。首次复验时，一个仍显示历史回复的标签页在 12 秒内没有回到访客页。另用可控的注册响应复现了一处遗漏：持有连接的页面收到本次订阅的 HTTP 401 时，其他标签页收不到登录失效通知。[共享连接用例](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

工作台现在会在同一登录的标签页间传递失效通知，各页向平台核对身份。晚到的旧订阅响应和某一订阅的 HTTP 403 均不会注销其他页面。用实际平台复验，关闭一个标签页并注销登录后，剩余五页（含对话和设置）都显示登录入口，历史回复从页面消失。六标签页、订阅生命周期、接手后补读三份测试合计 6/6 通过。另将六标签页和独立打包平台的登录用例联跑，2/2 通过。[六标签页](../../../../../tests/community/workbench-chat.test.mjs) · [独立安装登录](../../../../../tests/community/workbench-login.test.mjs)

若一页已成功退出，而另一页接下来读取身份时收到 HTTP 503，后者也要收起原登录的内容。用两页 Firefox 复验：一页从账号弹窗退出，另一页留在本人设置。修复前第二页等了 12 秒仍保留设置；修复后它根据带原登录编号的失效通知立即清除本人设置，并可在访客状态重新核对身份。只有与当前登录匹配的编号才能触发这次清理。[身份读取失败的回归](../../../../../tests/community/workbench-display.test.mjs)

2026-11-28，重建生产工作台后，专门复验上述情形 1/1 通过。随后串行运行对话、显示设置、登录、共享订阅生命周期与断线接手五份测试，12/12 通过，用时 313 秒。此前把身份故障注入较长的六标签页测试时，曾提前停在事件流选举断言；身份故障现由独立的两页用例覆盖。
