# R09 已移除的旧包

## 独立 DSH SSH 配置生成器

2026-11-30，按[产品功能取舍](../../../../docs/product/feature-scope.md#54-要舍的已定)移除旧包 `packages/native-remote`。它提供命令行生成器，未注册工作台页面。原件、用法和九项原包测试可从 Git 提交 `9c3af2f8` 查阅。

同时移除了旧宿主专门用于 SSH helper 的三个版本的补丁、清单和对应的沙箱测试。DSH 版本基线、pnpm 安装配置及锁文件均已移除 SSH 连接、远程文件、远程进程和远程沙箱四个包。锁文件只发生删除。Testcontainers 经另一条依赖路径使用的 `ssh2` 仍在其安装图中。[引擎基线](../../../../config/dsh-package-versions.json) · [剩余官方提供方与安装图检查](../../../../tests/DSH可选依赖基线.test.js)

从独立检出离线执行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm build:legacy`，三项均通过。`pnpm check:dsh` 在清理前核对 320 个实际安装的引擎包，清理后核对 316 个，固定版仍为 `0.2.1-rc.2`。首次只构建新版就运行旧对照测试时，语音准备测试缺少原宿主的编译输出，另一项测试把检出路径中的字符串误认为插件名。按 CI 顺序补建原宿主，并按声明的插件名核对目录后，七份测试共 41/41 通过，零跳过。

其中配对 Node 的文件读取覆盖双方主动连接、分块之间文件被替换、撤销配对后拒绝后续读取。传输还核对了只允许平台主动连入时交付完整文件。这些检查使用本机独立测试进程和临时 PostgreSQL。[读取执行环境文件](../../../../tests/community/working-file-reads.test.mjs) · [执行文件交付](../../../../tests/community/reverse-file-transfer.test.mjs) · [Node 协议](../../../../tests/community/node-protocol-versions.test.mjs)

此时源码工作区仍有 17 个旧包。旧后端和旧 DSH 宿主通过相对路径读取旧 SDK 契约，原后端测试还直接读取旧 SDK 客户端。它们需要随相应调用方清理。新版对外派活沿用[新版 SDK 的接口与验收](external-employee-work.md)。
