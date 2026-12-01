# R09.2 独立安装还原

## 从 `7ed997d6` 发行包在 Ubuntu 恢复

2026-11-29，在独立 Ubuntu arm64 的 Docker Engine 中，用[三种安装联验的同一组镜像](release-first-use.md#7ed997d6-的发行包与运行版本)运行恢复演练。11 个卷及三个 PostgreSQL 数据库恢复后，原生会话、失败输入的检查点、团队环境、70,016 字节的已确认正文和第 1 版已验收报告均可核对。没有原主密钥时，读取受保护凭据返回 503。本人拒绝待批准的动作后，外部服务收到零次写入；结果不确定的动作向原服务查询一次，最终只有一笔登记。模拟部分还原失败后，新建卷已回滚。脚本完成清理并以 0 退出。[恢复演练](../../../../tests/community/recovery/acceptance.mjs)

2026-11-23 在三个不同项目名下演练默认 Compose。第一套生成恢复点，第二套不提供原凭据主密钥，第三套带独立保存的正确密钥。三套只使用合成业务资料，独立的工单登记服务在整个演练期间持续运行。[操作说明](../../../../docs/deployment/backup-and-recovery.md) · [本次结果](../evidence/cold-recovery.json)

| 核对对象         | 实测结果                                                                                                                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 同一时点         | 确认停写时间为 23:50:18 UTC。9 个标准卷和 1 个团队的 2 个卷一起保存。还原后三个 PostgreSQL 数据库、原集群编号、平台文件摘要、部署配置与额外配置均可核对。                                                                              |
| 账号、报告和会话 | 原用户用原密码登录。两套安装都能逐字段读取已验收的第一版报告。带钥匙的安装能读取原来的 70,016 字节对话正文及文件，保留团队环境编号、工作文件和 DSH 原生会话号。通过原对话追问时，固定版 DSH 带上恢复前的那一轮，合成模型给出预期答复。 |
| 三种任务         | 已办结的登记保留原回执。仍在等待批准的原 Temporal 流程由本人拒绝后结束，外部写入为零。第三项在目标写入后故意中断回执，还原后按原操作号查询一次取得原回执。目标记录一条，写入次数也为一。                                               |
| 缺少密钥         | 可以查看原报告。平台没有生成替用主密钥，写入凭据实际返回 HTTP 503。错配的密钥会在创建目标卷之前被拒绝。                                                                                                                                |
| 还原失败         | 服务仍占用源卷时拒绝备份，已有目标安装不可覆盖。篡改归档导致摘要不匹配时未创建卷。另将第二个卷换为摘要一致但无法解包的内容，已创建的两个卷均被清理，随后可在同一项目名成功重试。                                                       |

从本轮源码构建平台、Node 和 Worker，运行 `pnpm test:community-recovery`。该用例覆盖两次独立还原，并直接查询 Temporal 和原外部登记服务。另运行 `pnpm test:team-environments` 核对团队容器终端身份和正常停机，`pnpm test:node-protocol` 五项通过。[恢复用例](../../../../tests/community/recovery/acceptance.mjs) · [业务与原生会话核对](../../../../tests/community/recovery/scenario.mjs)

本次验证范围是同一镜像组合下的 Compose 卷。外部服务本身、另行配对电脑上的文件由各自维护人恢复。跨数据库主版本升级和正式发行组合由对应发行实测。

## 恢复原会话的失败检查点

2026-11-27，从签署提交 `1df45d00` 生成社区源码包，SHA-256 为 `a0ddf206e8f2145d0e061c4d7f98d62320be1c9c741e97ca95659c870c919c84`。在包内构建平台、Node 和 Worker 三个镜像，用 `node tests/community/recovery/acceptance.mjs` 的三个镜像参数运行恢复演练。本次模型与外部登记服务都只处理合成内容。[实际恢复结果](../evidence/cold-recovery-1df45d00.json)

本人先取得一次失败对话的检查点，随后从同一恢复点在两套空安装中核对。只启动平台、没有在线 Node 的安装仍可读已验收报告，检查点显示暂不可用。带原密钥并启动原配对 Node 后，失败执行仍对应原输入消息，读到的 SHA-256 与备份前逐字相同。合成模型收到过两次含原问题的请求，备份、两次还原及再次查看检查点期间计数保持为二。

11 个卷、三个数据库、70,016 字节的已确认正文、固定报告版本及团队工作文件均通过原验收。回执中断的登记在恢复后向原目标查询一次，最终仍只有一次写入；恢复前待批准的另一项由本人拒绝，目标写入为零。结束后已清理三套测试安装和两个合成服务。[本次验收脚本](../../../../tests/community/recovery/acceptance.mjs)

最初两次试跑分别发现测试模型只检查了最后一条消息，以及测试脚本把 Node 工作目录误用为备份目录。修正这两处验收代码后，从全新的测试项目重跑通过。

## 从解压的发行包执行恢复

2026-11-28，直接从 `358d235b` 的解压目录启动 Compose、准备团队环境并运行随包的恢复命令。测试驱动、合成模型和外部登记服务位于检出目录。首次核对 Compose 配置时，测试工具的挂载指向包内不存在的测试文件。驱动现按自身位置提供这些合成输入，CI 在解压包内运行同一次演练。[发行包与镜像版本](community-source-package.md) · [CI 步骤](../../../../.github/workflows/ci.yml)

从空卷安装并恢复 11 个持久卷后，三个 PostgreSQL 库、原生会话、失败输入的检查点、团队环境、第 1 版已验收报告及 70,016 字节的对话正文都通过核对。未提供原密钥的安装读取受保护凭据时返回 503。拒绝待批操作后，目标端没有写入。对结果不确定的操作按原编号查询一次，最终只有一次写入。模拟部分恢复失败时新卷已回滚。驱动完成清理，退出码为 0。[恢复断言](../../../../tests/community/recovery/acceptance.mjs)

## 在同一套数据上来回切换兼容候选

2026-11-30，在本机 macOS Docker Desktop 和独立 Ubuntu arm64 Docker Engine 的测试安装中，使用 `f71fa554` 发行包的 Compose 定义。先以 `912c16e9` 镜像写入数据，再依次换入 `f71fa554`、切回 `912c16e9`、重新换入 `f71fa554`。每次只重建平台容器，核对实际镜像 ID 和浏览器入口正文的 SHA-256。PostgreSQL、Temporal、Worker 和助手 Node 的容器编号、命名卷和三个库的迁移记录一致，业务库有 145 次编号迁移。[候选构建出处](community-source-package.md#同一候选的发行镜像与断网首用)

每次替换后重新登录，原助手 Node 连回同一安装。原对话及正文文件、DSH 原生会话、已验收报告、原审批结论和办结回执均可回查。新版创建的对话切回前版后仍可打开。三次切换期间合成登记服务保持一条记录和一次写入，查询计数也未增加。本次结果覆盖这两个新架构候选平台之间的程序替换。[A7-D09](../../../../docs/architecture/foundation/a7-upgrade-and-recovery.md#程序回退与数据恢复分开a7-d09)

两端的切换与冷恢复均以 0 退出。两端的镜像 ID、四次工作台摘要、迁移记录数和冷恢复业务结果一致。冷恢复找回 11 个卷和 70,016 字节确认正文，两笔已写入操作各保留一条登记和一次写入。

在发行包解压目录执行。测试驱动位于已构建测试依赖的开发检出，Node、Worker 和执行器采用同一组已核对的镜像。切换完毕后驱动继续走冷备还原。

```sh
TELOA_NODE_IMAGE=teloa-node:source-41740bdb \
TELOA_WORKER_IMAGE=teloa-worker:source-41740bdb \
TELOA_EXECUTOR_IMAGE=teloa-executor:source-41740bdb \
node /path/to/checkout/tests/community/recovery/acceptance.mjs \
  --previous-platform teloa-platform:source-912c16e9 \
  --platform teloa-platform:source-f71fa554
```

## 数据库已迁移时恢复升级前的快照

2026-11-30，使用 `8cb6055f` 和 `f71fa554` 的实际平台镜像，业务库结构分别为 136 和 145。两个候选使用同一 PostgreSQL 镜像。先在前版用本人账号创建项目和合成凭据，停机并用正式恢复命令备份九个标准卷，单独保存主密钥。启动新版平台时沿用原数据库集群，保留前 136 次迁移的时间和顺序，再应用新增的九次编号迁移。原项目编号、目标、验收条件和修订号均保留。[发行候选的版本与出处](community-source-package.md)

在升级后另存一个项目。换回前版平台时，实际容器以 1 退出，并报告 `Unsupported Teloa database schema`，迁移记录未变。重新启动新版后，升级前和升级后保存的记录均可读取。再将升级前备份还原到另一套空安装，以前版登录。结构回到 136，同一个项目和凭据可查，升级后才创建的项目返回 404。独立 Ubuntu 的镜像归档先核对 SHA-256，导入后与 macOS 的镜像 ID 一致。[升级与回退规则](../../../../docs/architecture/foundation/a7-upgrade-and-recovery.md#程序回退与数据恢复分开a7-d09) · [维护操作](../../../../docs/deployment/backup-and-recovery.md#升级后需要回到前版)

macOS Docker Desktop 与独立 Ubuntu arm64 Docker Engine 的演练均以 0 退出，迁移与恢复结果一致。升级后的原安装保留两条项目记录。恢复环境可读取属于恢复点的那一条和原凭据。

首次试跑混用了新版 Worker 和前版平台。Worker 比操作员计划的时点先启动，将数据迁移到 145，随后前版核对时拒绝访问。新版 Worker 与平台共用数据库迁移入口。修正后的演练在替换平台和检查数据期间保持 Worker 停机。正式版本的支持路径随具体发行组合公布。[验收脚本](../../../../tests/community/recovery/schema-replacement.mjs)

```sh
TELOA_NODE_IMAGE=teloa-node:source-41740bdb \
TELOA_WORKER_IMAGE=teloa-worker:source-41740bdb \
node /path/to/checkout/tests/community/recovery/schema-replacement.mjs \
  --previous-platform teloa-platform:acceptance-8cb6055f \
  --platform teloa-platform:source-f71fa554
```
