# 对话里的工具过程和结果

原工作台在 `61192a3b` 用 `NativeProcessOutcomeFlow.tsx` 包装 DSH 的过程组。原 Chrome 用例在本轮重跑，复现了成功写入、失败、回执不明，以及迟到和相互矛盾的结果。错误后原标题仍为“已调用工具”。基准用例位于该提交的 `packages/client/ui-workbench/tests/native-process-outcome.browser.test.ts`。[基准夹具的实际截图](skeleton-screens/original-tool-process.png)

新版沿用过程组标题、图标、展开箭头、文字高亮和独立滚动。展开后逐项列出所属工具和结果。父调用成功、子调用失败时，可在原位置看到是哪一项失败。刷新或 Node 离线后，从原对话读回已保存的回执。[桌面](skeleton-screens/current-tool-process-desktop.png) · [窄屏](skeleton-screens/current-tool-process-narrow.png) · [源码来源和许可证](../../../../../packages/teloa/workbench/src/client/conversation/tool-activity/NOTICE.md)

| 验收                                 | 实际核对                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 固定 DSH，在临时目录使用本地合成模型 | `personal-environment-tools.test.mjs` 通过 Node 的真实引擎执行六次调用。五次成功，编辑不存在的文件失败。平台记录可核对六项的工具名和结果，原始路径、文件内容、命令输出和模型凭据均未出现在工具回执中。        |
| Node 重连与版本协商                  | `node-protocol-versions.test.mjs` 在版本 4 连接上核对“待核对”，另一个执行仍可正常查询。版本 5 连接按原事件编号补齐工具回执和结束事件，平台确认后 Node 才释放副本。                                            |
| 配对、归属、重传和分页               | `tool-activity.test.mjs` 核对了跨环境拒绝、先收到结果后收到开始、重复回执、冲突结果和执行结束后补报。65 项调用按 64 项分页，另一对话、匿名请求和员工代读不能取得原回执。                                      |
| Firefox 主聊                         | `tool-activity-browser.test.mjs` 在同一位置从“正在写入文件”更新为“已写入文件”。失败子调用保持可见。一组 26 项的历史调用在组内滚动，键盘可重新折叠。收到另一执行的回执时，界面允许重读，重读不会再次执行工具。 |

过程组和逐项状态使用主聊回执。能力查询的完整输出见下节；其他工具的参数及结果正文仍在 C03 清单。平台批准业务动作时的参数核对使用原审批入口。[C03 宿主注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md) · [Node 协议](../../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#主聊里的工具调用回执)

2026-11-27，表中四份社区测试一并运行，8/8 通过，用时 15.6 秒。另行运行基准 Chrome 用例，1/1 通过。Firefox 使用独立工作台的发行构建连接实际平台与配对 Node。[协议回归](../../../../../tests/community/node-protocol-versions.test.mjs) · [实际引擎](../../../../../tests/community/personal-environment-tools.test.mjs) · [回执校验](../../../../../tests/community/tool-activity.test.mjs) · [浏览器操作](../../../../../tests/community/tool-activity-browser.test.mjs)

## 在原工具行查看能力查询的输出

2026-11-27，固定版 DSH 执行一次 `teloa_capabilities`。关闭 Node 后，Firefox 从历史能力卡选择“查看原生工具轨迹”，键盘焦点定位到该次调用，原工具行按固定版 DSH 的输出区样式展示已保存的 JSON。桌面和 390 像素窄屏读出的技能、连接清单、观察时间均与该次调用逐项相同。折叠后再次展开，测试先返回另一调用的编号，页面显示读取失败；点击“重试”后才出现原结果。查看期间模型请求数保持不变。[真实执行与两种视口](../../../../../tests/community/personal-environment-tools.test.mjs) · [上游控件来源](../../../../../packages/teloa/workbench/src/client/conversation/tool-activity/NOTICE.md)

串行运行真实引擎、能力卡、工具回执及过程组浏览器四份测试，6/6 通过，用时 126 秒。此前一次运行停在能力卡的重试按钮，未到达输出区断言。此次结果覆盖已由平台保存的能力查询，普通命令的输出仍留在执行环境。

## 在原工具行查看私人 Shell 输入与输出

2026-11-28，Firefox 登录本人账号，打开一段已经结束的私人助手对话。打开历史和展开过程组时，浏览器对 Shell 详情接口的请求数均为零。点开原工具行后读出固定版 DSH 实际执行的命令，继续查看才读到输出末尾。折叠后页面移除正文。关闭原 Node 后再次点开，界面提示重连。协议版本 12 的连接返回不支持详情，原 Node 恢复兼容连接后，本人点击重试可读回同一次调用。[实际引擎与 Firefox 用例](../../../../../tests/community/personal-environment-tools.test.mjs)

测试分别替换原输入消息、执行编号和工具位置，并尝试匿名与员工身份读取，均未取得正文。检查平台的执行事件、工具记录及对话消息，合成命令和结果标记均未写入。详情响应要求浏览器禁止缓存，读取期间没有新增模型请求。原有历史若缺少能核实来源的 Node 记录，工作台提示无法读取。[来源核对与分页](../../../../../tests/community/tool-activity.test.mjs) · [正式设计](../../../../../docs/architecture/core/b7-observability/agent-observability.md#查看私人助手的-shell-调用)

从重建的协议包、平台、Node、DSH 适配器和工作台运行以下回归，24/24 通过。另用发行版 DSH 保存这次 Shell 调用，让配对身份、会话目录和工作目录相同的候选版 `0.2.1-rc.3` 接回原平台，再从 Firefox 原工具行读取成功。两版引擎的公共契约核对 2/2 通过。两版联跑时，首次浏览器读取曾在切换候选版之前超时；改用键盘展开原行后，单独复验跨版读取 1/1 通过。

```sh
node --test --test-concurrency=1 tests/community/{personal-environment-tools,node-protocol-versions,dsh-continuation,session-continuation,memory-boundaries,tool-activity}.test.mjs
```

### 键盘继续查看和重连后重试

2026-11-30，修复前在 macOS Firefox 用 Enter 点击「继续查看」，末页已经读到，焦点却离开了原工具详情。现在在控制按钮让位给读取状态前，将焦点移回该调用的详情。同一用例验证桌面读到末页、390 像素窄屏重连后重试，两次均保留原详情焦点。仍检查原消息、调用编号、读取次数和平台未写入合成 Shell 正文。[浏览器验收](../../../../../tests/community/personal-environment-tools.test.mjs)

macOS 和独立 Ubuntu arm64 分别重建工作台，串行运行 `personal-environment-tools.test.mjs`、`tool-activity-browser.test.mjs` 和 `capability-tool-card.test.mjs`，均通过 3/3，零跳过，用时约 55 秒和 49 秒。工作台类型检查和仓库质量检查通过。

### 读取下一页时工具记录刷新

`2bb63756` 在独立 Ubuntu 的引擎联验中曾等不到 Shell 输出末页。保持同一套产品单跑时，原 Node 以 200 返回末页，焦点留在详情。另在 Firefox 中按 Enter 请求真实末页，暂扣它的回执，再让同一条工具记录通过工作台订阅刷新。原构建卸载了详情，放行后仍读不到末页。

工作台在同一次调用刷新时保留已打开的详情和原请求，收起输入输出正文，记录重读完成后显示原末页。测试核对刚才的详情仍在、暂时没有 Shell 正文、读回末尾后焦点仍在详情，并确认浏览器总共只发送了两次 Shell 读取。另继续验证断线提示、跨版重连、选定目录与无工具侧聊。[实际引擎及 Firefox 回归](../../../../../tests/community/personal-environment-tools.test.mjs)

2026-11-30，macOS 与独立 Ubuntu 重建该工作台，699 个产物的路径和摘要一致。串行复验私人环境、工具过程和能力卡三个文件，两端均通过 3/3，零跳过，用时 129.9 秒和 107.5 秒。工作台类型检查、仓库质量和 OpenSpec 严格校验通过。

## 首次导航失败时结束模拟执行

在 `9936b342` 的整轮回归中，本用例超过两分钟时限后仍在等一个暂停的合成工具调用。进程等待超过十分钟，单独终止该用例后其余文件继续运行。模拟执行的清理原先排在测试 Node 关闭之后，Node 又要等待该执行结束。

在首次导航前注入一个错误，旧顺序需要看门狗放开模拟执行，测试才能报告原始错误。把释放操作登记在创建环境之前后，同一次故障能直接报告原始错误并退出。去掉故障注入，用真实 Firefox 重新验证工具组的进度、子调用和离线历史，1/1 通过，用时 21.5 秒。[浏览器用例](../../../../../tests/community/tool-activity-browser.test.mjs)
