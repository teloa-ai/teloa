# 94be3e5f 发行候选核验

2026-12-02，从签署提交 `94be3e5f` 制作 Git 归档与正式社区版源码包。该候选包含工作台核对所选项目和按原请求核对交办回执两项修正。[项目交办的复现与验收](../../2026-12-02-migrate-workbench-interface/evidence/project-task-entry.md#核对同项目的另一笔回执)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码归档     | `1030554f3801061a304dbb0c2dc140a604c3b5ad868c4f47ae59edb630965e7e` |
| 正式社区版源码包 | `44d520fc3f0430e89a70ecbcba47544f869bf89e94e037f20035bec14d021585` |

与 [6686e054](release-6686e054.md) 的发行包逐文件比较，两份各有 1,873 个文件。差异为四个实现文件和发行清单中的提交号，依赖锁、引擎版本与团队目录摘要相同。[正式打包入口](../../../../../scripts/release/community-package.mjs)

在另一个深度为 1 的 Git 检出中检出同一提交，再调用同一正式打包入口。两份压缩包以 `cmp` 逐字节比较一致，SHA-256 同上。

macOS 在解包后比对两版构建的协议、Node、DSH 适配、Worker 和执行器自有运行代码，共 261 个 JavaScript 文件。排除 Worker 末行内联源码映射后，路径和代码摘要逐一相同。Node 和执行器沿用已核对的镜像摘要。

## 构建与镜像

macOS 和独立 Ubuntu arm64 分别在空目录核对两个归档，从源码和正式包各自执行 `pnpm install --frozen-lockfile --offline --package-import-method=hardlink` 和 `pnpm build`，再从正式包运行 `pnpm -r --if-present run typecheck` 与 `docker compose -f deploy/community/compose.yaml build platform`。两端均退出 0。

| 构建机       | 平台镜像 ID 的 SHA-256                                             | 重建 Worker 镜像 ID 的 SHA-256                                     |
| ------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| macOS arm64  | `04985aca6e80bfe42e64f881ba6acb28fff98be20a06ac6b8f10fb5d94cd67da` | `2ed93fead07bf24fc84d08e3dceb1f92fd36dcb7d0f6bee85c09a422e614eeaf` |
| Ubuntu arm64 | `4795e5b00cf77d0cf1b173ab74ab209511850bfd331197f98fd92be97490d6cb` | `2ca5d62603749d2cffb9ef0e53b6b3d6c3183bf70d8b98e070cad944a3906e03` |

两台机器从 Git 构建、正式包构建和平台镜像各取 701 个工作台文件，路径及逐文件摘要均一致。摘要表 SHA-256 为 `827d511bb2445de93d997783afcf4ed009bb58b3347ee97777e6ed8d70987d85`。两组各四个镜像在禁网、只读模式核对 28 份许可和声明，全部通过。

在两份正式平台镜像内直接核对依赖。安装的上游 Cordis 为 3.18.1，尝试解析 `@deepseek-ai/dsh`、`@deepseek-ai/cordis` 和 `@teloa/node-dsh-adapter` 均返回 `MODULE_NOT_FOUND`。

同一提交用锁定的上游 Git 对象及 `--require-current-screens` 核对工作台来源。53 行均有迁移目标和迁前、迁后截图，目录覆盖 11 个原视图和 74 个上游包。接着运行 `pnpm test:repo`，25/25 通过，零失败、取消或跳过。[逐页来源核对入口](../../../../../scripts/architecture/workbench-source-inventory.mjs)

在 `e8a7123a` 的开发检出执行 `pnpm check:quality --base 0a13f393`，检查重构以来的 3,279 个文件，退出 0。OpenSpec 严格校验 7/7 通过。

## 正式包里的项目交办和首页

在解包目录启动发行包构建的实际平台及工作台。浏览器与测试夹具来自同一 Git 归档，测试中的平台、协议和 Node 导入指向正式包。串行运行项目交办、项目任务、退役成员、任务和计划目录及首页五份用例，macOS 和独立 Ubuntu 各 6/6 通过，零失败、取消或跳过，分别用时 109.7 秒和 100.7 秒。错项目与错回执均保留原选择，明确交办仍只生成一项任务。首页核对十种语言的原输入框及空态。[项目交办](../../../../../tests/community/project-task-entry.test.mjs) · [项目任务](../../../../../tests/community/project-tasks.test.mjs) · [首页](../../../../../tests/community/work-home.test.mjs)

五项日常工作已在独立 Ubuntu 使用纯键盘、在专用 Android 模拟器使用 TalkBack，分别完成从派活到验收。两种方式均使用同一正式包，并核对实际执行、证据、审批与报告回执。[桌面键盘](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-02--94be3e5f-正式包的桌面键盘) · [手机读屏](../../2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md#2026-12-02--94be3e5f-正式包的手机读屏) · [首屏样本](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-12-02--94be3e5f-正式包首页)

## 断网开箱的版本组合

首轮复用了 `6686e054` 的 Worker 镜像。两台机器从断网空安装打开了示例，随后版本核对发现 Worker 内嵌的 `@teloa/platform` 库摘要为 `42883d803a7a8593c5d99a1009da34c79ffe764d30fe34284880630aaa7cf4be`，实际平台摘要为 `cbb90967e32e177f371bf091924b498d4bbcc9d7dedd9ffb260c27af7ab8d178`。两次均退出 1，初次结果保留。用同一候选源码包重建 Worker 后，再运行镜像重放、开箱、安装和版本比较。[Worker 的镜像构建](../../../../../deploy/community/Worker.Dockerfile) · [实际组合验收](../../../../../tests/community/release-versions.mjs)

两台机器按发行 CI 的入口，从重建的 Worker 镜像挂载合成历史，在禁网、只读模式重放，均为 5/5 通过、零失败、取消或跳过。两次 `node tests/community/example/release.mjs --evidence <目录>` 均退出 0。运行清单中的 Worker 平台库与实际平台摘要一致。目录初始为空，示例有 3 条虚构记录，看板数字为 1、1、0。由同一版本另建的正式团队有 0 条记录和 0 个绑定，浏览器外部请求为 0。[镜像重放](../../../../../.github/workflows/ci.yml) · [断网开箱](../../../../../tests/community/example/release.mjs)

## 正式安装与跨设备首次使用

两台机器从正式包运行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>`，本机 pnpm 和 Compose 各通过一项，macOS 共用时 134.9 秒，Ubuntu 共用时 146.4 秒。两组均为 2/2 通过，零失败、取消或跳过。复验涵盖本机助手、两个团队、重启前后的原身份，以及 Compose 中配对和解除真实宿主。[安装入口](../../../../../tests/community/run-suite.mjs)

运行 `compare-release-modes.mjs` 比对本机 pnpm 和 Compose，再从 macOS 加入独立 Ubuntu 的实际 Compose 清单。两端和跨主机比较均退出 0。已安装组件、Worker 程序、工作台和数据库版本相符。运行中读得 Node 协议 19、DSH 0.2.1-rc.2、PostgreSQL 16.15、业务库迁移 151、Temporal 1.32.2。[组合比较入口](../../../../../tests/community/compare-release-modes.mjs)

另在独立 Ubuntu 用这一组镜像启动空安装，从 macOS Firefox 经临时 SSH 转发完成设置密码、打开示例和另建团队。390 像素宽的第二浏览器会话独立登录后读到同一个团队。正式团队的记录、来源和账号均为空。组件清单再次比对通过，临时转发、测试容器、卷和网络已清理。[服务器首次使用](../../../../../tests/community/server/first-use.mjs)

## 离线 Node 与冷备恢复

独立 Ubuntu 从同一冻结检出运行 `node tests/community/run-node-offline.mjs`。无 DSH 或模型账号的环境通过 5/5，零失败、取消或跳过，用时 30.7 秒。核对了 Node 协议重连、文件分块、消息字节上限及不确定写入的后台核对。[离线验收入口](../../../../../tests/community/run-node-offline.mjs)

Ubuntu 在同一测试安装内用 `node tests/community/recovery/acceptance.mjs --previous-platform <6686e054 平台镜像> --platform <94be3e5f 平台镜像> --node <固定 Node 镜像> --worker <本候选 Worker 镜像> --evidence <目录>` 验证仅切换平台程序。切换顺序为 `6686e054 → 94be3e5f → 6686e054 → 94be3e5f`。每版从实际 HTTP 读到的工作台摘要复原一致，数据库、Temporal、Worker、助手容器及卷在切换期间保持原实例，业务库迁移连续到 151。[平台切换断言](../../../../../tests/community/recovery/compatible-programs.mjs)

同一命令随后恢复 11 个卷和三个 PostgreSQL 数据库，取回 70,016 字节的已确认正文、原生会话及报告第 1 版。缺原主密钥时受保护凭据返回 503，部分恢复失败能回滚。原待批操作恢复后由本人拒绝，合成目标写入为零；回执不确定的原编号恢复后合计一次写入、一次查询和一条记录。用例退出 0，独立验收机的测试容器已清理。[恢复与回执断言](../../../../../tests/community/recovery/acceptance.mjs)

## 常规回归分片

2026-12-02，在 macOS 以两份独立的同提交 Git 归档解包构建运行 `node tests/community/run-suite.mjs --serial --shard=N/4`。两份工作台摘要与正式安装包一致。四个分片均退出 0，合计 515 项，513 项通过、2 项跳过、0 项失败或取消。[回归入口](../../../../../tests/community/run-suite.mjs)

| macOS 分片 | 用例 | 通过 | 失败 | 跳过 | 用时（秒） |
| ---------- | ---: | ---: | ---: | ---: | ---------: |
| 1/4        |  123 |  122 |    0 |    1 |    1,368.5 |
| 2/4        |  120 |  120 |    0 |    0 |    1,079.2 |
| 3/4        |  156 |  156 |    0 |    0 |    1,415.4 |
| 4/4        |  116 |  115 |    0 |    1 |    1,236.8 |

3/4 中包含上一候选首轮超时的计划交接用例，本轮通过。1/4 未配置合成录音路径，4/4 未配置 Android Chrome。两项按各自条件补验。[计划交接用例](../../../../../tests/community/plan-handoffs.test.mjs)

同一正式包的单项 SenseVoice 用例已用准备好的模型及合成 WAV 补验，1/1 通过，零失败、取消或跳过，用时 3.7 秒。[本地识别用例](../../../../../tests/community/web-voice.test.mjs)

在两组回归结束后，用同一正式包、专用只读 Android 15 模拟器、Chrome 和本机 SenseVoice 运行手机网页录音。实测转写回原草稿、录音期间编辑及取消，1/1 通过，零失败、取消或跳过，用时 21.5 秒，测试与模拟器脚本均退出 0。四个分片和两项补验合计覆盖 515 项，均已取得通过结果。[手机网页录音用例](../../../../../tests/community/web-voice-browser.test.mjs)

逐页交付继续按[当前验收条件](pre-release-review.md#6686e054-的交付条件核对)核对。[6686e054](release-6686e054.md#常规回归分片)保留上一候选的完整回归。
