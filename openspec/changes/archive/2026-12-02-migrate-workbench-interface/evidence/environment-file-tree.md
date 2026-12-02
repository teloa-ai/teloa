# C05 环境文件树的刷新与暂停

固定版 DSH 的文件树默认启用自动刷新，工具栏有暂停、继续和手动刷新。独立工作台沿用这些控件、目录图标和显示路径末尾的样式。目录名与文件类型来自当前所选 Node，打开文件沿用原来的版本核对入口。[文件浏览说明](../../../../../docs/teams/environment-files.md) · [文件树组件](../../../../../packages/teloa/workbench/src/client/files/FilesBody.tsx)

## 两台 Node 和一个真实文件目录

Firefox 在有 40 个编号文件的目录展开第二页并暂停自动刷新。直接在该 Node 所在目录新增、删除文件，经过一个完整刷新周期，浏览器没有新增目录请求。手动刷新后，新文件出现、已删除项消失，第二页最后一项和展开状态均保留。重新启用后，在 Node 上改名的文件自动出现，旧名消失。整个过程中没有请求任何文件正文。

打开文本预览后又在原目录新建文件，预览期间没有目录请求。切回文件树后能找到新文件。同一套浏览器测试也从两台 Node 打开同名 Markdown 文件，切换环境后旧标签能下载原版，撤销配对后其正文被收起。[Firefox、真实 Node 和平台目录接口](../../../../../tests/community/working-files-browser.test.mjs)

新工作台在可见文件树上串行核对已展开目录，只重读用户已经打开的页。一次核对结束后才安排下一轮，切到文件预览、终端、对话概览或隐藏的浏览器标签页会暂停后台核对。Node 的目录接口仍逐次核对归属与可读状态。此实现使用现有接口轮询，反映目录变化会有短暂延迟。[刷新调度](../../../../../packages/teloa/workbench/src/client/files/use-directory-refresh.ts)

## 切换对话环境期间

两个 Node 均有 `project/report.md`，内容不同。Firefox 保持环境变更已提交，但延迟平台返回新的对话环境。此前在这个时刻切回文件树还能展开旧目录。修正后，文件树等待平台重新读回；新消息和新终端也等待这次读取。已经打开的报告继续从原 Node 下载，与原文件逐字节一致。平台返回后打开同名报告，内容来自新环境。撤销原 Node 配对后，旧标签收起正文。这组操作在同一条件下先复现失败，再通过。[浏览器复现](../../../../../tests/community/working-files-browser.test.mjs) · [对话环境读回](../../../../../packages/teloa/workbench/src/client/conversation/use-conversation-place.ts)

对话环境、文件、终端、草稿、停止回复和快捷对话合并运行 9 个文件，23/23 通过，取消和跳过均为 0。环境读回的单项复验也在 Firefox 通过。

## 原界面对照

### 离线设备的配对和解除配对

2026-11-28，登记一台尚未连过平台的 Node，并从另一请求解除配对。原平台能读回最新登记，但工作台的持久事件流中没有这两次变更。现在每次实际变更都会在同一数据库事务内登记工作台通知。重试配对、同时两次解除配对，仍各只有一次通知。保留原游标的工作台通过共享 SSE 依序收到了这两次更新。

macOS 和 Ubuntu 均完成平台构建。运行 `conversation-environments`、`node-recovery`、`working-pdf-preview` 三份用例，分别 8/8 通过（90 秒、66 秒），无取消或跳过。另在两端从变更前的订阅游标复验，均为 1/1。该结果涵盖离线登记的持久通知，以及在线工作文件撤销配对后的收起。[登记与回放](../../../../../tests/community/conversation-environments.test.mjs) · [PDF 工作文件](../../../../../tests/community/working-pdf-preview.test.mjs)

### 文件树取样

在固定版 `dsh-v0.2.1-rc.2` 的 `ui-sidebar-files/FilesBody.tsx` 中取原目录行和展开列表，用相同文件名、顺序和视口渲染。对照图只截已展开的项目目录，操作机器的绝对路径在取景区域以外。桌面取景 428 × 89，窄屏 379 × 89。完整工作台的环境选择、下载和撤销配对另用实际 Node 验证。[固定 DSH 界面来源](../../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)

| 视口            | 固定版原文件树                                                   | 工作台中的文件树                                                  |
| --------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| 桌面 1366 × 900 | [原目录](skeleton-screens/original-environment-tree-desktop.png) | [当前目录](skeleton-screens/current-environment-tree-desktop.png) |
| 窄屏 390 × 844  | [原目录](skeleton-screens/original-environment-tree-narrow.png)  | [当前目录](skeleton-screens/current-environment-tree-narrow.png)  |

工作台构建和类型检查通过。文件读取、双向配对、浏览器文件树及六标签页慢终端合计 8/8 通过。环境选择和双标签页对话的两个文件另行合计 5/5 通过。两组取消和跳过均为 0。

## 首次打开文件浏览器

2026-11-26，Firefox 从登录页进入助手，第一次点开文件浏览器。短暂扣住已选 Node 的根目录查询响应后，面板保持展开，显示「正在读取…」，环境编号与根目录都指向用户选中的电脑。释放真实的响应后，可展开 `project`，查看 Markdown、下载原件、切换环境并核对撤权。与十种语言的快捷键测试串行联跑 7/7 通过，耗时 82.9 秒。[文件树用例](../../../../../tests/community/working-files-browser.test.mjs) · [快捷键用例](workbench-shortcuts.md#设置页仍在加载其他资源时)

## 在发行包中从文件选段侧聊

2026-11-29，Ubuntu 候选 `3fed6f15` 的整轮回归中，Firefox 从消息侧聊返回后打开文件浏览器，10 秒内没有找到合成文件。原运行没有记录当时的根目录响应。保持同一检出、构建和时限，单跑原用例通过，用时 66.1 秒。

随后用[候选 `19bd9a3a` 的正式源码包](../../2026-12-02-integrate-community-backend/verification/community-source-package.md#从发行包核对项目资料与安全运营闭环)及从同一提交提取的测试串行复验，3/3 通过，用时 151 秒。Firefox 从消息和文件选段发起侧聊，回执丢失后仅带回一次指定文字。另在两台已配对的 Node 上展开目录、预览同名文件、下载原版本，核对暂停刷新、移除配对后的可见内容。最初未看到文件的原因尚未确定。[侧聊与原文件](../../../../../tests/community/side-chats-browser.test.mjs) · [目录和预览](../../../../../tests/community/working-files-browser.test.mjs)

## 暂时读取失败后继续展开目录

2026-11-30，在已配对 Node 的合成目录中准备 40 个文件。打开第一页后让下一页返回 HTTP 504，原工作台的第一页也随之消失。修正后显示上次读到的目录，点「显示更多」使用相同游标继续读取。随后改动目录并让两页刷新中的第二页返回 HTTP 503。上次完整的两页留在原处，刷新成功后才显示改名、新建和删除的实际结果。注入 Node 离线与环境不可用的响应分别核对旧列表收起，另一个用例实际解除原 Node 的配对并核对预览撤回。[真实 Node 与 Firefox 用例](../../../../../tests/community/working-files-browser.test.mjs) · [文件树使用说明](../../../../../docs/teams/environment-files.md#刷新文件树)

macOS 重建工作台，串行运行 `working-files-browser`、`reply-working-files-browser`、`working-file-reads`、`working-pdf-preview` 四份社区测试。8/8 通过，零取消、零跳过，用时约 82 秒。已打开文件的原 Node、固定下载版本和访问撤销也一并核对。

独立 Ubuntu 从签署提交 `2fd28a78` 解出新版目录，冻结离线安装、重建并串行运行相同四份测试，8/8 通过，零取消、零跳过，用时约 98 秒。

2026-11-30，从签署提交 `1f13adbb` 解出并离线构建，在 macOS 以实际配对的合成目录重新截取 C05 的[桌面](skeleton-screens/current-environment-tree-desktop.png)和[窄屏](skeleton-screens/current-environment-tree-narrow.png)文件树。串行运行 `working-files-browser`、`project-milestone-delivery` 和 `project-milestone-node`，6/6 通过，零跳过，用时 85.2 秒。核对了收起右栏后的浮动预览、Node 访问撤销，以及两种 Node 连接方向提交固定成果和指定报告版次。[阶段成果](../../2026-12-02-integrate-community-backend/verification/project-milestone-delivery.md)
