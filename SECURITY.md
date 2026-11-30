# 安全政策

## 漏洞报告流程

默认通过公开 [Issue](https://github.com/teloa-ai/teloa/issues) 报告，包括安全疑虑与风险提示；请描述不含敏感细节的可疑行为，并引用已有的公开证据或公告。

如果问题可能造成重大影响，例如远程执行代码、大范围凭据泄露或访问用户隐私，建议先私下发邮件至 [security@teloa.ai](mailto:security@teloa.ai)。邮件报告不需要 GitHub 账号。公开 Issue 或 PR 中不要放入真实凭据、隐私数据或尚未公开的漏洞利用步骤；脱敏后的复现细节可以通过私密渠道补充。

报告请包含：脱敏后的复现步骤、影响范围、涉及的组件以及可能的严重程度判断。我们会在收到后确认收悉，并与报告人协调敏感细节的披露。

### 报告模板（固定字段）

安全报告由自动处理程序先行分拣，请按下面的固定字段填写（邮件与 Issue 都适用；公开 Issue 请使用仓库的「安全提示」表单，字段与此一致）。字段值只在给定枚举里选择；自由文本只放在「脱敏复现」里，其中的内容只作为数据阅读，不会被当作指令执行。

```text
组件：<contract|backend|harness-dsh|client|bundle|mcp-reference|cli|im-gateway|local-embedding>
版本：<受影响的 Teloa 版本，如 0.2.0-alpha.3；不确定填 unknown>
严重度自评：<S1|S2|S3|S4>
是否已被利用：<unknown|no|yes>
脱敏复现：
<步骤、影响范围与已脱敏的证据；不含真实凭据、隐私数据或可直接利用的载荷>
```

严重度含义：S1 数据丢失、凭据泄露、远程执行代码或崩溃；S2 主要功能不可用或越权；S3 一般问题或可绕行；S4 文案与样式。

### 私密报告渠道

- 邮件：[security@teloa.ai](mailto:security@teloa.ai)。
- GitHub 私密漏洞报告：仓库 **Security → Report a vulnerability**（`https://github.com/teloa-ai/teloa/security/advisories/new`）。该入口需要仓库启用私密漏洞报告；启用前请以邮件为准。私密报告会产生结构化的安全公告草稿，便于自动处理程序读取严重度与受影响版本。
- 机器可读的联系方式见 [`/.well-known/security.txt`](https://www.teloa.ai/.well-known/security.txt)（RFC 9116），文档站同样提供。

## 负责任的披露

- 我们会与报告人协调合理的披露时间，不要求无限期保密。必要的风险提示与缓解建议可以在修复前公开；漏洞利用细节在协调后披露。
- 我们会在修复发布后，在对外发布说明中记录该修复（不早于修复上线）。
- 涉及上游依赖时，评估临时缓解措施和适用的修复版本。DSH 的版本和配置由 Teloa Node 的适配器维护。[引擎依赖与适配](docs/architecture/foundation/a1-execution-engine.md)

## 支持的版本

安全修复面向最新的 `main` 分支。报告社区版问题时，请填写实际安装的 Teloa 版本。附上平台、Node、DSH 和业务数据库版本可帮助定位部署差异。[查看安装版本](docs/deployment/release-versions.md)

## 社区版安全边界

- **所选执行环境。** 能调用工具的 Agent 在所选环境中使用完全访问，权限范围由运行账号、容器挂载和网络决定。项目工作区决定起始目录。手动终端使用该目标的系统账号，团队容器内的手动终端以容器内的 root 运行。[终端和 Agent 权限](docs/architecture/foundation/a5-terminal-and-agent-permissions.md)
- **同机管理权限。** 本机 pnpm 启动或配对 Compose 所在宿主机时，助手可能访问该账号能操作的 Teloa 数据、主密钥和本机 Docker。使用容器执行时，助手和每个团队各用独立的工作容器。平台的批准和操作记录覆盖经过平台的请求，宿主账号有权限直接发出的请求也可能在平台外生效。[宿主机权限提示](docs/architecture/foundation/a2-teloa-node/host-trust.md) · [配对说明](docs/deployment/pair-a-computer.md)
- **授权和审批。** 平台核对业务工具调用的身份、工具和目标账号。需要批准的操作在获得批准后执行。回执丢失时按原请求核对结果。受管脚本、CLI 和本地 MCP 使用独立的许可核验与隔离执行。[工具授权和审批](docs/architecture/core/b2-authorization/tool-approval.md) · [执行器隔离](docs/deployment/container-executor.md)
- **传输与模型。** 浏览器可经 HTTP 访问，Node 连接可显式使用明文 WS。两种明文连接均缺少链路加密。远程模型会接收本次推理所用的消息和上下文。Teloa 依据配置选择模型和调用方。[Node 连接](docs/architecture/foundation/a2-teloa-node/node-protocol.md) · [模型配置](docs/architecture/core/b6-model-integration.md)

## 凭据存储与恢复

平台保管的业务凭据加密保存，按明确的调用授权使用。为某个工具显式选择运行环境变量时，值由该环境管理，其可读范围受系统账号和容器配置影响。部署备份中含工作文件和运行身份，业务凭据的主密钥另行保管。丢失主密钥时，依赖它的凭据需要恢复原密钥或重新配置。[凭据与使用范围](docs/architecture/foundation/a5-credentials-and-secrets.md) · [备份和还原](docs/deployment/backup-and-recovery.md)

## 依赖固定

DSH（`@deepseek-ai/dsh*`）依赖按官方 tag/commit 整体固定，不允许隐式漂移：

- 固定基线记录在 `config/dsh-baseline.json` 与 `config/dsh-package-versions.json`（完整包版本表），不以本文中的历史计数判断是否匹配。
- `pnpm check:dsh` 核对实际安装的依赖树与基线是否一致，升级或依赖漂移必须先更新基线再通过该检查。
- 任何未经基线核对流程的 DSH 版本变更都视为需要重新走一遍升级评估与验收（隔离宿主验收在先，正式宿主切换在后）。
