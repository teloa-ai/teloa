# 从社区版源码包安装

执行 `pnpm community:pack --output /path/to/new.tar.gz` 可得到一个包含安装说明、构建输入和源码清单的归档。[发行命令](../../../../docs/deployment/release-versions.md) · [包内安装说明](../../../../docs/deployment/community-install.md)

## 构建输入核对

2026-11-25，在独立 Git 检出加入未提交的根配置和团队目录文件。用同一提交分别打包两次，SHA-256 相同。解压后只有九个新职责包，固定版 DSH 由 Node 适配器的清单给出。逐项比较归档的 pnpm 包、完整性摘要和传递依赖，均与源提交对应的记录相同。试图覆盖已有归档或从新包链接到旧工作区包时，命令报错。[归档和依赖测试](../../../../scripts/tests/community-source-package.test.mjs)

在独立目录解压后，使用 pnpm 11.7.0 的现有本机缓存执行 `pnpm install --offline --frozen-lockfile`，取用 1152 个包，下载 0 个。接着执行 `pnpm build:community-native` 成功，Compose 配置通过 `docker compose -f deploy/community/compose.yaml config -q`。以上结果来自打包器的安装预演。已签署提交的三种空安装另有[首次使用记录](release-first-use.md)。

## 从签署提交生成并安装

2026-11-25，用 `pnpm community:pack` 打包提交 `507365233148f76eeaceb83119a56b87f19ba82c`。归档 SHA-256 为 `b23e7639b7eb4abed573ed87181e29feed60481d67a51573afa14e8dbfe65ec4`。在仓库外解压，离线冻结安装取用 1152 个包、下载 0 个。原生构建、Compose 配置校验和平台、Worker、Node 三个镜像的构建均成功。三个镜像均标记为 `source-50736523`。

从测试检出执行 `node tests/community/run-suite.mjs --installers --release-dir <解压目录>`。首次运行，本机 pnpm 的助手和团队重启用例通过。Compose 配对了真实宿主机，打开文件目录后，Firefox 在 15 秒内未找到预期的终端输出行，结果为 1/2。对同一归档单独复验 Compose 并观察终端帧，两个键盘写入都有回执，PTY 和页面均出现预期文字。随后用原命令和原断言再次从空状态运行，两项全部通过，耗时 190.1 秒。首次超时的原因尚未确定。[原生安装](../../../../tests/community/native-installation.test.mjs) · [Compose 配对与宿主终端](../../../../tests/community/personal-node-compose.test.mjs)
