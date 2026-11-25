# 从社区版源码包安装

执行 `pnpm community:pack --output /path/to/new.tar.gz` 可得到一个包含安装说明、构建输入和源码清单的归档。[发行命令](../../../../docs/deployment/release-versions.md) · [包内安装说明](../../../../docs/deployment/community-install.md)

## 构建输入核对

2026-11-25，在独立 Git 检出加入未提交的根配置和团队目录文件。用同一提交分别打包两次，SHA-256 相同。解压后只有九个新职责包，固定版 DSH 由 Node 适配器的清单给出。逐项比较归档的 pnpm 包、完整性摘要和传递依赖，均与源提交对应的记录相同。试图覆盖已有归档或从新包链接到旧工作区包时，命令报错。[归档和依赖测试](../../../../scripts/tests/community-source-package.test.mjs)

在独立目录解压后，使用 pnpm 11.7.0 的现有本机缓存执行 `pnpm install --offline --frozen-lockfile`，取用 1152 个包，下载 0 个。接着执行 `pnpm build:community-native` 成功，Compose 配置通过 `docker compose -f deploy/community/compose.yaml config -q`。以上结果来自打包器的安装预演。已签署提交的三种空安装另有[首次使用记录](release-first-use.md)。
