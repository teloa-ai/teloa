# 856eb8bc 发行候选核验

2026-12-01，从 DCO 签署提交 `856eb8bc` 生成 Git 源码归档和正式社区版源码包。相对于 `ea2c21a3`，运行代码仅修改了工作台处理冲突资料回执的行为，并增加相应用例。[资料回执复现与修复](../../migrate-workbench-interface/evidence/dialogue-material-sources.md#两页回执给出不同版本时重试) · [上一候选](release-ea2c21a3.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `dba3039b52c1c562b459531274ea09cd5c722751c95c48958040725d8bbfe305` |
| 正式社区版源码包 | `4107252ff44d20594d73c0bcb33116a0adeb357e6ddeec8fb347744f7e464439` |

正式包使用 `pnpm release:pack` 生成。包内有 1,874 个普通文件、203 个目录，只有文件和目录，未包含运行数据与依赖安装目录。发行清单列出 9 个组件。与上一候选逐项比较，版本、锁文件、固定版 DSH 及团队目录摘要一致。平台、协议、Node、DSH 适配器、数据接入、工具执行器产物及 SDK 源码一致。Worker 的运行内容一致，内嵌源码映射包含不同的构建路径。[打包范围](../../../../scripts/release/community-package.mjs)

在 macOS 和独立 Ubuntu arm64 核对两份归档的摘要。从两个正式源码包离线执行 `pnpm install --frozen-lockfile --offline` 和 `pnpm build` 均成功。两端的 701 个工作台文件路径和 SHA-256 逐一一致，也与资料回执复验所用的构建一致。

## 配对环境的浏览器复验

两端均使用上文核对过的工作台构建，在独立的 PostgreSQL 与配对 Node 上串行运行以下四份用例。macOS 和独立 Ubuntu 各 6/6 通过，零失败、取消或跳过，用时 176.9 和 235.2 秒，退出码均为 0。

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  tests/community/{interactive-terminal-browser,workbench-stream-recovery,working-files-browser,reply-working-files-browser}.test.mjs
```

六个 Firefox 标签页在 HTTP 下共用一条 SSE，慢终端期间仍可接收回复和批准原任务。连接持有者关闭后，可以补读一次已确认的回复和审批。文件浏览从实际配对 Node 读取，切换项目和环境后仍按原 Node 打开或下载原文件。文件树的分页、暂停和手动刷新，以及解除配对后收起内容也均核对通过。[慢终端](../../../../tests/community/interactive-terminal-browser.test.mjs) · [断线续读](../../../../tests/community/workbench-stream-recovery.test.mjs) · [文件与撤权](../../migrate-workbench-interface/evidence/environment-file-tree.md)

## 正式包镜像

独立 Ubuntu 从该正式源码包构建四个 Linux arm64 镜像。

| 镜像       | 镜像 ID 的 SHA-256                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `8c438631fa6ae0d6159ad961232a0a9090a1debfaa1bd52322dfaaa7076255e1` |
| Node       | `1ba20e691be37d4d44094f99a8c7d210020d53d9d3132b77b24cd1f4b240a4d0` |
| Worker     | `aba2714a04f0b38f7604d926ede9a42e6522d43a0227e2ec0104728b6f8e61ce` |
| 工具执行器 | `ded893e9a78221972c53b3612184335354b8dfebdb4d410fea258a0d8b3c31fd` |

首次工作台校验未将摘要脚本的标准输入连接到容器，比较空清单时退出码为 1。使用同一个平台镜像，在禁网、只读容器的 `/opt/teloa/workbench` 重新读取后，701 项摘要全部与正式包构建相同。[平台镜像定义](../../../../deploy/community/Platform.Dockerfile)

禁网、只读地运行各镜像，均核对通过 28 份许可与声明文件。按 CI 的容器约束，在 Worker 镜像里重放 5 份真实 Temporal 历史，5/5 通过，零失败、取消或跳过，用时 2.3 秒。[镜像验收步骤](../../../../.github/workflows/ci.yml) · [历史重放用例](../../../../packages/teloa/worker/tests/history-replay.test.mjs)

## 正式包安装

独立 Ubuntu 对照冻结源码核实安装用例后，运行 `node tests/community/run-suite.mjs --installers --release-dir <正式源码包解包目录>`，使用上文构建的镜像。pnpm 与 Compose 安装共 2/2 通过，零失败、取消或跳过，用时 173.4 秒，退出码 0。pnpm 用例核对助手使用宿主环境、两个团队使用各自环境，以及重启后原数据库和 Node 身份。Compose 用例从工作台查阅实际宿主资料，完成配对、显式选用和解除配对。[pnpm 安装用例](../../../../tests/community/native-installation.test.mjs) · [Compose 安装用例](../../../../tests/community/personal-node-compose.test.mjs)

整轮回归按各自的冻结提交继续核对。[较早候选的整轮状态](release-ea2c21a3.md#整轮回归)
