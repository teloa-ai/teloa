# 在真实 Docker 主机核对受管工具隔离

这是 R07 的运行组件验收。部署者通过 `pnpm community:check-tool-isolation` 检查当前 Docker 主机可实际提供的隔离。该命令使用一份随代码提供的程序和本次生成的样本。检查结束后按本次实例编号分别查询容器和卷，全部回收才能取得成功结果。[命令入口](../../../../deploy/community/check-tool-isolation.mjs) · [工具执行位置](../../../../docs/architecture/foundation/a5-execution-environments.md#工具在哪里运行)

## 复用范围

从同仓旧执行器审查并迁入 Docker API、普通文件归档、资源限制和断连回收。新包位于 `packages/teloa/tool-executor`。部署者所在的可信进程使用 Docker 套接字。受管程序的输入由可信进程准备，每次调用使用独立的只读输入卷和可写临时目录。结束或撤权时立即释放当次输入。代码相同的另一次调用仍有自己的文件。程序只通过标准输入输出交付内容。[容器及调用生命期](../../../../packages/teloa/tool-executor/src/containers.ts) · [容器中的启动器](../../../../packages/teloa/tool-executor/src/container/bootstrap.cjs)

## 2026-11-25 实测

| 实际操作                                   | 观察到的结果                                                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 执行 `pnpm community:check-tool-isolation` | Docker Linux arm64 中的程序以 UID/GID 1000 运行，读到本次样本，在临时目录写入并读回了本次随机值。内核报告无有效 capabilities，已禁止获得新权限。 |
| 核对容器配置与程序观察                     | 根文件系统只读，程序输入卷只读，工作容器中没有 Docker 套接字。外部网络关闭，工作进程上限 64，内存限制 256 MiB，CPU 配额 1 核。                   |
| 同时打开两次授权执行相同程序               | 第一份累加到 5 时，第二份从 0 独立累加到 7。撤销第一份授权后，再次调用被拒，第二份仍能累加到 8。两份输入卷随对应执行结束依次从 2 变为 1、0。     |

[实际的容器内检查](../../../../packages/teloa/tool-executor/src/container/check.cjs) · [配置和回收核对](../../../../packages/teloa/tool-executor/src/check.ts) · [并发与撤权测试](../../../../packages/teloa/tool-executor/tests/isolation.test.mjs)

实际执行了 `pnpm install --frozen-lockfile --offline`、`pnpm build:community-native` 和 `pnpm community:check-tool-isolation`。并发隔离用例与社区构建输出回归联跑 2/2 通过。固定镜像已在本机就绪。本次 Docker 运行环境为 Linux arm64，CI 已加入相同入口。

这次验收覆盖手动选择的 Docker 后端。工作台向员工派发具体受管程序、固定版本与授权的端到端核对，以及本地 MCP 的授权会话仍是 R07.3 的实施项。执行器的默认启动方式见[待确认事项](../design.md#团队技能采用的程序)。
