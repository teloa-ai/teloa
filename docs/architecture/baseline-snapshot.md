# 历史实现快照

[架构总览](../architecture-design.md)

基线为 `codex/business-package-design` 的 `ccfdb5eb`（2026-11-13）；评估日期为 2026-11-14。以下数字与“缺少文件”等描述保留原有历史口径，不代表当前检出或本轮验证；新增复核写在对应议题和 OpenSpec 验证记录中。

## 当时的结构

| 方面 | 现状（业务包分支） |
|---|---|
| 分层 | `contract`（共享类型和校验）← `backend`（PostgreSQL 上的业务服务，不依赖 DSH）← `harness-dsh`（接到 DSH 上，也装着大量编排逻辑）← `bundle`（组合补丁）。前端只依赖 `contract` 等共享包，不直接依赖后端。分支新增 `executor`（本地程序执行器） |
| 规模 | backend 480 个源文件、7.3 万行；harness-dsh 497 个、5.3 万行；前端 1052 个、8.5 万行；测试文件 2315 个 |
| 执行引擎 | 320 个 DSH 包全部固定在 0.2.1-rc.2（候选版）。兼容补丁 42 个，改的是上游编译后的文件，打补丁前后都核对摘要，对不上就拒绝启动。会话控制器、子代理、Goal 驱动、tool-jobs、凭据、插件管理、遥测等官方实现被替换 |
| 组合根 | `harness-dsh/src/index.ts` 3679 行，一个插件注入 30 个 DSH 服务；最长的一行 7199 个字符 |
| 数据 | PostgreSQL 为主。约 415 条建表语句分散在各服务的初始化函数里，每次启动都跑；跨版本迁移另由 CLI 的数据版本负责，现在是 18。会话正文在 DSH 的文件存储里；检索向量在内存里算，上限 128 MB；主连接池 6 个连接 |
| 运行 | 原生 CLI：supervisor 管 DSH 宿主和执行器，PostgreSQL 跑在 Docker 里。Compose：init、db、app、executor 四个服务。源码开发：`pnpm dev:dsh` |
| 身份 | 接口按 `owner` 核验；执行者分 `owner`、`role`、`service`、`assistant`、`twin`；有工作空间表 `teloa_business_spaces`，社区版只有一个 |
| 安全 | 凭据加密保存；沙箱写范围钉在工作目录；本地 MCP、命令行应用、技能脚本在执行器的隔离容器里跑；网页入口靠启动日志里的令牌链接，没有账号登录，也没有 HTTPS |

## 当时的主要问题

数字已按业务包分支重新统计：

1. **对 DSH 的补丁越打越多**：0.2.0-rc.2 时 15 个，main 上 27 个，业务包分支上 42 个。每次升级 DSH 都要逐个重做。
2. **组合根过大，引用成环**：backend 里最大的一个引用环有 154 个文件，contract 里有 70 个。
3. **没有格式化、lint 和 AI 开发规则**：没有 AGENTS.md 和 CODEOWNERS，提交前也没有检查。
4. **前端包很大**：main 上构建的主包约 14 MB，没有做代码压缩，gzip 后约 4.4 MB。原因之一是 DSH 只加载单个 `client.js`。
5. **云端部署缺东西**：没有登录，没有 HTTPS；容器只在 Linux ARM64 上验收过。
6. **表结构有两套演进机制**：启动时的幂等建表，和 CLI 的数据版本迁移。
7. **平台支持**：CLI 只处理 macOS 和 Linux；CLI 的维护辅助程序只在 Darwin 25 + arm64 上编译。
8. **发行打包**：依赖清单拿已发布的 `@teloa/cli@0.2.8` 作模板。
