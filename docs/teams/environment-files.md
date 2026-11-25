# 浏览所选环境的文件

打开对话，点右上角的「文件浏览器」。文件树从输入框显示的项目目录开始。展开文件夹可查看该目录的下一层，点刷新可重新读取目录。在两个环境中打开同名文件时，分别点文件标签，预览上方会显示各自的环境名和完整路径。[选择团队、环境和目录](conversation-environments.md)

打开 Markdown 文件后，点「打开方式」可以读排版后的正文、带行号的源码或纯文本。代码文件默认显示行号和语法颜色，可以切换纯文本或单独给这个标签开关换行。复制代码保留文件原有的换行。选中一段代码点「问一下」，侧聊引用文件中选中的那一处。图片、音频和视频按文件内容预览。超过预览范围的文件会显示提示。点下载可获取打开时的完整版本。如果源文件已改动，刷新预览、核对后再下载。切换环境后，已打开的标签仍关联原机器。原机器离线或解除配对时，已打开的正文会收起。

PDF 完整读回后，可以逐页阅读、选取文字、缩放。每个文件标签记住自己的缩放比例。需要密码或损坏的 PDF 可以从原环境下载。

预览和下载从已配对的 Teloa Node 取回文件。平台只在传输时处理当前分块。要把内容保留在资料库中，从「资料」入口主动导入，并选择团队可用的版本。[资料版本与团队使用](material-editions.md)

## 刷新文件树

文件树默认自动刷新。你在当前 Node 新建、改名或删除文件，展开的目录会在下一轮核对后更新。点路径旁的暂停按钮可以留住当前列表；点刷新按钮可以随时手动核对，并保留已展开的目录和已加载的页。打开文件或终端期间暂停核对目录，回到文件树时再读取当前状态。[文件树的操作与对照](../../openspec/changes/migrate-workbench-interface/evidence/environment-file-tree.md)

## 配置连接方向

Node 能连到平台时，用 `pnpm --filter @teloa/node serve connect --endpoint <平台控制地址> --pairing <配对文件>`。控制地址以 `/node/control` 结尾。

只能由平台发起连接时，在 Node 所在机器运行 `pnpm --filter @teloa/node serve listen --endpoint <监听地址> --pairing <配对文件>`，再通过已登录的平台会话向 `PUT /api/nodes/{nodeId}/connection` 提交 `{"endpoint":"ws://node.example:7411/node/control"}`。其中主机与端口须能从平台访问。传 `{"endpoint":null}` 可移除此地址。平台按配对身份核对监听方。

选择 `wss://` 监听时，用 `--tls-cert` 和 `--tls-key` 指定该地址的证书与私钥，并让平台信任签发证书的 CA。控制连接使用 WS 时文件通道使用 HTTP，使用 WSS 时文件通道使用 HTTPS。双方分别用配对密钥校验每次传输。[连接与信任边界](../architecture/foundation/a2-teloa-node/node-protocol.md)
