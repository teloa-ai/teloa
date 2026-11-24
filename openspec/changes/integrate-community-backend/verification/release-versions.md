# R09.1 本机两种安装的实际版本

2026-11-24 在 macOS 27.2.1 arm64 上分别从独立的空状态目录和空 Compose 项目启动。两套安装以相同的平台、Node 和工作台源码构建，各有自己的账号、数据库和助手。原生安装的助手使用宿主机，Compose 的助手运行在 Linux arm64 容器内。维护命令、输入和输出字段见[版本核对说明](../../../../docs/deployment/release-versions.md)。

| 核对对象                                     | 本机 pnpm                   | 本机 Compose                   |
| -------------------------------------------- | --------------------------- | ------------------------------ |
| 工作台、平台、Teloa Node、DSH 适配器、Worker | 0.1.0                       | 0.1.0                          |
| 平台 Cordis / Node 内 DSH / 引擎 Cordis      | 3.18.1 / 0.2.1-rc.2 / 4.0.5 | 相同                           |
| 启动工具 / 运行 Teloa 程序的 Node.js         | pnpm 11.7.0 / 24.22.1       | Docker Compose 5.6.1 / 24.22.3 |
| Docker Engine / 平台与 Node 协议             | 29.9.2 / 1                  | 相同                           |
| PostgreSQL / 业务迁移 / 助手 SQLite 结构     | 16.15 / 74 / 3              | 相同                           |
| Temporal 服务 / 三个 TypeScript SDK          | 1.32.2 / 1.26.0             | 相同                           |
| Temporal 持久化库 / 可见性库结构             | 1.19 / 1.14                 | 相同                           |

维护命令从安装和数据库导出版本。测试再以部署所有者登录，通过平台接口核对平台 Cordis 和在线助手自己回报的引擎，下载网页首页验证 SHA-256。两份清单的工作台文件、平台编译代码、Node 和适配器摘要分别相同。Worker 的内嵌调试映射随构建环境变化，两份原始摘要分别保留。另比对了去掉调试映射后的工作流程序字节，结果一致。四份代表性历史通过 Worker 重放。[原生清单](../evidence/release-native.json) · [Compose 清单](../evidence/release-compose.json)

## 复验步骤与故障样本

- 从本轮源码构建平台、Node、Worker 镜像，给每个镜像使用本次验收的独立标签。运行 `node tests/community/example/release.mjs`，通过 Firefox 在断网安装中打开示例并从同包建立正式团队。重跑前后示例 3 条、正式团队 0 条，浏览器对外请求 0 次。指定不存在的项目名时命令失败。测试只在自己的临时数据库中制造迁移编号缺口，命令检出后恢复该行。[Compose 入口](../../../../tests/community/example/release.mjs)
- 运行 `node --test tests/community/native-installation.test.mjs`。实际使用 pnpm 启动，私人助手运行固定 DSH，两支团队各用容器。私人助手与两支团队在重启后恢复各自身份和文件。另用不同的启动摘要、已经停止的安装分别核对，命令均拒绝给出当前版本。[原生入口](../../../../tests/community/native-installation.test.mjs) · [跨入口核对](../../../../tests/community/release-versions.mjs)
- 第一次比较定位到一个已移除来源的 JavaScript 文件遗留在本机产物中。当前原生构建成功后按 TypeScript 的输出清单移除退役生成物。针对嵌套目录、符号链接及现用 Worker 包运行回归，两套安装随后重新生成上述清单。[编译产物回归](../../../../scripts/tests/community-build-output.test.mjs)

这两套结果覆盖本机的默认服务版本、部分开箱操作和故障核对。服务器 Compose 的独立安装、正式开箱清单其余流程，以及 R09.4 的独立复验仍单独记录。Ubuntu CI 已接入相同的安装用例，本次没有远程运行回执。

两套安装核对后，又用当前构建复跑了团队归档、独立复核、定稿自动发布及群聊侧聊的 6 个场景，均通过。[四项决定及正式依据](../design.md#团队交接发布和侧聊的四项补充)
