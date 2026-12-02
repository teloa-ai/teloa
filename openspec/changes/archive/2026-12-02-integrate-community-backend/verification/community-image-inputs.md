# 社区镜像的构建输入

## Node 镜像的发行范围

2026-11-29，解开 `456e9e7c` 的社区源码包，可以看到独立的团队插件宿主程序，Node 的 Dockerfile 还提供了对应构建目标。团队通过业务包采用 DSH 插件已暂缓。此次从正式构建中移除了该目标、适配器专用出口、执行器专用宿主控制和单独的恢复命令。原宿主验收的源码位置已固定到 Git 提交。[A5 交付范围](../../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围) · [原宿主验收](isolated-dsh-extensions.md)

对暂存树两次打包得到相同摘要。解包确认普通团队环境准备命令、执行器和 Node 构建文件均在，插件专用入口已移除。macOS 真实 DSH 对话的环境操作与团队技能执行器登记两项通过。[打包用例](../../../../../scripts/tests/community-source-package.test.mjs) · [个人环境工具](../../../../../tests/community/personal-environment-tools.test.mjs) · [技能执行器登记](../../../../../tests/community/skill-host-registration.test.mjs)

### 平台发行源码中的团队插件接口

2026-11-29，从 `410b74b2` 打出的社区源码包仍包含 `platform/src/domains/extensions`。平台启动入口没有注册这个 Cordis 模块，工作区其他包也没有导入它。移除模块的安装、许可、宿主观察和管理路由后，用空输出目录重新编译平台，应用准备模块仍在，团队插件模块不再生成。应用程序许可继续使用原请求格式、错误码和回执。原插件宿主的验收记录链接到对应 Git 版本。[历史记录](isolated-dsh-extensions.md)

新增发行包断言在原版本查到了该目录，在移除四个模块文件后的打包预检中通过。资源草稿、可分发内容及接收方导入的四项用例通过；暂不支持的团队插件仍在准备时提示，不能写入团队。固定版 DSH 在两个工作目录读取同名文件的用例通过。[发行包](../../../../../scripts/tests/community-source-package.test.mjs) · [接收方导入](../../../../../tests/community/team-export.test.mjs) · [Node 的 DSH](../../../../../tests/community/dsh-working-directory.test.mjs)

应用许可及受管程序的三项用例通过。覆盖另一浏览器撤权、更换团队环境后仍能核对原回执，以及接收方在新安装中导入固定的 CLI 和本地 MCP 定义。[应用许可](../../../../../tests/community/application-program-permissions.test.mjs) · [受管程序](../../../../../tests/community/managed-application-programs.test.mjs)

## 各镜像实际安装哪些依赖

第一次构建 Node 时，pnpm 核验了整份社区源码包的 1,300 条依赖快照，其中包括工作台的表格组件。npm 元数据请求失败后，冻结安装中止。同一归档的回归用例也在 Node 安装输入中找到了工作台专用依赖。

镜像现在按 Dockerfile 实际复制的工作区清单选择依赖。对照发行锁逐项比较所选快照、解析记录、可选包和完整性摘要，再在四个单独目录执行 `pnpm install --offline --frozen-lockfile --ignore-scripts`。该项检查验证离线安装输入。[筛选与打包](../../../../../deploy/community/isolate-build.cjs) · [四种镜像的归档回归](../../../../../scripts/tests/community-source-package.test.mjs)

| 镜像       | 从 1,300 条中选取的快照 | 核对的组件      |
| ---------- | ----------------------: | --------------- |
| Teloa Node |                     682 | 固定版 DSH      |
| Worker     |                     426 | Temporal Worker |
| 平台       |                     677 | 工作台表格组件  |
| 工具执行器 |                      97 | MCP SDK         |

独立 Ubuntu arm64 验收机核对源码包摘要，从空目录离线安装并执行 `pnpm build`。产物中的 Node 适配器可解析固定版 DSH，原插件宿主子路径已从包出口移除。

从同一源码包实际构建 Linux arm64 的 Node 镜像。构建时验证了 DSH 的配套依赖；关闭容器网络并以镜像默认账号运行，DSH CLI 返回 `0.2.1-rc.2`，镜像入口为 `node /opt/teloa/node/lib/cli.js`。Worker、平台和工具执行器在本轮验证到离线冻结安装。

macOS 在解压目录运行 `pnpm community:start`，指定本次构建的 Node 镜像准备两个正式团队。私人助手通过真实 DSH 与合成模型对话，手动终端读到本机项目的标记文件；两个团队各获独立环境，重启后原数据库和配对身份可继续使用。安装用例 1/1 通过，耗时 252 秒。[本机安装与重启用例](../../../../../tests/community/native-installation.test.mjs)

## 从签署的发行包运行工具执行器

从 `d411796a` 的发行包构建工具执行器镜像，实际安装核验 97 条快照。准备团队、登记执行器身份后，真实团队 Node 通过只读挂载的专用卷取得执行器的签署回执。重建团队容器后，原工作文件、环境编号和配对身份仍可用。先运行只查回执的模式，再运行允许受管脚本的模式，两次均读到对应状态；停止执行器后查询返回不可用。验收 1/1 通过，耗时 304 秒。测试组合使用本次的 Node 和工具执行器，平台镜像来自 `1fc77116`，Worker 来自 `ae5df10b`。[团队容器与执行器联验](../../../../../tests/community/executor/deployment.test.mjs)

## 在发行版 Worker 内重放历史

从 `d411796a` 的同一发行包构建 Linux arm64 Worker。关闭网络，以镜像默认用户和只读根文件系统加载随包构建的工作流，仅挂载测试程序和固定历史。批准后恢复、计划触发、私人记忆整理、业务来源采集、员工额度变化五种历史全部重放成功，耗时 4.7 秒。发行 CI 在镜像构建后执行同一检查。[重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [发行验收入口](../../../../../.github/workflows/ci.yml)

## 四种镜像的发行声明

2026-11-29，核对已安装的 `acc33be0` 平台、Node、Worker、执行器镜像，四者都缺少 Teloa 的发行 NOTICE。签署提交 `334648e6` 在四份 Dockerfile 的最终阶段复制根目录声明及第三方许可证目录，CI 从每个镜像内逐一核对文件摘要。[发行工作流](../../../../../.github/workflows/ci.yml) · [安装说明](../../../../../docs/deployment/community-install.md)

从该提交生成源码包，SHA-256 为 `b1fac2e529d2a6a9d0418378a5c2370d8547f10d3b231f9ee56a4f85f9aab405`。在独立 Ubuntu 验收机，将四份原 Dockerfile 与新包逐行核对，新增的两条复制指令都位于最终阶段。分别沿用对应角色之前验过的镜像，实跑本包的复制指令及该角色的构建上下文过滤规则。四个临时镜像各有 28 份文件与源码包的 SHA-256 逐项相同，检查使用镜像默认用户、只读文件系统及断开的网络。

本次同时尝试按正式 Dockerfile 全量重建。在宿主剩余空间降至约 0.8 GiB 时停止此次构建，保留正在独立进行的应用回归。上述结果覆盖新增镜像层，完整镜像重建仍待复验。

2026-11-29，从冻结提交 `62f73dc1` 的正式源码包（SHA-256 `621e3f56c1ce3b2dd7d4339519b5f6fc8f1ad1466d350d73bb3f8731160b70cc`）在 Ubuntu arm64 上分别运行受管工具执行器和 Worker 的完整 Dockerfile。两个构建均成功，各自以默认用户在断网、只读的容器内用 `sha256sum --check --strict` 核对了全部 28 份声明。执行器镜像 ID 为 `ea9b2fef4d03ebd8a08daa2af84ba8a059402326dc0cc8e50f160b012615d106`，Worker 镜像 ID 为 `827003b6e865ec530a5589dda7d48684d7cffc8e714d6c575d35164db1949475`。

在这个 Worker 镜像内运行发行工作流使用的 [Temporal 历史重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)，5/5 通过。从镜像中提取程序，按[发行比对规则](../../../../../tests/community/compare-release-modes.mjs)与同一提交从空目录构建的 9 个 Worker 程序逐项相符。宿主可用空间随后降到约 2 GiB，本轮仍缺平台与 Node 两个角色的完整重建。

## 两种启动方式的实际组件

`8b0a9d26` 的社区源码包 SHA-256 为 `7cc1bbd32ad62175d0d091c82b5360fa7d46bd4551facb398be03aa09e8388e2`。解包后逐文件对照 `d411796a` 的发行内容，差异为工作台的三份源码和发行清单。用新源码包重新构建平台镜像，沿用构建输入相同的 Node、Worker 和工具执行器镜像。

- 本机 Compose 在隔绝外网、目录缓存为空的条件下首次启动。Firefox 看到示例看板的 1、1、0，从同一包创建的正式团队有 0 条记录、0 个绑定，浏览器向外发送 0 个请求。另从工作台配对本机 Node，显式选用宿主项目，再解除配对，1/1 通过（124 秒）。[离线首装](../../../../../tests/community/example/release.mjs) · [从 Compose 配对宿主机](../../../../../tests/community/personal-node-compose.test.mjs)
- 本机 pnpm 从解包目录离线冻结安装并构建。与 Compose 的实际运行清单对照，平台和 Node 的代码摘要、工作台资源、业务库版本 135、PostgreSQL 16.15 及 Temporal 组件版本一致。分别从本机安装目录和实际容器镜像取出 Worker 程序比较，所有文件的可执行内容一致。[两种安装的比对](../../../../../tests/community/compare-release-modes.mjs)

### 本机重启时让私人助手先连接

在同一台 Mac 上，原安装用例两次在等待工作台的 125 秒内超时，其中一次在第 109 秒仍在编译。验收现在分别等待源码构建结束和服务启动，服务就绪仍限 125 秒。继续执行后，还遇到一次工作台已可登录、等待三个原 Node 恢复超时。

用团队镜像登记库的写锁重现后一处依赖。在 `8b0a9d26` 的发行包中，保持该锁时已经能够登录，但等不到私人助手上线。修改启动器后，用同一用例核对锁定期间只有原私人助手在线；释放锁后两个团队各自恢复，重启前的对话、配对身份和各自的项目文件都可读。macOS 的完整本机安装用例通过 1/1，耗时 407 秒，其中源码构建 109 秒。[原生安装及重启用例](../../../../../tests/community/native-installation.test.mjs)

修复提交 `61ca1b1f` 的发行包 SHA-256 为 `f70f2586702c53ae904170224c8fd11faca8f393d81b2a2b140c5f39988bd9bf`。与上一包逐文件比较，只有本机启动器和发行清单发生变化。包内启动器的内容与上述回归使用的源码相同。

在独立 Ubuntu arm64 上从该包离线冻结安装，以普通系统用户运行相同的本机安装回归。团队镜像仍被锁定时，原私人助手已可连接。两个团队在释放锁后恢复各自的身份和文件。全项 1/1 通过，耗时 376 秒，含首次构建 148 秒。将本次实际运行的组件、数据库版本和 Worker 程序与同机的 Compose 安装对照，比对通过。

### 独立 Ubuntu 上的离线首装

在独立的 Ubuntu arm64 Docker Engine 中载入本次构建的四个镜像，从空卷和空缓存运行正式 Compose。默认 Firefox 两次在点「看看示例」后等待创建回执超时。带时间记录的两次运行通过，尚无法确定首次超时原因。发行测试现与其他回环测试共用直连本机的 Firefox 配置，继续拦截并计数所有外部请求。macOS 和 Ubuntu 实际取得的示例摘要相同，两端均有 3 条示例记录，正式团队均有 0 条记录、0 个绑定，浏览器外部请求均为 0。[离线首装入口](../../../../../tests/community/example/release.mjs) · [浏览器与业务库断言](../../../../../tests/community/example/first-use.mjs)

在 Ubuntu 以镜像默认用户启动 `teloa-verified-node:acc33be0`，关闭网络，使用只读文件系统。读取实际安装目录中的 428 个编译产物，按相对路径和 SHA-256 与 `48a74138` 的干净源码包构建逐项相符，含 Node 78 个、DSH 适配器 50 个、协议 298 个、HTTP 数据源 2 个。本次核对范围限于上述项目产物。新版 Node 的完整 Dockerfile 仍待重建。[源码包构建](community-source-package.md#从当前发行包核对九个组件和安全运营闭环)

## 从同一正式包重建全部四个镜像

2026-11-29，从 `48a74138` 的[正式源码包](community-source-package.md#从当前发行包核对九个组件和安全运营闭环)解压构建上下文，在 Ubuntu arm64 独立 Docker 引擎上按角色分别运行 Docker Compose build。每次都使用发行目录内对应的完整 Dockerfile。四个构建均成功。随后每个镜像以默认用户、只读文件系统、无网络、无额外能力运行 `sha256sum --check --strict`，28 份声明与许可证逐项符合该源码包。

| 角色       | 镜像 ID（SHA-256）                                                 |
| ---------- | ------------------------------------------------------------------ |
| 平台       | `541043e74471a8b577fc290a4d55f4ad6a7cafd76ab8de58f22861dabbf2d9c9` |
| Node       | `f2242b5a98c2194c132d25141a664bce6616677b7bc67b9b654bc23113a57a1f` |
| Worker     | `38d73886143ef532facca7dab06eeb202e516894b2351e50c97e55a82646a24c` |
| 工具执行器 | `5738b4b9d660aee0bed5fb12348e24edda79d788b5810591641ed7ab9609f469` |

在表中 Worker 镜像内，按 CI 的只读、断网配置分别重放后台审批、团队定时工作、每日私人记忆整理、定期采集和员工执行的历史，5/5 通过。员工执行用例覆盖额度变化和 Worker 重启。[历史重放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

在同一 Ubuntu 主机使用表中四个镜像运行一次性 Compose 安装，团队容器经只读通信卷读到已登记执行器的状态。另两项检查核对按路径和标准输入准备同一份应用制品，以及中断或超限后完整制品仍可使用。三项均通过，零跳过。[执行器接入](../../../../../tests/community/executor/deployment.test.mjs) · [应用制品准备](../../../../../tests/community/executor/application-package-preparation.test.mjs)

## 2026-11-30 · da4e3829 的社区源码包与镜像

从签署提交 `da4e38290781ce8bea9a7abc7aff2c6508486018` 制作源码包，SHA-256 为 `73786c2912f95b542aa7e02b12e924417933c51e14fdc346847e9fe460eeeb3e`。解包核对清单中的 Git 提交，共 1,824 个文件，包目录只含 `packages/teloa/`。冻结离线安装、本机构建及四个镜像的构建完成。平台、Node、Worker 和工具执行器各自在只读、断网环境逐项核对 28 份声明文件的摘要，均与源码包一致。[发行构建流程](../../../../../.github/workflows/ci.yml)

在隔离网络从空缓存启动，随附安全运营示例显示 3 条虚构记录；从同一包新建正式团队后有 0 条记录、0 个来源绑定。浏览器外部请求为零。[断网首用](../../../../../tests/community/example/release.mjs)

从同一源码包执行本机 pnpm 和 Compose 首装，2/2 通过，无跳过。两个运行中的安装报告了相同的组件版本、数据库结构和 Worker 程序。同一 Worker 镜像在断网、只读条件下重放 5 份流程历史，5/5 通过。[两种安装的版本核对](../../../../../tests/community/compare-release-modes.mjs) · [流程重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

Compose 冷恢复按同一停写点还原 11 个卷、3 个数据库及 70,016 字节的确认正文，同时保留原生会话、失败输入检查点、团队环境与已验收报告。待批准操作恢复后由本人拒绝，合成系统没有收到该操作的写入或查询。结果不明确的操作经一次查询找到唯一原写入，模拟部分还原失败后顺利回滚。[恢复用例](../../../../../tests/community/recovery/acceptance.mjs)
