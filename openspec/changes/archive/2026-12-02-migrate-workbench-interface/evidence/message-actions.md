# 主聊消息的复制与时间

工作台沿用固定版 DSH 的消息操作条、时钟格式和本地午夜刷新。本人消息的时间在复制按钮之前，助手回复的时间在操作区尾部。两者均取平台已确认消息的发送时间，复制保留 Markdown 源文。选段、另存和交办沿用各自的平台入口。[固定版操作条源码](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-chat/src/client/chat) · [迁入代码](../../../../../packages/teloa/workbench/src/client/conversation/MessageIconActions.tsx) · [许可](../../../../../packages/teloa/workbench/src/client/conversation/LICENSE)

| 视口      | 固定版                                                            | 迁入版                                                             |
| --------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1366 像素 | [原操作条](skeleton-screens/original-message-actions-desktop.png) | [迁入操作条](skeleton-screens/current-message-actions-desktop.png) |
| 390 像素  | [原操作条](skeleton-screens/original-message-actions-narrow.png)  | [迁入操作条](skeleton-screens/current-message-actions-narrow.png)  |

两组截图使用相同的中文样本和 10:24 的时间。比较范围是本人和助手各一条消息的通用操作条，平台附加操作在下列正式页面测试中覆盖。两个视口中，原版和迁入版的 PNG 分别逐字节一致。

Firefox 打开六个正式工作台标签页，接收同一条流式回复。临时片段没有操作条，确认后的回复可在 390 像素宽的页面直接点击复制，得到带有加粗标记的源文。浏览器拒绝本人消息的第一次复制后，按钮仍显示「复制」。允许后再用 Enter 激活，收到原消息并显示「已复制」。侧聊取选区只读取消息正文。[六标签页与剪贴板](../../../../../tests/community/workbench-chat.test.mjs) · [选段与带回](../../../../../tests/community/side-chats-browser.test.mjs)

## 页面暂挂与事件连接接手

2026-11-26，原六页用例有一次在持有连接的标签页关闭后等待接手超时。同一构建单跑通过。另用 Firefox 发送进入往返缓存的页面生命周期事件，复现了两个具体问题。页面收到 `pagehide` 交出连接后，迟到的可见性变化仍会让它参与选举。页面回来后，上一份订阅迟到的 403 也会清除当前界面。[工作台事件流](../../../../../docs/architecture/entrypoints/d1-workbench-events.md)

修正后，暂挂页停发报到并退出选举，收到 `pageshow` 后重新登记。旧订阅的拒绝不会清除新页面，当前订阅收到拒绝仍立即清除。六页用例还关闭了实际持有连接的一页，并让它最后一条离开广播丢失。服务端与其余五页最终只持有一条 SSE，双方的订阅号相同，且已更换为接手页的新号。退出登录后，在原对话里查看的标签页清除了已确认正文。[六页真实连接](../../../../../tests/community/workbench-chat.test.mjs) · [迟到和当前的拒绝](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

工作台构建和类型检查通过。共享事件流、暂停读取的手动终端和 HTTP 密钥窗口四个测试文件串行运行，5/5 通过，耗时 60.5 秒，零跳过、零取消。[六页和慢终端](../../../../../tests/community/interactive-terminal-browser.test.mjs)

## 接手时提交消息和批准

2026-11-27，在同一 Firefox 登录下打开六页，使用 HTTP/1.1 和浏览器认定为非安全上下文的域名。该域名只解析到测试回环服务，浏览器没有 Web Locks。三页看同一对话，两页看「需要你」，一页看另一段对话。

关闭持有 SSE 的页，丢弃离开广播。在平台已选好新快照游标、浏览器尚未收到快照且服务端流数为零时，从另一个已登录的客户端发送一条消息并批准一项申请。平台先确认两条消息的编号和同一次执行，以及原申请的批准号。放行后，剩余五页与服务端只建立一条新订阅，各相关页面恰好显示一份本人消息和回复，待办移出清单，另一对话看不到正文。Node 只回答了一次。[接手期间的提交与补读](../../../../../tests/community/workbench-stream-recovery.test.mjs)

另行复现了两处连接问题。换对话后，Firefox 会继续占用旧登记请求的 HTTP 连接。迟到的旧报到也能使在线页面放弃有效连接。工作台现在取消已替代或超时的登记，平台清理未交到浏览器的订阅。新持有者打开 SSE 后再通知各页读取快照；等不到快照时，可见页面按间隔补读。过期的报到不再参与选举。测试检查了数据库中的订阅、被取消的真实 HTTP 请求，以及新旧报到对实际选举的不同影响。[订阅生命周期](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

四份测试文件串行 7/7 通过，用时 114.2 秒，包含六页共享、断线后的历史、32 MiB 慢终端期间的聊天与批准。此前曾在 15 秒内未看到接手页打开连接，其中一次已发出新的 HTTP 请求，浏览器仍在连接。以上复现分别记录；一次通过不能解释每次超时的原因。[共享连接](../../../../../tests/community/workbench-chat.test.mjs) · [终端与批准](../../../../../tests/community/interactive-terminal-browser.test.mjs)

2026-11-27，`da379f54` 全量中的注册重试超过了 20 秒的测试等待时间，同一提交单独重跑通过。验收现在先让 Firefox 的时钟走过 12 秒的登记期限，再分别核对平台真实 HTTP 重试答复中的对话号、浏览器打开 SSE 后收到的快照、服务器看到的取消以及数据库中剩余的订阅。注册生命周期文件共 3 项通过，用时 18.3 秒。[首轮和原提交复验](../../2026-12-02-integrate-community-backend/verification/community-suite-and-workbench-receipts.md#冻结版本-da379f54) · [Firefox 用例](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

2026-11-28，在只打开一个 Firefox 标签页时，测试 HTTP 服务省略了一个持久更新。持有连接的页面随后发现游标不连续，向其他标签页广播了同步请求，五秒内仍未取得新快照。现在持有连接的页面会直接重新订阅。复验收到第二份快照及其后的一条更新，旧流缺少前序的更新没有交给页面。包含订阅替换、过期心跳、拒绝迟到和注册超时的四项测试全部通过，用时 44 秒。[单标签页断点复验](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

## 慢终端期间重新读取已确认的回复

2026-12-01，在 `caed1686` 的 macOS 工作台复现历史补读丢失。六个 Firefox 标签页共用一条 SSE，手动终端已经因浏览器持有输出额度而暂停。暂扣发送页的一次历史读取，确认 POST 已成功，再让 Node 完成。平台历史只有一次提问和一次回复，均属于原执行。发送页收到回复和执行完成两条持久通知，再让其暂扣的历史请求返回 503。

修复前，两条通知已经登记的补读随失败的历史请求一并结束，页面 12 秒内未显示原回复。独立 Ubuntu 的第一次基线复跑在早先的终端键入步骤超时，未达到注入 503 的步骤。修复后，如果失败期间又收到更新，工作台按当前会话和游标重新读取；登录失效或访问被拒时仍沿用原清除逻辑。测试只以实际出现在持久历史里的回复作为成功条件，并核对 Node 只执行了一次。审批和终端的原有回执检查仍在同一次用例内完成。[Firefox、Node 和平台用例](../../../../../tests/community/interactive-terminal-browser.test.mjs)

macOS 的类型检查和生产构建通过。串行执行 `interactive-terminal-browser`、`workbench-chat`、`workbench-stream-lifecycle` 和 `workbench-stream-recovery` 四份测试，macOS 通过 8/8，用时 160.4 秒。独立 Ubuntu 核对同一构建的 699 个文件和用例归档后联跑，6 项通过，1 项因首次打开六页中的页面在 12 秒内未到达导航提交而失败，1 项连接接手用例超过总时限。将慢终端测试的首次导航等待与其上下文请求已有的 45 秒对齐，保留对聊天回复的原等待时限。macOS 用最终测试文件单跑慢终端通过，Ubuntu 用同一构建和最终文件单独串行复跑慢终端及连接接手，两项均通过，用时 60.3 秒。Ubuntu 首次联跑的结果保留。[事件流复验](../../../../../tests/community/workbench-stream-recovery.test.mjs)

## a23fa69f 的独立 Ubuntu 对话复验

2026-12-01，独立 Ubuntu 26.04.1 arm64 核对正式源码包构建中的 701 个工作台文件，使用冻结提交 `a23fa69f` 的测试串行运行以下命令。12/12 通过，零失败、取消或跳过，用时 296.5 秒，退出码 0。

```bash
node --test --test-reporter=tap --test-concurrency=1 \
  tests/community/{interactive-terminal-browser,workbench-chat,workbench-stream-lifecycle,workbench-stream-recovery,conversation-stop}.test.mjs
```

慢终端案例让浏览器暂停消费输出。在另一页发送消息后，平台保存了一条提问和一条同执行编号的回复，发送页收到持久事件。先前的历史读取返回 503 后，页面查回这条回复。六页共用一条事件流，期间的批准仍使用原参数摘要，Node 只执行一次。[慢终端和历史补读](../../../../../tests/community/interactive-terminal-browser.test.mjs)

另一用例在普通 HTTP/1.1 上关闭持有连接的 Firefox 标签页，并暂扣接手页的注册响应。两条订阅之间完成一条回复和一次批准。连接恢复后，相关会话的页面各显示一条提问和一条回复，其他对话没有收到正文，两处「需要你」都移除了已办理事项。单页收到不连续的更新时会自行换订阅，过期心跳和过期订阅的响应不清除现有连接或登录状态。[六页接手](../../../../../tests/community/workbench-stream-recovery.test.mjs) · [单页及失效订阅](../../../../../tests/community/workbench-stream-lifecycle.test.mjs)

停止操作另覆盖团队员工与私人助手的 Node 归属、原 Node 断线、回执丢失、完成与停止并发，以及停止后仍保留下一条输入。此次覆盖 C02 的对话与确认历史、C05 的手动终端及 D1-D05 的多标签页连接。逐页其他入口与整轮结果继续按各自记录核对。[停止用例](../../../../../tests/community/conversation-stop.test.mjs) · [逐页验收](../tasks.md)

## e4a7e02d 的发行工作台对话和终端

2026-12-01，在 macOS 用 `e4a7e02d` 社区版正式源码包的工作台，沿用 `edfbb291` 冻结构建的其余组件和相同测试文件。串行运行 `workbench-chat`、`reply-working-files-browser`、`working-files-browser` 和 `interactive-terminal-browser`。首轮 4 项通过、1 个测试文件未能加载，退出码 1，用时 186.7 秒。验收临时目录只接入工作台构建，漏接终端用例直接引用的 TypeScript 源码。补接正式包中的同一文件后，终端两项复验 2/2 通过，零失败、取消或跳过，用时 69.0 秒，退出码 0。

六页共享一条 SSE。手动终端暂停消费输出期间，另一页仍可发送消息、在历史请求失败后补读同一回复，并从原入口批准一次。多字节粘贴和调整尺寸按终端确认顺序送达。另在 Firefox 核对原回复打开原 Node 当时的文件、断线后的文件状态、解除配对清除预览，以及文件树暂停和按需更新。[终端](../../../../../tests/community/interactive-terminal-browser.test.mjs) · [六页对话](../../../../../tests/community/workbench-chat.test.mjs) · [原回复文件](../../../../../tests/community/reply-working-files-browser.test.mjs) · [文件树与预览](../../../../../tests/community/working-files-browser.test.mjs)
