# 工作台交互终端（D1-D08）

每个打开的终端使用一条专属的浏览器 ↔ 平台 WebSocket。平台到 Node 也使用独立的 WebSocket，验证配对身份并绑定同一终端。键盘输入、窗口尺寸和终端输出都走这条双向链路。工作台共享 SSE 继续传对话与待办更新，平台与 Node 的控制连接只协调打开、关闭、撤权和恢复。[工作台事件流](d1-workbench-events.md) · [Node 控制协议](../foundation/a2-teloa-node/node-protocol.md)

1. **打开。** 已登录用户请求在所选环境和目录开终端。平台核验归属并创建终端会话，Node 在实际目标打开 PTY。平台分别核对浏览器登录与来源、Node 配对身份及会话授权。终端号本身不授予接入权。允许 Node 主动连平台，也允许平台主动连 Node，两个方向使用同一种终端会话绑定。
2. **限制积压。** 浏览器按实际消化的输出字节通知平台可继续发送的量，平台将余量传给 Node。Node 按余量分块读取终端，余量耗尽就暂停读取，恢复后继续。平台和 Node 都限制每个终端及所有终端合计的缓冲，慢终端不占用执行回执或其他终端的发送队列。持续积压超过可维持范围时，明确结束该终端连接并提示输出可能有缺口。
3. **断线或撤权。** 输入和输出固定绑定原终端、主体和目标。重连时先核对权限和 PTY 是否还在，已发出的键盘输入不自动重放。撤权时关闭相应连接。终端只在用户选中内容提问或提交成果时才向对话交付内容。[环境和目录](d1-conversation-environment.md) · [侧聊](d1-side-chats.md)

浏览器只连平台。HTTPS 工作台使用 WSS 终端连接，HTTP 工作台可以使用 WS。平台到 Node 的传输独立配置，跨机器也可以显式选择 WS，详见 [NODE-D13](../foundation/a2-teloa-node/node-protocol.md#websocket-传输node-d13)。[浏览器 WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API/Writing_WebSocket_client_applications)

实施时同时打开六个工作台标签页和一个持续输出的终端，限制浏览器消费速度。核对共享 SSE 数量、发消息与批准操作可用、平台内存有界、Node 的读取能够暂停和恢复。再断开终端并切换环境，确认不串输出、不重复执行键盘输入。
