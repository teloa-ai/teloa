# 对话中的文件交付

本人确认发送时，浏览器按原会话和稳定编号登记文件。上传回执列出已经收到的分块，平台核对每块及整个文件的 SHA-256 摘要。传输中断可以从缺块继续。只完成上传时，对话、资料库和 Node 均看不到这份文件。未送出的暂存按现有文件暂存周期清理。

消息、执行、按选择顺序排列的附件以及给 Node 的指令在同一笔业务事务中保存。重发相同请求能取回原执行。改动选中的文件或冒用另一会话的回执会被拒绝。Node 通过已协商的文件能力接收名称、摘要和引用，沿原有按执行授权的 HTTP 文件通道分块读取。工作台回读文件使用本人的平台登录状态。[文件接入](../../../../../packages/teloa/platform/src/domains/files/conversation-uploads.ts) · [消息与文件绑定](../../../../../packages/teloa/platform/src/domains/files/confirmed-inputs.ts)

## 2026-11-24 接口与引擎实测

- 用两个普通对话核对乱序、部分上传、重复块、同块内容冲突、空文件、整份摘要不符、访客访问和跨会话冒领。暂存期间，两份对话历史与原对话文件列表都是空的。旧 Node 收到带附件的请求前，平台会报告所缺能力。
- 用同一请求同时提交两次，两次取得同一执行编号。接收员工的固定版 DSH 在真实团队 Node 上调用读取工具，从超过一个传输块的文本文件中读到指定正文。模型端点只返回合成的工具请求与回答。Node 清理本轮临时文件后断开，平台仍能显示原消息并按原摘要下载文件。[自动用例](../../../../../tests/community/conversation-attachments.test.mjs)

浏览器输入框的选取、恢复和发送另在 [C02 页面验收](../../2026-12-02-migrate-workbench-interface/evidence/page-acceptance/work-and-conversations.md)登记。

## 仅平台能连到 Node 时的文件交付

2026-11-24。从只有监听地址的已配对 Node 发起验收，未给 Node 配置平台 HTTP 地址。修改前，短消息能完成，长消息在同一会话未能完成。修改后，平台以 HTTP 分块送达 740,000 字节的 UTF-8 输入，再从 Node 取回 800,000 字节的回复正文。测试在输出第一块落盘后切断控制连接，旧分块地址随连接失效。重连后按原事件补足缺块，驱动只处理了一次该消息。[真实监听端与回放](../../../../../tests/community/reverse-file-transfer.test.mjs)

同一会话又从平台交付了本人选中的二进制附件。接收驱动逐字节读到文件，执行结束后临时路径已清理。关闭 Node 后，平台仍能按原确认消息号读取正文、下载同一份附件。换用另一个执行、Node、环境、用户或工作空间时，存储服务会在发起分块读取前拒绝。用户在读取期间解除配对，平台再次检查后拒绝落盘，文件记录仍为零块。[分块授权与存储](../../../../../packages/teloa/platform/src/domains/files/store.ts) · [单向部署的测试](../../../../../tests/community/reverse-file-transfer.test.mjs)

分别用受信任的测试证书建立 Node 主动和平台主动的 WSS 连接，两种部署都通过 HTTPS 传递超过一块的输入及确认回复，各调用驱动一次。HTTP 传输另核对了乱序、重复、错摘要、失效授权、续传和按同一文件号查询完成状态。四个相关测试文件合跑 6/6 通过。增加 WSS 执行正文断言后，覆盖两个连接方向的 TLS 文件再单独通过。[WSS 和 HTTPS](../../../../../tests/community/working-file-tls.test.mjs) · [HTTP 进度和回执](../../../../../tests/community/file-transfer.test.mjs) · [正式协议](../../../../../docs/architecture/foundation/a2-teloa-node/file-transfer.md)

相邻的 Node 重连、团队采集及无工具侧聊共 7 项通过，包括大段侧聊历史跨文件通道送达。[Node 恢复](../../../../../tests/community/node-recovery.test.mjs) · [采集](../../../../../tests/community/node-collection.test.mjs) · [侧聊](../../../../../tests/community/side-chats.test.mjs)
