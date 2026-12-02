# 6686e054 发行候选核验

2026-12-02，从签署提交 `6686e054` 生成 Git 归档和正式社区版源码包。与 [4905d9f5](release-4905d9f5.md) 逐文件比对，包内同为 1,873 个文件，仅三个工作台源码文件和发行清单变化。修复让缺少调用位置的项目回执能从原工具行重读。[对话回执验收](../../migrate-workbench-interface/evidence/conversation-object-receipts.md#摘要缺少调用位置时重读原工具行)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码归档     | `f7ab5da7efbead9ddb2a09e51f17308ac846d411bae90a8083ac88509ab264e0` |
| 正式社区版源码包 | `284503295385df153f48782f29fe4aa8d8633b08fa39dc5f35a149517051a2b0` |

macOS 和独立 Ubuntu arm64 分别在空目录核对归档摘要，从正式包离线执行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm -r --if-present run typecheck`，均退出 0。分别用包内 Dockerfile 重建平台镜像。Node、Worker 和工具执行器的构建输入与上一候选一致，先核对旧镜像 ID 后沿用。[发行打包入口](../../../../scripts/release/community-package.mjs) · [正式验收命令](../../../../.github/workflows/ci.yml)

| 平台构建机   | 平台镜像 ID 的 SHA-256                                             |
| ------------ | ------------------------------------------------------------------ |
| macOS arm64  | `82e4cdd34a17099ee14dac616bbe474706bb18264e05aeab87b32c609991e32e` |
| Ubuntu arm64 | `61499a32b12164f6d4806b41c0e1087d721ec44701270b240f06f1e111d3872c` |

两台机器分别比对 Git 归档构建、发行包构建和平台镜像内实际提供的 701 个工作台文件，路径与 SHA-256 全部一致，逐文件摘要表的 SHA-256 为 `284ce74b4fda64789d5de98ba737d0f78f6aaa2420077fd4d3dec731dbde6238`。两组各四个镜像在只读、禁网条件下核对 28 份许可与声明，全部通过。

## 开箱复验

两台机器的断网开箱均退出 0。数据库最初没有团队，目录缓存为空。随包示例显示三条虚构记录，看板数字为 1、1、0。按同一固定版另建的正式团队有零条记录、零个连接绑定。浏览器向外部发起零次请求。[断网开箱用例](../../../../tests/community/example/release.mjs)

另在 Ubuntu 上用同一组发行镜像启动空安装，从 macOS Firefox 经 SSH 转发完成首次设密、打开示例和另建团队。第二个 390 像素宽的浏览器会话独立登录后看到同一个团队。正式团队的记录、来源和账号均为空。用例退出 0，已清除本次测试的容器、卷、网络和临时登录信息。[跨设备首次登录用例](../../../../tests/community/server/first-use.mjs)

两台验收机从发行包分别运行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>`。本机 pnpm 与本机 Compose 各通过一项，macOS 2/2 用时 284.8 秒，Ubuntu 2/2 用时 255.0 秒。无失败、取消或跳过。pnpm 覆盖宿主助手身份和两个团队重启恢复，Compose 覆盖从工作台核对、配对、使用及解除真实宿主。[安装测试入口](../../../../tests/community/run-suite.mjs)

将服务器版本清单与两台验收机的本机 pnpm 和本机 Compose 对照。组件代码、工作台、Worker 程序、数据库结构和 Temporal 版本全部一致，运行比对退出 0。实际报告为社区版 `0.1.0`、PostgreSQL `16.15`、业务结构 `151`、Node 日志结构 `5`、Temporal Server `1.32.2`。[三种安装的运行版本比对](../../../../tests/community/compare-release-modes.mjs)

macOS 用发行 Worker 镜像在只读、禁网条件下重放历史，5/5 通过，零失败、取消或跳过，用时 1.0 秒。[历史重放用例](../../../../packages/teloa/worker/tests/history-replay.test.mjs)
