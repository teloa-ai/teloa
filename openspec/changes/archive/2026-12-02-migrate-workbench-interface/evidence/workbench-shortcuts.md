# S02 快捷键速查与编辑

2026-11-23。使用当前工作区原版工作台和新平台各自的「设置 → 通用设置 → 编辑快捷键」打开同一个面板。两端都用简体中文、浅色和 Mac 访问设备键位，桌面与窄屏各对照一次。键位取决于访问网页的设备。平台和所选执行环境可以使用其他操作系统。

| 视口       | 原版                                                         | 新平台                                                      |
| ---------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| 1320 × 900 | [原版桌面](skeleton-screens/original-shortcut-reference.png) | [新版桌面](skeleton-screens/current-shortcut-reference.png) |
| 390 × 844  | [原版窄屏](skeleton-screens/original-shortcut-mobile.png)    | [新版窄屏](skeleton-screens/current-shortcut-mobile.png)    |

## 代码和动作归属

速查、物理按键录制、搜索排序、按系统校验、冲突反馈、确认弹窗和焦点恢复取自固定版 DSH 的 `ui-shortcuts`、`shortcuts` 和 `ui-primitives`。工作台保留其 MIT 许可。原 Teloa 的主题映射决定弹窗与键位标签的底色、文字和边线。简体中文、英文及繁体延用原有文案，工作台补充其余七种界面语言。[固定版本](../../../../../config/dsh-baseline.json) · [快捷键与许可](../../../../../packages/teloa/workbench/src/client/shortcuts) · [主题映射](../../../../../packages/teloa/workbench/src/client/display/workbench-display.ts)

编辑、清除和恢复默认保存在当前站点的浏览器存储。两页同时编辑时记录用户开始编辑的版本，较晚的一页可以核对和继续。配置损坏或来自更新版本时保留原文，说明如何处理。按键未送达网页时，原按钮仍可用。[浏览器读写](../../../../../packages/teloa/workbench/src/client/shortcuts/storage.ts) · [跨标签写入](../../../../../packages/teloa/workbench/src/client/browser-preference-lock.ts)

当前接入打开速查、新对话、设置、折叠主导航、文件侧栏、文件浏览器和新建终端。菜单、输入和审批区各自显示其局部按键。编辑快捷键只影响调用入口，实际操作继续走对应页面和平台接口。对话检索已随[目录迁移](conversation-directory.md)接入。普通对话改名和归档已在[目录管理联验](conversation-management.md)中使用真实按键验证。分支、环境和右栏的其余动作随所属页面验收。原图与新图的命令清单仍有这些差异。[对话目录和环境面板](../../../../../docs/architecture/entrypoints/workbench-migration/conversations.md) · [壳与搜索](../../../../../docs/architecture/entrypoints/workbench-migration/work.md)

## 验证

`pnpm test:workbench-shortcuts` 从真实登录后的 Firefox 工作台验以下场景。[浏览器用例](../../../../../tests/community/workbench-shortcuts.test.mjs)

- 通过搜索找到设置命令。录入已占用组合后原键位保留。模拟浏览器拒绝保存，恢复存储后用同一份草稿重试。新键位能打开设置，再返回原页面链接。恢复全部默认时，焦点先落在取消按钮。
- 两个同源标签页关闭 Web Locks 后同时保存不同命令，先后核对并保留两项修改。收到损坏配置或更新版本时，页面保留原文并暂停编辑。另一浏览器仍使用自己的默认值。
- 在对话选择另一个已配对的 Node。中文输入法组字期间按终端组合键没有创建终端。结束组字后再次按键，终端读取所选环境的标记文件。速查弹窗内的新对话组合键不创建会话，关闭后按住组合键只创建一次。
- 对照浅色弹窗的实际背景与文字颜色，切换深色后复验。逐一在十种界面语言打开速查和录键器，使用 Escape 退出。Linux 浏览器和 Mac 浏览器各自在同一部署取得适用键位。

原对话的两次 Esc 已接到当前回复的实际执行号，固定按键会随这项能力显示在速查中。[对话停止](conversation-stop.md#连按两次-esc)

## 切换环境时按终端快捷键

2026-11-25 用 Firefox 暂缓新环境的读回响应。平台已经保存选择，此时工作台仍将环境选择器置灰，按终端快捷键后两个环境都没有新终端。读回后，输入法组字期间按键也不会启动终端。组字结束后按相同快捷键，工作台打开所选 Node 的终端；实际逐键输入命令，读到该环境独有的标记。单独复验 1/1 通过。[浏览器用例](../../../../../tests/community/workbench-shortcuts.test.mjs)

## 设置页仍在加载其他资源时

2026-11-26，在十种语言的独立 Firefox 登录中，实际打开设置页的快捷键面板和录入器，然后按 Escape 退出。法语浏览器另有一张延迟返回的测试图片。录入器已经可以接收按键时，页面仍处于 `interactive`，随后图片才结束加载。用例分别检查网页响应、设置正文、所在语言的按钮和录入器，失败时可定位到语言和步骤。[快捷键浏览器用例](../../../../../tests/community/workbench-shortcuts.test.mjs)

2026-11-28，macOS 冻结版本在德语设置页超时。较新工作树单独复验，又在韩语浏览器访问回环地址时超时。将测试浏览器改用现有的回环直连夹具后，十种语言均可编辑并取消快捷键。串行运行该文件全部五项，macOS 5/5 通过（79 秒），Ubuntu 5/5 通过（52 秒）。其中十种语言分别用时 18.4 秒和 14.9 秒，页面和录入断言沿用原测试。

## 从终端用快捷键回到文件树

2026-11-30，固定版 DSH 的 `ui-sidebar-files` 将 `workspace.files` 交给当前会话的文件页签。修正前，在新版 Firefox 中从所选容器打开终端，输入命令读到该容器的标记，再按 Windows 网页键位 Ctrl+Alt+P，右栏仍停在终端。

修正后，快捷键选中「文件」并将焦点放到该页签。按右方向键可再次连到原终端。通过平台查询仍只有原来的终端编号，通过终端 WebSocket 核对，送往 Shell 的文字只有先前手动输入的命令及回车。关闭整个右栏后，在对话输入框再次按快捷键，也能打开并聚焦文件页签。[键盘操作与终端回执](../../../../../tests/community/workbench-shortcuts.test.mjs)

macOS 串行运行快捷键、六标签页与终端、文件树及对话概览四个测试文件，10/10 通过。Ubuntu 使用同一份工作台构建，首次运行缺少测试直接引用的终端输入队列源码及其协议包链接，补齐验收目录后重跑快捷键和交互终端两个文件，7/7 通过。

## 用快捷键刷新当前文件树

2026-11-30，固定版 DSH 的 `ui-sidebar-right/src/client/shortcuts.ts` 把 `page.refresh` 交给当前获得焦点的右栏页面，Windows 网页默认键位为 Ctrl+Alt+R。在 `d8baef0f` 中，文件树暂停自动刷新后按此键，所选 Node 上新建的文件未出现在列表。

新版命令与原手动刷新按钮共用目录读取。焦点在当前「文件」页签或树内时，重新读取同一个环境中已展开的目录并保留焦点。Firefox 中切到另一台配对 Node、暂停自动刷新、加入文件，再分别在输入框和文件页签按组合键。整个操作只发出一次目录请求，目标是所选 Node。文件出现后，用方向键回到原终端，终端编号与此前输入均可核对。[浏览器回归](../../../../../tests/community/workbench-shortcuts.test.mjs) · [使用方法](../../../../../docs/teams/environment-files.md#刷新文件树)

macOS 和独立 Ubuntu arm64 分别重建工作台并通过类型检查，串行联跑 `workbench-shortcuts.test.mjs` 和 `working-files-browser.test.mjs`，各通过 7/7，零跳过。两端的浏览器用例均采用 Windows 网页键位，现有回归同时检查了十种界面语言。[文件树回归](../../../../../tests/community/working-files-browser.test.mjs)

## 用同一快捷键重新读取已打开的文件

2026-11-30，固定版 DSH 的 `ui-sidebar-documentpreview/src/client/TextPreview.tsx` 为文件标签登记刷新。以 `e9feb378` 构建运行 Firefox，从两台环境分别打开同名文件，切回第一台环境的文件标签。在该 Node 写入新内容后按 Ctrl+Alt+R，等待新正文超时。

工作台右栏现把同一命令交给当前获得焦点的文件树或文件预览，复用各自的刷新按钮。对话留在容器环境时，从原电脑的同名文件标签发起刷新，目录选择仍指向容器。浏览器只向原 Node 读文件，保留焦点和纯文本模式。下载读到原电脑的更新版，解除该 Node 的配对后正文收起。[两台环境、下载和撤权回归](../../../../../tests/community/working-files-browser.test.mjs) · [文件操作](../../../../../docs/teams/environment-files.md#刷新文件树)

macOS 与独立 Ubuntu arm64 重建工作台并通过类型检查，串行联跑 `working-files-browser.test.mjs`、`workbench-shortcuts.test.mjs`、`reply-working-files-browser.test.mjs` 和 `working-office-preview.test.mjs`，两端各通过 10/10，零跳过。工作台来源和 53 行截图索引、仓库质量及 OpenSpec 严格校验通过。

## 从焦点关闭右侧页签或前景弹窗

2026-11-30，固定版 DSH 的 `ui-sidebar-right/src/client/shortcuts.ts` 用 `page.close` 关闭焦点对应的页签。存在前景弹窗时，该弹窗先处理关闭请求。以 `660ac66f` 构建运行 Firefox，按 Ctrl+Alt+W 后两张同名文件仍在；聚焦手动终端再次按键，也未收到关闭请求。

迁回 Windows 的 Ctrl+Alt+W 和 Mac 的 Cmd+Option+W。工作台通过焦点定位页签并调用原关闭按钮。打开同名文件的两个环境之一解除配对后，关闭其文件页签，焦点返回文件树；另一份同名文件仍可打开。关闭聚焦的终端时，平台返回该终端的关闭回执；另一个终端保留原编号。用 Mac 网页键位关闭任务详情后，焦点返回工作概览中打开详情的按钮。快捷键速查弹窗用同一命令关闭后，焦点回到输入框。[同名文件](../../../../../tests/community/working-files-browser.test.mjs) · [终端与前景弹窗](../../../../../tests/community/workbench-shortcuts.test.mjs) · [任务详情](../../../../../tests/community/conversation-overview.test.mjs)

macOS 与独立 Ubuntu arm64 重建工作台并通过类型检查，串行联跑 `working-files-browser.test.mjs`、`workbench-shortcuts.test.mjs`、`conversation-overview.test.mjs` 和 `interactive-terminal-browser.test.mjs`，两端各通过 10/10。Ubuntu 首次因临时检出漏复制随包团队目录，项目准备请求返回 500，补齐同版目录后整组通过。随后在两端追加核对，主聊输入框聚焦时两个终端都保留，关闭终端的组合键未产生 Shell 输入，两端各通过 1/1。

## 展开与还原右栏

2026-11-30，核对固定版 DSH 的 `ui-sidebar-right/src/client/shortcuts.ts` 和 `shell/SidebarRight.tsx`。以 `6a3efd5c` 构建时，聚焦终端按 Ctrl+Alt+Enter 无法展开右栏。迁回右栏的全屏按钮及 Windows 和 Mac 的网页键位。Linux 沿用原来的默认空绑定。桌面展开时保留主聊原宽度，窄屏继续使用原有布局。[使用方法](../../../../../docs/teams/environment-files.md#展开右栏)

Firefox 分别在终端、文件和任务页签上切换。终端保留原编号、连接和焦点，全屏组合键没有写入 Shell，普通输入与回车仍送到原终端。两台环境打开同名文件时，在原文件上切换全屏会保留 Markdown 阅读方式。任务页签继续显示当前报告依据，退出后仍可关闭，并将焦点还给原入口。[终端](../../../../../tests/community/workbench-shortcuts.test.mjs) · [文件](../../../../../tests/community/working-files-browser.test.mjs) · [任务](../../../../../tests/community/conversation-overview.test.mjs)

macOS 与独立 Ubuntu arm64 重建工作台并通过类型检查。初次联跑 12 项时 macOS 发现展开后主聊宽度增加一个像素，其余 11 项通过，Ubuntu 通过 12 项。令保留的栏位使用相同边框宽度后，重建并串行重跑 `working-files-browser.test.mjs`、`conversation-overview.test.mjs` 和 `workbench-shortcuts.test.mjs`，两端各通过 8/8，零跳过。六标签页在终端输出停滞时仍可完成审批，项目的固定版成果和最终成果也通过前一组联验。

## 窄屏退出全屏并回到原文件页

固定版 DSH 的 `ui-sidebar-right/src/client/service.ts` 在窄屏自动全屏时，通过「退出全屏」收起右栏。以 `595f15f8` 的工作台在 390 像素宽的 Firefox 测试，该按钮不可用。

工作台在原有窄屏布局下恢复该按钮和同一快捷键。退出后，焦点回到「文件浏览器」。重新打开时，用本次对话保留的页签重新读取原 Node。收起时卸载文件、终端和预览界面。测试保留容器中的同名文件，先用按钮退出并重新打开，再用 Ctrl+Alt+Enter 退出。两次退出都核对入口焦点，整个流程发送消息数为零。[实际用例](../../../../../tests/community/working-files-browser.test.mjs)

2026-11-30，macOS 和独立 Ubuntu arm64 重建工作台并通过类型检查，串行执行 `working-files-browser`、`workbench-shortcuts`、`conversation-overview` 和 `interactive-terminal-browser`。两端各通过 10/10，零跳过，并复验桌面右栏、六标签页与终端及批准回执。

## 用原分栏查看两个环境的文件

2026-11-30，从固定的 `ui-dockkit` 迁入分栏、拖动和焦点。工作台的 React 适配层按已有的对话与环境管理页签和终端。向右分栏沿用 Windows 的 Ctrl+反斜杠与 Mac 的 Cmd+反斜杠。工作台既有的方向键选择仍会立即打开所选页签。[源码清册](source-inventory.md#固定版-dsh-迁入文件的去向)

Firefox 在桌面打开两个 Node 的同名文件。先全屏，再用快捷键分栏，把第二个文件拖到右栏，核对两栏各自的正文。拖回原栏并关闭空栏，右栏回到单栏。后续退出全屏、解除配对、关闭原文件和窄屏退出继续使用原路径。macOS 与独立 Ubuntu arm64 重建后串行运行同一组四份测试，两端各通过 10/10，零跳过。工作台类型检查和 53 行来源索引通过。[两个环境的浏览器回归](../../../../../tests/community/working-files-browser.test.mjs) · [使用说明](../../../../../docs/teams/environment-files.md#并排查看两页)

## 把原文件收回到侧边栏

右栏从全屏恢复原宽度后，滚动标签条使当前页签仍在可见范围。把原电脑上的文件拖到主聊区域，浮动面板继续使用原预览。焦点在浮动面板时，全屏快捷键不会改变侧边栏。用键盘激活「收回到侧边栏」后，焦点回到同一文件页签，浏览器仍使用原预览元素。解除该 Node 的配对后，正文收起。[浮动与原 Node 回归](../../../../../tests/community/working-files-browser.test.mjs)

2026-11-30，macOS 和独立 Ubuntu arm64 各通过 11/11，零跳过。串行运行文件预览、快捷键、对话概览、交互终端和项目成果五份测试，并核对工作台类型与 53 行源码来源清单。

## 收起右栏时保留浮动文件

固定版 DSH 的前台浮窗在右栏收起后仍可使用。在此前的工作台构建中，拖出文件后收起右栏会移除浮动预览。修正后，收起右栏只隐藏停靠部分，浮窗里的原预览保持挂载。重新展开并收回文件后，焦点回到原页签。普通文件树用快捷键重新打开时，等右栏恢复交互后再聚焦原页签。[文件与原 Node](../../../../../tests/community/working-files-browser.test.mjs) · [快捷键](../../../../../tests/community/workbench-shortcuts.test.mjs)

独立 Ubuntu 的 `431c815b` 整轮还发现，从员工档案打开团队、关闭团队页签时，焦点尝试返回的档案控件仍不可交互。现在等停靠页签真正恢复后再把焦点交回该按钮。macOS 使用 Firefox 串行复验浮动文件、终端快捷键和员工档案三项，3/3 通过，零跳过。[员工档案](../../../../../tests/community/employee-profiles.test.mjs)

Ubuntu arm64 用相同源码重新构建和类型检查后，串行运行文件预览、快捷键、对话概览、交互终端和员工档案五份测试。12/12 通过，零跳过，用时 152.4 秒。另以固定版 DSH 源码运行逐页清册的严格截图检查，53 行均可查到迁入目标及两种视口的前后截图。[逐页清册](source-inventory.md#按页查实际验收)
