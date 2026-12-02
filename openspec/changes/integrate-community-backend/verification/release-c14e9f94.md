# c14e9f94 发行候选核验

2026-12-01，从 DCO 签署提交 `c14e9f94` 生成工作区源码归档和正式社区版源码包。本候选包含清除影响预览的团队和生命周期核对，以及计划暂停验收用例的修订。[清除预览](../../migrate-workbench-interface/evidence/archived-team-impact.md#核对当前归档版本) · [计划操作](../../migrate-workbench-interface/evidence/work-directory-navigation.md#按住暂停前核对计划依赖) · [上一候选](release-856eb8bc.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `126780d98427ee15201e148c07e0f51e198c051152affe0c2dc24cd065d36ffb` |
| 正式社区版源码包 | `0fb97a07b32dee209912f0f6120c633bf5d62d2ac8654e4192c9f0d5fad54570` |

macOS 与独立 Ubuntu arm64 分别核对两份归档，使用冻结锁文件离线安装并构建 Git 源码。macOS 另从正式源码包执行同一安装和构建。三个构建的 701 个工作台文件路径与 SHA-256 逐一吻合，并与清除预览专项复验产物一致。发行清单的九个组件、版本、锁文件和团队目录摘要与上一候选一致，DSH 为 `0.2.1-rc.2`。[打包及清单生成脚本](../../../../scripts/release/community-package.mjs)

在本候选的构建上运行 `pnpm check:workbench-sources --dsh .runtime/upstream/dsh --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance --require-current-screens`，53 行的迁入目标及两版截图、66 处原注册均可定位。另运行 `pnpm test:repo`，25/25 通过，零失败、取消或跳过。[逐页证据](../../migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收)

收录计划用例修订时以 `pnpm check:quality --base 0a13f393` 核对 3,272 个改动文件，退出码 0。

## 常规回归四个分片

用 `node tests/community/run-suite.mjs --serial --shard=N/4` 从本候选的冻结源码运行。按社区版 CI 的四个分片选取用例，每个分片内部串行，使用独立的临时目录。macOS 运行第 1、2 片，Ubuntu 运行第 3、4 片。四个分片均已启动，最终结果按原退出状态登记。[测试入口](../../../../tests/community/run-suite.mjs) · [CI 分片配置](../../../../.github/workflows/ci.yml)

本轮拆分验证范围覆盖当前常规社区用例。早期候选的整轮、执行器和安装结果各自保留。[早期候选串行回归](release-ea2c21a3.md#整轮回归) · [独立 Ubuntu 执行器](release-856eb8bc.md#隔离执行器回归)
