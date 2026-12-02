# 从社区版源码包安装

执行 `pnpm community:pack --output /path/to/new.tar.gz` 可得到一个包含安装说明、构建输入和源码清单的归档。[发行命令](../../../../../docs/deployment/release-versions.md) · [包内安装说明](../../../../../docs/deployment/community-install.md)

四个镜像的依赖范围、Node 镜像实测和团队扩展宿主的退出记录见[社区镜像的构建输入](community-image-inputs.md)。

## 58982188 的正式安装和离线示例

2026-11-29，用 `pnpm community:pack` 从签署提交 `58982188` 生成发行包，SHA-256 为 `734510d83e8a2bd72b6ff8d86e4128f627aa12b2fd96b7b1ede4fa8b10e5b48e`。在空目录解压后执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`。工作台产物与同一提交的开发构建逐文件相同，共 695 个文件。来源检查找到全部 53 行的新旧画面和已迁目标。66 处注册中 42 处已接入、14 处部分接入、8 处仅迁入源码，另有宿主内部和其他版本各 1 处。[逐页范围](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md)

- 由发行包构建四个镜像，各核对 28 份上游许可与声明。Worker 镜像内的历史重放 5/5 通过。正式 pnpm 和 Compose 安装用例 2/2 通过，用时 155 秒。两种安装报告的组件、数据库版本和 Worker 程序一致。[安装与组合比对](../../../../../tests/community/compare-release-modes.mjs)
- 在两个内部网络和空数据卷上首次安装，第一次点击「看看示例」等待创建回执超时。记录鼠标事件的独立复验观察到目录 GET 和创建 POST 均返回 200。随后加强[首装用例](../../../../../tests/community/example/first-use.mjs)，分别断言目录确有可选包、提交的包引用和创建回执均与目录一致；从空卷再跑一次通过。三次使用同一组镜像，首次超时原因未确定。通过的两次均为 3 条示例、0 条正式记录、0 个正式绑定和 0 个浏览器外部请求。
- [冷备与恢复用例](../../../../../tests/community/recovery/acceptance.mjs)恢复了 11 个卷、业务库和 Temporal 的两套库。原私人会话、失败输入检查点和 70,016 字节正文可读。恢复后拒绝的操作未写入；结果不确定的操作向原目标查到唯一记录。模拟还原中断时，已还原的部分成功回滚。

## 从空依赖缓存取得发行包的全部依赖

2026-11-29，在独立 Ubuntu arm64 测试机上校验签署提交 `cfb0c84d` 的发行包。发送前和解压前的 SHA-256 均为 `8d6792e8f0851223b01a708ddf809e737405db649b8f13caa37a7b9c5fd56702`。解压目录没有 `node_modules`，本次 pnpm 软件包存储、XDG 缓存、npm 缓存和用户配置均从空目录或空文件开始。用 pnpm 11.7.0 从公共 npm 仓库执行冻结安装，最终计数为下载 1,151、复用 0、添加 1,151，用时 65.8 秒。直接在解压目录执行随包的 `pnpm build` 成功，输出包括平台、工作台、Node 及其 DSH 适配器、执行器和 Temporal Worker。工作台构建仍有大分块提示。

从同一解压目录运行正式 pnpm 启动用例。首次尝试在准备团队镜像时，宿主剩余磁盘空间降至约 1.4 GiB，主动停止了本次 Docker 镜像构建，测试返回失败。随后为两支团队指定此前验过的 Node 镜像 `sha256:47d3f59d8078ff7a83a78115fd3e108c4c81a66fb0826b7b616144f088984cdc`。该镜像的来源提交 `7ed997d6` 与本次发行之间，Node、DSH 适配器、协议、固定配置和锁文件均无改动。第二次在新建状态目录运行完成，1/1 通过，用时 233 秒。私人助手能操作宿主工作目录，两支团队各有自己的容器，重启后平台能找回原数据库、配对身份和工作文件。本次 Ubuntu 空缓存验收覆盖源码依赖和构建。该机首次从零构建团队镜像的路径仍待完整复验。[正式启动与重启用例](../../../../../tests/community/native-installation.test.mjs)

CI 的发行包验收在解压之后为这次安装创建独立依赖存储和缓存，其他检查继续使用各自的缓存。运行命令见[发行工作流](../../../../../.github/workflows/ci.yml)和[包内安装说明](../../../../../docs/deployment/community-install.md)。

### 首次准备团队时的镜像构建

2026-11-29，Ubuntu 测试机的 `docker buildx version` 报告缺少插件，而旧启动器已经进入 Docker 的旧构建流程。启动器现对团队镜像构建显式启用 BuildKit。将调用方的 `DOCKER_BUILDKIT` 设为 `0`，在缺少 Buildx 的 Ubuntu 调用这一入口，Docker 立即报告缺少构建组件，启动器给出检查命令。临时安装没有产生镜像标签或登记镜像编号。

在 macOS Docker Desktop 和 Buildx 0.38.1 上使用同一调用方设置，从 `cfb0c84d` 的发行包解压目录替换这一个启动器文件。在本机还没有本次测试的默认镜像标签时启动完整 pnpm 安装，使用可复用的 Docker 构建缓存。实际源码构建耗时 48 秒，并发准备两支团队耗时 26 秒。两支团队的配对与宿主助手均通过停止、重启及文件读取的核对。用例 1/1 通过，总计 222 秒。另用全新状态目录构建并重复选取默认标签，两次返回同一镜像编号；结束后已移除临时标签。[镜像准备入口](../../../../../deploy/community/native-team-image.mjs) · [安装及重启](../../../../../tests/community/native-installation.test.mjs)

## 2026-11-29 · 随包提供的运维入口

社区源码包移除了团队 DSH 插件专用的建镜像和状态卷恢复命令。安装、团队执行器和平台恢复说明已随之修订。以本次暂存树制作临时 Git 候选，运行 [发行包测试](../../../../../scripts/tests/community-source-package.test.mjs)，2/2 通过。两次打包摘要一致。解包检查覆盖实际文件，包括团队环境准备命令和固定依赖，两个暂缓的命令均未随包分发。

签署提交 `ae5df10b` 的源码包 SHA-256 为 `cf4dc5751573208f1640a524939da3ec8500cdd3ecc9f318fb5f2cee0d0ede8d`。macOS 从解压目录按锁文件离线安装并构建，使用该包构建四个镜像。运行正式安装用例（`run-suite.mjs --installers --release-dir`），本机 pnpm、Compose 两项均通过。断网开箱以空目录缓存和空团队列表开始，示例有三条记录，从同一包另建的正式团队有零条业务记录和零个绑定，浏览器对外请求为零。`compare-release-modes.mjs` 核对了两种安装的组件、数据库版本和 Worker 程序。另用验收模拟器和合成录音复跑 Android Chrome、固定版 SenseVoice 两项，2/2 通过。仓库中此范围的三份签署提交通过 `pnpm check:quality --base 9fd83e0d`，53 行页面清单和 变更文档中的 416 个本地链接已核对。以上分别记录发行、语音与来源检查，整轮社区回归另见[候选验收](community-suite-release-candidates.md)。

同一归档另从解压目录执行 `tests/community/recovery/acceptance.mjs`。macOS Docker 的独立目标从冷备恢复 11 个卷及业务、Temporal 持久化、Temporal 可见性三个库，读回 70,016 字节已确认正文和第 1 版验收报告。原生会话、失败输入检查点和团队环境均已取回。结果曾不确定的外部操作共写入一次、查询一次。待批操作恢复后由本人拒绝，写入次数为零。部分还原失败时已回滚。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

### Ubuntu 独立安装与恢复

在独立 Ubuntu arm64 验收机解压同一份 `ae5df10b` 归档，四个镜像标识与 macOS 验收使用的镜像逐一相同。首次运行时，已有 SSH 会话未取得测试账号已登记的 Docker 组身份，两种安装都在访问 Docker 套接字时报权限不足。换用已登记组身份的会话后，`docker info` 读到服务端版本 29.1.3。从相同归档和镜像重新验收，本机 pnpm 和 Compose 两项均通过，用时 149 秒。两种安装的组件版本、数据库和 Worker 程序一致。[两种安装用例](../../../../../tests/community/run-suite.mjs)

断网开箱时，浏览器对外请求为零，示例有三条记录，卡片数值为 1、1、0。正式团队有零条记录、零个绑定。冷恢复取回 11 个卷、三套数据库、原生会话和失败输入检查点、团队环境、70,016 字节的确认正文及第 1 版验收报告。结果不确定的操作一次写入、一次查询，外部系统有一条记录；拒绝的操作零写入。部分还原失败后已回滚。[断网开箱](../../../../../tests/community/example/release.mjs) · [冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 从解压目录查阅恢复步骤

2026-11-28，解压应用提交 `9936b342` 的发行包后，发现恢复命令已包含在内，但备份与恢复手册缺失，根目录安装说明的反馈链接也指向归档之外。修正后，安装说明给出反馈入口及 Compose 恢复手册在包内的位置。归档用例从隔离检出两次打包，核对恢复手册与所选提交逐字节一致，并检查安装、恢复及执行器三份说明的本地链接均指向包内文件。两项打包测试通过。[恢复手册](../../../../../docs/deployment/backup-and-recovery.md) · [归档测试](../../../../../scripts/tests/community-source-package.test.mjs)

签署提交 `358d235b` 的归档 SHA-256 为 `274a1f193f13f79ff62590a1bff2760675ff2904fa6b9cfcb18233ffe43c6f7c`。与 `9936b342` 的归档逐文件核对，变化仅有 `INSTALL.md`、恢复手册和发行清单，其余 1,820 个文件的内容和权限一致。从签署提交再跑打包测试，2/2 通过。

## `3071bcd2` 的候选源码包

归档的 SHA-256 是 `28f2ab793d2a4503374db9a7956fb9acb1855b645d3532e70bc7bb285c97c4c7`。包内清单指向签署提交 `3071bcd20ce430d421279ab447aa976f9c214c4b`，列出九个组件。逐字节核对了资料阅读器的版次检查、员工改稿卡、平台改稿查询和身份服务四个源文件。解压后执行 `pnpm install --offline --frozen-lockfile` 成功。

从解压归档构建平台、Node 和 Worker 镜像，再运行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`。本机 pnpm 与 Compose 两项正式安装用例 2/2 通过，用时 2 分 27 秒。两种安装的组件、Worker 程序和数据库版本比较通过。PostgreSQL 为 16.15，业务库修订 134，Node 日志库修订 4，Temporal Server 为 1.32.2。[安装用例](../../../../../tests/community/run-suite.mjs)

同一归档在隔离网络、空目录缓存和零个团队的条件下，打开随发行附带的安全运营示例并添加正式团队。示例显示 3 条记录，看板三项分别为 1、1、0；正式团队有 0 条记录和 0 项绑定，浏览器外部请求计数为 0。[断网开箱用例](../../../../../tests/community/example/release.mjs) · [同一检出的常规回归](community-suite-and-workbench-receipts.md#2026-11-28-验收版本交接)

## `f6343ecd` 的离线构建

11 月 27 日，在独立检出中构建签署提交 `f6343ecd01bfecaf950fac083c28624c370faeff`。以 `0a13f393` 为基线运行 `pnpm check:quality`，选中的 3,132 个文件通过检查。由该提交生成的 0.1.0 归档 SHA-256 为 `12a9d08949bb63e774afdcf019e4ad1aba73628ac50ba957957e13670194d502`，清单中的提交号与检出一致。

归档包含九个新包。抽查工作台压缩配置、通用对象卡、回复草稿卡、平台草稿查询及消息资料抽屉，包内五个源文件均与检出逐字节一致。在检出和解压目录各自执行 `pnpm install --offline --frozen-lockfile` 及 `pnpm build:community-native`，两边都构建了九个包。安装方式及镜像的实测按下文所列提交分别登记。

## 工作台压缩插件随源码包和平台镜像交付

2026-11-27，提交 `4592a119` 的源码包可离线安装，执行包内的 `pnpm build:community-native` 时，Vite 找不到 `workbench-compression.mjs`。此前的归档测试通过了文件清单和锁文件核对，未加载包内的工作台构建配置。平台镜像的构建上下文和 `COPY` 清单也各漏了这个文件。

验收用例现在直接从解压目录加载发行配置。修复前该用例以 `ERR_MODULE_NOT_FOUND` 失败。补齐源码包和镜像的构建输入后，归档、发行组合比对和平台静态资源传输共 4 项通过，用时 20.6 秒。传输用例逐个解压工作台产物，与原始 JS、CSS 比对。[归档测试](../../../../../scripts/tests/community-source-package.test.mjs) · [平台镜像](../../../../../deploy/community/Platform.Dockerfile) · [传输测试](../../../../../tests/community/workbench-assets.test.mjs)

从签署提交 `5b259f0879b8ac72c8b5938b98c38b6a1081e4ce` 重新打包，0.1.0 归档的 SHA-256 为 `f9eb53ac1c7b5abb5864c318420a9d8d21abaf8068ca750075afa1077c3bbfb5`。在第一个解压目录执行 `pnpm install --offline --frozen-lockfile`，复用 1,152 个依赖，下载 0 个。包内 `pnpm build:community-native` 构建了全部九个组件。第二个解压目录用包内 Dockerfile 构建平台、Node 和 Worker 镜像，Compose 配置校验通过。

本机工作台与平台镜像各有 299 份 gzip 文件，合计各 7,183,245 字节。逐个解压均与对应 JS 或 CSS 原件相同。将文件名排序后依次计算文件名、空字节与压缩内容的 SHA-256，两份结果均为 `acba2d76921b09bc9ca9602ba9a837de3540fafb25a7f5e13461d6b89dca999a`。镜像内的读取在断网只读容器中完成。

将这三个镜像交给 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`。本机 `pnpm` 安装启动了宿主助手，重启后保留原数据库身份、Node 身份及团队配对。另一份空 Compose 安装从工作台完成宿主提示、配对、显式选择与解除配对。2/2 通过，用时 2 分 41 秒，零取消、零跳过。本次实测覆盖本机的两种正式入口。[本机启动](../../../../../tests/community/native-installation.test.mjs) · [Compose 配对](../../../../../tests/community/personal-node-compose.test.mjs)

用同一套镜像另起空 Compose 安装，将控制网和数据网设为内部网络。从 Firefox 完成首次登录后，打开随附的安全运营示例，再从同一版业务包另建正式团队。示例含 3 条虚构记录，三张看板卡显示 1、1、0。正式团队有 0 条业务记录、0 个资源绑定。两个实例都来自随包提供的 1.1.0 版，浏览器外部请求为 0。[断网首次使用验收](../../../../../tests/community/example/release.mjs)

## `e1d8f060` 的三种安装和 Ubuntu 重启

2026-11-27，从签署提交 `e1d8f060fd97c2c33ad82c7344358de53e9fa1bf` 构建 0.1.0 源码包，SHA-256 为 `32c209ca725385225bb6f029cc4e997a00d25d9883dbe8f3173722cd70091dc5`。解压后核对清单中的九个包，离线安装冻结依赖，构建本机程序和三个应用镜像。安装组合使用 DSH 0.2.1-rc.2、平台与 Node 协议 11、PostgreSQL 16.15、业务库修订 133 和 Temporal Server 1.32.2。

| 环境                                         | 本次实际操作和结果                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS 27.2.1 arm64，本机 pnpm 和本机 Compose | 正式安装用例 2/2 通过，用时 191 秒。前者核对宿主助手、团队容器和重启后的配对，后者在工作台选用和解除宿主配对。另从断网空安装打开随附示例，3 条记录的三张卡分别为 1、1、0。添加的正式团队有 0 条记录和 0 个绑定，浏览器外部请求为 0。[双启动用例](../../../../../tests/community/run-suite.mjs) · [离线开箱](../../../../../tests/community/example/release.mjs)                      |
| Ubuntu 26.04.1 LTS arm64，独立 Docker Engine | 使用同一发行镜像从空卷设密，窄屏另行登录，从随附包添加正式团队。本人编辑本地识别的合成录音后发送，私人助手和员工分别在各自容器回复。从原员工消息创建 1 项任务，Temporal 调度团队 Node，本人在工作台验收报告第 1 版。模型服务使用合成数据。[首次使用](../../../../../tests/community/server/first-use.mjs) · [语音、交办和验收](../../../../../tests/community/server/operations.mjs) |

Ubuntu 重启平台、Worker 和私人助手后，本人重新登录，原来的两个 Node 均恢复在线。数据库逐条核对同一工作空间、2 个绑定、3 次执行、5 条消息、1 项已办结任务、1 个已验收报告版本和 1 条验收决定，编号、关联及各自选取的状态字段全部一致。临时虚拟机和测试口令已清理。

本机两种安装通过发行版本比较。Ubuntu 与本机 Compose 另行逐项比较平台、Node、Worker 及数据库清单，结果一致。第一次离线开箱命令沿用了其他镜像标签，改为显式指定归档所建的三个镜像后取得上述回执。[版本比较](../../../../../tests/community/compare-release-modes.mjs)

## 构建输入核对

2026-11-25，在独立 Git 检出加入未提交的根配置和团队目录文件。用同一提交分别打包两次，SHA-256 相同。解压后只有九个新职责包，固定版 DSH 由 Node 适配器的清单给出。逐项比较归档的 pnpm 包、完整性摘要和传递依赖，均与源提交对应的记录相同。试图覆盖已有归档或从新包链接到旧工作区包时，命令报错。[归档和依赖测试](../../../../../scripts/tests/community-source-package.test.mjs)

在独立目录解压后，使用 pnpm 11.7.0 的现有本机缓存执行 `pnpm install --offline --frozen-lockfile`，取用 1152 个包，下载 0 个。接着执行 `pnpm build:community-native` 成功，Compose 配置通过 `docker compose -f deploy/community/compose.yaml config -q`。以上结果来自打包器的安装预演。已签署提交的三种空安装另有[首次使用记录](release-first-use.md)。

## 从签署提交生成并安装

2026-11-25，用 `pnpm community:pack` 打包提交 `507365233148f76eeaceb83119a56b87f19ba82c`。归档 SHA-256 为 `b23e7639b7eb4abed573ed87181e29feed60481d67a51573afa14e8dbfe65ec4`。在仓库外解压，离线冻结安装取用 1152 个包、下载 0 个。原生构建、Compose 配置校验和平台、Worker、Node 三个镜像的构建均成功。三个镜像均标记为 `source-50736523`。

从测试检出执行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`。首次运行，本机 pnpm 的助手和团队重启用例通过。Compose 配对了真实宿主机，打开文件目录后，Firefox 在 15 秒内未找到预期的终端输出行，结果为 1/2。对同一归档单独复验 Compose 并观察终端帧，两个键盘写入都有回执，PTY 和页面均出现预期文字。随后用原命令和原断言再次从空状态运行，两项全部通过，耗时 190.1 秒。首次超时的原因尚未确定。[原生安装](../../../../../tests/community/native-installation.test.mjs) · [Compose 配对与宿主终端](../../../../../tests/community/personal-node-compose.test.mjs)

## `50256ed0` 的本机安装与受管程序

从签署提交 `50256ed0` 运行 `pnpm community:pack`，归档 SHA-256 为 `eb4b4ff7198321ebc2185d8eb4c26aba751fb6dafe30fe86f6f8b58bbd0fdfc8`。解压后按清单核对源码提交，在仅含九个新包的目录执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native`。

首次执行安装验收时没有预供发行镜像。Compose 配对用例通过，`pnpm` 安装用例达到五分钟时限并取消。随后在解压目录为同一提交构建平台、Node 和 Worker 镜像，向两种安装显式提供该组合，再运行 `run-suite.mjs --installers --release-dir`。两项均通过，用时 2 分 51 秒。两个安装报告的 PostgreSQL 版本均为 16.15，业务库修订均为 129，Temporal Server 均为 1.32.2。`compare-release-modes.mjs` 核对了各组件、Worker 程序和工作台资产。断网空安装的示例含 3 条记录，三张卡依次显示 1、1、0。另建的正式团队有 0 条记录、0 个绑定，浏览器向外部发送了 0 个请求。[双启动验收](../../../../../tests/community/run-suite.mjs) · [组合比对](../../../../../tests/community/compare-release-modes.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs)

另外将两份执行器测试和合成库存样品放入独立的测试目录，包路径指向该归档的构建输出。实际 Docker 容器中的 CLI 调用、stdio MCP 会话、撤权与到期等 6 项通过，用时 80 秒。此次数据来自本机隔离安装，独立 CI 复验仍在 R09.4。[CLI 测试](../../../../../tests/community/executor/application-cli.test.mjs) · [MCP 测试](../../../../../tests/community/executor/application-mcp-session.test.mjs)

随后从新的 `pnpm` 安装复验未指定团队镜像的路径。验收原本将首次构建镜像和所有应用操作都计入五分钟；镜像构建命令自身允许二十分钟。现有预置镜像时仍按五分钟验收，需要构建时另外留出该命令的时间。本次保留 Docker 构建缓存，两个团队环境共准备了 11.4 秒，包含重启和身份核对的用例在 2 分 46 秒内通过。[本机首次准备用例](../../../../../tests/community/native-installation.test.mjs) · [构建与选定镜像](../../../../../deploy/community/native-team-image.mjs)

同一组发行镜像另做了一次冷备份和还原。11 个卷恢复后，原生会话、团队环境、第 1 版已验收报告和 70,016 字节的已确认正文均可查回。原待批操作被本人拒绝，外部写入为零。丢失回执的操作核对了一次，合成业务系统中仍只有一条记录。还原中途失败的用例已回滚新建卷。[备份和还原用例](../../../../../tests/community/recovery/acceptance.mjs)

## Ubuntu 从同一归档启动

在一台 3 核、4 GiB 的 Ubuntu 26.04.1 LTS arm64 测试虚拟机内解压上述归档，导入从归档构建的三个应用镜像。用包内 Compose 和独立数据卷启动，再用 Firefox 从首次设置开始操作。语音由本地 SenseVoice 识别，固定版 DSH 连接仅在验收容器网络开放的合成模型。[镜像摘要、组件版本及结果](../evidence/source-package-ubuntu.json)

首轮在等待指定员工回复所关联的任务时超时。数据库显示任务关联的是用户消息，员工报告在建单后 3.4 秒提交。脚本曾点击页面上最后一个“新建任务”。现按已确认回复的编号定位按钮，同时用任务详情核对来源消息、经办员工和报告版本。针对私人和员工对话的两个测试文件共 5 项通过。[服务器浏览器验收](../../../../../tests/community/server/operations.mjs) · [私人助手交付](../../../../../tests/community/assistant-report.test.mjs) · [从员工对话派活](../../../../../tests/community/dialogue-assignments.test.mjs)

在同一虚拟机上换用新的 Compose 项目和空卷，从首次设置完整重跑。随附示例看板显示 1、1、0，正式团队的业务记录、来源、账号均为零。助手和员工各在独立容器回复，用户在原员工消息上交办一项任务并验收第 1 版报告。重启平台、工作进程和助手后重新登录，两个 Node 均上线，任务编号和状态、报告及验收记录、Node 绑定和组件版本逐项一致。验收后已清理虚拟机及临时口令。这次安装验证对应提交 `50736523` 和业务库版本 108。

## `d808c98c` 的本机 pnpm 和 Compose 安装

2026-11-27，从签署提交 `d808c98cc378609163ed6e647b58d15c467dacc9` 打出的 0.1.0 源码包，SHA-256 为 `60cbad6d4cbc7752bdbe6461036f3ee89d3a3feaf9e90501a253abf19e95fc4a`。解压后核对发行清单中的提交，执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build:community-native`，再用包内 Compose 构建平台、Node 和 Worker 三个镜像。

从测试检出执行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`。全新的本机 pnpm 安装启动了宿主助手，重启后仍可找回原数据库身份和已配对的团队。另一个全新的本机 Compose 安装在工作台上完成了宿主提示、配对、显式选用和解除配对。两项均通过，用时 115 秒，零跳过、零取消。服务器安装的现有记录对应上节所列版本。[本机 pnpm](../../../../../tests/community/native-installation.test.mjs) · [本机 Compose](../../../../../tests/community/personal-node-compose.test.mjs)

## 服务器从 `358d235b` 发行包首次办理工作

2026-11-28，在 4 GiB 的 Ubuntu 26.04.1 LTS arm64 独立虚拟机中解压本页记录的发行包，载入 `9936b342` 归档构建的平台、Node 和 Worker 镜像，从空卷启动 Compose。浏览器完成首次设密和第二次登录。示例看板三项为 1、1、0；从随附的安全运营团队包 1.1.0 另建团队，业务记录、来源、账号各为零。[首次使用用例](../../../../../tests/community/server/first-use.mjs)

使用本地语音识别和合成模型端点，本人编辑转写后发给私人助手，再与员工对话。助手、员工各有自己的容器环境。从原员工消息交办一项任务，本人验收第 1 版报告。重启平台、Worker 和私人助手后，再次登录并读回两个在线 Node，任务、报告、验收和配对的编号及状态逐行一致。[服务器办理用例](../../../../../tests/community/server/operations.mjs)

对照本机 Compose 的同一组镜像，组件、镜像标识、Temporal、数据库清单在服务器启动和重启后均一致，业务库修订为 135。首次比对命令误读了记录目录路径的文本文件；改用实际版本清单后逐项比对通过。验收后已清理临时虚拟机和测试口令。

## 从 `8fc48512` 解压目录完成断网开箱和冷恢复

2026-11-28，签署提交 `8fc48512` 的发行包 SHA-256 为 `9080fd981cf4b264a2ac8e4b4876188db4af7b01d126e84c88e8a8392f4c0371`。从包内离线冻结安装、构建并制作四个镜像。随后四步验收都以解压目录为工作目录。测试驱动和模拟浏览器入口由测试检出提供，安装命令、应用和部署配置全部取自归档。[CI 入口](../../../../../.github/workflows/ci.yml)

1. 在隔离网络中从空目录打开随附示例。三张卡为 1、1、0，另建的正式团队有零条业务记录和零个连接绑定。浏览器未发起外部请求。[断网用例](../../../../../tests/community/example/release.mjs)
2. 分别从空状态运行本机 pnpm 和 Compose 安装。原生助手与团队重启后保留原身份，Compose 安装完成宿主配对与解除。两项通过，用时 211.1 秒。[安装用例](../../../../../tests/community/run-suite.mjs)
3. 核对两套运行中安装的组件、数据库版本及 Worker 程序，逐项一致。[版本比对](../../../../../tests/community/compare-release-modes.mjs)
4. 从同一恢复点还原 11 个卷，读回三套数据库、原生会话、70,016 字节的已确认正文、第 1 版已验收报告和团队环境。拒绝待批操作后的写入数为零。对丢失回执的操作核对一次，业务系统仍仅有一条记录。还原中途失败的用例回滚了新增卷。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

补充 Buildx 安装条件后，从签署提交 `873e24b8` 再次打包，SHA-256 为 `643f6e76ee3457107f5c111b0104e6b7f418b71ee1c4a944cfbe192f1b4a4d5e`。对照上述归档，两包文件清单一致，只有 `INSTALL.md` 和发行清单发生变化。其余 1,821 个文件的内容摘要和模式逐项相同，包内安装说明可查到 `docker buildx version`。

## 在 Ubuntu 从 `b689cb95` 的发行包安装和恢复

2026-11-28，在独立 Ubuntu 26.04.1 arm64 主机上，从解压目录及该机重建的四个镜像验收。初次离线开箱缺少清单指定摘要的 Temporal Server 镜像，Compose 在创建容器时中止。预先拉取清单固定的 Temporal 镜像后重跑，安装的数据网和控制网均为内网。空库里的示例看板显示 1、1、0，从同一份团队包另建的正式团队有零条业务记录和零个连接绑定，浏览器外部请求为零。[镜像及源码身份](release-browser-regression.md#从发行包重建候选-b689cb95) · [断网开箱](../../../../../tests/community/example/release.mjs)

原生 pnpm 安装中的私人助手及团队重启后保留身份，Compose 安装从工作台完成配对宿主机、选用和解除。两项正式安装用例 2/2 通过，用时 271.6 秒。两个运行组合的组件、数据库版本和 Worker 程序逐项相同。[安装入口](../../../../../tests/community/run-suite.mjs) · [组合比对](../../../../../tests/community/compare-release-modes.mjs)

冷恢复第一次在还原后向已上线的私人 Node 读取失败执行的检查点时收到 504。保持相同源码、配置和镜像，从空部署完整重跑，恢复了 11 个卷、三套数据库、原生会话和失败输入检查点、70,016 字节的已确认正文、第 1 版验收报告及团队环境。两次合成模型请求的计数在恢复后保持一致。本人拒绝的操作零写入，结果不确定的操作一次写入、一次核对，业务系统只有一条记录。恢复中途注入失败后临时卷已回滚。首次检查点读取超时的原因尚未确定。[冷恢复及原请求核对](../../../../../tests/community/recovery/acceptance.mjs)

## 三处工作台修复后的发行复验

同日在 Ubuntu 使用[候选 `2dd82e75`](release-browser-regression.md#在候选-2dd82e75-复验三处工作台修复)重做以上四步。从空库断网打开示例并另建团队，通过。原生 pnpm 和 Compose 两项安装 2/2 通过，用时 281.5 秒，两套版本和 Worker 程序匹配。冷恢复首次运行通过，上个候选曾超时的原生输入检查点也在此轮读回。结果不确定的业务操作实际写入一次、核对一次，已拒绝的操作零写入。[断网用例](../../../../../tests/community/example/release.mjs) · [冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## 从 `f3f4b1ab` 的发行包验收

2026-11-28，源码包 SHA-256 为 `b55421265028a94284442db2219567269ce97cd79f9579d0fb396b3ab5edd948`。解压后按冻结锁文件离线安装，九个新职责包构建成功。包内容和分发依赖两项检查通过。用包内文件构建平台、Node、Worker 和执行器镜像，本机 pnpm、Compose 两种安装 2/2 通过，用时 234 秒。两套安装的组件、数据库版本和 Worker 程序逐项相同。[两种安装](../../../../../tests/community/run-suite.mjs) · [版本比对](../../../../../tests/community/compare-release-modes.mjs)

断网开箱首次在点「看看示例」后等候创建回执时超时。保留相同源码包和镜像，从空卷重跑，仅在测试浏览器记录示例请求的方法及状态。实际目录查询和创建各返回 200，示例看板三项为 1、1、0，另建的正式团队有零条记录、零个绑定，浏览器对外请求为零。首轮超时原因尚未确定。[断网开箱](../../../../../tests/community/example/release.mjs)

冷恢复从同一恢复点还原了 11 个卷、三套数据库、原生会话、未完成输入的检查点、70,016 字节的确认正文及第 1 版验收报告；团队环境可继续使用，部分恢复失败时已回滚。独立 Ubuntu 另从仅含九个新包的检出完成离线构建，并逐一比对上述四个镜像的标识。[冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 解压后使用默认构建命令

2026-11-29，使用提交 `7f4256c9` 的原打包器制作源码包。在新的解压目录离线安装冻结依赖后，`pnpm build` 报告找不到 `build`。仓库中已有的同名入口在生成发行版根清单时被遗漏。

打包器现在将仓库的默认构建脚本及它调用的社区编译脚本一并交付。候选打包器读取同一提交，在另一空目录解压并离线安装后，`pnpm build` 完成，工作台首页、平台和 Node 的启动文件均可读。归档及根命令用例共 7/7 通过。CI 的发行作业也改为在解压目录执行该命令。[打包器](../../../../../scripts/release/community-package.mjs) · [归档用例](../../../../../scripts/tests/community-source-package.test.mjs) · [发行作业](../../../../../.github/workflows/ci.yml)

独立 Ubuntu arm64 验收机随后解压签署提交 `4e430ae9` 的正式归档（SHA-256 为 `35b257ec943f64d7ed37b5086bbdbfa90de61000714f1b6ff3c5fc2da66f112d`）。从空目录离线安装冻结依赖并运行 `pnpm build`，检查了平台入口、Node CLI、工作台首页和 Worker 的 `workflow-bundle.cjs`。

## 从配对页连接本人确认的目录

2026-11-29，用旧工作台执行配对验收时，页面生成的连接命令遗漏了已核对的电脑名称、类型和项目目录。原用例另行组装命令，掩盖了这个问题。修正后，Firefox 下载配对文件并直接执行页面给出的连接命令，测试电脑名称含单引号和美元符，目录名含单引号。平台收到原样的名称和路径，文件浏览读到目标目录的标记，手动终端核对当前账号及项目位置，解除配对后原连接失效。

本机从空 Compose 卷启动，用本次工作台构建替换基线平台镜像中的静态文件，其余组件沿用 `ae5df10b` 测试镜像。实际配对用例 1/1 通过，耗时 56 秒；配对身份、宿主确认及撤销的两项用例也通过。本轮连接经本机回环地址。[Compose 配对用例](../../../../../tests/community/personal-node-compose.test.mjs) · [配对身份用例](../../../../../tests/community/personal-node-enrollment.test.mjs) · [随包配对指南](../../../../../docs/deployment/pair-a-computer.md)

随后从签署提交 `1fc77116` 生成正式源码包，SHA-256 为 `8a0c004aa8e805287402442fef2635b8362cfac2f7b33416982a55259ee76135`。归档、文档路径和版本比对的六个用例全部通过。macOS 与独立 Ubuntu arm64 各自从空目录解压同一份包，离线安装冻结依赖，按随包指南编译 Node 并生成带名称和项目路径的配对身份。

从该包构建平台镜像，在两台验收机分别使用这份镜像、新的 Compose 卷和各自从发行包编译的宿主 Node。Firefox 显示的命令均能把本人带到确认的项目目录，读文件、在手动终端核对身份与路径、解除配对均通过。macOS 耗时 187 秒，Ubuntu 耗时 76 秒。Compose 内置助手和 Worker 沿用已验收的 `ae5df10b` 镜像；本项验证的是发行包内平台与宿主 Node 的配对。

## 从发行包核对团队技能、任务交接及暂缓的插件入口

2026-11-29，从签署提交 `251027b54edb865f262c31e954ac12faf90650a3` 打出源码包，SHA-256 为 `fb8d82c82167a49f9c855a22e6b3f60ed109fd296f44990aa1987010faecdff7`。发行包、测试发现、构建清理、随包文档和组件版本检查共 9/9 通过。独立 Ubuntu arm64 验收机核对摘要，在空目录解压，使用已有的离线依赖缓存执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，九个职责包均构建成功。

测试驱动从同一提交单独提取，运行时引用解压目录中的产品包。三项用例全部通过，耗时 41 秒。

- 平台主动连接团队 Node 时，员工可请求补充证据，原任务的三次执行只读到各次获准使用的版本。[交接材料用例](../../../../../tests/community/handoff-material.test.mjs)
- 技能详情可按固定版本分页查看实际采用它的团队，拒绝错版响应。[技能使用位置用例](../../../../../tests/community/skill-edition-usage.test.mjs)
- 即使以本人身份调用，默认平台也未开放团队采用 DSH 插件的操作。[团队扩展用例](../../../../../tests/community/team-extensions.test.mjs)

## 从发行包核对项目资料与安全运营闭环

2026-11-29，独立 Ubuntu arm64 验收机核对提交 `19bd9a3a` 的源码包摘要 `8d55d8e78816e36a30d310df06d09b837ffb84eee2e5ffb432385d37f8c7769d`，在含发行清单的解压目录执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，九个职责包均构建成功。单独从同一提交提取验收用例，引用发行包的实际产物。项目资料与项目检索 2/2 通过，用时 110.4 秒。Firefox 中选定的资料版本在无关刷新后仍可分享，丢失回执可找回。移除成员后旧链接被拒，只将明确选入索引的版本返回给有权限的查询者。[项目资料](../../../../../tests/community/project-materials.test.mjs) · [项目检索](../../../../../tests/community/project-material-search.test.mjs)

同一发行包首轮运行 R05 的七个文件，通过 9 项、失败 1 项。预期自动派活的一条合成告警实际返回 `before_source_activation`。原用例用测试进程的时钟生成告警，平台用业务数据库记录来源生效时间。单跑原用例通过，另将这一条合成告警的时间提前一分钟，平台即把它列为可选补办。首轮没有记录两个实际时间值。

修订后的用例从业务库读取合成来源的时钟，还在计划生效后、第二来源接入前记录一个时间点。它分别核对了这个时间点的告警可选补办、缺少时间的告警可选补办、接入后满足条件的告警自动派活。macOS 串行联跑分诊与归档的两个文件，4/4 通过，用时 212.3 秒。[来源生效与派活](../../../../../tests/community/record-assignments.test.mjs) · [归档与恢复](../../../../../tests/community/team-archive.test.mjs)

在原 Ubuntu 解压目录保留相同产品构建，只替换上述一份测试文件，串行重跑 R05 全部七个文件，10/10 通过，零跳过、零取消，用时 489.4 秒。断网示例与同包另建、看板钻取、按来源生效时间分诊、报告补证、审批后的写入和断线后回查原工单均已跑通。此次使用合成来源与工单目标。[七个文件和场景清单](../verification.md#r05-首个可用里程碑复核--2026-11-22)

## 从正式源码包核对模型调用记录

2026-11-29，签署提交 `20c0b63d` 的源码包 SHA-256 为 `c741284b179899eadae40cfa66ea4f5f5cbfb41dfa785a3786b91adba616ee35`。与上节 `19bd9a3a` 的归档逐文件比较，两包均含 1,822 个普通文件，只有模型调用记录组件和发行清单有变化。独立 Ubuntu arm64 验收机从空目录解压，按锁文件离线安装并运行 `pnpm build`。编译出的工作台与 macOS 本次构建均有 693 个文件，文件名和 SHA-256 逐项相同。源码包和现行文档路径的四项测试通过。[打包入口与内容检查](../../../../../scripts/tests/community-source-package.test.mjs)

从同一签署提交单独提取测试文件，对解压后编译的产品串行运行 `model-receipts` 和 `team-extensions`，3/3 通过，用时 61.1 秒。Firefox 在第二页发生读取错误时能返回或重试原游标，两笔模型回执保持原样。另核对了 Node 时钟回拨时的执行内排序，以及本人调用暂缓的团队 DSH 插件接口会收到 404。[模型回执](../../../../../tests/community/model-receipts.test.mjs) · [团队插件边界](../../../../../tests/community/team-extensions.test.mjs)

## 从发行包打开员工名册的第二页

2026-11-29，从签署提交 `ef4b58ea` 打出的源码包 SHA-256 为 `181df7c55553ca192d416e1af82173e794ab4cd0b785dd568a6820dc3da84b1d`。打包内容和依赖边界两项检查通过。独立 Ubuntu arm64 验收机校验了源码包与同提交的用例归档，在空目录解压源码，按锁文件离线安装并完成九个职责包的构建。验收目录使用发行包中的工作台和平台。

首次启动测试时，验收账号的进程没有 Docker socket 所属组权限，七项都停在创建测试数据库。将同一账号的测试进程置于 Docker 组后，按原时限重跑，团队目录和名册 7/7 通过，耗时 219.4 秒。真实浏览器从两个入口展开第二页，后台刷新后都能找回原员工；还核对了团队归档、同名员工与两标签页的固定项。[两种名册入口](../../2026-12-02-migrate-workbench-interface/evidence/team-directory.md#展开第二页后返回工作台)

## 从发行包核对名册搜索与审批顺序

2026-11-29，Ubuntu arm64 核验签署提交 `6b4abdce` 的源码包，SHA-256 为 `8789f0cbe4c9d5714656ab81c1014c7d97d55730e7a6b6a74177d3f9fad14283`。在空目录解压后执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，九个职责包构建成功。从同一提交独立提取用例，用发行包的实际产物串行执行 `delegated-approvals.test.mjs`、`scripted-background.test.mjs`、`team-roster.test.mjs`。5/5 通过，无跳过或取消，耗时 98.0 秒。

Firefox 按模板推荐的技能找到一名员工，按负责范围找到第二页的另一名员工，刷新后搜索词仍在。真实平台和测试业务服务还核对了三种操作：助手代批后撤回委托、本人亲批未发送的操作、本人批准后撤回。将后一次决定的数据库时间设为较早时刻，详情仍展示实际决定的先后关系，并保留原有时间值。[名册搜索](../../2026-12-02-migrate-workbench-interface/evidence/team-directory.md#在选定团队的名册搜索) · [审批记录](delegated-tool-approvals.md#代批亲批和撤回的显示顺序)

## 员工名册排序与业务库 136

2026-11-29，从签署提交 `acc33be0330b2d1f7070b5ad5f8425f3c72f6e8d` 打出的源码包 SHA-256 为 `a6da62df9fca1322f4a15da2c9da20e97e77b4f0ad22cc7e5da5fbaa7cf21e11`。独立 Ubuntu arm64 核对摘要，在空目录执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build`，九个包均构建成功。从发行包启动平台，用 Firefox 和 PostgreSQL 串行复验团队目录与名册，9/9 通过（140.8 秒）。[排序、语言和分页验收](../../2026-12-02-migrate-workbench-interface/evidence/team-directory.md#按姓名或岗位翻页)

另从上个源码包 `047e2fa8` 启动旧版平台并创建一支合成团队，使用本包的平台迁移入口将同一业务库从 135 升到 136，再运行一次迁移。两次检查中，团队、员工编号和姓名均与升级前一致，12 个 ICU 排序规则各登记一次。macOS 的发行包、构建输出、文档引用、组件比对和测试发现共 9/9 通过。以 `0a13f393` 为基线运行分支质量检查，覆盖 3,172 个变更文件并通过。

### 打包机的 Git 权限设置

2026-11-29，在 macOS 对提交 `39073eca` 分别用 Git 默认配置和 `tar.umask=0077` 打包。修复前两份归档的 SHA-256 不同，后者把 Compose 挂载的 PostgreSQL 初始化脚本从 `0775` 改成了 `0700`。现在从源码提交取文件和生成最终归档时都显式使用 Git 默认的归档权限掩码 `0002`。

在系统 `umask 077` 下运行 `node --test scripts/tests/community-source-package.test.mjs`，2/2 通过。测试用默认设置与单独进程中的私有 Git 设置打包，逐项核对来源提交、整包 SHA-256 和归档中初始化脚本的权限。此次验证覆盖源码包，镜像构建和安装使用各自的验收记录。

在 Ubuntu 的独立浅克隆上复验提交 `62f73dc1`。`git fsck --no-progress --no-dangling` 通过，同一发行包测试在系统 `umask 077` 下 2/2 通过。

## 从当前发行包核对九个组件和安全运营闭环

2026-11-29，从签署提交 `48a74138` 运行 `node scripts/release/community-package.mjs --output <文件>`，生成的源码包 SHA-256 为 `d123ede8d5f547071d77c13edff4b68f50ae124c3232c54ed64991a2359f0496`。在 Mac 的仓库外空目录解包，`pnpm install --offline --frozen-lockfile` 复用 1,152 个包，下载 0 个，`pnpm build` 成功。

和 Ubuntu 干净检出 `2a3a0aa1` 的构建结果按相对路径和 SHA-256 逐文件核对。两个提交之间只改了工程检查及其用例和验收记录。工作台 695 个文件、平台 688 个、Node 78 个、DSH 适配器 50 个、协议 298 个、HTTP 数据源 2 个、工具执行器 62 个，合计 1,873 个文件全部相同。SDK 清单中的 7 个发行文件也完全相同。Worker 整体摘要因内联源码映射不同，按现有发行比对规则移除该映射，9 个 Worker 程序逐项相同。[Worker 比对规则](../../../../../tests/community/compare-release-modes.mjs)

从 Mac 解包目录启动编译所得程序，测试脚手架单独放置。安全运营的七个场景文件与应用依赖锁、对话分组、员工名册三个工作台文件一起串行运行。首次 20 项通过，工单用例等待报告超时。单跑时 Worker 报告连接 Temporal 端口被拒绝。验收机上的容器可达，Mac 到其回环发布端口缺少转发。给本轮临时 Temporal 服务单独转发该端口后，恢复原验收脚本，10 个文件共 21 项通过、无跳过，用时 169 秒。核对范围包括断网示例、按来源派活、报告退回和补证、本人审批以及断线后向原工单目标回查。[安全运营场景](../verification.md#r05-首个可用里程碑复核--2026-11-22) · [工单回查](../../../../../tests/community/work-actions.test.mjs)

## 8cb6055f 的源码包、断网开箱和两种安装

2026-11-30，从签署提交 `8cb6055f893f84e343045aad22576b3dbf4c5207` 重复运行 `pnpm release:pack --output <文件>`。两份归档逐字节相同，SHA-256 为 `dca73e8bbaf94e489604b767683ee45c3fc27011504ccd8926ea56502388f0aa`。`packages/` 内只有九个新职责包。从仓库外的空目录解压后，`pnpm install --offline --frozen-lockfile` 和 `pnpm build` 成功。仓库检查 `pnpm test:repo` 通过 25/25。[打包器](../../../../../scripts/release/community-package.mjs)

从同一解包目录用社区版 Compose 构建平台、Node 和 Worker 镜像，并用发行 Dockerfile 构建执行器镜像。四个镜像各在断网、只读条件下核对 28 份许可和声明文件，全部与源码包一致。用新 Worker 镜像断网重放 Temporal 历史，5/5 通过，零跳过。[构建和许可检查](../../../../../.github/workflows/ci.yml) · [历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

本机 Docker Desktop 的独立测试项目用正式 Compose 入口断网首启。浏览器读到 3 条虚构示例记录，从同一份安全运营包另建正式团队后，记录数和来源绑定数均为零，浏览器外部请求数为零。随后从同一解包目录运行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`，本机 pnpm 和本机 Compose 两项通过 2/2，零跳过，用时约 149 秒。运行 `compare-release-modes.mjs` 核对两次安装的实际回执，平台、工作台、Node 与 Worker 组件、Worker 程序及数据库版本一致。PostgreSQL 为 `16.15`，业务库结构为 `136`，Temporal 为 `1.32.2`，Node 日志库结构为 `5`。这些结果来自本机临时安装。[断网用例](../../../../../tests/community/example/release.mjs) · [安装入口](../../../../../tests/community/run-suite.mjs) · [实际组合比较](../../../../../tests/community/compare-release-modes.mjs)

用同一批镜像执行 Compose 冷恢复，恢复了 11 个卷、三套 PostgreSQL 数据库、70,016 字节的确认正文、私人助手的原生会话与失败输入检查点，以及已配对团队环境。未交付单独保存的密钥时，受保护入口返回 503。模拟某个卷只恢复了一部分时，恢复过程成功回滚。完整恢复后，待批准请求可由本人拒绝，合成目标收到零次写入和查询。结果不确定的请求只写入一次，经一次只读核对取回原结果。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## 83913bc2 的候选源码包

2026-11-30，从签署提交 `83913bc2bd4e03d32b82a392256f612987dccb4c` 两次运行 `pnpm release:pack --output <文件>`，归档逐字节相同，SHA-256 为 `8391bc1b4abd140c794a4ce9cc1ea1af21f2e65efec3bfb0b7883bcae7f39527`。从新的空目录解压，核对包中只有九个社区版组件，声明的锁文件摘要与实际文件一致。执行 `pnpm install --offline --frozen-lockfile` 和 `pnpm build` 均成功。从编译出的平台迁移模块读到业务库目标结构为 `145`，包内固定 DSH 为 `0.2.1-rc.2`。实际启动、版本核对和冷恢复由同一归档的安装用例继续验证。[打包器](../../../../../scripts/release/community-package.mjs) · [安装版本核对](../../../../../tests/community/compare-release-modes.mjs)

从同一归档构建平台、Node、Worker 和执行器四个镜像。平台镜像通过 DSH 与 `dsh-context` 的依赖边界检查。四个镜像均断网、只读核对 28 份许可证及声明文件，摘要全部一致。Worker 镜像断网重放五份 Temporal 流程历史，5/5 通过。[镜像检查步骤](../../../../../.github/workflows/ci.yml) · [流程历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

在两个 Docker 内部网络、空数据卷和空目录缓存上完成断网开箱。浏览器显示 3 条虚构记录，从同一包另建的正式团队有 0 条记录、0 个来源绑定，浏览器外部请求数为 0。Compose 实际报告 PostgreSQL `16.15`、业务库 `145`、Temporal Server `1.32.2` 与 Node 日志库 `5`。[断网开箱用例](../../../../../tests/community/example/release.mjs)

本机 pnpm 和本机 Compose 两个空安装用例 2/2 通过，耗时 186 秒。pnpm 重启后保留原数据库、Node 身份和两个团队环境。Compose 从工作台配对宿主并核对文件与终端。从运行部署取得的两份清单通过 `compare-release-modes.mjs`，实际组件、数据库版本和 Worker 程序一致，业务库均为 `145`。[正式安装入口](../../../../../tests/community/run-suite.mjs) · [实际组合比对](../../../../../tests/community/compare-release-modes.mjs)

用同一批镜像冷备并还原到独立 Compose 部署。恢复 11 个卷、三套 PostgreSQL 数据库、70,016 字节的确认正文、原生会话、输入检查点、原团队环境和第 1 版已验收报告。未交付单独保存的密钥时，受保护入口返回 503。由本人拒绝的待批操作产生零次写入、零次查询。已完成及结果不确定的两笔操作分别保持一次写入、一条目标记录，各经一次只读查询核对。模拟部分恢复失败后成功回滚。[冷恢复实测](../../../../../tests/community/recovery/acceptance.mjs)

## 1f13adbb 的正式安装和冷恢复

2026-11-30，从签署提交 `1f13adbb67779cccb5ab8b4614eb329ce57d398f` 生成源码包，SHA-256 为 `7769b1b73b9ed9c31b85bc7a42457ba99799bb46613558bf46c63950342fd314`。包内有九个社区版组件，锁文件摘要与清单一致。从空目录解压后，`pnpm install --offline --frozen-lockfile` 和 `pnpm build` 均通过。与同一提交完整源码检出相比，工作台的 699 个产物逐文件摘要一致。[打包器](../../../../../scripts/release/community-package.mjs)

从同一归档构建平台、Node、Worker 和执行器四个 arm64 镜像。平台镜像构建通过 DSH 依赖边界检查。四个镜像分别在只读及断网条件下核对 28 份许可证和声明，全部一致。Worker 镜像断网重放五份 Temporal 历史，5/5 通过。[发行检查步骤](../../../../../.github/workflows/ci.yml) · [流程历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

在 macOS 的独立测试安装中，断网开箱显示三条示例记录，看板计数为 1、1、0。用同一份包另建的正式团队有零条记录、零个来源绑定，浏览器外部请求数为零。本机 pnpm 和 Compose 空安装共 2/2 通过，零跳过，用时 146.3 秒。运行回执里的组件、数据库结构和 Worker 程序通过对照检查。PostgreSQL 为 16.15，业务库为 145，Temporal Server 为 1.32.2，Node 日志库为 5。[断网开箱](../../../../../tests/community/example/release.mjs) · [正式安装](../../../../../tests/community/run-suite.mjs) · [两种安装的版本核对](../../../../../tests/community/compare-release-modes.mjs)

同一镜像组合在独立 Compose 部署完成冷恢复，找回 11 个卷、三套 PostgreSQL 数据库、70,016 字节的确认正文、原生会话、失败输入检查点、原团队环境和验收报告第 1 版。未交付单独保管的密钥时，受保护入口返回 503。拒绝的待批操作零写入、零查询。原先已完成和结果不确定的两笔操作，各保持一条实际目标记录，只写入一次并经一次查询核对。模拟部分恢复失败后成功回滚。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

将同一归档传到独立 Ubuntu arm64，确认 SHA-256 相同。在空目录解压，冻结锁离线安装并构建成功。Ubuntu 和 macOS 的 699 个工作台文件逐项核对相对路径与 SHA-256，全部一致。该次 Ubuntu 复验覆盖源码包及构建产物，正式启动由独立安装用例继续验证。

同日以分支起点 `0a13f393` 运行 `pnpm check:quality --base 0a13f393`，所选 3,243 个改动文件通过检查。九个新版包的 TypeScript 检查通过。

## 3d2a50ea 的三种安装与冷恢复

2026-11-30，从签署提交 `3d2a50ea28e7c4c0f0ae0e66fe5ccf991b19a835` 两次制作源码包，归档逐字节相同，SHA-256 为 `ec2da974e877016128fe5d5ba0747c57c9877da47540965c3d428ffc43225a26`。确认九个新版组件、清单及锁文件，解压后离线冻结安装并构建。源码包、macOS 完整检出与独立 Ubuntu 的 699 个工作台文件逐一对照，相对路径和摘要全部相同。[源码打包](../../../../../scripts/release/community-package.mjs)

从同一归档构建平台、Node、Worker 和执行器镜像，分别在只读和断网条件下核对 28 份许可及声明。Worker 镜像断网重放 Temporal 历史 5/5 通过。将同一源码包和 arm64 镜像归档传到独立 Ubuntu，传输前后两份 SHA-256 相同，导入后四个镜像的 ID 均匹配。[发行检查步骤](../../../../../.github/workflows/ci.yml) · [历史重放](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

macOS 的 pnpm 与 Compose 正式空安装共 2/2 通过，用时 211.2 秒、零跳过。独立 Ubuntu Compose 从空状态启动，运行报告与本机 Compose 的实际组件、数据库版本和 Worker 程序一致。PostgreSQL 为 16.15，业务库为 145，Temporal Server 为 1.32.2，Node 日志库为 5。两端断网开箱均出现三条示例记录和 1、1、0 三项看板计数，从同一份包新建的正式团队没有业务记录或来源绑定，浏览器外部请求为零。[正式安装入口](../../../../../tests/community/run-suite.mjs) · [三种安装的对照](../../../../../tests/community/compare-release-modes.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs)

同一批镜像在 macOS 的独立 Compose 环境恢复 11 个卷、三套 PostgreSQL 数据库、70,016 字节确认正文、原生会话、失败输入检查点、配对的团队环境和验收报告第 1 版。未交付单独保存的密钥时受保护入口返回 503。被拒绝的待批操作零写入、零查询，已完成与曾结果不明的两条操作各有一次写入、一条目标记录和一次核对。模拟部分恢复失败后成功回滚。[冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 2bb63756 的源码包复验

2026-11-30，从签署提交 `2bb63756` 两次生成源码包。归档逐字节相同，SHA-256 为 `6c878eafca4324ff63d5ab81a1a4b2229d7a1fce865e06caa99b233ac6257de5`。在 macOS 空目录解包，清单指向该提交，`packages/` 只含九个社区版组件。`pnpm install --offline --frozen-lockfile` 和 `pnpm build` 均成功。包内工作台和同提交开发检出的 699 个输出文件逐一核对，路径和 SHA-256 一致。正式安装及恢复另行核对。[源码包测试](../../../../../scripts/tests/community-source-package.test.mjs)

独立 Ubuntu arm64 核对源码包摘要后，从空目录离线安装并构建。与 macOS 打包构建逐一比较，699 个工作台产物的路径和摘要完全一致。四个发行镜像在只读、断网模式下逐镜像核对了 28 份许可与声明，Worker 镜像的 Temporal 历史重放 5/5 通过。镜像归档转交独立 Ubuntu 时核对了 SHA-256，导入后的四个镜像 ID 均与本机相同。[发行检查步骤](../../../../../.github/workflows/ci.yml)

两端从空 Compose 卷实跑断网开箱，均通过。示例三条记录，看板为 1、1、0，从同一包新建的正式团队为零记录、零来源绑定。浏览器均无外部请求。用 macOS pnpm、本机 Compose 和独立 Ubuntu Compose 的安装回执运行 `compare-release-modes.mjs`，三套实际组件、数据库结构与 Worker 程序均匹配。[断网开箱用例](../../../../../tests/community/example/release.mjs) · [安装回执对照](../../../../../tests/community/compare-release-modes.mjs)

macOS 运行该源码包的正式安装用例，pnpm 首装和 Compose 宿主配对 2/2 通过，用时 238.7 秒，零跳过。配对测试核对宿主身份、明确选用本机及撤销后的入口。随后使用同一批镜像冷恢复，恢复 11 个卷、三套数据库和 70,016 字节已确认正文，保留原生会话、失败输入检查点和验收报告版本。未提供单独保管的密钥时返回 503。拒绝待办产生零次目标写入和查询，两条已执行事项各保留唯一目标记录；模拟部分恢复失败后成功回滚。[安装用例](../../../../../tests/community/run-suite.mjs) · [冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 41740bdb 的三种正式安装

2026-11-30，从签署提交 `41740bdb` 两次生成源码包。归档逐字节相同，SHA-256 为 `ea8a5e2b30b3347904e069905de62d5c0f5b6a312fca54007b186cdfaa878009`。macOS 与独立 Ubuntu arm64 解出同一归档，冻结依赖后离线构建。两端的 699 个工作台产物逐一核对路径和摘要，均相同。[打包和安装入口](../../../../../scripts/release/community-package.mjs)

本机 pnpm 首装及本机 Compose 宿主配对 2/2 通过，用时 285.3 秒，零跳过。独立 Ubuntu 验证镜像归档摘要并导入同一批镜像，从空卷运行 Compose。两个系统均通过网页断网首用。示例含 3 条记录，看板显示 1、1、0，以同一包新建的正式团队有 0 条记录、0 个来源绑定，浏览器对外请求数为 0。

三种安装的实际组件、数据库和 Worker 程序相同。版本报告记录 PostgreSQL 16.15、业务库结构 145、Temporal Server 1.32.2、Node 日志库结构 5。[正式安装](../../../../../tests/community/run-suite.mjs) · [安装回执对照](../../../../../tests/community/compare-release-modes.mjs) · [断网首用](../../../../../tests/community/example/release.mjs)

同一批镜像在独立 Compose 部署完成冷恢复，找回 11 个卷、三套数据库、70,016 字节的已确认正文、原生会话、输入检查点、团队环境及验收报告第 1 版。未提供单独保管的密钥时，受保护入口返回 503。本人拒绝待批操作后目标无查询和写入。两条已执行事项各有一条目标记录，均只写入一次、查询一次。模拟部分恢复失败后成功回滚。[冷恢复](../../../../../tests/community/recovery/acceptance.mjs)

## 912c16e9 的文档预览候选

从签署提交 `912c16e9` 两次打包，归档字节相同，SHA-256 为 `cd0ae083a93f840733674468bcc425d9b6c56528d28eb8f2fe56e231b5ef2343`。与清理后的 `7e28e29c` 归档对照，归档条目和权限相同。只有发行清单和文件面板、工作文件预览的两份源码发生变化。干净解包后冻结离线安装并构建，699 个工作台产物的路径与摘要均和仓库构建相同。[源代码调整与浏览器复验](release-browser-regression.md#912c16e9-的文档预览复验)

从该归档重建平台镜像。Node、Worker 和受管工具执行器的构建输入与前一候选一致，沿用已核对镜像。四个镜像分别在断网、只读的环境中通过许可证和声明摘要检查。macOS 的离线首次使用打开三条示例记录，看板为 1、1、0。同包另建的正式团队有零条记录、零绑定，浏览器外部请求数为零。[离线开箱检查](../../../../../tests/community/example/release.mjs)

macOS 的 pnpm 首装与 Compose 宿主配对 2/2 通过，用时 300.0 秒，零跳过。独立 Ubuntu 核对源码归档和平台镜像归档的 SHA-256，导入后的镜像 ID 与本机一致。冻结离线安装并构建后，699 个工作台产物逐文件比对与 macOS 相同。Ubuntu Compose 的断网首用也得到 3 条示例、0 条正式记录、0 个绑定以及零浏览器外部请求。三份安装版本报告的组件、数据库和 Worker 程序一致。[三种安装的核对入口](../../../../../tests/community/compare-release-modes.mjs)

同一批镜像的 Compose 冷恢复也通过。还原后找回 11 个卷、三套 PostgreSQL 数据库、70,016 字节的已确认正文、原生会话、失败输入检查点、团队环境和已验收报告第 1 版。缺少单独保管的主密钥时受保护入口返回 503。本人拒绝待批操作仅保存决定，目标收到零次写入、零次查询。两笔已执行操作仍各有一条记录及一次写入，均经一次查询核对。模拟部分还原失败后成功回滚。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## cc858c08 的源码包构建

2026-11-30，从签署提交 `cc858c08` 两次执行 `pnpm release:pack`，归档逐字节相同，SHA-256 为 `0642731da41e5513e370a5908a977bd859ac816527e9f24937736e9f4051f788`。从仓库外解出归档，使用 pnpm 11.7.0 离线冻结安装，复用 1,152 个包、下载 0 个。`pnpm build` 和 Compose 配置检查成功。工作台 698 个产品产物的路径和摘要均与开发检出一致，构建输入清单也逐字节相同。[源码包生成入口](../../../../../scripts/release/community-package.mjs) · [工作台构建与视图](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#独立平台上挂载-11-个视图)

同一提交的开发检出运行 `pnpm test:repo`，通过 25/25，零跳过。正式镜像和全新安装结果仍见对应候选记录。

## d57dc69d 的计划启停候选

2026-11-30，从签署提交 `d57dc69d` 两次生成源码包。两份归档逐字节相同，SHA-256 为 `264a44eae45eae664ad176339711ae966981a0eb7fe9588c39fed88383f138a8`。对照 `cc858c08`，归档的文件集合、类型和权限均相同，内容变化只涉及计划详情源码和发行清单。

在空目录解包，离线冻结安装复用 1,152 个包、下载 0 个。`pnpm build` 和 Compose 配置检查通过。工作台的 699 个产物路径和 SHA-256 均与 macOS 和 Ubuntu 跑计划专项的构建相同。[计划启停及回执](../../2026-12-02-migrate-workbench-interface/evidence/work-directory-navigation.md#计划启停时布局或状态变化)

## f71fa554 的窄屏资料候选

2026-11-30，从签署提交 `f71fa554` 两次生成源码包。两份归档逐字节相同，SHA-256 为 `6b75b0d5201aa8bcf0c901e8a494a4d61991a7b65c80e025891638466b4297d3`。在空目录离线冻结安装，构建正式社区版并校验 Compose 配置均通过。工作台 699 个产物的路径及摘要与两端资料专项构建一致。[窄屏资料及回执](../../2026-12-02-migrate-workbench-interface/evidence/employee-search-batch.md#在窄屏核对原批次)

同一提交的测试用完整 Git 归档已核对 3,658 个条目的 Git 对象摘要和权限。macOS 和独立 Ubuntu 均已核对归档摘要，完整回归的启动进程分别等候先前运行中的套件。结果以各自的测试回执为准。

### 同一候选的发行镜像与断网首用

对照 `912c16e9` 和 `f71fa554` 的发行归档，文件集合、类型和权限一致，内容变动集中在七份工作台源码及发行清单。从 `f71fa554` 的源码包重建平台镜像，复用摘要已核对的 Node、Worker 和受管执行器镜像。四个镜像分别在只读、断网环境中核对 28 份许可与声明。实际 Worker 镜像对五份 Temporal 历史均可重放。[发行检查步骤](../../../../../.github/workflows/ci.yml)

独立 Ubuntu 导入前核对源码包、平台镜像归档和浏览器验收入口的 SHA-256，导入后四个镜像 ID 均与 macOS 一致。两个平台镜像内的 699 个工作台文件均与源码包构建逐项相同。macOS 与 Ubuntu 的空卷安装从零目录缓存和零团队开始。断网首次使用均得到 3 条示例记录，看板为 1、1、0。用同一正式包另建的团队有 0 条业务记录、0 个绑定，两端浏览器对外请求均为 0。[断网验收脚本](../../../../../tests/community/example/release.mjs)

从本机 pnpm、本机 Compose 和独立 Ubuntu Compose 的真实安装读回版本，核对了 PostgreSQL 16.15、业务结构 145、Node 日志结构 5 和 Temporal Server 1.32.2。`compare-release-modes.mjs` 通过，三种安装的组件和数据库版本一致，Worker 程序逐文件匹配。[安装回执对照](../../../../../tests/community/compare-release-modes.mjs)

本机 pnpm 首装和 Compose 宿主配对两项均通过，用时约 234 秒，零跳过。另以同一批镜像冷恢复 11 个卷及三套 PostgreSQL 数据库，找回 70,016 字节已确认正文、原生会话、失败输入检查点、团队环境和已验收报告第 1 版。未提供单独保管的密钥时受保护入口返回 503。恢复后本人拒绝待批事项，外部未收到写入或查询。另一笔待核对操作和一笔先前已完成操作各保留唯一目标记录，均只写入一次、查询一次。部分还原失败时成功回滚。[安装用例](../../../../../tests/community/run-suite.mjs) · [冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

同一提交的仓库检查 `pnpm test:repo` 通过 25/25，零跳过。这里的安装与恢复结果使用实际发行包和镜像，逐页验收及全量社区回归继续按对应回执登记。

## 431f597d 的草稿入口候选

2026-11-30，从签署提交 `431f597d` 两次运行 `pnpm release:pack`，归档逐字节相同，SHA-256 为 `104db32133029212f41f107292939e9e2116ed297a18e3425950be4193cedeb2`。从空目录解包、离线冻结安装、`pnpm build` 均通过。供浏览器读取的 697 个工作台文件逐项与草稿专项验收使用的构建核对，路径及摘要一致。随包的维护指引已核对所有相对文件链接。[草稿验证](../../2026-12-02-migrate-workbench-interface/evidence/first-work.md#草稿入口在鼠标按下后移位) · [迁移后的恢复](cold-recovery.md#数据库已迁移时恢复升级前的快照)

### 发行镜像、三种安装与首次使用

从该归档重建平台镜像，复用构建输入未变的 Node、Worker 和受管工具执行器。四个镜像在只读、断网的容器中通过 28 份许可及声明的摘要核对。实际 Worker 镜像的 Temporal 历史重放通过 5/5。独立 Ubuntu 导入前核对平台镜像归档摘要，导入后四个镜像 ID 与本机一致。两端的源码包构建与平台镜像里的 699 个工作台产物逐项一致，含两份构建清单。[发行检查](../../../../../.github/workflows/ci.yml)

macOS 和 Ubuntu 从空卷断网启动，首次使用回执一致。示例有 3 条记录，看板显示 1、1、0，同包另建的正式团队为 0 条记录和 0 个绑定。两端浏览器均发出 0 个外部请求。[断网首次使用](../../../../../tests/community/example/release.mjs)

macOS 的本机 pnpm 安装和 Compose 宿主配对通过 2/2，零跳过，用时 305.4 秒。读取本机 pnpm、本机 Compose、独立 Ubuntu Compose 的实际回执，组件与数据库结构一致。三处均为 PostgreSQL 16.15、业务结构 145、Node 日志结构 5 和 Temporal Server 1.32.2。本机与容器里的 Worker 程序逐文件匹配。[三种安装回执对照](../../../../../tests/community/compare-release-modes.mjs)

在 macOS 从相同源码包和镜像完成独立 Compose 冷恢复。找回 11 个卷、三个 PostgreSQL 库、70,016 字节已确认对话、原生会话、失败输入检查点、团队环境和第 1 版已验收报告。缺少主密钥时受保护入口返回 503，被拒的待批操作产生零查询和写入。两笔原操作均各核对一次，目标各有一条记录和一次写入。部分还原失败后成功清理已创建的恢复卷。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

## 960c338a 的消息搜索候选

2026-11-30，从签署提交 `960c338a` 两次打包得到逐字节一致的源码包，SHA-256 为 `5be8061d7118b714c3dcf1255e55001dad5d238c96c24f04e98aac9c171eaf92`。macOS 和独立 Ubuntu arm64 均从空目录解包、离线冻结安装并构建。以该包重建平台镜像，沿用构建输入未变的 Node、Worker 和受管工具执行器。Ubuntu 核对平台镜像归档摘要后导入，四个镜像 ID 一致。两端源码包构建及实际平台镜像的 699 个工作台产物逐项相同。

同一提交的独立检出使用包内构建产物核对固定版 DSH 源码、11 个原视图和 53 项页面。53 项均可找到迁前与迁后的截图。四个镜像在只读、断网环境中均通过 28 份许可及声明校验。实际 Worker 镜像的重放通过 5/5。[工作台来源清册](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#按页查实际验收) · [发行检查](../../../../../.github/workflows/ci.yml)

两端从空卷断网启动，首次使用得到同一份回执。示例 3 条记录、看板 1、1、0，另建正式团队 0 条记录和 0 个绑定。再放入一条已确认的合成消息，在实际发行工作台按住「搜索对话消息」并放宽窗口后松手。两端均进入带原关键词的目录，打开原消息，后退两次找回搜索。两端浏览器外部请求均为零。[断网启动用例](../../../../../tests/community/example/release.mjs) · [消息搜索回归](../../2026-12-02-migrate-workbench-interface/evidence/workspace-search.md#按下消息搜索时改变窗口宽度)

macOS 本机 pnpm 安装与 Compose 宿主配对通过 2/2，零跳过，用时 222.1 秒。`compare-release-modes.mjs` 比对本机 pnpm、本机 Compose 和独立 Ubuntu Compose 的回执，组件、数据库结构及 Worker 程序一致。运行版本为 PostgreSQL 16.15、业务结构 145、Node 日志结构 5 和 Temporal Server 1.32.2。[安装验收](../../../../../tests/community/run-suite.mjs) · [三种回执的核对入口](../../../../../tests/community/compare-release-modes.mjs)

独立 Ubuntu 从同一批发行镜像通过 Compose 冷恢复。11 个卷和三套数据库恢复后，找回 70,016 字节的已确认对话正文、原生会话、失败输入检查点、团队环境和第 1 版已验收报告。缺少主密钥时受保护入口返回 503。本人拒绝的待批操作在目标侧没有写入、查询或记录。待核对操作和此前已完成的操作分别核对一次，目标各只有一笔写入和一条记录。模拟部分恢复失败后成功回滚。[冷恢复用例](../../../../../tests/community/recovery/acceptance.mjs)

macOS 和 Ubuntu 已对最新完整测试归档校验摘要，并分别等候已经运行的 `f71fa554` 整轮结束。macOS 原先排队的 `431f597d` 套件尚未启动，已用包含搜索修复的 `960c338a` 替换该队列项。

## 0898908f 的源码包复核

2026-11-30，从签署提交 `0898908f` 两次生成逐字节一致的源码包，SHA-256 为 `8169f48035fe1a9f0b4ad798bed841d44e4568e346af5e2b5c2f764831ae8faa`。对照 `960c338a` 的归档，2,067 个条目的路径、类型和权限相同，只有 `release-manifest.json` 内容不同。从空目录解包，以 pnpm 11.7.0 冻结离线安装、运行 `pnpm build` 和 `docker compose -f deploy/community/compose.yaml config -q`，均通过。与此前独立 Ubuntu 已安装的 `960c338a` 构建相比，699 个工作台文件的路径和摘要逐项一致。[首屏与实际按键](../../2026-12-02-migrate-workbench-interface/evidence/first-screen.md#2026-11-30--0898908f-的发行包首屏)

两端的完整测试归档已更新为 `0898908f`，包含任务卡审批复验的夹具调整。校验摘要后，两端启动进程仍在等各自已经运行的 `f71fa554` 整轮结束。[任务卡审批复验](community-suite-release-candidates.md#f71fa554-的任务卡审批复验)

### 默认 Compose 的容量抽样

2026-11-30，在 macOS 的 Docker Linux arm64 环境运行上述源码包的 Compose，复用已经核对的 `960c338a` 平台镜像及配套 Node、Worker 镜像。Docker 分得 8 核、11.6 GiB。通过正式命令分别启用两个团队容器，核对本人助手与两个团队均在线，三个执行环境编号各异。模型和登记目标使用同一个内部网络上的合成服务。仅统计五个常驻产品服务及已准备的团队容器，合成服务和 Docker 本身的内存另计。

每个空闲阶段用 `docker stats --no-stream` 同时读取选中容器，共取五轮。下表各组件为自身中位数，整组列取各轮总量的中位数，单位为 MiB。

| 就绪团队数 | PostgreSQL | Temporal |  平台 | Worker | 助手 Node | 团队一 | 团队二 |  整组 |
| ---------: | ---------: | -------: | ----: | -----: | --------: | -----: | -----: | ----: |
|          0 |       97.6 |     65.8 | 121.2 |  156.7 |      78.0 |      — |      — | 519.3 |
|          1 |      111.2 |     68.0 | 122.5 |  106.4 |      78.0 |  122.8 |      — | 609.1 |
|          2 |      104.1 |     78.8 | 125.1 |  107.0 |      78.0 |  122.8 |  127.3 | 744.0 |

在两个团队就绪后，用助手经固定 DSH 产生一条已确认回复，再经 Temporal 和本人批准完成一次合成登记。目标只记录一笔写入、一笔查询和一条记录。回复后五轮最高为 823.0 MiB，批准至登记后观察期三轮最高为 745.1 MiB。后续另做了[高并发抽样](#30-项任务的队列抽样)，4 GiB 环境仍待单独验收。[合成工作与回执夹具](../../../../../tests/community/recovery/acceptance.mjs) · [A0 容量验收](../../../../../docs/architecture/foundation/a0-capacity-and-validation.md#teloa-node-组合补充)

## 612b354d 的关键词试搜候选

2026-11-30，从签署提交 `612b354d` 两次打包，源码包逐字节相同，SHA-256 为 `d2718fe0da7e6853daabf1ee016a8da250d60a5aa25ea7fbd0c32ddb91e70629`。对照 `0898908f`，2,067 个条目的路径、类型和权限一致，内容只变更关键词试搜组件及发行清单。本机从空目录解包、冻结离线安装、构建及 Compose 配置检查通过。从该包重建 Linux arm64 平台镜像，镜像内的 699 个工作台文件与源码包构建逐项相同。[试搜复验](../../2026-12-02-migrate-workbench-interface/evidence/keyword-index.md#按下开始试搜后刷新权限)

macOS 用上述平台镜像及原 Node、Worker 镜像从空卷做断网首次使用，回执中的控制网和数据网均为内网。示例有 3 条记录，看板为 1、1、0。使用同一正式包另建的团队有 0 条记录和 0 个绑定，浏览器外部请求数为零。[断网首次使用入口](../../../../../tests/community/example/release.mjs)

独立 Ubuntu 先核对源码包与镜像归档的 SHA-256，再导入平台镜像。镜像 ID 和实际镜像内的 699 个工作台文件均与 macOS 一致。独立服务器的断网首次使用也读回 3 条示例记录、看板 1、1、0、正式团队零记录且零绑定，浏览器外部请求为零。

从本机 pnpm、本机 Compose 和独立 Ubuntu Compose 取得实际安装回执。三处组件和数据库结构相同，Worker 程序逐文件匹配。运行版本为 PostgreSQL 16.15、业务结构 145、Node 日志结构 5、Temporal Server 1.32.2。两个本机安装用例通过 2/2，零跳过，用时 328.3 秒，其中 Compose 实测配对、选择及解除宿主机。之后的 `d23a687b` 源码包对照同样的 2,067 个条目，只有发行清单记录的源码提交变化。[三种安装比对入口](../../../../../tests/community/compare-release-modes.mjs) · [程序回退与冷恢复](cold-recovery.md#960c338a-与-612b354d-之间的回退和恢复)

`d23a687b` 的两份源码包逐字节一致，SHA-256 为 `2514f31e524492c1c971acd648754a8e5452ab706ccce0626160d747fa183cb4`。在当前分支执行 `pnpm check:quality --base 0a13f393`，覆盖 3,235 个变更文件，通过。仓库测试 `pnpm test:repo` 25/25 通过。

### 30 项任务的队列抽样

2026-11-30，在同一发行组合的 macOS Docker Linux arm64 实例上，用两个独立团队容器和一个私人助手容器。8 核、11.6 GiB，镜像为 `612b354d` 平台及现有 Node、Worker。分别经正式项目入口向两个团队各提交 15 项合成任务。模型在内网容器中暂扣已收到的团队请求，待测得运行和排队状态、核对溢出反馈及助手回复后统一放行。Docker 内存统计涵盖平台、PostgreSQL、Temporal、Worker 和三个 Node。模型容器另计。[工作容量设置](../../../../../packages/teloa/platform/src/domains/work-runs/controls.ts) · [模型与报告样本](../../../../../tests/community/server/model.mjs) · [内存采样方法](../../../../../tests/community/background/memory.mjs)

保留默认的总并发 2、每个 Node 并发 1，在这次隔离安装里将接收上限设为 30。8.2 秒内观察到 2 项运行、28 项排队。第 31 项返回 429 和 `work_queue_full`。重发已受理的同一请求取回同一任务。队列满载时，普通助手对话在 5.9 秒后可查到两条确认消息，另有一次生成标题的调用。放行后约 136 秒完成 30 个团队执行，每个任务可查到唯一的第 1 版报告。模型收到 30 次有不同简报编号的团队请求，每个团队高峰一次。产品容器内存采样最高为 1,425.1 MiB。

另用两次空卷安装，保持接收上限 30，分别显式提高总并发及每个 Node 的并发。三次运行中第 31 项均收到同样的拒绝，重发原请求均取回原任务，30 项已接收工作分别形成 30 份唯一的第 1 版报告。下表的助手时间从该次交谈发出至两条确认消息可查，完成时间从模型放行至最后一份报告可查。

| 总并发／单 Node | 实际运行／排队 | 每个团队模型并发峰值 | 助手回复 | 放行后全部完成 | 产品容器内存峰值 |
| --------------: | -------------: | -------------------: | -------: | -------------: | ---------------: |
|            2／1 |          2／28 |                    1 |   5.9 秒 |       135.9 秒 |      1,425.1 MiB |
|          20／10 |         20／10 |                   10 |   4.2 秒 |        30.3 秒 |      4,472.4 MiB |
|          30／15 |          30／0 |                   15 |   3.6 秒 |        22.7 秒 |      6,284.5 MiB |

每个并发设置只测一轮。每次有两个就绪团队，使用内网合成模型，同时运行了其他回归工作。两档高并发的产品容器采样峰值均超过 4 GiB。更多团队、员工和持续计划长期运行的容量仍待验收。

### 4 GiB 虚拟机的默认并发

2026-11-30，在单独配置 4 GiB、4 核的 Ubuntu arm64 虚拟机上，用同一 `612b354d` 源码包和同一组平台、Node 与 Worker 镜像重新安装。Docker 报告可用总内存约 3.81 GiB。启用两个团队容器与私人助手，仍用内网合成模型。保留总并发 2、每个 Node 并发 1，把测试队列接收上限设为 30。第一次观察到满队列和助手回复，等待全部任务结束 240 秒超时，未取得完整回执。

空卷重试在 5.0 秒内观察到 2 项运行、28 项排队。第 31 项收到 429，重发同一已受理请求仍取回原任务，助手回复在 2.7 秒后可查。放行后约 91.2 秒，30 项任务各形成一份唯一的第 1 版报告。51 轮 Docker 统计中产品容器峰值为 1,462.3 MiB。虚拟机的 OOM 计数在运行前后均为 0。样本只覆盖两支团队和默认并发，保留第一次超时，尚未验证长期容量或确立最低配置。

## 5e223922 的队列提示候选

2026-11-30，从签署提交 `5e223922` 两次生成逐字节一致的源码包，SHA-256 为 `75273601925cb6c01de2c321fb14a566a3e9aa9814cb3884a9fb31aff7ee35b3`。与 `d23a687b` 对照，2,067 个归档条目的路径、类型和权限逐项相同。只有六个工作台源码文件和发行清单变更。从空目录解包，使用冻结锁离线安装及构建，并通过正式 Compose 配置检查。[交办及队列拒绝](../../2026-12-02-migrate-workbench-interface/evidence/project-task-entry.md#工作队列已满)

从同一源码包重建 Linux arm64 平台镜像，699 个工作台文件与离线构建逐项一致。独立 Ubuntu 核对导入镜像的 ID 和源码包摘要。macOS 和 Ubuntu 分别从空卷执行断网首次使用，保存的业务回执完全相同。示例有 3 条记录，看板为 1、1、0，另建的正式团队有 0 条记录和 0 个绑定，浏览器外部请求均为零。Ubuntu 首次提取回执时误用了目录地址，按目录中的两个 JSON 文件重新取回核对通过。[首次使用验收](../../../../../tests/community/example/release.mjs)

## 6d98f58e 的节点候选

2026-11-30，从签署提交 `6d98f58e` 两次生成的源码包逐字节一致，SHA-256 为 `04795080bd6299db5350697fa3272c88a77b2b446a0225f03ff0c749888597d7`。与前一候选的 2,067 个条目相比，路径、类型及权限一致，内容变更只有 Node 适配器的只读检查与发行清单。由该包构建并校验 Linux arm64 Node 镜像。本机构建的检查模块与镜像内文件摘要相同。使用该镜像的完整冷恢复已在 macOS 通过。[检查点恢复及超时](cold-recovery.md#只读检查进程超过平台等待时间)

## 2dc6ed1a 的续办候选

2026-11-30，从签署提交 `2dc6ed1a` 两次生成的源码包逐字节一致，SHA-256 为 `b5fa5605f0c4aa6456d03585b5b9947bbf0a9f0753eb295f51dce46abf073e96`。与 `6d98f58e` 的 2,067 个条目逐项核对路径、类型和权限，内容只有工作台的外部续办组件和发行清单变更。正式 Compose 配置检查通过，平台镜像的 699 个工作台文件与桌面构建逐项相同。[续办浏览器回归](../../2026-12-02-migrate-workbench-interface/evidence/external-work-detail.md#原工作详情在按下核对按钮后到达)

用新平台、已校验的 `6d98f58e` Node 和原 Worker，在 macOS 从空卷执行断网首次使用，退出码为 0。示例读取 3 条记录，看板为 1、1、0，另建的正式团队无记录和绑定，浏览器外部请求数为零。两端均已校验完整 Git 归档，并排定在当前 `d23a687b` 整轮结束后从 `2dc6ed1a` 接续。[首次使用验收](../../../../../tests/community/example/release.mjs) · [正在运行候选的复验记录](community-suite-release-candidates.md#d23a687b-的原-api-工作续办复验)

从同一源码包在 macOS 冻结离线安装，串行运行两个正式安装用例，2/2 通过，零跳过，用时 303.3 秒。覆盖 pnpm 安装及 Compose 宿主机配对、选择、解除。用本机 pnpm、本机断网首次使用的 Compose 回执，以及独立 Ubuntu 冷恢复后的 Compose 回执比对，两种安装模式的组件、数据库版本与 Worker 程序一致，两个 Compose 安装的发行版本一致。[三种安装比对入口](../../../../../tests/community/compare-release-modes.mjs) · [独立 Ubuntu 冷恢复](cold-recovery.md#2dc6ed1a-的跨-node-版本冷恢复)

在该候选的工作分支执行 `pnpm check:quality --base 0a13f393`，覆盖 3,235 个变更文件，退出码为 0。

## 389f0979 的员工工具授权候选

2026-11-30，从签署提交 `389f0979` 两次生成的源码包逐字节一致，SHA-256 为 `ab58bbc08329d004750f94947b769c9fee1c296729ffd6bc63e58d97ede170bf`。与 `2dc6ed1a` 的 2,067 个条目逐项核对路径、类型和权限，只有员工工具授权组件及发行清单内容发生变化。从空目录解包后冻结离线安装、构建，正式 Compose 配置检查通过。由同一包重建 Linux arm64 平台镜像，699 个工作台文件与本机构建逐项相同。[授权专项复验](remote-mcp-inventory.md#授权按钮在按下后移位)

以新平台、原 Node 和 Worker 镜像在 macOS 从空卷断网首启，示例读取 3 条记录，看板为 1、1、0。另建正式团队无记录和绑定，浏览器外部请求为零。两端均已校验此提交的完整 Git 归档，下一轮从包含计划交接夹具与授权修复的这次签署提交接续。[首次使用验收](../../../../../tests/community/example/release.mjs) · [冻结候选的专项复验](community-suite-release-candidates.md#d23a687b-的员工工具授权复验)

从同一归档在 macOS 串行运行两项正式安装用例，2/2 通过，零跳过，用时 258.2 秒。独立 Ubuntu 核对收到的源码包和平台镜像归档摘要，导入的镜像 ID 与本机一致。本机 pnpm、本机 Compose 与该服务器冷恢复后实际读取的安装回执比对通过。三处组件、数据库版本和 Worker 程序一致，PostgreSQL 为 16.15，业务库结构为 145，Node 日志结构为 5，Temporal 为 1.32.2，流程和可见性结构分别为 1.19 和 1.14。[实际安装比对](../../../../../tests/community/compare-release-modes.mjs) · [发行候选冷恢复](cold-recovery.md#389f0979-的跨-node-版本冷恢复)

当前候选所在分支以 `0a13f393` 为基线执行 `pnpm check:quality`，覆盖 3,235 个变更文件，退出码为 0。[工作台来源复核](../../2026-12-02-migrate-workbench-interface/evidence/source-inventory.md#389f0979-的来源与逐页样本复核)

## 1ee7ae1f 的 Node 断线处理候选

两次运行 `node scripts/release/community-package.mjs --output <归档>`，从同一签署提交生成的归档完全一致，SHA-256 为 `e960386451e91291cc5917d66e0e631af9b73dedcafd5337da489f0dde16d71b`。从解包目录冻结离线安装并构建，默认 Compose 配置检查通过。重新构建的 Linux arm64 平台镜像、本机源码包和完整 Git 归档内的工作台构建均为 699 个相同文件，逐文件对照也与 `389f0979` 一致。[已复测的浏览器路径](community-suite-release-candidates.md#1ee7ae1f-的跨平台整轮启动)

首次断网验收误用上版 Worker，安装回执发现其内置平台库哈希与新平台镜像不同并终止验收。从同一签署源码包重建 Worker 后，断网首用通过。随发行示例包含 3 条记录，看板为 1、1、0。另建的正式团队无业务记录和资源绑定，浏览器外部请求为零。平台、Worker、Node、执行器的镜像许可证摘要检查均通过。正式 Worker 镜像内的 Temporal 历史回放通过 5/5。[断网首用](../../../../../tests/community/example/release.mjs) · [安装回执中的共享库校验](../../../../../tests/community/release-versions.mjs)

使用同一源码包运行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>` 的两项安装用例，macOS 通过 2/2，用时 222.3 秒，零跳过。实际读取 pnpm 和 Compose 的安装回执后，组件、数据库版本和 Worker 程序逐项一致。[两种安装的回执比较](../../../../../tests/community/compare-release-modes.mjs)

独立 Ubuntu arm64 收到并核对发行包及镜像归档的 SHA-256，导入的三个镜像 ID 与本机逐项相同。该端冻结源码构建的 699 个工作台文件与发行镜像逐项同摘要。服务器从解包目录通过 Compose 配置检查和断网首用，示例和正式队伍数据的结果与本机一致。三种实际安装回执的组件组合、数据库版本和 Worker 程序比对通过。[三种安装的回执比较](../../../../../tests/community/compare-release-modes.mjs) · [当前候选冷恢复](cold-recovery.md#1ee7ae1f-的发行包冷恢复)

## bb718a28 的构建和本机安装复验

两次从签署提交 `bb718a28` 生成的归档逐字节相同，SHA-256 为 `680a478c08f12e0d11265de67bfba3dbe52b527a9df2fb5b45de84231e7e6218`。从解包目录冻结离线安装后，`pnpm build` 成功。Compose 配置和 Linux arm64 的平台、Node、Worker 镜像构建均通过，平台镜像和本机安装的 699 个工作台文件逐项同摘要。发行包断网首用通过，示例 3 条记录，另建正式团队没有记录和绑定，浏览器外部请求为零。

两项本机安装用例通过 2/2，零跳过，用时 253.7 秒。pnpm 与 Compose 的安装回执所列组件、数据库结构和 Worker 程序一致。发行 Worker 镜像的历史回放通过 5/5。[两种安装的回执比较](../../../../../tests/community/compare-release-modes.mjs)

## e2122829 的源码交付检查

2026-12-01，从签署提交 `e2122829` 两次生成社区版源码包并逐字节比较，两个包的 SHA-256 均为 `4c4bd0fc5ef11fb57342549a30ec59726af11bb7844425db152e618daae309aa`。从解包目录执行 `pnpm install --offline --frozen-lockfile`、`pnpm build` 和 `docker compose config --quiet`，全部通过。实际安装、完整测试和恢复另行验收。[HTTP 业务接口与脚本实测](managed-tool-isolation.md#在团队-node-直接调用-http-业务应用)

## 0c0e1b4d 的受管脚本回执候选

2026-12-01，从签署提交 `0c0e1b4d` 独立生成两份社区源码包，逐字节相同。SHA-256 为 `764e2e2151cee93366bc32154271a841666a157cf967533eb40bdf4e33f5de9a`。解压至新目录，核对发行清单的完整源码提交号。依次执行 `pnpm install --offline --frozen-lockfile`、`pnpm build` 和 `docker compose config --quiet`，全部通过。工作台构建仍有大资源块提示。工作台源码包构建与同提交工作区重新构建的文件逐项一致。固定版 DSH 清册核对了 53 行，全部有迁入目标和前后截图，66 处原宿主注册中 42 处已接入、14 处部分接入、8 处仅迁源码，旧宿主内部和其他版本各 1 处。业务操作继续查逐页回执。[远程 MCP 回执实测](managed-tool-isolation.md#固定版脚本核对远程-mcp-写入回执)

## 5a71c133 的阶段成果回执候选

2026-12-01，从签署提交 `5a71c133` 两次生成源码包，字节一致。SHA-256 为 `823e4af2c679951675165b5541b0eb51baa2aa51b83e7f86aff78059c609dc0d`。解包后 `pnpm install --offline --frozen-lockfile`、`pnpm build`、`docker compose config --quiet` 均通过。工作区和源码包的工作台构建逐文件一致，产物报告业务 schema 149。[真实数据库升级和原版本回读](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#从项目原回复打开已送审成果)

## 424b74e1 的项目回执候选安装

2026-12-01，从签署提交 `424b74e1` 独立生成两次源码包，逐字节一致。SHA-256 为 `4aca41ffe8f68224f43212bf161d2634e2bf5644bee773f6ddbda552c817ec96`。解包后以冻结锁离线安装并构建。用该包生成平台、Node、Worker 和执行器四个 Docker arm64 镜像，逐一核对各镜像随附的许可与声明摘要。

在 macOS 的临时安装中，断网开箱从零条目录缓存和零个团队开始。示例显示 3 条虚构记录，三张看板卡片分别为 1、1、0。用同一份包另建的正式团队有 0 条记录、0 个来源绑定。浏览器向外发送了 0 个请求。用 `run-suite.mjs --installers --release-dir` 验本机 pnpm 和 Compose 两个正式入口，通过 2/2，用时 169.1 秒，零失败和跳过。组件、Worker 程序与数据库回执逐项一致。PostgreSQL 为 16.15，业务 schema 为 150，Temporal 为 1.32.2，Node 日志 schema 为 5。[取回实际版本组合](../../../../../tests/community/compare-release-modes.mjs)

实际打包的 Worker 在断网和只读约束下回放五份 Temporal 历史，5/5 通过。解包目录运行 `pnpm community:check-tool-isolation` 验证隔离进程 UID 1000、输入只读、临时目录可写、无容器网络并完整回收。以 `0a13f393` 为基线的质量检查覆盖 3,254 个文件并通过。[项目原回复专项](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#从项目原回复打开申请和复盘)

## a7667f3b 的项目工具回执候选

2026-12-01，从签署提交 `a7667f3b` 两次生成源码包，逐字节比较一致，SHA-256 为 `925086cfe9c2f3a451c97b48515448a52cbe79454051006a4a9d6352094cc8aa`。从解包目录执行 `pnpm install --offline --frozen-lockfile`、`pnpm build:community-native`、`docker compose config --quiet`，全部通过。包内构建报告平台业务 schema 151、Node 协议 19。

用前一候选 `424b74e1` 的发布产物在临时 PostgreSQL 中建 schema 150，保存一条成功、一条失败的合成项目工具记录。换成新候选并重启，核对两条原记录和状态仍在，旧记录没有推断出的对象编号。新字段只接受成功工具的回执，失败工具写入被数据库拒绝。专项浏览器、旧协议及重连另在两种系统上通过。[项目工具回执验收](../../2026-12-02-migrate-workbench-interface/evidence/conversation-object-receipts.md#从项目原工具行打开确切回执)

同一候选的源码包生成平台、Node 和 Worker 三个 Docker 镜像。以 `node tests/community/run-suite.mjs --installers --release-dir` 在 macOS 跑发布目录的本机 pnpm 安装和 Compose 安装，2/2 通过，零失败和跳过，用时 331.6 秒。核对了本机助手、团队环境重连、原数据库和 Node 身份，以及 Compose 宿主配对、选择和解除配对。

断网 Compose 实测在空目录和零团队的安装中，从随包定义打开示例并另建正式团队。示例为 3 条记录、三张卡片 1/1/0，正式团队为 0 条记录和 0 个绑定，浏览器外部请求为 0。两种安装的运行组件、数据库版本和去除构建路径后的 Worker 程序逐项相同。实际版本为 PostgreSQL 16.15、Temporal 1.32.2、业务 schema 151 和 Node 日志 schema 5。发布镜像中的 Worker 在断网和只读约束下回放历史 5/5 通过。[版本比对](../../../../../tests/community/compare-release-modes.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs)

包内平台镜像在禁网、只读容器中可载入平台入口。实际安装上游 Cordis 3.18.1，DSH 和 dsh-context 依赖为零。Node 镜像单独载入适配器并报告协议 19，安装 DSH 0.2.1-rc.2 与配套 Cordis 4.0.5。解包目录执行 `pnpm community:check-tool-isolation` 通过，核对执行进程 UID 1000、输入只读、临时区可写、网络关闭及回收。[同版冷恢复](cold-recovery.md#a7667f3b-的同版冷恢复)

## b2ab284d 的可重复发行构建

2026-12-01，从签署提交 `b2ab284d` 两次运行 `node scripts/release/community-package.mjs --output <归档>`，归档逐字节一致，SHA-256 为 `ecdc67b0dfd33774131ba88ff4815d083a3b622254f6af5c2297a23b04d65a80`。解包后按清单核对源码提交和九个包。冻结离线安装、`pnpm build:community-native` 和 `docker compose config --quiet` 均通过。

从同一解包目录构建平台、Node、Worker 和执行器四个镜像。逐文件比较平台镜像实际携带的工作台与本机发行构建，699 个工作台文件的 SHA-256 均一致。发行 Worker 在禁网、只读容器中运行 Temporal 历史回放，5/5 通过，零失败或跳过。[历史回放用例](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)

macOS 用仓库中的 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>` 运行两项正式安装，2/2 通过，零失败、跳过或取消，用时 285.5 秒。pnpm 安装验证宿主助手、恢复团队容器，并核对数据库和 Node 身份沿用原值。Compose 安装验证宿主配对、切换到本机环境与解除配对。[本机 pnpm](../../../../../tests/community/native-installation.test.mjs) · [Compose 宿主联验](../../../../../tests/community/personal-node-compose.test.mjs)

从空状态启动断网 Compose，随包示例打开后有 3 条虚构记录，看板为 1/1/0。另建的正式团队有 0 条记录、0 个连接绑定。首次版本比较先于断网开箱执行，缺少 Compose 运行清单。完成开箱后重跑，实际读取的两份组件和数据库结构一致，去除构建路径后的 Worker 程序也一致。运行组合包括 PostgreSQL 16.15、Temporal 1.32.2、业务 schema 151 和 Node 日志 schema 5。[断网开箱](../../../../../tests/community/example/release.mjs) · [运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

同版镜像在独立空安装完成冷恢复。[恢复断言与回执](cold-recovery.md#b2ab284d-的同版冷恢复)

## 46ef030b 的工作台修复发行候选

2026-12-01，从签署提交 `46ef030b` 两次打包，源码归档逐字节一致，SHA-256 为 `7ce3e32394cee9af7ab5be62a81704e94ec2221226b85832c1688c17351bdce3`。解包后核对完整提交号、九个组件及锁文件摘要。冻结离线安装、`pnpm build:community-native` 和 `docker compose config --quiet` 均通过。与 `b2ab284d` 相比，发行产品源码只改工作台的搜索、会话历史读取和计划补办预览。

在解包目录生成平台、Node、Worker 和执行器四个镜像，核对各镜像的许可文件及声明。平台镜像的 699 个工作台文件与源码包在 macOS 的构建逐项一致。平台在禁网、只读容器内可载入自身入口，确认上游 Cordis 3.18.1，DSH 与 dsh-context 运行依赖均为零。Node 镜像单独载入适配器，确认 DSH 0.2.1-rc.2 和配套 Cordis 4.0.5。发行 Worker 的只读、断网历史回放 5/5 通过。

从解包目录提供工作台文件，由仓库测试驱动 Firefox 操作。第二页市场结果改变布局后仍打开原编号和版本，后退恢复原位置。慢终端使浏览器暂扣输出额度时，六个标签页仍合用一条 SSE，历史读取失败后可取回已确认的原回复，同一执行只发生一次，工具审批仍可办理。两条带浏览器及数据库断言的路径 2/2 通过，用时 115.0 秒。[搜索验收](../../2026-12-02-migrate-workbench-interface/evidence/workspace-search.md#按下市场结果时改变窗口宽度) · [历史补读](../../2026-12-02-migrate-workbench-interface/evidence/message-actions.md#慢终端期间重新读取已确认的回复)

同样从解包目录验证计划历史预览及补办，1/1 通过，用时 38.0 秒。让首次预览返回 503 后重试同一起止范围，检查原来源和实际补办回执，核对前没有多派任务。[历史补办用例](../../2026-12-02-migrate-workbench-interface/evidence/plan-history-preview.md)

同一发行包的 macOS 本机 pnpm 与 Compose 两种正式入口均通过，2/2，零失败和跳过，用时 162.4 秒。断网 Compose 从零个团队和零条目录数据启动，随包示例产生三条虚构记录，看板为 1/1/0。同包另建的正式团队有零条记录和零个连接绑定，浏览器对外请求为零。完成两种安装后，比对实测运行组件、数据库版本和 Worker 程序，逐项一致。[正式安装用例](../../../../../tests/community/run-suite.mjs) · [运行版本比对](../../../../../tests/community/compare-release-modes.mjs)

用同版源与目标运行冷恢复，退出码为 0，恢复及外部操作回执与上一候选逐项一致。[冷恢复实测](cold-recovery.md#46ef030b-的同版冷恢复)

## 509a8173 的发行镜像与正式启动

2026-12-01，从已核对 SHA-256 的正式源码包在 macOS Docker Desktop 构建平台、Node、Worker 和执行器四个镜像。四个镜像分别比对 28 份许可和声明，平台镜像内的 701 个工作台文件与本机离线发行构建逐文件一致。首次手动摘要探针使用了错误的容器目录。改在镜像声明的 `/opt/teloa/workbench` 后通过，镜像未重建。[源码归档与回归](community-suite-release-candidates.md#509a8173-的冻结构建与整轮准备)

平台在只读、禁网容器中加载公开入口，使用上游 Cordis 3.18.1，DSH 与 dsh-context 运行依赖均为零。Node 在独立只读、禁网容器中加载适配器，使用 DSH 0.2.1-rc.2 和配套 Cordis 4.0.5。正式 Worker 镜像在只读、禁网容器中执行 Temporal 历史回放，5/5 通过，零失败或跳过。

以 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>` 运行两项正式安装，2/2 通过，用时 203.5 秒。pnpm 从空状态启动宿主助手和两支独立团队，重启后保留原数据库、Node 身份和团队文件。Compose 安装从工作台核对真实宿主，完成配对、明确选用、文件与终端核对和解除配对。[本机 pnpm](../../../../../tests/community/native-installation.test.mjs) · [Compose](../../../../../tests/community/personal-node-compose.test.mjs)

另从空库运行断网开箱。随包安全运营示例有 3 条虚构记录，看板为 1/1/0。同包另建的正式团队有 0 条记录、0 个连接绑定，浏览器对外请求为 0。两种正式安装报告的组件、数据库结构和 Worker 程序比对一致。实测 PostgreSQL 16.15、业务库修订 151、Node 日志库修订 5、Temporal Server 1.32.2。[断网开箱](../../../../../tests/community/example/release.mjs) · [安装结果比对](../../../../../tests/community/compare-release-modes.mjs)

同版镜像恢复到独立空安装通过，核对结果和外部回执与上一候选一致。[冷恢复实测](cold-recovery.md#509a8173-的同版冷恢复)

## eca63fac 的发行包复验

同一签署源码包构建的平台、Node、Worker 和执行器镜像均通过许可核对，平台镜像携带的 701 个工作台文件逐项符合冻结构建。平台在禁网容器内独立加载 Cordis 3.18.1，运行依赖中无 DSH。Node 独立加载固定版 DSH 0.2.1-rc.2 及配套 Cordis 4.0.5。该 Worker 的只读、禁网历史回放通过 5/5。[源码打包与两端整轮](community-suite-release-candidates.md#eca63fac-的冻结构建与整轮准备)

macOS 的正式安装 2/2 通过，用时 252.3 秒。断网示例有 3 条虚构记录、看板为 1/1/0，另建的正式团队初始记录和连接绑定均为零，浏览器对外请求为零。pnpm 与 Compose 的运行组件、数据库版本及 Worker 程序比对通过。[正式安装用例](../../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs)

## 87fa892a 的发行包复验

从同一签署源码包构建四个正式镜像并核对许可。平台镜像内的 701 个工作台文件与冻结构建逐项一致。平台在只读、禁网容器中独立载入 Cordis 3.18.1，DSH 运行依赖为零。Node 载入固定版 DSH 0.2.1-rc.2 与配套 Cordis 4.0.5。Worker 的只读、禁网历史回放 5/5 通过。[归档及摘要](community-suite-release-candidates.md#87fa892a-的冻结构建与复验准备)

macOS 本机 pnpm 和 Compose 正式安装 2/2 通过，用时 275.5 秒。断网示例有 3 条虚构记录、看板为 1/1/0。同包另建的正式团队有 0 条记录、0 个连接绑定，浏览器对外请求为零。两种安装的运行组件、数据库版本和 Worker 程序比对通过。[正式安装用例](../../../../../tests/community/run-suite.mjs) · [断网开箱](../../../../../tests/community/example/release.mjs)

## cf92ae44 的发行包复验

从核对过 SHA-256 的同一正式源码包构建平台、Node、Worker 和执行器镜像，逐项比对 28 份许可和声明。平台镜像内 701 个工作台文件与冻结发行构建一致。平台在禁网容器内独立载入上游 Cordis 3.18.1，DSH 相关运行依赖为零。Node 独立载入固定的 DSH 0.2.1-rc.2 和配套 Cordis 4.0.5。同版 Worker 镜像在只读、禁网容器内执行 Temporal 历史回放，5/5 通过。[源码包与构建摘要](community-suite-release-candidates.md#cf92ae44-的冻结构建与复验准备)

在 macOS 运行 `node tests/community/run-suite.mjs --installers --release-dir <解包目录>`，本机 pnpm 和 Compose 2/2 通过，用时 201.3 秒。pnpm 保留重新启动前的数据库、Node 身份和团队环境。Compose 完成宿主核对、配对、选用与解除配对。两套安装的运行组件、数据库结构及 Worker 程序比对一致。[本机 pnpm](../../../../../tests/community/native-installation.test.mjs) · [Compose](../../../../../tests/community/personal-node-compose.test.mjs) · [运行结果比对](../../../../../tests/community/compare-release-modes.mjs)

断网开箱从无团队、无缓存的安装进入。随包示例有 3 条虚构记录，看板为 1/1/0。用同包另建的正式团队有 0 条业务记录和 0 个连接绑定，浏览器对外请求为零。[断网开箱](../../../../../tests/community/example/release.mjs)

用同版镜像在独立 Compose 部署执行 `tests/community/background/acceptance.mjs`，退出码为 0。合成外部登记保留 1 次写入、1 次查询和 1 条记录，关联的 Temporal 历史有 35 个事件。过期、拒绝、撤权和收回授权均保持零写入，另核对同一预览但不同摘要的请求被拒。此次记录的 Compose 服务与测试目标内存合计为空闲约 506 MiB、采样峰值约 665 MiB。未启用 `--model`，该轮覆盖审批和后台恢复。[后台用例](../../../../../tests/community/background/acceptance.mjs)

同版冷恢复通过，详见[恢复场景与核对结果](cold-recovery.md#cf92ae44-的同版冷恢复)。

## 7e81277a 的新候选

该候选的源码、镜像、正式安装、离线示例与回归队列见[发行候选核验](release-7e81277a.md)。

## 4f56b345 的社区版发行包

签署源码包、实际双部署、离线开箱、背景审批和冷恢复见[同版发行验收](release-4f56b345.md)。
