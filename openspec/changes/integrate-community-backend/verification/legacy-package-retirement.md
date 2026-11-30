# R09 已移除的旧包

## 独立 DSH SSH 配置生成器

2026-11-30，按[产品功能取舍](../../../../docs/product/feature-scope.md#54-要舍的已定)移除旧包 `packages/native-remote`。它提供命令行生成器，未注册工作台页面。原件、用法和九项原包测试可从 Git 提交 `9c3af2f8` 查阅。

同时移除了旧宿主专门用于 SSH helper 的三个版本的补丁、清单和对应的沙箱测试。DSH 版本基线、pnpm 安装配置及锁文件均已移除 SSH 连接、远程文件、远程进程和远程沙箱四个包。锁文件只发生删除。Testcontainers 经另一条依赖路径使用的 `ssh2` 仍在其安装图中。[引擎基线](../../../../config/dsh-package-versions.json) · [剩余官方提供方与安装图检查](../../../../tests/DSH可选依赖基线.test.js)

从独立检出离线执行 `pnpm install --frozen-lockfile --offline`、`pnpm build` 和 `pnpm build:legacy`，三项均通过。`pnpm check:dsh` 在清理前核对 320 个实际安装的引擎包，清理后核对 316 个，固定版仍为 `0.2.1-rc.2`。首次只构建新版就运行旧对照测试时，语音准备测试缺少原宿主的编译输出，另一项测试把检出路径中的字符串误认为插件名。按 CI 顺序补建原宿主，并按声明的插件名核对目录后，七份测试共 41/41 通过，零跳过。

其中配对 Node 的文件读取覆盖双方主动连接、分块之间文件被替换、撤销配对后拒绝后续读取。传输还核对了只允许平台主动连入时交付完整文件。这些检查使用本机独立测试进程和临时 PostgreSQL。[读取执行环境文件](../../../../tests/community/working-file-reads.test.mjs) · [执行文件交付](../../../../tests/community/reverse-file-transfer.test.mjs) · [Node 协议](../../../../tests/community/node-protocol-versions.test.mjs)

此时源码工作区仍有 17 个旧包。旧后端和旧 DSH 宿主通过相对路径读取旧 SDK 契约，原后端测试还直接读取旧 SDK 客户端。它们需要随相应调用方清理。新版对外派活沿用[新版 SDK 的接口与验收](external-employee-work.md)。

### 从签署提交安装和恢复

从 `a5776e17` 生成发行包，SHA-256 为 `7b22fc1560a7362122f5b27f5145f0b9e3ee46bdead6252bde3f2bbf2f92d65f`。解压后冻结、离线安装并构建，随后构建平台、Node、Worker 和执行器四个镜像。在各镜像的只读文件系统内断网核对发行许可和声明，每个镜像的 28 份文件摘要均与源码包相同。[发行构建和检查步骤](../../../../.github/workflows/ci.yml)

在本机独立测试部署运行 pnpm 和 Compose 首装，2/2 通过；两种方式报告相同的组件、数据库和 Worker 程序版本。网页断网首启可查看 3 条虚构业务记录，用同一份包新建的正式团队有 0 条记录、0 个来源绑定，浏览器外部请求数为 0。Compose 冷恢复还原了 11 个卷和 70,016 字节的已确认正文。原生会话、失败输入检查点均可找回，结果不明的操作通过一次查询找回原目标的唯一写入；模拟部分还原失败后成功回滚。[安装核对](../../../../tests/community/compare-release-modes.mjs) · [冷恢复](../../../../tests/community/recovery/acceptance.mjs)

另用回环模型端点在清理后的依赖组合上切换 DSH `0.2.1-rc.2` 和 `0.2.1-rc.3`。两个引擎沿用平台 `0.1.0` 及同一工作台入口摘要，跨版本接续、私人助手文件工具和无工具侧聊合计 3/3 通过。[两版真实引擎对照](../../../../tests/community/engine-upgrade/compare.mjs)
