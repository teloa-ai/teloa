# c14e9f94 发行候选核验

2026-12-01，从 DCO 签署提交 `c14e9f94` 生成工作区源码归档和正式社区版源码包。本候选包含清除影响预览的团队和生命周期核对，以及计划暂停验收用例的修订。[清除预览](../../2026-12-02-migrate-workbench-interface/evidence/archived-team-impact.md#核对当前归档版本) · [计划操作](../../2026-12-02-migrate-workbench-interface/evidence/work-directory-navigation.md#按住暂停前核对计划依赖) · [上一候选](release-856eb8bc.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `126780d98427ee15201e148c07e0f51e198c051152affe0c2dc24cd065d36ffb` |
| 正式社区版源码包 | `0fb97a07b32dee209912f0f6120c633bf5d62d2ac8654e4192c9f0d5fad54570` |

macOS 与独立 Ubuntu arm64 分别核对两份归档，使用冻结锁文件离线安装并构建 Git 源码。macOS 另从正式源码包执行同一安装和构建。三个构建的 701 个工作台文件路径与 SHA-256 逐一吻合，并与清除预览专项复验产物一致。发行清单的九个组件、版本、锁文件和团队目录摘要与上一候选一致，DSH 为 `0.2.1-rc.2`。[打包及清单生成脚本](../../../../../scripts/release/community-package.mjs)

在本候选的构建上运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens`，53 行的迁入目标及两版截图、66 处原注册均可定位。另运行 `pnpm test:repo`，25/25 通过，零失败、取消或跳过。[逐页证据](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)

收录计划用例修订时以 `pnpm check:quality --base 0a13f393` 核对 3,272 个改动文件，退出码 0。

## 常规回归四个分片

用 `node tests/community/run-suite.mjs --serial --shard=N/4` 从本候选的冻结源码运行。按社区版 CI 的四个分片选取用例，每个分片内部串行，使用独立的临时目录。macOS 运行第 1、2 片，Ubuntu 运行第 3、4 片。四个分片均已启动，最终结果按原退出状态登记。[测试入口](../../../../../tests/community/run-suite.mjs) · [CI 分片配置](../../../../../.github/workflows/ci.yml)

已输出的失败包括第 1 片的委托审批用例达到 190 秒时限，第 3 片的 Firefox 环境选择用例在首次打开页面时达到 12 秒导航时限，以及第 4 片的原对话计划用例未找到应在等待刷新时保留的重试按钮。原记录继续保留。

准备定向复验时，首次使用硬链接复制了编译目录。协议重编译曾在分片共用目录留下新增时限常量的 JavaScript 与声明文件。随后终止该次构建，对照 macOS 同一冻结源码的产物逐文件比较并恢复这两份文件。Node 与执行器的产物字节一致。重新准备的定向复验使用独立产物目录；Ubuntu 两个分片保留诊断结果，另由下一份冻结候选提供正式复验。

定向工作台复验包含环境选择与原对话计划，3 项中 1 项通过、1 项失败、1 项超时取消，用时 324.4 秒。首次打开并选择实际目录的用例通过。环境选择回执核对达到 90 秒测试时限；原对话计划在人工重试列表时按钮从 DOM 移除。[原对话计划夹具修订](../../2026-12-02-migrate-workbench-interface/evidence/conversation-plan-cards.md#连续控制错误响应与后台刷新)

macOS 从本候选冻结源码单跑委托审批的原失败用例，仍在 190 秒测试时限取消。保留相同时限并加分段记录后，测试已经完成首次委托和超长参数的真实回执，随后在申请下一条用于核对拒绝的业务操作时达到总时限。诊断用例仍为 1 项取消，零通过，不能据此判断拒绝场景。外层脚本使用了 zsh 的只读变量，未保存独立退出文件，结果取自 Node TAP 原记录。

本轮拆分验证范围覆盖当前常规社区用例。早期候选的整轮、执行器和安装结果各自保留。[早期候选串行回归](release-ea2c21a3.md#整轮回归) · [独立 Ubuntu 执行器](release-856eb8bc.md#隔离执行器回归)
