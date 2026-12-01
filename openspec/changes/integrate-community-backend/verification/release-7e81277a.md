# 7e81277a 发行候选核验

2026-12-01，从签署提交 `7e81277a80cc43f8e11461344d809efbb7eb4bc4` 取得 Git 归档与正式源码包。下列结果分别对应该候选的产物、安装和测试。上一候选 `2062c129` 的整轮仍保留原始结果。[发行验收要求](../tasks.md#9-r09-正式社区版交付) · [上一轮源码与验证](community-suite-release-candidates.md#2062c129-的整轮测试源码)

## 源码与制品

| 文件             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码归档     | `327a0032adfa50c376dbb227f83bd2aa5848619baecbb93171977fa06df86192` |
| 正式社区版源码包 | `7b9f6c93fa1841e9fab7b4be9895eeb25038fa5be357d295df6e9f497ac28c63` |

- 解包逐项核对 3,686 个 Git 条目的内容及权限，发行清单的源码提交号一致。macOS 从两份归档分别用 `pnpm install --offline --frozen-lockfile` 安装后构建。两次构建的 701 个工作台文件一致，也与 `cf92ae44` 的正式包工作台逐字节相同。Node、执行器与协议本次修复的三份 JavaScript 在两次构建中摘要一致。[执行器修复和专项复验](environment-release-audit.md#执行器套件与预检修复)
- 从正式源码包构建平台、Node、Worker 和受管执行器四个镜像。逐镜像核对 28 份许可和声明。平台镜像中的 701 个工作台文件与源码包构建相符。Node 和执行器运行时的修订实现及各自载入的协议文件摘要均匹配；禁网检查读到平台 Cordis `3.18.1`、DSH 运行依赖数为零，Node 为 DSH `0.2.1-rc.2` 与配套 Cordis `4.0.5`。Worker 镜像的历史重放 5/5 通过。
- 将两份源码归档及同版工作台传到独立 Ubuntu，远端逐份核对 SHA-256。重新解包检查 3,686 个 Git 条目和 701 个工作台文件，并比对原冻结锁、各包清单和依赖链接。该环境将在上一轮退出后从新检出单独编译后端并开始整轮。正式安装的回执单独登记。

## 正式安装与仓库检查

在 macOS 从正式源码包运行 `node <冻结源码>/tests/community/run-suite.mjs --installers --release-dir <源码包解包目录>`。本机 pnpm 与 Docker Compose 各走一次空安装，2/2 通过，零失败、跳过或取消，用时 226 秒。本机路径核对团队环境和工作文件在重启后保留。Compose 路径核对宿主机身份、个人配对、浏览器选择及撤销。

官方目录缓存与团队为空时，再用内部网络运行离线开箱验证。示例团队显示 3 条合成记录，正式团队有 0 条示例记录、0 个实际绑定。浏览器外部请求数为零。比较两套运行中的安装，组件版本、数据库结构和实际 Worker 程序一致。[安装副本比较](../../../../tests/community/compare-release-modes.mjs) · [离线开箱](../../../../tests/community/example/release.mjs)

在同一候选回归了员工脚本授权、项目资料、项目复盘和团队交接四份此前修订的浏览器用例，5/5 通过，零失败、跳过或取消，用时约 152 秒。常规整轮分别在上一进程结束后启动。隔离执行器套件、在途审批与同版冷恢复单独记录。[浏览器原用例](../../../../tests/community/project-materials.test.mjs) · [隔离执行器验收](environment-release-audit.md#执行器套件与预检修复)

工作台专项另有 11/11 通过。已重新核对同版的 53 行迁移目标和截图，实际验收范围与仍缺的操作见[工作台验收](../../migrate-workbench-interface/evidence/release-7e81277a-workbench.md)。

该签署提交的 `pnpm check:quality --base 0a13f393` 检查 3,262 个文件并通过，`pnpm test:repo` 通过 25/25，`openspec validate --all --strict` 通过 7/7。构建仍有资源块体积提示，工作台内容和首屏验收基线可按摘要对照。[首屏记录](../../migrate-workbench-interface/evidence/first-screen.md#2026-12-01--cf92ae44-的正式包首屏)

## 隔离执行器

macOS 从 `7e81277a` 独立检出运行 CI 的执行器套件，包含真实隔离容器。45 项通过，零失败、取消或跳过，退出码 0，用时 952.6 秒。核对了应用回调缺失时停止、员工授权与账号隔离、两种 Node 连接方向、调用和读回原回执，以及撤权后停止回传且不重投。早期候选的失败仍保留在[预检修复记录](environment-release-audit.md#执行器套件与预检修复)。

```sh
node --test --test-concurrency=1 --test-reporter=tap \
  packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs
```

## 员工交接的整轮超时复验

上一候选 Ubuntu 的第 394 项在丢失响应后，等「重新提交原请求」超过 30 秒。用原测试及断言分别复跑，macOS 的 `7e81277a` 构建通过 1/1（约 44 秒），独立 Ubuntu 的原冻结构建通过 1/1（约 26 秒）。两端均核对查无回执前零次变更、按原请求重送、恢复同一条交接历史。复跑未重现超时，原失败保留，根因未确认。[原工作台操作](../../migrate-workbench-interface/evidence/employee-task-handoffs.md) · [浏览器回归](../../../../tests/community/task-succession.test.mjs)
