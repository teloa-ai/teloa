# A6 重写期间的新旧包与依赖（A6-D06）

新架构的职责包统一放在 `packages/teloa/` 下，包内按业务领域组织。创建子包时登记 pnpm workspace 路径及唯一包名。`packages/backend/`、`packages/client/`、`packages/harness-dsh/` 等旧包可从固定 Git 基准查阅。新入口只装配新包，工作区只登记 `packages/teloa/*`。[A6 工程结构](a6-project-structure-and-ai-development.md) · [A7 复用与清理](a7-reconstruction-boundary.md)

## DSH 适配器的包名

新包定名 `@teloa/node-dsh-adapter`，在工程骨架阶段建于 `packages/teloa/node-dsh-adapter/`。名称标明使用方是 Teloa Node，职责是适配 DSH。Node 从新包的公开入口使用引擎，平台、工作台和共享契约不依赖它。旧 `@teloa/harness-dsh` 保留原名供历史参考，禁止新包按包名、子路径或相对路径导入它，也不设兼容别名。验收依赖规则时分别覆盖新包合法导入和旧包拒绝样例。[新适配器清单](../../../packages/teloa/node-dsh-adapter/package.json)

## 按提交查看源码

历史静态核对使用 `提交:仓库内路径` 标出当时读取的文件。例如，在含有项目历史的检出中运行 `git show ddf2866e:packages/backend/src/capabilities/database.ts`，即可查看 A3 核对的数据库代码。查看目录可以用 `git ls-tree 61192a3b:packages/client/ui-kit`。两条命令在工作目录只保留新包时都可使用。前端 UI 对照采用[单独确认的迁移基准](../entrypoints/d1-workbench-architecture.md#前端迁移基准)。

## 新代码可以依赖哪里

| 调用方            | 允许的方向                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------- |
| 工作台            | 使用工作台公开契约，包括 HTTP、SSE 和终端 WebSocket。                                    |
| 平台与可信 Worker | 领域之间通过 Cordis 注入的公开服务或公开契约协作。派发走 Teloa 执行接口。                |
| Teloa Node        | 使用共享的 Node 协议和执行契约。引擎调用集中在上述 DSH 适配器，由它使用 DSH 的包与类型。 |
| 跨端共享契约      | 只含通信需要的定义，不反向导入平台、工作台、Node 或 DSH 实现。                           |

部署端的受管工具容器驱动位于 `@teloa/tool-executor`，由可信部署进程访问本机 Docker。工作台、平台、DSH 适配器与业务团队包通过各自的契约协作。[受管工具实测](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/managed-tool-isolation.md)

同一领域内可以引用自己的实现。跨领域访问对方私有文件、新代码导入旧包、通过转导出借用旧实现，均违反边界。确需复用旧部件时，记录来源，按新契约审查依赖、权限及失败行为，把选中的部件迁入负责它的新包，用新契约测试后作为唯一实现。

平台和团队 Node 均可执行标准 HTTP 历史读取，共用 `@teloa/source-http` 的公开入口。该包按声明的字段映射读取一页，依赖共享契约。归属校验、凭据解封、游标提交和来源记录留在各自的模块。[可回查来源的配置](../../teams/history-feed.md)

对外员工 SDK 位于 `packages/teloa/sdk/`，公开包名为 `@teloa/sdk`。平台读取该包的 `/contract` 和 `/openapi.json`，外部系统从包的主入口使用客户端。原契约的对照测试从固定 Git 基准独立运行。[D5 对外接口](../entrypoints/d5-api-and-sdk.md) · [原版对照](../../../openspec/changes/archive/2026-12-02-integrate-community-backend/verification/legacy-package-retirement.md#原版对照从-git-独立检出)

## 导入边界检查

本地和 CI 的 `pnpm check:quality` 对新包启用 ESLint 规则 `teloa/import-boundaries`。规则按实际目标检查包名、相对路径、别名、类型导入和再导出，也覆盖项目使用的动态导入和 CommonJS 加载形式。规则或包路径改变时检查全部新包。[ESLint 配置](../../../eslint.config.mjs) · [编码质量工具](a6-code-quality-tooling.md)

`pnpm test:quality` 验证工作台导入共享契约、领域通过公开服务协作、Node 使用 DSH 适配器等合法用法。拒绝样例包括按包名或相对路径引用旧包、跨领域访问私有实现、平台引用 DSH，以及共享契约反向依赖实现。[样例](../../../scripts/tests/check-quality.test.mjs) · [骨架验证记录](../../../openspec/changes/archive/2026-11-25-establish-execution-skeleton/verification.md#独立平台与原访客工作台--2026-11-22)
