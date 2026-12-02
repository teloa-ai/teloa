# D1 五项日常工作的无障碍验收

用当班设备巡查的合成交接记录准备员工原对话、一份带签收证据的报告和一条待批准的工单操作。每次启动都会建立新的团队、PostgreSQL、Temporal 流程、配对 Node 和独立工单簿。用户操作经过正式工作台，工单写入次数从目标端读取。[D1 验收范围](../../../../docs/architecture/entrypoints/d1-web-workbench.md#首批无障碍验收d1-d03) · [数据准备](../../../../tests/community/daily-work/fixture.mjs)

| 日常工作 | 从页面办完的操作                                                     | 可复核的结果                                                         |
| -------- | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 对话派活 | 打开员工的原消息，选择「新建任务」，填写名称、目标和验收条件后确认。 | 原消息下只有一项任务，可以按同一消息号查回。                         |
| 查进度   | 从任务详情返回目录，按名称再次打开，读取标题下面的最新状态。         | 员工提交后，详情显示「待验收」，任务仍指向原消息。                   |
| 审批     | 从「需要你」打开工单申请，核对参数、目标和摘要，选择「允许一次」。   | 审批前目标端零写入。批准后，原目标端收到一次建单并返回单号。         |
| 看证据   | 从「需要你」打开待验收报告，进入成果预览，选择「设备签收记录」。     | 能读到「设备四十二号的值班记录已由两人签收。」这段原文及其所属报告。 |
| 验收     | 关闭预览，填写验收意见并通过当前版本。                               | 平台在第一版报告上记录本人意见和证据摘要，可从原报告读回。           |

## 桌面纯键盘

Firefox，1280 × 880，简体中文。用 Tab 和 Shift+Tab 移动实际焦点、Enter 激活、Esc 退出抽屉，通过键盘键入文本。测试核对浏览器在整段操作中收到零次指针按下事件，并从平台和目标端检查上表中的回执。可在仓库运行 `pnpm test:daily-work`。[键盘测试](../../../../tests/community/daily-work-keyboard.test.mjs) · [五项操作](../../../../tests/community/daily-work/flows.mjs)

2026-11-26，独立检出 `90b78d59` 的键盘用例在进入对话时等待整个页面加载，7.5 秒后超时。单独重跑通过。另在相同页面延迟一张隐藏图片，让两次测试都等 13 秒才能触发 `window.load`。旧用例仍在导航时报错。调整后，用例等待原消息的「新建任务」可见，并在图片仍待加载时用键盘聚焦该处，完成交办、找进度、看依据、批准和验收五项操作。哈希路由跳转也以实际页面内容为准。

## Android TalkBack 实测

2026-11-23，在专用 Android 15 模拟器运行 Chrome 124.0.6367.219 和 TalkBack 15.0。页面使用英文控件和中文业务数据。开启触摸探索后，用单指找到项目，双击对应控件，用双指滚动，编辑框获得焦点后键入内容。从 Android 无障碍服务读取实际焦点和文字。本次证据覆盖模拟器的触摸、焦点和业务结果，未录制扬声器音频。

- 从员工回复上的「New task」派活，返回目录按名称找到同一个任务，TalkBack 焦点读到「设备值班团队 · Awaiting review」。
- 在「Needs your attention」核对「测试单据簿 · 本班经办人」、设备交接签收参数和完整 SHA-256 摘要，再允许一次。独立工单簿收到一次 POST。原申请随后显示已批准和目标端单号。
- 打开另一项待验收报告，先选「设备签收记录」，焦点中取得上表所列的完整原文。双击「Close work output panel」回到当前报告，在验收说明中填写 `Checked the signed record`。提交后同一面板读到这段意见。平台回读同一个报告号，第一版状态为 `accepted`，证据摘要仍为 `fa5f7fc9a177f501481afdb1401be7e99ccfa11c8921a520a73334220323c7f0`。

本轮修正了任务详情的返回名称、待验收任务的显示状态，以及文本证据与审批摘要的读屏表现。键盘测试已加入 CI；本次记录来自本地执行。网页控件和附件在读屏下的实际名称由 Android 焦点核对。

## 在手机上复验

运行 `pnpm test:daily-work:mobile`。按终端给出的本次端口和对话链接连接专用 Android 测试设备，在手机浏览器登录，开启 TalkBack，依次办理上表五项工作。填入任意能辨认的英文或中文任务名称与验收说明，选择工单「允许一次」，验收预置的设备读数报告。返回终端按 Enter，程序检查实际回执，随后释放本次测试数据。[测试入口](../../../../tests/community/daily-work/mobile-session.mjs)

## 交付检查

`pnpm test:daily-work` 从构建到桌面办理通过。另用 `node --test --test-concurrency=2` 运行 `dialogue-assignments`、`work-directory`、`record-delivery` 三个测试文件，4 项通过；将纯键盘与 `report-follow-up`、`work-actions` 一起运行，4 项通过。`pnpm --filter @teloa/workbench typecheck`、`pnpm check:quality`、`openspec validate --all --strict` 均通过。构建仍提示部分 JavaScript 分块较大，首页的实际传输量见[首屏实测](first-screen.md)。

## 2026-11-29 · 当前工作台的五项操作

在专用 Android 15 模拟器的 Chrome 124 和 TalkBack 15 上，从员工原回复双击「New task」，填写交办内容，再从目录找到同一任务并读到「Awaiting review」。继续打开依据、核对摘要、在审批页选择「Allow once」，最后验收固定的第 1 版报告并读回签收说明。平台查到的来源是原消息，合成目标只收到一次写入，报告决定为 `accepted`。这轮沿用 `e7a99f6d` 的工作台源码、触摸探索、双击和 Android 无障碍焦点观察，用时 110.6 秒。读屏结果按焦点和文字查验，未采集扬声器音频。[五项操作与业务回执](../../../../tests/community/daily-work/flows.mjs)

前两次运行停在 Android 为无障碍套件显示的通知许可提示。验收驱动按返回键收起该系统提示后完成全部操作。结束时已恢复模拟器原有的无障碍设置、移除本次转发和焦点观察程序。Ubuntu 在 `bb0cf4d1` 的整轮中也通过了相同五项工作的纯键盘测试。[桌面键盘验收](../../../../tests/community/daily-work-keyboard.test.mjs)

## 2026-11-30 · 移动复验的浏览器启动结果

重新创建专用 Android 15 模拟器，并在启动工作台前用本地合成页面核对 Chrome。硬件和软件渲染两次均完成 Android 启动与 ADB 连接，随后 Android 事件日志记录 `com.android.chrome` 以原生段错误退出，调试连接未就绪。撤销自定义 Chrome 启动参数后再次核对，调试连接仍未就绪，系统日志另记录启动器和系统搜索进程无响应。所有尝试都在工作台打开前结束，最新候选的 TalkBack 操作及业务回执仍待复验。

同日 macOS 候选 `5918b117` 的整轮回归已通过纯键盘的五项操作用例。[桌面键盘验收](../../../../tests/community/daily-work-keyboard.test.mjs)

另从此前用过的专用模拟器取得已通过验收的 Chrome `124.0.6367.219` 和 TalkBack `15.0.0.639625893` 版本信息。在独立 Android 15 模拟器重装该 Chrome 版本后，仍在打开本地探针页面前记录到原生段错误。备选 Android 11 镜像可连接系统 Chrome 91 的调试端口，但缺少 TalkBack，且无法创建探针页。两项均作为测试环境诊断留存。

## 2026-11-30 · 7ca3ab0e 的桌面和手机操作

使用 `7ca3ab0e` 的运行源码，构建后的 Firefox 纯键盘用例 1/1 通过，用时 39.9 秒。验证派活、查进度、看证据、审批和验收五项操作，测试跟踪到的指针按下事件为零。[桌面键盘用例](../../../../tests/community/daily-work-keyboard.test.mjs)

以只读方式启动此前通过验收的专用 Android 15 实例，Chrome 124 和 TalkBack 15 均可用。前两次停在 Android 通知许可及 Chrome 广告隐私提示。最后一轮先关闭系统提示，在 Android 无障碍服务明确聚焦 Chrome 的「Got it」后双击关闭浏览器提示。随后用 TalkBack 触摸探索、双击、双指滚动及聚焦输入依次完成五项操作。实测 1/1 通过，用时 145.3 秒。

新任务的原消息号与平台回读一致，从目录返回同一任务时读到「Awaiting review」。审批前实际核对调用账号、目标、参数与完整摘要，批准后目标只接收一次写入。报告中读到固定证据正文，填写验收说明后回读同一报告的第 1 版为 `accepted`。此次核对 Android 无障碍焦点与真实业务回执，未录制扬声器音频。结束后移除临时转发和焦点观察程序，停止只读模拟器。[业务断言](../../../../tests/community/daily-work/flows.mjs) · [同候选的 Android 录音](../../integrate-community-backend/verification/release-browser-regression.md#7ca3ab0e-的本地语音复验)

## 2026-11-30 · 4023ec56 的无障碍复验

在独立检出的生产构建上，默认 Firefox 已创建任务，平台也已返回「待验收」，工作台详情未在 7.5 秒内显示该状态，本次用例失败。同一构建用回环直连 Firefox 复验，保持原来的操作限时和业务断言，五项键盘操作通过，用时 56.4 秒。随后默认 Firefox 原样重跑也通过，用时 70.5 秒。原失败没有抓到浏览器的读取响应，暂无法确定延迟原因。

专用 Android 15 模拟器的 TalkBack 已运行。首次浏览器介绍媒体控件，第二次显示增强广告隐私提示，两个原试次都停在从对话派活之前。第三次浏览器调试连接中断，尚未打开工作台。该候选的 Android 录音已独立通过，五项工作仍待在可用的模拟器上复验。[语音实测](../../integrate-community-backend/verification/release-browser-regression.md#4023ec56-的本地语音和-android-录音)

后续在只读模拟器改用已核对的 Chrome 调试地址，一次接通浏览器并打开原对话。验收等待原回复的派活入口时超时，结束时浏览器已显示两条消息与对应按钮，尚无触摸输入或派活回执。两次重新启动又分别遇到 Chrome 活动尚未注册，以及已启动的 Chrome 未提供调试端口。记录目前仅能证明这几次的启动和操作进度。

## 2026-11-30 · 8787c231 的手机读屏复验

以只读方式启动专用 Android 15 模拟器，在 Chrome 124 启用 TalkBack 15。通过触摸探索、双击、双指滚动和聚焦后的系统按键，完成交办、查进度、批准一次、读报告证据和验收。界面同时使用英文控件和中文业务数据。Android 无障碍服务核实焦点及对应文字。五项操作及业务断言通过，共 1 项用例，用时 150.2 秒。[五项操作与回执断言](../../../../tests/community/daily-work/flows.mjs)

平台回读的新任务绑定原回复，任务目录回到同一项并读到「Awaiting review」。批准前核对账号、目标、参数与摘要，合成工单目标只接到一次写入。在报告中读到固定版证据正文，签收后从平台读回同一报告第 1 版及验收意见，状态为 `accepted`。

同候选的前两次试跑在 Android 批量注入键盘输入时，任务目标字段出现字符截断或空格错位。通过的一轮改用系统按键逐字符输入，并等待每次输入在原控件显示。触摸操作及业务断言沿用原流程。此次核对读屏焦点和文字，未采集扬声器音频。结束后移除转发和焦点观察程序，停止只读模拟器。需要人工复验时可运行 `pnpm test:daily-work:mobile`。[手机复验入口](../../../../tests/community/daily-work/mobile-session.mjs)

同一候选也在 macOS 与独立 Ubuntu arm64 各执行 `node --test --test-concurrency=1 tests/community/daily-work-keyboard.test.mjs`。两端各通过 1/1，分别用时 21.4 秒和 24.6 秒。Firefox 只用键盘完成对应五项操作，保留同一组业务回执断言。[桌面键盘入口](../../../../tests/community/daily-work-keyboard.test.mjs)

## 2026-11-30 · 1f13adbb 的桌面与手机复验

从 `1f13adbb` 签署源码离线构建。macOS Firefox 纯键盘用例 1/1 通过，零跳过，用时 50.5 秒。从原消息派活，在目录找回同一个任务，通过批准、看证据和验收回执核对实际结果。[桌面键盘入口](../../../../tests/community/daily-work-keyboard.test.mjs)

在专用 Android 15 模拟器上用 Chrome 和 TalkBack 复验同一构建。第一次打开原回复后，触摸探索停在 Chrome 原生提示。第二次用 TalkBack 找到「No thanks」并双击关闭，然后完成全部五项工作。用例 1/1 通过，零跳过，用时 221.0 秒。读到的任务为「Awaiting review」，审批前核对原账号、目标、参数与完整摘要，目标端接到一次写入。报告证据和第 1 版验收意见均可回读，状态为 `accepted`。读取的是 Android 无障碍焦点和文字。退出后移除本次临时转发与焦点观察程序。[五项工作与业务回执](../../../../tests/community/daily-work/flows.mjs)

## 2026-11-30 · 清理旧工程后的桌面和手机操作

从签署提交 `7e28e29c` 的干净检出执行 Firefox 纯键盘用例，1/1 通过，用时 57.7 秒，零跳过。沿用同一构建，在专用只读 Android 15 实例启用 TalkBack。通过触摸探索、双击、双指滚动和聚焦后的系统输入依次办理五项工作，1/1 通过，用时 247.3 秒，零跳过。Android 测试驱动为首次加载回复留出 90 秒，保持原操作与业务断言。[桌面用例](../../../../tests/community/daily-work-keyboard.test.mjs) · [五项业务断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-11-30 · e613ff3e 的 TalkBack 复验

在与 `e613ff3e` 产品源码一致的工作台构建上，以只读 Android 15 实例运行。用 TalkBack 核对焦点并关闭 Chrome 原生提示，输入驱动等系统按键送完再核对实际输入框内容。通过触摸探索和双击从原回复交办，在目录找到同一个任务，批准唯一的合成调查单写入，读取报告所引用的原证据，最后验收报告第 1 版。实际回执保留任务、批准、证据摘要和验收决定，同一次测试核对 TalkBack 已开启触摸探索和语音反馈。通过 1/1，零跳过，用时 195.8 秒。[五项操作与回执](../../../../tests/community/daily-work/flows.mjs) · [前几次复验记录](../../integrate-community-backend/verification/release-browser-regression.md#cc858c08-的-android-复验)

派活绑定原回复，任务从目录回读为 `awaiting-review`。批准前核对应用账号、参数和摘要，目标收到一次写入。读到固定版证据后填写验收意见，平台回读同一报告第 1 版为 `accepted`。手机证据来自 Android 无障碍焦点与文字，扬声器音频未采集。退出时移除转发和焦点观察程序，恢复模拟器原设置并停止实例。[同一构建的 Android 录音](../../integrate-community-backend/verification/release-browser-regression.md#7e28e29c-的专项复验)

## 2026-11-30 · f71fa554 发行候选

从 `f71fa554` 完整归档离线构建，实际产物与发行包逐项一致。桌面 Firefox 纯键盘用例以 0 退出，1/1 通过、零跳过，用时 48.3 秒。沿原回复派活、查进度、批准登记、读证据和验收固定报告，断言实际批准、证据摘要和验收回执，页面收到零次指针按下。[桌面用例](../../../../tests/community/daily-work-keyboard.test.mjs) · [同批首屏测量](first-screen.md#2026-11-30--f71fa554-发行候选首屏)

Android 首次尝试连接 Chrome 调试端口时收到 `socket hang up`。第二次先核对调试端点就绪，进入工作台，但 Chrome 原生提示挡住触摸探索。两份失败记录保留。第三次在同一构建上以 TalkBack 找到并关闭原生提示，再执行五项日常工作，1/1 通过、零跳过，用时 242.2 秒，退出码为 0。

手机验收回执把原回复、任务、进度、审批、外部操作、证据摘要和报告版次相互关联。批准前读到原连接、目标和完整 SHA-256，外部登记只写入一次。最后读取原证据并验收报告第 1 版，平台返回 `accepted`。读屏使用 Android 无障碍焦点、触摸探索和双击。测试确认 TalkBack 的语音反馈已开启，未采集扬声器音频。完成后移除模拟器端口转发和焦点观察程序，恢复设置并停止实例。[五项操作和业务断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-11-30 · 0898908f 的发行包复验

macOS 以此提交离线源码包构建，使用 Firefox 纯键盘完成五项日常工作，1/1 通过、零跳过，用时 23.9 秒。独立 Ubuntu 取同一提交的测试，使用产品文件相同的 `960c338a` 安装联跑键盘和表格预览，2/2 通过、零跳过，键盘用例用时 104.1 秒。两端核对原消息派活、进度、批准一次、读取证据及固定版报告验收回执。[桌面键盘入口](../../../../tests/community/daily-work-keyboard.test.mjs) · [同批首屏实测](first-screen.md#2026-11-30--0898908f-的发行包首屏)

同一发行包在只读 Android 15 模拟器用 Chrome 124.0.6367.219 和 TalkBack 完成五项日常工作，1/1 通过、零跳过，用时 224.5 秒。首次启动时 Chrome 活动尚不可用。复跑先等 Chrome 活动启动，再用 TalkBack 关闭原生提示。分别用触摸探索、双击、双指滚动和系统输入办理原任务，回读 `awaiting-review`、唯一一次外部登记、固定证据及报告第 1 版的 `accepted` 回执。确认 TalkBack 开启触摸探索和语音反馈，记录无障碍焦点和文字。本次结束后已停止专用模拟器。[五项操作的回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-11-30 · 389f0979 的桌面键盘复验

macOS 上与发行镜像逐文件相同的工作台构建通过两项 Firefox 用例。本人只用键盘从原回复交办、查进度、批准一次登记、读固定证据、验收第 1 版报告。另验十种界面语言下应用目录均可用键盘刷新。两项用时 49.2 秒，零失败和跳过。[五项日常操作](../../../../tests/community/daily-work-keyboard.test.mjs) · [十种语言的应用目录](../../../../tests/community/market-installation-languages.test.mjs) · [同批首屏实测](first-screen.md#2026-11-30--389f0979-的发行包首屏)

同一构建在专用只读 Android 15 模拟器完成 TalkBack 验收，1/1 通过，零跳过，用时 160.2 秒。通过触摸探索、双击、双指滚动和系统输入，沿原回复交办并找到同一任务，批准一次合成登记，读回固定证据，验收第 1 版报告。回执对应原任务、`awaiting-review` 进度、审批、外部操作、证据摘要和 `accepted` 决定。记录含 Android 无障碍焦点与文字。结束后移除转发与焦点观察程序，恢复设置并停止实例。[业务回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-01 · a7667f3b 的发行包复验

从 `a7667f3b` 解出的正式源码包安装并构建，以独立用例目录读取这套工作台、平台、Node 与 Worker 产物。macOS 上串行运行 `daily-work-keyboard.test.mjs` 和 `market-installation-languages.test.mjs`，2/2 通过，零失败、跳过或取消，用时 103.7 秒。五项工作沿原回复、任务、批准、固定证据到报告验收，仍验证只发生一次外部登记。十种语言的应用目录分别使用键盘刷新。[五项日常工作](../../../../tests/community/daily-work-keyboard.test.mjs) · [十种语言](../../../../tests/community/market-installation-languages.test.mjs) · [同一发行包首屏](first-screen.md#2026-12-01--a7667f3b-的发行包首屏)

同一发行包的 Android 复验首先遇到 Chrome 活动尚未注册。等待活动就绪后能打开空白标签页，调试转发仍一直返回空响应。第三次先启动 TalkBack 及焦点观察，再等待浏览器调试端口。临近截止时通过模拟器开发者选项重新启动 Chrome，最后一次诊断才看到其调试套接字。三次都结束在工作台打开之前。检查仅在专用只读模拟器中进行，结束后已移除临时转发和焦点观察程序，并关闭模拟器。

随后同一发行包实际打开了工作台。一次读到了「新建任务」及任务名称输入框，系统批量输入只写入首字符。改用逐字输入的下一次在工作台打开后遇到浏览器提示，读屏焦点停在 `No thanks`、`Continue` 两个选项，未能完成首项交办。两次均未取得五项工作回执。

在同一专用模拟器上处理 Chrome 的原生隐私提示后，从同一 `a7667f3b` 发行包重新运行，1/1 通过，零跳过或取消，用时 232.3 秒。TalkBack 从原回复触摸探索并双击交办，在任务页读到待验收，在「需要你」批准一次合成登记，打开固定证据并验收第 1 版报告。用例确认源消息和原任务相符、目标只收到一次写入，以及原报告版本、证据和验收说明与提交一致。退出前再次确认 TalkBack 仍启用。结束后已关闭专用模拟器。[五项操作和回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-01 · 46ef030b 的桌面和手机读屏

macOS 从 `46ef030b` 源码发行包串行执行 `daily-work-keyboard.test.mjs` 和 `market-installation-languages.test.mjs`。Firefox 桌面纯键盘五项操作和十种语言的应用目录共 2/2 通过，零跳过或取消，用时 71.2 秒。Ubuntu 使用 SHA-256 一致的 699 个工作台文件复验时，任务接口已返回 `awaiting-review`，键盘用例在等详情页显示「待验收」时超时。应用目录用例在简体中文上下文等待「搜索模块」输入框超时。[五项工作](../../../../tests/community/daily-work-keyboard.test.mjs) · [应用目录语言](../../../../tests/community/market-installation-languages.test.mjs) · [两端首屏](first-screen.md#2026-12-01--46ef030b-的两端首屏)

在同一个 Ubuntu 检出和构建上，临时为两份用例增加失败时的页面和 HTTP 诊断，保留原超时、操作和断言，串行复跑 2/2 通过，零跳过或取消，用时 113.4 秒。两项初次失败的原因尚未复现。

同一发行包在专用只读 Android 15 模拟器的 Chrome 与 TalkBack 中通过五项日常工作，1/1 通过，零跳过或取消，用时 171.0 秒。用 TalkBack 触摸探索和双击从原回复交办，读到同一任务的待验收状态，核对批准所用账号、参数及完整摘要，再批准一次合成登记。打开固定证据后验收第 1 版报告，平台返回 `accepted`，证据摘要和验收说明均对应原版本。测试读取 Android 无障碍焦点和控件文字，结束后停止专用模拟器。[操作与回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-01 · 87fa892a 的正式包桌面复验

从签署源码包独立离线构建，串行运行 `daily-work-keyboard.test.mjs` 和 `market-installation-languages.test.mjs`。macOS Firefox 两项均通过，零失败、跳过或取消，用时约 64 秒。五项日常工作过程中指针按下事件为零，验收决定与证据摘要回读一致。另用键盘在十种工作台语言下核对已安装应用目录的刷新入口。该轮覆盖桌面浏览器。[工作台及回执断言](../../../../tests/community/daily-work-keyboard.test.mjs) · [应用目录](../../../../tests/community/market-installation-languages.test.mjs)

## 2026-12-01 · cf92ae44 的正式包桌面复验

macOS 在 `cf92ae44` 的离线发行包构建目录，使用同一提交的两份测试文件串行复验，Firefox 2/2 通过，零失败、跳过或取消，用时 47.9 秒。五项日常操作由键盘完成，实际指针按下次数为零，并校验原任务、证据摘要、审批和验收回执。十种工作台语言下可用键盘刷新已安装应用目录。[五项操作](../../../../tests/community/daily-work-keyboard.test.mjs) · [应用目录](../../../../tests/community/market-installation-languages.test.mjs) · [同版首屏](first-screen.md#2026-12-01--cf92ae44-的正式包首屏)

## 2026-12-01 · cf92ae44 的正式包手机读屏

从同一离线发行包启动工作台，使用在专用只读 Android 15 模拟器运行的 Chrome 124.0.6367.219 和 TalkBack。测试以触摸探索、双击、双指滚动和系统输入从原回复交办，在任务目录找回同一事项并读到「待验收」。核对目标、账号、参数和完整摘要，批准后合成登记只写入一次。打开报告所引用的原证据，验收报告第 1 版并读回 `accepted` 状态、验收说明和原证据摘要。

1/1 通过，用时 169.5 秒，零失败、跳过和取消，测试及启动脚本退出码均为 0。读取 Android 无障碍焦点和控件文字，并确认 TalkBack 语音反馈开启。此测试未采集设备扬声器录音。结束后恢复模拟器设置，移除临时转发与焦点观察程序并停止实例。[业务回执断言](../../../../tests/community/daily-work/flows.mjs) · [发行包核对](../../integrate-community-backend/verification/community-source-package.md#cf92ae44-的发行包复验)

## 2026-12-01 · a23fa69f 的正式包手机读屏

校验签署源码归档、正式源码包和包内构建的 701 个工作台文件摘要后，用同一版本的五项操作用例复验。在专用只读 Android 15 模拟器的 Chrome 124.0.6367.219 中启用 TalkBack。用触摸探索、双击、双指滚动及系统输入完成从原消息交办、返回目录查进度、核对参数并允许一次、阅读固定证据和验收报告。

1/1 通过，用例用时 356.2 秒，零失败、取消或跳过。实际回执确认任务仍指向原消息，目录读到 `awaiting-review`，合成目标只收到一次写入，原证据和本人验收意见都在第 1 版报告上，状态为 `accepted`。测试核对 Android 无障碍焦点、控件文字及 TalkBack 的语音反馈设置，未采集扬声器音频。测试和启动脚本均以 0 退出，模拟器设置已恢复，焦点观察程序及两方向的临时端口转发已移除，专用模拟器已停止。[五项操作及业务回执](../../../../tests/community/daily-work/flows.mjs) · [同版本桌面与发行验收](../../integrate-community-backend/verification/release-a23fa69f.md#工作台专项)

## 2026-12-01 · ea2c21a3 的正式包手机读屏

两次使用同一套离线发行构建，逐项校对 701 个工作台文件的摘要。第一次在用例中遇到浏览器连接关闭，退出码 1，未取得完整回执。第二次保留原操作、断言和超时，在专用只读 Android 15 模拟器的 Chrome 中用 TalkBack 完成五项工作。

第二次 1/1 通过，用例用时 217.0 秒，零失败、取消或跳过，测试和启动脚本均以 0 退出。任务与原消息相符，任务目录读到「待验收」，批准后合成目标收到一次写入。打开证据并验收后，从同一报告读回第 1 版、原证据摘要和 `accepted` 回执。证据覆盖触摸探索、双击、双指滚动和 Android 无障碍焦点，未采集实体设备扬声器音频。结束后恢复模拟器设置并停止该实例。[操作及业务回执断言](../../../../tests/community/daily-work/flows.mjs) · [同版本发行候选](../../integrate-community-backend/verification/release-ea2c21a3.md)

## 2026-12-01 · edfbb291 的手机读屏复验

用 `edfbb291` 冻结构建复验，构建的 701 个工作台文件逐项匹配正式包内的产物。首次 Chrome 调试连接已建立，但 30 秒内未完成初始化，尚未打开工作台，退出码 1。第二次在测试启动前确认 Chrome 返回目标列表，沿用原操作、业务断言和测试时限。

第二次 1/1 通过，用例用时 274.3 秒，零失败、取消或跳过，测试和启动脚本均以 0 退出。在专用只读 Android 15 模拟器中用 Chrome 和 TalkBack，从原消息交办，从任务目录查到「待验收」，查阅审批目标、参数和完整摘要后允许一次，打开原证据并验收报告第 1 版。合成目标收到一次写入，固定证据摘要和本人验收说明随原报告回读，状态为 `accepted`。核对了 Android 无障碍焦点、控件文字及 TalkBack 语音反馈设置。没有采集扬声器音频。用例清理后专用模拟器已停止。[业务回执断言](../../../../tests/community/daily-work/flows.mjs) · [同候选的桌面键盘、首屏和版本](../../integrate-community-backend/verification/release-edfbb291.md#独立-ubuntu-的桌面入口与文件传输)

## 2026-12-01 · 4905d9f5 的手机网页读屏

在 macOS 从签署提交 `4905d9f5` 的 Git 归档离线安装并构建，使用构建目录中全部 701 个工作台文件。沿用上次的专用只读 Android 15 模拟器和 Chrome，用 TalkBack 完成五项日常工作。逐项核对了原消息交办、任务进入待验收、完整参数审批、打开原证据及报告第 1 版验收。合成目标只收到一次写入，最终报告回读状态为 `accepted`。

Node 用例通过 1/1，用时 194.4 秒，零失败、取消或跳过。用例和启动脚本均以 0 退出。检查了无障碍焦点、控件文字和 TalkBack 语音反馈设置。使用测试浏览器完成触控操作，扬声器音频未采集。用例结束后恢复模拟器设置，关闭转发并确认专用模拟器已停止。[共同的日常操作与回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-01 · 4905d9f5 的桌面键盘和十种语言

在独立 Ubuntu arm64 从同一签署 Git 归档离线安装并构建。Firefox 只用键盘，从原消息派活、查到任务待验收、查阅固定证据、允许一次并验收报告第 1 版。用例检查无指针输入、原消息编号、审批目标只写一次、证据摘要及最终报告回执。[桌面纯键盘断言](../../../../tests/community/daily-work-keyboard.test.mjs)

同一构建还核对十种浏览器语言下的原首页空态和输入框、桌面与窄屏的外观设置、两端设置回读、终端字体更新，以及退出登录。`node --test --test-concurrency=1 --test-reporter=tap` 串行运行 `daily-work-keyboard.test.mjs`、`work-home.test.mjs` 和 `workbench-display.test.mjs`，8/8 通过，零失败、取消或跳过，用时 152.9 秒，退出码 0。[十种语言与首页真实入口](../../../../tests/community/work-home.test.mjs) · [跨设备外观和终端字体](../../../../tests/community/workbench-display.test.mjs)

## 2026-12-02 · 94be3e5f 正式包的桌面键盘

独立 Ubuntu arm64 从正式包构建启动平台及工作台。测试夹具取自同一 Git 归档，平台、Node 及协议导入使用解包后构建的程序。Firefox 只用键盘完成从原消息派活、查进度、打开固定证据、按完整参数批准和验收报告。断言核对无指针输入、合成目标只写入一次、证据摘要和报告第 1 版的 `accepted` 回执。

`node --test --test-concurrency=1 --test-reporter=tap` 运行 `daily-work-keyboard.test.mjs`，1/1 通过，零失败、取消或跳过，用时 23.1 秒，退出码 0。[键盘用例](../../../../tests/community/daily-work-keyboard.test.mjs) · [共同的回执断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-02 · 94be3e5f 正式包的手机读屏

同一正式包在专用只读 Android 15 模拟器中使用 Chrome 和 TalkBack。开启触摸探索，以实际焦点、双击和双指滚动完成五项工作。核对了原消息交办、任务进入待验收、批准一次、证据正文及报告第 1 版的 `accepted` 回执，合成目标只有一次写入。

手机读屏用例 1/1 通过，零失败、取消或跳过，用时 80.4 秒。测试和启动脚本均退出 0，临时测试应用与转发已清理，专用模拟器已停止。用户界面的记录覆盖无障碍焦点和 TalkBack 语音反馈设置。[操作与业务断言](../../../../tests/community/daily-work/flows.mjs)

## 2026-12-02 · 4f56b345 的桌面和手机复验

以同一签署源码和可逐文件对照的正式工作台构建完成复验。桌面 Firefox 的纯键盘用例 1/1 通过，用时 32.0 秒。专用 Android 15 模拟器使用 Chrome 和 TalkBack 的触摸探索、双击及焦点读回，1/1 通过，用时 192.4 秒。两项均零失败、取消与跳过。[桌面入口](../../../../tests/community/daily-work-keyboard.test.mjs) · [两种设备共用的业务断言](../../../../tests/community/daily-work/flows.mjs)

两端分别从员工原消息派活，从目录找回该任务，核对并批准一次合成调查单，读取固定版证据并验收第 1 版报告。审批前独立目标无写入，批准后有一次写入，验收意见可按原报告读回。本轮手机实测对象是网页，记录 Android 无障碍焦点及文字。试验结束后恢复专用模拟器状态并移除临时转发。
