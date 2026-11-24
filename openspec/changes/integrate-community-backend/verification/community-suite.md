# 社区版回归和正式安装

在完成 `pnpm install --frozen-lockfile`、准备好测试所需的 Docker 和 Playwright 浏览器后，从仓库根目录执行。常规命令构建独立平台、工作台、Node 和 Worker，然后发现 `tests/community/` 直属的全部 `*.test.mjs`。两个正式安装用例在发行镜像准备好后单独运行。

```sh
pnpm test:community
pnpm test:community --shard=1/4
```

`--shard=1/4` 是 Node 测试运行器的第一个分片。CI 的四个工作台作业分别取 1 至 4，同一版代码分摊同一份文件清单。新增在该目录下的普通测试随下一次运行加入。分片中的用例失败，所在 CI 作业也会失败。[运行入口](../../../../tests/community/run-suite.mjs) · [CI 配置](../../../../.github/workflows/ci.yml)

正式安装使用本次要验证的三个镜像。与 Compose 构建使用同一组 `TELOA_PLATFORM_IMAGE`、`TELOA_NODE_IMAGE` 和 `TELOA_WORKER_IMAGE` 时，以下命令会依次运行本机 pnpm 首启，以及 Compose 安装后配对宿主电脑的流程。

```sh
export TELOA_PLATFORM_IMAGE=teloa-platform:acceptance
export TELOA_NODE_IMAGE=teloa-node:acceptance
export TELOA_WORKER_IMAGE=teloa-worker:acceptance
docker compose -f deploy/community/compose.yaml build platform node-identity worker
pnpm test:community --installers
```

Docker 镜像完全断网时的首次开箱、全实例恢复、去掉 DSH 和模型账号后的 Node 协议检查、Temporal 历史重放各有独立入口。CI 保留这些检查。Android 真机及本地语音模型的专用用例按各自的设备和模型条件执行，TAP 结果会列出跳过数。读屏、真实模型调用和发布组合仍以对应专项的实际记录为准。[重放与恢复](../../../../docs/architecture/foundation/a7-refactor-plan/release.md) · [手机实测](../../migrate-workbench-interface/evidence/daily-work-accessibility.md)

## 2026-11-24 本机复验

当前目录包含 119 个常规测试文件和 2 个正式安装文件。用新命令单独选入团队归档、定稿后独立复核、项目定稿自动发布及协作群侧聊四个文件，6 项通过。另从根命令构建并运行第一个单文件分片，两条成果发布浏览器用例通过。用 `c744b76e` 的三个发行镜像跑安装分组，两项通过。

检查脚本用临时项目增加一个测试文件，再把它改为失败。两个分片合起来恰好各取一次，安装组只取两个安装文件，子进程的失败使入口返回失败状态。三项构建与清册脚本测试、八项质量工具测试及 OpenSpec 严格检查均通过。工作流 YAML 已核对四个常规分片和一次正式安装。上述结果来自本机；独立 CI 对正式候选提交的回执仍在 R09 跟踪。
