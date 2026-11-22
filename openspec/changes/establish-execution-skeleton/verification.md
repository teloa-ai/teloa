# 工程骨架验证记录

## 计划核对 · 2026-11-20

审查基线为 `codex/openspec-workflow` 的 `d29cfd69`。对照 A7-D10、四份开工契约、B2/B3/B8，以及现有 workspace、Compose、CLI 和工作台入口，结论见[开工核对](design.md)。

本轮实际执行的文档检查如下。

- `openspec validate establish-execution-skeleton --strict` 通过。`openspec validate --all --strict` 检查两个活动变更和一份现行规范，三项通过。
- `openspec status --change establish-execution-skeleton --json` 显示四类规划文件齐备。`openspec instructions apply --change establish-execution-skeleton --json` 读取任务进度，13 项待办、0 项完成。
- 静态核对三份能力规范、六项要求、十二个场景、十三项任务与八个验收编号。检查 `docs/` 全部 173 篇文档、活动变更和协作规范的相对链接与标题锚点，并核对从其他文件指向该范围的引用，均有效。
- `pnpm check:quality --base d29cfd69` 检查本轮 11 份改动文件，格式通过。`git diff --check` 通过。

## 前端基准核对 · 2026-11-22

确认时当前工作区干净，`git rev-parse --short HEAD` 为 `61192a3b`。在该快照核对了工作台和公共组件目录、DSH 包版本清单和界面补丁。页面取材和验收使用 [D1 前端迁移基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)。

用 `git cat-file -e` 核实五处取材路径，检查五处文档链接均指向 D1 同一章节。已跟踪文本中原先误用的基准引用已清理。`openspec validate --all --strict` 三项通过，`pnpm check:quality --base 61192a3b` 与 `git diff --check` 通过。

## 实施与运行证据

2026-11-22，工程骨架完成[八项验收](acceptance.md)。以下各批记录保留当时的环境、结果和覆盖范围。

| 验收         | 实测范围                                                                                                       | 状态   |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------ |
| SK-01、SK-02 | 公开依赖方向、独立平台运行、浏览器设密、PostgreSQL 历史读回、撤权、Cordis 模块重装                             | 已通过 |
| SK-03        | 离线配对、丢回执、乱序、六页共享 SSE、超限事件断点续传和摘要复核                                               | 已通过 |
| SK-04        | 从干净 Compose 的原工作台获取真实流式回复，停用 Node 后读历史，恢复连接后继续同一原生会话                      | 已通过 |
| SK-05、SK-06 | 真实和模拟两条路径均验证零次或一次写入，超限参数、丢回执与未知结果均有独立目标记录                             | 已通过 |
| SK-07        | 真实 Worker 在批准时停机后恢复，按原流程推进。已关闭服务后仍可查业务事实。真实历史在 CI 使用同一 Workflow 重放 | 已通过 |
| SK-08        | 干净 Compose 中记录各服务空闲、对话、批准、断线与核对期间的同时刻内存                                          | 已测量 |

### 独立平台与原访客工作台 · 2026-11-22

以九批计划提交 `0a13f393` 为起点，工作分支为 `codex/community-platform-refactor`。本批创建协议、上游 Cordis 平台和 React 工作台三个真实 workspace 包。平台和协议可各自编译成 JS，从临时目录安装平台生产依赖并通过真实 HTTP 访问。

| 范围               | 命令及观察                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SK-01 依赖边界     | `pnpm test:quality` 的八项通过。允许工作台使用协议、领域公开入口、Node 使用新适配器。拒绝旧包、相对路径、TS 别名、类型和动态导入、转导出、CommonJS、领域私有文件、倒置依赖及第三方依赖通过 npm 别名引入 DSH。实际工作台构建另外把解析到的模块记录在 `dist/.teloa-inputs.json`                                                                                                        |
| SK-02 身份与持久化 | `pnpm test:platform` 使用全新的 PostgreSQL 16.15，两个并发设密请求分别返回 200 和 409。重启独立平台后账号、工作空间、通用团队和已确认消息保持同一编号。未登录、会话撤销及密码重置后读取历史返回 401。停用 Cordis 模块后路由返回 404，重装后单次访问只处理一次                                                                                                                        |
| 原界面与生产包     | `pnpm build:platform`、`pnpm build:workbench` 后运行 `node --test tests/community/workbench-login.test.mjs`。Firefox 从原访客导航进入真实设密弹窗，刷新、退出、再次登录后仍为同一账号和通用团队。测试把生产平台打包到独立临时目录，检查其中不能解析 DSH、DSH Cordis 或 Node 适配器，再从该目录正常启动。原工作台迁移证据见[前端记录](../migrate-workbench-interface/verification.md) |

复现开发入口时，在部署者自己的测试环境配置 `TELOA_DATABASE_URL`。构建上述两个包，执行 `pnpm platform setup-code` 获取一次性初始化码，再用 `pnpm platform serve` 打开工作台。初始化码仅用于空库首次设密。平台将口令和登录会话分别以 scrypt 校验值和随机令牌摘要保存。部署机器通过标准输入传入新密码执行 `pnpm platform reset-password`，已有会话随之撤销。

此批另通过全仓 `pnpm build`、两个根类型检查项目及新平台和工作台各自的类型检查。`pnpm check:dsh` 核对固定基线的 320 个包，`openspec validate --all --strict` 通过五项，改动范围的质量检查和八项质量工具测试通过。

此批浏览器实测限于访客入口、账号及刷新。工作台构建当前将十种语言合在一个入口，Vite 提示单个包较大；首屏取样、完整主聊与审批、干净 Compose 组合及内存实测按原任务进行。

### 配对、指令受理与事件补读 · 2026-11-22

从 `cc3d83d6` 接续。平台在真实 PostgreSQL 登记配对归属、派发意图和已应用的连续序号。Teloa Node 在权限为 0600 的 SQLite 文件中保存本端身份、受理指令和待确认事件。双方以新随机挑战和各自的 Ed25519 身份验证对端。在部署中，平台签名私钥由服务账号读取，可用 `TELOA_PLATFORM_IDENTITY_FILE` 指定；管理员应将其纳入受控备份。业务库记录公钥及绑定关系。

- `pnpm test:node-protocol` 使用本地 pnpm 缓存，把本批的三个编译包安装到独立临时目录，检查依赖树不含 DSH，并在没有模型凭据的子进程中运行固定脚本。[测试脚本](../../../tests/community/node-recovery.test.mjs)从真实 HTTP 登录并注册测试公钥，经 WS 握手。错误私钥、重放旧握手证明、版本不兼容、错误平台公钥和已撤销节点均被拒绝。团队节点无法上报助手的执行结果。
- 脚本先在磁盘登记指令，丢掉受理回执，发出临时文字及持久事件 1、3，连续回执先后为 1、1。重开 SQLite 文件，再次握手后平台使用原指令号；同号改参被拒。补发 2 并重发 3，两次回执都是 3，历史只有一条确定的助手回复。另一笔已发出、节点却查不到的指令进入待核对。真实 Node 的接收循环接测试回复驱动时也通过开始、临时文字、已确认回复和结束四步。
- UTF-8 序列化后正好 65,536 字节可以发送，再加一个汉字在发送前拒绝。完整引用传输、网页共享订阅及最终真实工作台验收继续依 SK-03、SK-04 跟踪。
- 使用独立 Linux ARM64 临时容器、Node 24.22.3 及 DSH `0.2.1-rc.2` 的 headless 配置核对实际模型。未覆盖该配置的默认模型，使用官方端点和合成提示，返回预期文本 `TELOA-OK`，工具调用 0 次。此处只验证 DSH 到真实提供方，原页面、流式通道与后台批准仍须合验。

### 真实 DSH 流式回复与会话接续 · 2026-11-22

从 `633f452c` 接续。用根锁文件构建独立的 Linux ARM64 Node 镜像，内含 Node.js 24.22.3、`@teloa/node-dsh-adapter` 与 DSH `0.2.1-rc.2`。平台独立发行包延续上一批的依赖边界。复验步骤如下。

1. 执行 `docker build -f deploy/community/Node.Dockerfile -t teloa-node:verification .`。执行 `pnpm test:node-model` 时，验收程序从操作者已配置的 `DEEPSEEK_API_KEY` 读取凭据，经标准输入交给一次性容器。容器使用合成项目目录与临时 DSH 资料目录，模型及端点使用固定版 headless 的官方默认配置。
2. [真实模型验收](../../../tests/community/run-dsh-live.mjs)在首轮给出随机标记，第二轮只要求复述上一轮的标记。独立进程使用同一原生会话号恢复。此次发行镜像实测两轮各收到 8 个非空临时文字片段，最终正文均带原标记。片段来自 DSH 的 `agent/assistant-stream`；确定正文取自成功结束的 headless 输出。Node 只转发根会话的公开文字。
3. `pnpm test:node-protocol` 在不安装可选引擎的独立环境通过。额外覆盖同一对话的并发派发按顺序执行、采用上一轮的原生会话号、重开本地数据库后找回映射，以及其他归属无法读取映射。运行 Node 的 `identity` 命令只输出配对公钥；`connect` 使用平台签发的配对描述、显式 WS/WSS 地址和指定的模型凭据来源。

这次真实验收到适配器为止。默认 Compose、工作台实际流式交互、审批与恢复分别在对应的 SK 项登记。

### 工作台共享订阅与原对话界面 · 2026-11-22

从 `2ed2337e` 接续。平台把消息及执行状态的可见变更与业务写入放在同一 PostgreSQL 事务中。恢复游标属于同一登录的一组订阅；临时文字不占游标。单个订阅读到已过期的位置会收到重新取快照的通知。

- `pnpm test:platform` 通过三项。新增的订阅测试覆盖不同登录不能借用订阅、临时文字没有 SSE 编号、另一主题不进入本流、平台重启后按 `Last-Event-ID` 补回，以及撤销登录后已打开的流停止投递。
- 构建工作台、平台和 Node 后，运行 `node --test tests/community/workbench-chat.test.mjs`。六个 Firefox 标签页通过 HTTP/1.1 打开两个不同的对话，禁用 Web Locks 后仍稳定共享一条 SSE。向原输入框提交合成消息，能在关注这段对话的另一页看到临时文字，确定回复沿同一消息号呈现为 Markdown。另一主题的页面保持空白。关掉持有连接的标签页后，余下页面接管连接；Node 断开后刷新仍能读到正文。实际 Node 收到一次调用，本项使用合成回复驱动。
- `docker build -f deploy/community/Platform.Dockerfile -t teloa-platform:verification .` 从根锁文件保留平台、工作台和协议的原解析结果。构建阶段和独立发行目录均检查 DSH 包为零。模型实测及后续整组 Compose 联验分别登记。

### 默认部署中的真实网页对话 · 2026-11-22

在全新 Compose 项目从原工作台设密，私有助手领取平台签过的配对信息。平台与 Node 分别保管自己的私钥。默认助手从其容器无法读取平台签名密钥、数据库连接文件或 Docker socket，也没有加入数据库网络。重试初始化得到相同身份；撤销后重新启动不会恢复授权。

复现时先在仓库根目录分别用 `deploy/community/Platform.Dockerfile`、`deploy/community/Node.Dockerfile` 构建 `teloa-platform:verification`、`teloa-node:verification` 两个镜像，准备 Compose 固定的 PostgreSQL 与 Node.js 基础镜像及 Playwright Firefox。使用有权调用官方端点的验收账号运行 `pnpm test:workbench-model teloa-platform:verification teloa-node:verification`。脚本只在随机命名的测试部署中发送合成标记，临时模型密钥通过标准输入写入助手容器的内存文件系统。测试结束后移除本次部署与卷。

| Firefox 和 Compose 的观察                                                               | 结果                                                                                                                                                                   |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DSH `0.2.1-rc.2` 默认模型，首轮记录标记，助手停止后从平台读回，再重启助手询问上一轮标记 | 两轮返回相同标记，首轮和次轮都在确认正文前收到 8 个临时片段                                                                                                            |
| 对话 `eb14ee9a-58d3-4431-8196-89088bcb5b9e`                                             | 两轮使用同一原生会话 `session-31803eac-567d-436e-abeb-f621b8f1f6da`，唯一私有 Node 为 `7cf93757-d6d8-4f62-bffc-bace4cf7f3c0`                                           |
| 两次执行与回复                                                                          | `a67b8442-f103-4f67-8d12-8b16d5a36789` 对应 `fdf20c08-cd19-46b2-9f90-ac05ce03f1d7`，`5c910abb-5160-45ea-a34f-6b8c4d656bba` 对应 `5685d4e3-44e2-494b-9774-25c88440049b` |
| 重投、改参、掉线                                                                        | 同号同参回到原执行、原消息；改参返回 409。两次停止 Node 后网页均能刷新读回历史，执行状态为已结束                                                                       |

此处的私有 Node 使用环境自管模型凭据。单独测试平台托管凭据的路径时另记结果。后台委托和整组内存采样见 SK-05 至 SK-08。

### Temporal 后台交办、本人批准与失联核对 · 2026-11-22

在仓库根目录分别用 `deploy/community/Platform.Dockerfile`、`deploy/community/Node.Dockerfile` 和 `deploy/community/Worker.Dockerfile` 构建 `teloa-platform:verification`、`teloa-node:verification`、`teloa-worker:verification`。`pnpm test:background --model --evidence .runtime/background-evidence` 建立新的回环端口和卷，在 Firefox 从首次设密开始，走普通对话、交办、本人批准、读回原操作。`--model` 使用实际的 DeepSeek 官方端点、固定 DSH 的默认模型和合成文字。省略它可单独复验后台路径。

- 普通对话收到 11 个临时片段，业务任务列表仍为空。在同一对话点击「新建任务」，原版 DSH 审批面板显示动作、账号、目标、执行环境及完整参数。用户点击「允许一次」前目标收到零次写请求。暂停 Worker 后点击批准并重投同一决定，业务库只有一次决定，重启 Worker 后继续同一逻辑 Workflow。[实际编号和回执](evidence/background-result.json)
- 独立的测试目标已经提交登记、尚未返回写入结果时终止助手 Node。刷新原对话可见已批准以及等待核对的原因。恢复 Node 后，查回原操作，共 1 次写请求、1 条登记、1 次外部读回，聊天记录只有一份最终回执。另测拒绝、撤回批准、时限已过、撤回工具授权，外部写入均为零。同预览异摘要返回 409，伪装成助手的决定无法获准。目标拒绝提供回执时，任务保留待核对原因与原操作号。[故障及拒绝用例](../../../tests/community/background/refusals.mjs)
- 关闭 Temporal 后仍从业务库查回审批、任务与已核实结果。另一次无模型的同路径测试记录了 35 个真实历史事件，其中包括等待、决定与继续办理。`pnpm test:workflow-replay` 用正式 Workflow 重放通过；同一命令已接进 CI。[重放样本](../../../tests/community/background/fixtures/approval-history.json)
- 组件为 PostgreSQL 16.15、Temporal Server 1.32.2、TypeScript SDK 1.26.0、Node.js 24.22.3 和 DSH 0.2.1-rc.2。业务与流程各用独立数据库角色。首次建表和重复初始化均成功，两个角色对对方的数据库都没有连接权限。命名空间返回的关闭历史保留期为 2,592,000 秒。
- 本次 Docker Linux arm64 环境分得 8 个 CPU、约 11.6 GiB 内存。就绪后的首个空闲样本为 366 MiB，观察到的整组峰值为 551 MiB，出现在助手模型对话期间。每次用一轮 `docker stats --no-stream` 同时读取容器，间隔再等待 300 毫秒。助手环境 1 个，就绪的团队环境为 0。模型在外部，独立测试目标单列，浏览器与验收脚本在容器组外。[逐组件原始采样](evidence/memory-samples.json)

### 分块交付、模拟后台执行与 R01 交接 · 2026-11-22

| 验收                | 实际观察                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SK-03               | 真实 HTTP、WebSocket、PostgreSQL 和 Node 日志跑通超过 64 KiB 的输入与回复。乱序发送末块后断线，重连只补缺块。逐块及整文件摘要、同号异内容、过期授权、其他密钥和部分回执均有反例。相同事件重复提交保留原消息号和一条记录。两个连续输入按提交顺序执行。 |
| SK-05               | 超限参数在申请创建时固定。删除完整内容或替换为等长的不同内容，批准接口均返回 409，业务库批准记录为零。恢复原内容后可以批准。真实 Node 经分块传输验证完整参数后取得本次许可，独立目标收到一次写入、一次核对，只有一条登记。                            |
| SK-06               | 脚本 Node 在指令落盘后丢回执，重复受理返回原指令。写入之后再次断开，重连拿到的许可只允许按原号查询。分别验证查回和始终查不到两种情况。拒绝和撤销均为零次写请求。                                                                                      |
| SK-04、SK-07、SK-08 | 本轮从新卷启动同版本平台和 Worker。Firefox 取得真实模型的 9 个临时片段，当次普通对话的业务任务为零。交办办结后关闭 Temporal 仍能读回原回执。采样在这一轮首次空闲时约 384 MiB，观察到的整组峰值约 439 MiB。                                            |

执行 `pnpm test:node-protocol` 独立安装不含 DSH 的测试环境，四项通过。[分块与撤权测试](../../../tests/community/file-transfer.test.mjs) · [后台断点与独立计数器](../../../tests/community/scripted-background.test.mjs)

执行 `pnpm test:background --model --evidence .runtime/background-evidence` 前，用同一检出构建平台、Node、Worker 三个镜像。若沿用旧版 Worker，数据库版本检查会阻止它启动。内存采样会报告具体缺少的服务。实际启动和参数见上节。[本次登记与独立计数](evidence/file-transfer-background-result.json) · [本次原始采样](evidence/file-transfer-memory-samples.json)

工作台、平台及 Node 构建通过，`pnpm test:platform` 三项、`pnpm test:workflow-replay` 一项、`pnpm test:quality` 八项通过。骨架使用 Node 主动连接且可以访问平台的文件通道。平台主动连接仅可被动访问的 Node、终端与全量环境管理交由 [R07](../../../docs/architecture/foundation/a7-refactor-plan/environments-and-capabilities.md) 验收。
