# 856eb8bc 发行候选核验

2026-12-01，从 DCO 签署提交 `856eb8bc` 生成 Git 源码归档和正式社区版源码包。相对于 `ea2c21a3`，运行代码仅修改了工作台处理冲突资料回执的行为，并增加相应用例。[资料回执复现与修复](../../2026-12-02-migrate-workbench-interface/evidence/dialogue-material-sources.md#两页回执给出不同版本时重试) · [上一候选](release-ea2c21a3.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `dba3039b52c1c562b459531274ea09cd5c722751c95c48958040725d8bbfe305` |
| 正式社区版源码包 | `4107252ff44d20594d73c0bcb33116a0adeb357e6ddeec8fb347744f7e464439` |

正式包使用 `pnpm release:pack` 生成。包内有 1,874 个普通文件、203 个目录，只有文件和目录，未包含运行数据与依赖安装目录。发行清单列出 9 个组件。与上一候选逐项比较，版本、锁文件、固定版 DSH 及团队目录摘要一致。平台、协议、Node、DSH 适配器、数据接入、工具执行器产物及 SDK 源码一致。Worker 的运行内容一致，内嵌源码映射包含不同的构建路径。[打包范围](../../../../../scripts/release/community-package.mjs)

在 macOS 和独立 Ubuntu arm64 核对两份归档的摘要。从两个正式源码包离线执行 `pnpm install --frozen-lockfile --offline` 和 `pnpm build` 均成功。两端的 701 个工作台文件路径和 SHA-256 逐一一致，也与资料回执复验所用的构建一致。

## 配对环境的浏览器复验

两端均使用上文核对过的工作台构建，在独立的 PostgreSQL 与配对 Node 上串行运行以下四份用例。macOS 和独立 Ubuntu 各 6/6 通过，零失败、取消或跳过，用时 176.9 和 235.2 秒，退出码均为 0。

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  tests/community/{interactive-terminal-browser,workbench-stream-recovery,working-files-browser,reply-working-files-browser}.test.mjs
```

六个 Firefox 标签页在 HTTP 下共用一条 SSE，慢终端期间仍可接收回复和批准原任务。连接持有者关闭后，可以补读一次已确认的回复和审批。文件浏览从实际配对 Node 读取，切换项目和环境后仍按原 Node 打开或下载原文件。文件树的分页、暂停和手动刷新，以及解除配对后收起内容也均核对通过。[慢终端](../../../../../tests/community/interactive-terminal-browser.test.mjs) · [断线续读](../../../../../tests/community/workbench-stream-recovery.test.mjs) · [文件与撤权](../../2026-12-02-migrate-workbench-interface/evidence/environment-file-tree.md)

## 正式包镜像

独立 Ubuntu 从该正式源码包构建四个 Linux arm64 镜像。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `8c438631fa6ae0d6159ad961232a0a9090a1debfaa1bd52322dfaaa7076255e1` |
| Node       | `1ba20e691be37d4d44094f99a8c7d210020d53d9d3132b77b24cd1f4b240a4d0` |
| Worker     | `aba2714a04f0b38f7604d926ede9a42e6522d43a0227e2ec0104728b6f8e61ce` |
| 工具执行器 | `ded893e9a78221972c53b3612184335354b8dfebdb4d410fea258a0d8b3c31fd` |

首次工作台校验未将摘要脚本的标准输入连接到容器，比较空清单时退出码为 1。使用同一个平台镜像，在禁网、只读容器的 `/opt/teloa/workbench` 重新读取后，701 项摘要全部与正式包构建相同。[平台镜像定义](../../../../../deploy/community/Platform.Dockerfile)

禁网、只读地运行各镜像，均核对通过 28 份许可与声明文件。按 CI 的容器约束，在 Worker 镜像里重放 5 份真实 Temporal 历史，5/5 通过，零失败、取消或跳过，用时 2.3 秒。[镜像验收步骤](../../../../../.github/workflows/ci.yml) · [历史重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 正式包安装

独立 Ubuntu 对照冻结源码核实安装用例后，运行 `node tests/community/run-suite.mjs --installers --release-dir <正式源码包解包目录>`，使用上文构建的镜像。pnpm 与 Compose 安装共 2/2 通过，零失败、取消或跳过，用时 173.4 秒，退出码 0。pnpm 用例核对助手使用宿主环境、两个团队使用各自环境，以及重启后原数据库和 Node 身份。Compose 用例从工作台查阅实际宿主资料，完成配对、显式选用和解除配对。[pnpm 安装用例](../../../../../tests/community/native-installation.test.mjs) · [Compose 安装用例](../../../../../tests/community/personal-node-compose.test.mjs)

整轮回归按各自的冻结提交继续核对。[较早候选的整轮状态](release-ea2c21a3.md#整轮回归)

## 隔离执行器回归

在独立 Ubuntu 使用本候选的镜像，以 `node --test --test-concurrency=1 packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs` 重跑执行器套件。45 项中 43 项通过、2 项失败、零取消或跳过，用时 999.8 秒，退出码 1。上一候选出现过的员工本地 MCP 回执用例本轮通过。第 35、36 项分别以平台与 Node 主动连接，均在受管脚本调用固定 CLI 和本地 MCP 时收到 `Team skill execution unavailable`。错误栈指向 Node 与宿主执行器的调用，具体阶段待定向诊断。[两种连接方向的用例](../../../../../tests/community/executor/skill-local-applications.test.mjs) · [上一候选的原结果](release-ea2c21a3.md#独立-ubuntu-专项)

临时分段诊断首份脚本有局部变量重名，在加载用例前退出。更正名称并通过语法检查后，平台主动连接场景在同一编译产物上 1/1 通过，用时 119.3 秒，退出码 0。成功办理依次取得一次 CLI 与两次同一 MCP 会话的读取回执，随后测试主动收回授权，下一次调用按原断言被拒。该次诊断完成了成功与撤权路径。

随后在同一诊断构建上串行运行两种连接方向的原始用例。2 项均失败，零取消或跳过，用时 256.1 秒，退出码 1。两项仍返回 `Team skill execution unavailable`，分别在 115.5 秒与 136.8 秒后结束。

在独立临时目录记录 Node 与宿主执行器的分段状态后，平台主动连接场景再次失败，1 项中 0 项通过，退出码 1。原脚本已请求第一个固定 CLI，执行器仍在等待其结果，子调用首先由 Node 的 `TimeoutError` 中止，后续上传与回执等待随之取消。代码核对发现，脚本子调用沿用了远程应用的 25 秒请求上限，直接调用 CLI 则为容器和依赖准备留有 180 秒，程序启动后另受原有时限约束。[子调用入口](../../../../../packages/teloa/node/src/script-application.ts) · [CLI 执行阶段](../../../../../packages/teloa/tool-executor/src/application-cli.ts)
