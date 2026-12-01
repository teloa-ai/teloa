# A2 平台与 Teloa Node 协议

[Node 接入与凭据](access-and-credentials.md) · [执行接口](../a1-execution-contract.md) · [浏览器事件](../../entrypoints/d1-workbench-architecture.md) · [配对与重连时序图](../../diagrams/node-recovery.md)

## WebSocket 传输（NODE-D13）

平台与 Teloa Node 的控制通道默认使用 WSS + JSON，优先复用仓库已有的 Node.js `ws` 库。每条控制消息编码为一条 WebSocket 文本消息。同机回环、单机 Compose 私网和跨机器的配对都可以显式使用明文 WS（`ws://`）。跨机选择 WS 时，在配对或更改端点处提示控制消息及同样采用 WS 的终端输入输出可能被沿途读取或篡改。配对身份检查照常执行，无法代替传输保护。WSS 校验受信证书，也可在可信配对渠道预先核对对端证书指纹以使用自签名证书。证书或预期指纹不符时报告错误，不自动降级为 WS。两种模式使用同一套消息和恢复规则。[WebSocket 标准](https://www.rfc-editor.org/rfc/rfc6455) · [平台的 ws 依赖](../../../../packages/teloa/platform/package.json) · [Node 的 ws 依赖](../../../../packages/teloa/node/package.json)

按部署环境的实际可达性选择谁主动连接。例如个人电脑位于路由器后面时可由 Node 连平台，平台能访问云端 Node 时也可由平台连 Node。连接建立后双方都能收发消息。无论谁监听，平台都负责派发和授权，Node 都要核对绑定的平台、目标环境和本次执行授权。浏览器从平台 HTTP/SSE 取得对话与待办，交互终端另用[专属连接](../../entrypoints/d1-interactive-terminals.md)。[工作台契约](../../entrypoints/d1-workbench-architecture.md)

实施时用两台机器分别验证显式 WS、可信 WSS 和错误证书。两种连接方向都检查配对身份和撤权，证书错误不能触发明文重连。

已配对且协商 `local-model-inventory-v1` 的 Node，可按所选环境的已保存地址分页查询 Ollama。工作台读取的配置与现场清单分开。协议消息及离线、改址处理见[B6 主模型](../../core/b6-models/primary-model.md)。

## 身份与消息

派发 Agent 工作时，平台从实际执行者确定助手私有环境或承办员工的团队环境，Node 按本次授权核对目标归属。相同用户、工作空间或对话中选定的团队均不能替代该检查。平台生成标题等辅助文本使用自己的模型客户端，链路上没有对应的 Agent 启动指令。[默认环境](default-environments.md) · [辅助调用](../../core/b6-models/platform-auxiliary-calls.md)

消息由 Teloa 定义。Node 将 DSH 原生事件转换为协议事件。双方的 Cordis 上下文、插件与服务对象留在本进程。引擎版本用于诊断与追溯，派发依据是协商的协议和实际能力。[升级兼容](../a7-version-combinations.md#节点接入兼容补充node-d09)

完成配对认证后，协商了 `component-report-v1` 的 Node 可为这次连接报告一次自身版本和实际适配器、引擎的安装版本。平台按配对环境保存接收时间与最近报告。重新连接后，只有来自新连接的报告才标为「本次连接报告」。沿用旧协议时，可以查看以往的报告和时间。未报告的引擎显示未知。此项诊断独立于模型调用和引擎进程的启停。[工作台核对方法](../../../deployment/pair-a-computer.md#核对组件状态)

双方使用独立于网页登录的配对身份。平台把节点凭据绑定到平台、用户、工作空间和 Node。双方在握手时验证对端，交换协议版本与可用能力，在派发前拒绝不兼容或已撤销的身份。

平台选择双方共同支持的最高协议版本。版本列表、选定版本和能力清单都纳入配对签名。团队脚本消息还须协商同一项脚本许可能力。下表按新增消息所需的最低版本列出。[版本协商回归](../../../../tests/community/node-protocol-versions.test.mjs) · [团队脚本的执行边界](../a5-execution-environments.md#远程团队运行受管脚本)

| 最低版本 | 可交换的团队程序消息                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | 按具体执行申请单次许可，核对并交回宿主签名的回执。                                                                                                                                                                                                |
| 2        | 按当前员工任务分页查询脚本，按查询到的授权修订号申请运行。                                                                                                                                                                                        |
| 3        | 平台发送带签名的短期查询，已登记的执行器签回当次运行状态。查询绑定本次随机编号、团队、环境、Node 和宿主登记修订。平台交付结果前再查当前连接与登记。                                                                                               |
| 4        | 员工按本次任务分页读取已授权的 CLI 操作。许可绑定团队、环境、员工、账号、固定版本、调用编号与输入摘要。程序原件走文件通道，宿主签回执行结果。                                                                                                     |
| 6        | 环境自管账号的 CLI 许可可携带选定的变量名。变量值在团队 Node 与已登记的同机执行器间按次加密交付。旧版连接继续办理免凭据操作。[部署与使用](../../../deployment/team-skill-executor.md#给员工-cli-配置环境自管账号)                                 |
| 8        | 本人在团队应用详情核对固定版 stdio MCP 的工具。平台签发限定到本次检查的许可，团队 Node 经已登记的执行器列举工具。原件和签名清单沿配对时的连接方向通过 HTTP 分块交付。[操作和结果](../../../deployment/team-skill-executor.md#核对本地-mcp-的工具) |
| 9        | 员工在当前任务中查询、调用本地 MCP 读取工具，并核对原调用回执。会话绑定员工、任务、账号、固定版本和已登记的执行器。大型参数定义沿执行文件通道发送。[部署与核对](../../../deployment/team-skill-executor.md#核对本地-mcp-的工具)                   |
| 15       | 固定版受管脚本可经同机执行器请求团队 Node 调用已授权的远程 MCP 操作。执行器签署调用编号、声明和参数摘要。平台与 Node 互签授权消息，凭据加密交给原 Node。                                                                                          |
| 16       | 同一脚本通道可向团队配置的 HTTP 业务应用发出写入，并按稳定的操作号和参数摘要从原连接查询回执。派发和回查都核对原账号及授权。                                                                                                                      |
| 17       | 已配对团队 Node 可在同一脚本通道领取固定版 CLI 或 stdio MCP 的只读许可。独立许可绑定父脚本执行、应用授权与参数摘要，执行器回签原调用结果。                                                                                                        |

版本 1 到 8 的接收端最多接受八个版本号。平台在控制连接的 HTTP 升级请求或响应中使用 `X-Teloa-Node-Protocol` 提示自己的最高版本。Node 据此选择最多八个候选版本。缺少提示或提示无效时，Node 仍提供完整的 1 到 8。最终版本和权限以配对签名的握手结果为准。

| 方向        | 消息                        | 内容与处理                                                                                                                      |
| ----------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 双方        | `hello` / `ready`           | 验证对端身份，协商共同支持的版本，交换恢复位置。未经配对的连接不能读取历史、接收工作或上传结果。                                |
| 平台 → Node | `command`                   | 带 `commandId`、`executionId`、目标 Node/环境、操作及所需授权上下文。开始、取消、审批决定各有稳定指令号。                       |
| Node → 平台 | `ack`                       | Node 持久登记指令后回报接受、重复或拒绝。接受回执只证明已接单。                                                                 |
| Node → 平台 | `event`                     | 带 `executionId`、稳定 `eventId`、该执行连续的 `seq` 和事件类型。平台核验来源，将持久事件与其处理进度一致提交，再确认连续位置。 |
| 平台 → Node | `received`                  | 确认已保存至某执行的连续序号。Node 在此之前保留可重传的持久事件。临时逐字输出可丢，由已确认消息覆盖；临时帧不占持久事件序号。   |
| 双方        | `reconcile` / `snapshot`    | 按执行号、已确认序号、在途指令查询缺段、当前阶段、已完成的实际动作和结果引用。                                                  |
| Node → 平台 | `fileOffer`                 | 申报本次执行要交付的固定输出、用途、长度和整文件摘要。                                                                          |
| 平台 → Node | `fileGrant` / `fileReceipt` | 前者给出临时传输标识和范围，后者确认已核验的文件引用。按原输出可查回传输进度或完成结果。                                        |

配对由登录用户在平台确认，平台登记节点凭据与归属。每次握手时 Node 证明持有绑定凭据并验证平台身份；平台检查凭据仍有效、目标未解绑，然后接受这条连接的消息。`nodeId`、主体和批准标记不能由消息载荷自证。证书或短期令牌的具体形式留给传输实现。

例如平台发送 `command(start, C1, E1)`，Node 回 `ack(C1, accepted)`，随后发 `event(E1, seq=1, started)`。平台保存后回 `received(E1, through=1)`。收到该回执后 Node 才可释放对应持久事件的重传副本。

### 单次执行的分工

支持 `execution-team-v1` 的双方在首次派发时为主聊或任务固定 `reportExecutionTeam`。侧聊只问答。Node 在 `executionTeam` 持久事件中交付当次可见的成员、状态和分工清单，成员与事项的编号只在该执行有效。平台按已配对的环境、原命令和连续事件序号保存最新视图。超出控制消息上限的事件沿用[文件通道](event-content.md)，工作台收到变更通知后凭原对话或任务读取。[界面入口](../../entrypoints/workbench-migration/conversations.md#本次执行的临时队友)

负责人可在办理中把一项分工交给临时执行助手。Node 给它这项分工的说明、发起者的模型、当前目录和本次获准的业务与环境工具。临时助手把结果交回负责人，由负责人核对清单。平台将双方实际发出的模型请求记入同一次执行，共用本轮额度。停止执行时，Node 一并终止正在办理的临时分工。

### 主聊里的工具调用回执

双方协商协议版本 5 后，平台可在首次派发私人助手或员工主聊时固定 `reportToolActivity`。Node 只观察原执行的主会话，给每项工具调用分配本轮序号，并记录所属过程组和父调用。开始调用与收到结果分别确认。结果缺失或互相矛盾时保留待核对状态。工具参数、文件正文、命令输出、凭据和原生会话编号不进入这份回执。

平台按原命令和连续事件序号持久化回执。网页收到对应对话的变更通知后，按原提问和执行读取。版本 1 至 4 仍可办理原有对话。Node 有尚未确认的版本 5 工具事件时，低版本连接上将原执行列为待核对。再次协商版本 5 后，Node 从最后确认的位置续传。[工作台过程标题与操作证据](../../../../openspec/changes/migrate-workbench-interface/evidence/tool-process-outcomes.md)

协商版本 7 后，平台可在本人主聊首次派发到私人环境时一并固定 `reportCapabilityObservation`。本人查询能力时，Node 将本次实际读到的技能与 MCP 工具名称、说明和时刻交给平台。只有原调用成功且结果一致时，原消息才可展开这份清单。超出控制消息上限时沿用事件文件通道。已产生的清单遇到低版本连接，保留至支持它的连接恢复；尚未产生清单的旧会话仍可读取原来的工具状态。[查询回执与版本核对](../../../../openspec/changes/migrate-workbench-interface/evidence/capability-tool-card.md#从原消息重看)

协议版本 12 支持在员工对话的原工具行打开团队改稿。平台在首次派发时约定 `reportSavedMaterial`。根会话的 `teloa_material_revise` 调用成功时，Node 可以随该调用的有序回执交付资料编号、版本和 SHA-256。平台将其与同一执行实际保存的版本、正式回复和当前资料授权核对。旧连接只显示已有的工具状态；待交付的新版回执保留到兼容连接恢复。[员工回复中的团队稿](../../../../openspec/changes/migrate-workbench-interface/evidence/dialogue-material-sources.md)

协议版本 13 为私人 Node 增加临时查询。`shellDetailQuery` 指定原对话、输入消息、执行、工具位置、名称与分页偏移。`shellDetailReply` 在同一连接回送当页或错误。每次打开或翻页独立核对来源。响应不进入事件重传队列。旧版连接继续提供调用状态。[查看私人助手的 Shell 调用](../../core/b7-observability/agent-observability.md#查看私人助手的-shell-调用)

### 查询原会话能否接续

协议版本 10 支持平台按对话和执行编号向原私人 Node 查询检查点。当前工作目录、团队上下文和原绑定仍须有效。Node 使用本地保存的原输入摘要核对 DSH 的历史，返回可用前缀的 SHA-256 或空结果。原生会话编号、模型输入、历史正文和工具输出保留在 Node。网页打开历史、刷新或重新连接只触发查询。[原控件和实测范围](../../../../openspec/changes/migrate-workbench-interface/evidence/manual-continuation.md)

版本 11 的接续命令还携带原执行编号及本人刚核对的摘要。Node 按原对话重新取得当前可用的上下文，核实原工作目录和会话归属。DSH 取得原会话的独占写权限后再次比对历史，随后才提交这一次接续输入。如果历史已向前推进，沿用旧摘要的命令不能再次调用模型。连接降级时平台保留原命令及来源，待兼容连接恢复后核对。

### 监听 Node 领取已派任务

当只有平台能连接 Node 时，双方可协商 `listener-assigned-work-v1`。团队 Node 可领取签给本团队员工的任务，配有项目目录的私人 Node 可领取交给助手的报告任务。Node 通过已认证的控制连接提交执行号、临时接收公钥及签名。平台用同一套任务签发检查核对用户、工作空间、Node、环境与团队，把简报和本轮可用的模型配置加密交付到该 Node 的一次性 HTTP 地址。

领取前遇到后台暂停或额度重新计算，Node 等待平台按原任务核对。输入签发后、送达前断线，只要原执行仍在 Node 内等待，它可在短时重连后用原接收公钥和新传输地址再取一次。报告已写入 Node 日志时，按原执行号补交。专项工具、资料及附件按各自协商的能力判断。连接方向和协议版本取自实际握手。[员工任务及私人报告的两种连接实测](../../../../openspec/changes/integrate-community-backend/verification/listening-assigned-work.md)

团队 Node 还可协商 `listener-work-materials-v1`。已派任务中的资料工具沿原配对连接提交执行号、传输编号、长度、摘要和签名，并通过临时地址交付分块。平台核对本次任务、员工与项目成员资格，再依来源读权提供固定版本或依编辑授权保存团队稿。请求收齐后重新检查当前授权。写入后的传输中断可重送同一份加密回执。[两种连接方向的任务资料实测](../../../../openspec/changes/integrate-community-backend/verification/listening-assigned-work.md#在项目任务中检索和修改团队手册)

协商 `listener-task-tools-v1` 后，团队员工可在已派任务中登记台账、提交更正建议和分段阅读指定版本的技能。控制消息只接受这三种操作，各自使用与主动连接相同的参数上限和签名路径。平台在取参数前核实原任务，收齐参数后在业务事务里再核对当前授权。登记沿用原回执，更正由本人审阅后生效。[员工登记、更正与技能验收](../../../../openspec/changes/integrate-community-backend/verification/listening-task-tools.md)

跨团队交接有附件时，监听的接收团队可协商 `listener-handoff-files-v1`。加密简报为本次执行中的每份选定材料给出专用文件编号。Node 沿[文件通道](file-transfer.md)接收分块，收齐并核对摘要后才交给员工。平台在签发和发送每块前核对原交接、接收员工、共享版本和当前读权。在传输期间撤回某版会停止该版的后续分块。员工申请补料、退回报告和验收仍沿用原交接任务。[两种连接方向的交接验收](../../../../openspec/changes/integrate-community-backend/verification/listening-handoffs.md)

### 在监听团队 Node 上与员工对话

平台主动连入时，双方可协商 `listener-employee-dialogue-v1`。员工从原连接领取本次执行的加密输入。平台核对派发的执行、配对身份、员工、模型和当前项目成员资格。对话中本人选送的附件沿用[执行文件通道](file-transfer.md)。

员工调用资料工具时，控制消息只携带执行号、一次性编号、请求大小、摘要和签名。平台先验证发起者，再从配对地址分块取回这一次请求，按员工现有资料权限办理。编辑按原调用号保存团队版本。控制连接仍在、交付回执的 HTTP 请求中断时，平台可重送同一份加密回执。监听路径随本次调用结束而释放。[员工单聊验收](../../../../openspec/changes/integrate-community-backend/verification/employee-dialogues.md#仅平台可以连入团队-node)

项目对话可协商 `employee-project-milestones-v1`。平台仅向当前项目负责人已派发的执行提供里程碑工具。提交时按原执行核对配对、成员关系、当前负责人、项目修订和任务报告读权，保存固定版成果。Node 主动连接时用已有的签名 HTTP 请求。平台主动连接时用 `dialogueMilestoneRequest` 协商同一签名请求，参数通过 HTTP 分块交付，上限 256 KiB。两种方向均按原请求号保存，回执由该执行的临时公钥加密。[阶段成果验收](../../../../openspec/changes/integrate-community-backend/verification/project-milestone-delivery.md#负责人从项目对话提交)

双方再协商 `employee-project-adjustments-v1` 后，平台可给该负责人的本次项目对话授予调整申请工具。工具沿同一签名通道提交申请。平台复核原执行的授权和当前项目关系，保存所提字段、理由和影响，等待本人从「需要你」处理。[调整申请验收](../../../../openspec/changes/integrate-community-backend/verification/project-adjustment.md)

协议 14 增加 `employee-project-retrospective-v1`，由已完成项目的负责人从项目对话读取当前修订并提交复盘版本。签名请求复用项目工具通道，平台按本轮授权及当前负责人关系核对。复盘能力从协议 14 起协商。[复盘验收](../../../../openspec/changes/integrate-community-backend/verification/project-retrospective.md)

### 监听团队 Node 领取已批准的应用调用

团队 Node 只开放监听地址时，双方可协商 `listener-application-input-v1`。调用获批的 HTTP 业务应用前，Node 在原控制连接上提交执行号、操作号、写入或核对用途、临时接收公钥和签名。平台按原批准的参数摘要、员工账号和当前配对检查，再把加密输入送到该 Node 监听地址下的一次性路径。OAuth 令牌按[团队应用授权](../a5-application-oauth.md#在团队-node-调用)交付。原应用已接收写入但回执丢失时，Node 按同一操作号另行领取核对输入，到原目标查询结果。[两种连接的实际调用](../../../../openspec/changes/integrate-community-backend/verification/application-oauth.md#只有平台能连入团队-node)

已核对过清单的远程 MCP 应用还须协商 `remote-mcp-action-v1`。改变连接方向后，员工按原账号和授权使用固定的写入、查询工具。回执未确认时只向原连接查询，查询权与后续写入权分别核对。[原工具与回执实测](../../../../openspec/changes/integrate-community-backend/verification/remote-mcp-actions.md#换成监听连接后核对原操作)

### 监听团队 Node 核对远程工具清单

平台主动连入时，双方可协商 `listener-mcp-inventory-v1`。本人在团队应用里点「测试连接」，平台把检查号发给配对的 Node。Node 通过该连接领取加密的应用地址及发现账号配置，只向团队绑定的服务读取工具清单。它在控制连接上提交检查号、大小、摘要和签名。平台从原 Node 分块读取清单，再核对本次检查、当前团队绑定、完整摘要和工具定义。平台确认收妥、原连接断开或检查到期时，Node 释放临时文件。未取全的清单保留上次完整结果。[两种连接方向的清单验收](../../../../openspec/changes/integrate-community-backend/verification/remote-mcp-inventory.md#仅平台能连接团队-node-时首次核对)

### 通过监听团队 Node 回查历史数据源

双方协商 `listener-source-collection-v1` 后，平台把本次读取的编号和短期许可发给团队 Node。Node 在原连接提交临时公钥，平台核对来源、采集账号和上次提交的游标，把读取参数加密送到配对地址。Node 用只读连接器访问来源，仅交付团队定义选中的字段。[数据源与同步进度](../../modules/c8-business-data/sources-and-sync.md)

Node 在控制连接提交结果的编号、长度、摘要和签名。平台从同一 Node 分块读取，中途一次传输失败时从首个未收齐的分块继续。提交前再核对配对和原游标，业务记录、批次回执与新游标在同一数据库事务生效。手动同步和周期采集共用这条路径。[两种连接方向的回查验收](../../../../openspec/changes/integrate-community-backend/verification/listening-source-collection.md)

## 控制消息大小与文件交付（NODE-D15）

首版每条 Teloa JSON 控制消息上限为 **64 KiB（65,536 字节）**，包括消息头字段和载荷。平台和 Node 无论作客户端还是服务端，从第一条消息起都显式设置 `ws` 的 `maxPayload`，发送前按序列化后的 UTF-8 字节数检查。接收端限制整条消息，涵盖分帧重组和启用压缩时的解压结果。超限用关闭码 `1009` 拒绝，保留上次已确认的执行序号。重新连接后按原执行核对。[ws 8.21.3 文档](https://raw.githubusercontent.com/websockets/ws/8.21.3/doc/ws.md) · [WebSocket 关闭码](https://www.rfc-editor.org/rfc/rfc6455.html#section-7.4.1)

Agent 交付的文件正文只走按执行授权的 HTTP 通道，包括小截图。节点控制消息禁止内嵌文件字节或其 Base64。快照和长列表按页返回。所有超限持久事件按 [NODE-D17](event-content.md) 先交付完整载荷，再提交引用。已确认对话正文沿用原消息号和可见范围。结果事件只携带文件引用，`received` 确认执行事件进度，文件收齐以平台校验后的 `fileRef` 为准。[分块、确认与恢复](file-transfer.md) · [D1 可见对话](../../entrypoints/d1-workbench-architecture.md)

## 终端与目录浏览

用户手动打开终端、选择项目工作区或预览文件时，浏览器经平台访问实际 Node。打开时绑定已登录用户、环境及该环境中的路径。Node 核实目录，按目标能力提供交互终端、目录列表和所请求文件的读取。容器只返回自身可见的目录与挂载。用户可以在没有 Agent 执行或业务任务时打开这些面板。[工作台交互](../../entrypoints/d1-conversation-environment.md)

终端数据通过[独立双向连接](../../entrypoints/d1-interactive-terminals.md)传输，控制连接只协调终端生命周期。目录列表可分页，文件正文走有范围的 HTTP 读取。预览只为本次读取提供内容，正式提交附件或成果才走 NODE-D15 的固定输出交付。

## 网页语音传输

网页录音采用独立的临时 HTTP 传输。控制连接协商 `local-speech-v1`，按对话发出已签名的单次请求，关联录音长度、摘要与到期时间。Node 主动连接时向平台读取录音，平台主动连接时向 Node 上传。双方在断线或取消时结束本次请求，清除临时录音。录音与转写使用规则见 [D3](../../entrypoints/d3-voice-and-devices.md)。

## 重复、断线与撤权

1. 平台先保存派发意图再发送。Node 按绑定平台和 `commandId` 去重，相同指令回原回执；同号内容不同则拒绝。重复开始同一个 `executionId` 时查询原执行。
2. 持久事件重复只应用一次。若平台已收到序号 7 和 9，只确认到 7，补回 8 后再推进到 9。Node 本地文件和平台内容各用自己的标识，跨端引用要验证来源与访问权限。
3. 重连先重新认证、核对原执行和当前授权，按连续位置补发。若历史已不可补，从授权快照恢复已知状态，并标明缺段。对于已经可能发生的外部动作，优先核对外部结果；查不清则保留“待核对”，交用户处理。
4. 撤权、拒绝批准或节点解绑后停止新的未授权工作。已发出的动作回报实际结果；Node 离线时平台保留取消意图，重连后核对。协议和业务记录只带必要凭据引用，模型或工具秘密通过既定的专门路径交付。

例如 Node 已执行指令 C，回执在途中丢失。平台重发 C 时 Node 返回原执行 E 的已知状态。若进程在外部动作后中断、无法判定结果，则双方只核对 E。不会因为通信重试再发起一次业务操作。

骨架阶段用[模拟 Node](../../core/b8-evaluation/simulated-node.md)在这条协议上回放丢回执、重连及乱序补段，再用真实 Node 和 DSH 验收一次需要批准的动作。[工程骨架验收](../a7-skeleton-milestone.md)
