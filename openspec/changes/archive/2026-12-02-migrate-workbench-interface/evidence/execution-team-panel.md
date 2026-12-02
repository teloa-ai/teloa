# C03 对话标题栏的执行小组

## a23fa69f 的独立 Ubuntu 复验

上一候选 `7e81277a` 在独立 Ubuntu 整轮中，第 154 项员工标题栏用例超过 180 秒。原日志只给出总超时。其后三项清单的真实引擎、传输和配对校验通过。保留该次失败。

从 `a23fa69f` 冻结源码和同一发行工作台复验原用例，临时副本只添加阶段计时。1/1 通过，零失败、取消或跳过，用时 84.8 秒。依次核对了员工对话在历史读取期间的输入状态、真实 DSH 的运行中分工，以及 Node 离线后按原执行编号重试。从原回复打开同一份清单时，十种界面语言均能用键盘回到原输入框。此次复验未复现上一候选的总超时。[全路径用例](../../../../../tests/community/execution-team-browser.test.mjs) · [同版专项](../../2026-12-02-integrate-community-backend/verification/release-a23fa69f.md#原对话中的工具和任务回执)

## 从历史回复打开分工清单

在 `ed501175` 的独立检出联跑九项决定时，31 项通过 30 项。历史队友面板的西班牙语用例在整页开始导航时就为历史响应计时，十秒后报超时。单独复验也在英语入口遇到相同超时。现在从导航前记录响应，在原回复可见后核对消息编号，点开清单后再核对执行编号。打开对话本身产生零次历史清单读取，点回主聊后的模型请求数保持不变。[多语言工作台操作](../../../../../tests/community/execution-team-browser.test.mjs)

另在英语页面单独延迟历史读取 11 秒。浏览器收到已确认的历史正文和分工清单后通过全部断言。在常规速度下复验，原标题栏和历史回复的多语言浏览器用例、真实 DSH 清单及两项协议测试均通过。它们所在的八项联合回归有七项通过，另一个跨标签页审批用例等待参数预览超时。[会话与协议测试](../../../../../tests/community/execution-team-protocol.test.mjs)

原工作台的默认配置装配了 DSH Agent Teams。对话标题栏里的「智能体团队」可查看这一次执行的临时成员、状态、共享任务与依赖，点击成员会交给原宿主打开其会话。这些数据来自 DSH 执行。业务团队和员工名册由平台独立维护。原装配见 `61192a3b:scripts/runtime/profile.mjs`。[固定源码清册](dsh-browser-packages.md)

2026-11-25 的独立组件验收覆盖了 `TeamAction`、原样式、中英文文案、状态点和浮层定位。当时的装置提供可撤回的成员详情入口，线上工作台的交办方式在次日确定。[目的源码](../../../../../packages/teloa/workbench/src/client/conversation/agent-team/TeamAction.tsx) · [上游许可](../../../../../packages/teloa/workbench/public/licenses/deepseek-harness.txt)

| Firefox 视口 | 原标题栏面板                                               | 独立工作台组件                                                |
| ------------ | ---------------------------------------------------------- | ------------------------------------------------------------- |
| 1366 × 900   | [原桌面](skeleton-screens/original-agent-team-desktop.png) | [迁入后桌面](skeleton-screens/current-agent-team-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-agent-team-narrow.png)  | [迁入后窄屏](skeleton-screens/current-agent-team-narrow.png)  |

2026-11-25，在相同的浅色主题、三名合成成员和一项有依赖的任务下，分别用键盘打开固定版原组件和迁入组件，展开任务说明，打开可选成员，再按 Escape 返回标题按钮。两对面板裁图分别为 500 × 337、358 × 337，同一视口对应的 RGB 像素逐点相同。

独立组件测试还在打开后撤回成员详情入口，清除当前执行可见资料，再切到另一次执行。被撤回的入口立即禁用，旧任务清除，打开新面板只显示新执行的成员。测试核对了点击所用的公开详情引用，浏览器网络和 WebSocket 请求数均为零。[Firefox 操作](../../../../../tests/community/agent-team-panel.test.mjs) · [合成输入](../../../../../tests/community/optional-settings/agent-team-fixture.tsx)

联合运行智能体团队、轨迹和右侧面板三份用例，9/9 通过，耗时 37.1 秒，跳过和取消均为 0。工作台类型检查和正式构建通过。

## 登录后的工作台

2026-11-26，在真实配对的团队 Node 上运行固定版 DSH 和本地合成模型。员工用 DSH 清单工具创建「核对两份公开样本」时，Firefox 从原标题栏打开执行小组，看到了正在运行的员工和同一项分工。面板内的「回到主聊继续交办」把焦点放回原输入框，模型调用次数保持原值。新一轮有自己的清单，团队 Node 下线、网页刷新后，旧回复仍能打开原分工。[桌面](skeleton-screens/live-execution-team-desktop.png) · [窄屏](skeleton-screens/live-execution-team-narrow.png) · [实测步骤](../../../../../tests/community/execution-team-browser.test.mjs)

恢复同一原生会话后，清单工具看不到上一轮的事项，传入上一轮的编号也无法更新。侧聊模型请求的工具列表为空。另一组协议验收用合成成员和超过 64 KiB 的分工测试了文件传输、乱序、重复投递，以及来自其他环境或尚未协商能力的事件。空缺序号补齐前，网页读到的视图保持原值。[固定版 DSH](../../../../../tests/community/execution-team-driver.test.mjs) · [配对与传输](../../../../../tests/community/execution-team-protocol.test.mjs)

从助手回复交办的报告在实际 Temporal Worker 上办理，任务的「执行过程」可以展开该次报告的分工。对话入口拒绝读取这次后台执行。六个测试文件共 9/9 通过，耗时 59.5 秒，取消和跳过均为零。本轮真实 DSH 覆盖清单创建、认领和完成，临时执行助手的实际启动、用量归集与收尾单独验收。[后台报告](../../../../../tests/community/assistant-report.test.mjs) · [正式范围](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md#本次执行的临时队友)

截图复核发现弹层会透出背后的对话文字。弹层现在沿用工作台菜单的挂载位置和主题表面，桌面与窄屏重新截图，正式员工对话的 Firefox 用例复验通过，耗时 13.9 秒。

## 运行中的临时队友

2026-11-26，员工创建清单后将核对任务交给「样本校对员」。在临时队友等待模型回答期间，Firefox 桌面和窄屏均显示两名成员及实际承担人。队友返回后，状态更新为「空闲」，核对结果交回发起者。同一条回复在团队 Node 离线后仍可查看。[桌面](skeleton-screens/live-execution-team-desktop.png) · [窄屏](skeleton-screens/live-execution-team-narrow.png) · [工作台操作](../../../../../tests/community/execution-team-browser.test.mjs)

另一次使用固定版 DSH 和本地合成模型的验收给发起者读取样本的权限。临时队友只收到分工说明，读回了工作目录中的样本编号。队友的工具清单中没有写文件、Shell、继续招募或修改清单的入口。负责人读回结果并核对完成。两者使用同一模型，六次请求合计 30 个输入 Token 和 12 个输出 Token。用尽另一笔输出额度后，模型端点只收到第一条请求。另行在队友等待时停止主执行，模型连接关闭，没有收到后续请求。[固定版 DSH 的模型、用量与停止验收](../../../../../tests/community/execution-helper-model.test.mjs)

十个测试文件覆盖执行小组、参数和事件传输、请求退避、任务额度、私人侧聊、创造模式与报告，18/18 通过，耗时 108.3 秒，取消和跳过均为零。

独立执行工作台类型检查时发现，界面的清单类型只接受省略承担人，协议解析器也可能返回值为 `undefined` 的可选字段。修正界面声明后，`pnpm --filter @teloa/workbench typecheck` 和生产构建均通过。

全套回归中的员工单聊用例仍按引入执行小组前的五个资料工具核对模型输入。现逐个核对五个资料工具和四个分工工具，继续拒绝清单以外的工具。固定版 DSH 读取资料、在回执丢失后只生成一份团队副本、登记该次模型用量，专项复验 1/1 通过，耗时 10.1 秒。[员工单聊的完整工具清单](../../../../../tests/community/employee-dialogues.test.mjs)

### 打开文件浏览器时的悬停

文件栏展开会改变标题栏的宽度，按钮可能移到用户停着的指针下。原浮层把这一移动识别成主动悬停，挡住了刚打开的文件标签。现在鼠标实际移入按钮才开始悬停计时，原有的点击固定、键盘打开、Escape 关闭和窄屏图标均可用。[组件回归](../../../../../tests/community/agent-team-panel.test.mjs)

2026-11-26，用 Firefox 重跑同一执行的员工面板和 PDF 操作，3/3 通过。随后打开 HTML、图片、Office、PDF 和工作簿，从文件栏进入对应预览，六项用例全部通过，耗时 62.2 秒。

### 十种界面语言

2026-11-26，繁体中文界面打开「分工清單」的回归用例在修改前失败。执行小组现使用工作台当前语言显示成员状态、分工、只读提示和返回主聊的按钮。员工名称、任务描述保留创建时的内容。[界面词条](../../../../../packages/teloa/workbench/src/client/i18n/locales/execution-team.ts)

团队 Node 离线后，Firefox 用十种界面语言分别登录，打开同一条已完成回复的分工，查看成员，再用键盘返回原对话输入框。各语言均未触发额外的模型请求。工作台、原组件和传输协议三份用例共 4/4 通过，耗时 90.2 秒，跳过和取消均为零。工作台类型检查和正式构建通过。[浏览器验收](../../../../../tests/community/execution-team-browser.test.mjs)

`250bbbc9` 的整套运行在简体中文标题栏等待超时，同一版本单独复验在日语面板等待超时。两次超时的共同原因尚未证实。现逐种语言从全新浏览器会话进入，先核对平台实际返回的原消息编号及分工标记，再核对所选执行分工接口的响应编号，最后检查对应语言的面板、只读成员和返回原输入框的焦点。十种语言在同一次用例中通过，耗时 74.6 秒。[冷启动与真实响应](../../../../../tests/community/execution-team-browser.test.mjs)

### 在原回复重试读取分工

2026-11-27，在 `d808c98c` 上关闭团队 Node，刷新员工对话，再让历史分工请求返回 503。面板提示暂不可用，键盘用户找不到重试入口。修复后，用户可在原面板按「重试」。平台第一次重试返回另一次执行的编号，面板继续保留重试入口。第二次读回原执行编号后，面板显示原任务并保留键盘焦点。整个过程只读取平台已有记录，模型请求数保持原值。[工作台接入](../../../../../packages/teloa/workbench/src/client/conversation/agent-team/ExecutionTeamEntry.tsx) · [Firefox 实测](../../../../../tests/community/execution-team-browser.test.mjs)

执行 `node --test --test-concurrency=1 tests/community/execution-team-browser.test.mjs tests/community/agent-team-panel.test.mjs tests/community/execution-team-protocol.test.mjs`，4/4 通过，耗时 191 秒。工作台生产构建与类型检查通过。

### 核对工作环境期间返回主聊

Firefox 可以先读到历史分工，再读到本次工作环境的回执。暂扣后一个响应，就能复现从历史面板按「回到主聊继续交办」后键盘焦点丢失。修正后，原输入框等待期间可接收焦点，仍向读屏报告不可编辑。实测此时输入字符不会改变草稿，也不会请求模型。工作台类型检查与生产构建通过，执行小组及环境核对两份浏览器用例 2/2 通过，用时 171.6 秒，覆盖十种语言。[输入框](../../../../../packages/teloa/workbench/src/client/conversation/DraftEditor.tsx) · [Firefox 操作](../../../../../tests/community/execution-team-browser.test.mjs)

## 从已绑定的员工对话打开在办清单

macOS 候选整轮达到 180 秒时限。单项跟踪分别遇到首次历史回执超时、打开面板后等候清单标题超时。浏览器改为直连回环测试服务；等待 DSH 完成建单与分工时检查合成模型实际收到的请求数。若断言中断，先释放模型端被暂扣的回答，再由夹具关闭 DSH，便于报告最初的失败。

用固定版 DSH 重新办理，员工对话的原标题栏能打开在办清单，结束后可从原回复核对，新的独立消息有自己的面板。两个系统串行运行真实员工对话及原控件的浏览器验收，macOS 和 Ubuntu 均为 2/2 通过，用时分别为 72.7 秒和 100.6 秒。[真实员工对话](../../../../../tests/community/execution-team-browser.test.mjs) · [独立控件及两种视口](../../../../../tests/community/agent-team-panel.test.mjs)

## 在配置到达时打开原清单

在助手任务的详情里按住「执行小组」，再放行上方的执行配置。按钮下移到原按压点之外时，旧版松开鼠标后等不到原清单，复现了 macOS 整轮的表现。修正沿用已有的鼠标按压处理，原地松开时仍打开所按的控件。实测会核对已保存的清单及其标题，并确认焦点进入面板。[鼠标操作](../../../../../packages/teloa/workbench/src/client/use-mouse-press.ts) · [助手交付用例](../../../../../tests/community/assistant-report.test.mjs)
