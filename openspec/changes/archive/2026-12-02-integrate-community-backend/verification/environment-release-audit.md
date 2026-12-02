# 2062c129 的执行环境与能力验收

按 [执行环境与能力绑定](../specs/environment-capability-binding/spec.md) 的 5 项要求、57 个场景核对发行候选。`2062c129` 与 `cf92ae44` 的产品源码一致。浏览器与平台的常规回归单独计数，隔离执行器使用 CI 的独立测试入口和正式源码包构建的镜像。[冻结源码和编译产物](community-suite-release-candidates.md#2062c129-的整轮测试源码) · [发行镜像](community-source-package.md#cf92ae44-的发行包复验) · [CI 执行器验收](../../../../../.github/workflows/ci.yml)

## 本轮复验

macOS 从冻结源码使用 `node --test --test-concurrency=1 --test-reporter=tap` 串行运行环境选择、真实 DSH 私人文件工具、终端、文件树、侧聊和工具过程的 8 个测试文件，18/18 通过，零失败、跳过或取消，用时 344 秒。终端耗尽接收窗口时，六个 Firefox 标签页继续共用一条事件流，另一页仍可发送消息、办理批准。切换后，原终端和文件页签保留各自的环境与固定版本。

另用同一构建复验组件状态、本地模型和 Office 的 4 个测试文件，7/7 通过，零失败、跳过或取消，用时 164 秒。包含 Firefox 中断预览后按原版本重试，以及监听 Node 对 PDF 和原件各分块的签名核对。

同一冻结候选的 macOS 与独立 Ubuntu 整轮中，OAuth 的第 6 到 13 项均通过。第三方网页识别使用已归档的合成录音实测，本轮使用项目内的合成应用核对，不再次调用第三方服务。

### 执行器套件与预检修复

在 `2062c129` 的冻结检出使用正式源码包的四个 `cf92ae44` 镜像，运行 `node --test --test-concurrency=1 --test-reporter=tap packages/teloa/tool-executor/tests/*.test.mjs tests/community/executor/*.test.mjs`。首轮 45 项中通过 44 项、失败 1 项、零取消或跳过，用时 736 秒。Compose 中显式接入执行器、受管 CLI、stdio MCP、脚本的 HTTP／远程 MCP 写入及原回执查回均通过。

失败项是执行器预检。冻结构建单跑仍可复现。预期缺少应用回调时启动次数为零，实际为一。新版 Node 在本次不提供回调时于同机 WebSocket 握手标明，执行器因此拒绝进入容器启动和本次回执登记。重建协议、Node、适配器和执行器后，`node --test --test-concurrency=1 --test-reporter=tap tests/community/executor/skill-permit.test.mjs` 在 macOS 和独立 Ubuntu 均通过 7/7，零失败、取消和跳过。Ubuntu 在原冻结构建的临时副本中逐项核对并替换三份更新的 JavaScript，SHA-256 与 macOS 构建一致。用例中的三种无效输入均不启动容器、不预留回执。[实际回归](../../../../../tests/community/executor/skill-permit.test.mjs) · [本地运行连接](../../../../../packages/teloa/tool-executor/src/run-listener.ts)

macOS 用修复后的产物串行运行 `employee-scripts`、`skill-applications` 和 `skill-local-applications`，10/10 通过，零失败、跳过或取消，用时 356 秒。两种连接方向均验证了独立计算、已获授权的 HTTP／远程 MCP 写入和回查，以及固定版 CLI 和本地 MCP 读取。Ubuntu 在上述临时副本另验远程 MCP 原回执和本地 CLI／MCP 两项，2/2 通过，用时 82 秒。首次建立临时副本时遗漏发行团队包目录，团队预检返回 500；补齐同一冻结源目录后才进入两条正式操作。保存首次输出。修复后整组 45 项和同版安装镜像尚待按新候选复验。

## 受管应用的固定程序，9 个场景

- 导入与导出固定版本、相对入口和两个摘要。拒绝浮动版本、非法路径、错误摘要和远程应用附带本地程序。锁文件按依赖版本和摘要核对，可下载并用相同原件修复。[团队定义与原件](managed-application-programs.md) · [编排与导出](../../../../../tests/community/managed-application-programs.test.mjs) · [锁文件测试](../../../../../tests/community/application-dependency-lock.test.mjs)
- 应用详情分别读取当前配对、登记、隔离检查、本次许可和该固定版本回执，核对撤销和重新登记。许可绑定定义、身份及修订，原请求可读回，切换设备后按当前有效许可办理。[执行器核对](managed-application-programs.md#本人在应用详情核对执行器) · [许可、撤销和原回执](../../../../../tests/community/application-program-permissions.test.mjs)
- 受管 CLI 在隔离进程校验固定包、锁和参数。两种连接方向均核对实际员工、账号、原参数和签名回执。本地 MCP 在该员工和账号的会话内保存状态，另一个会话隔离运行，收回许可关闭进程。部署者提供的原件按锁离线安装，修复后再受理。[CLI 与部署者原件](managed-application-programs.md#从部署者提供的原件运行) · [固定版员工 CLI](../../../../../tests/community/executor/paired-employee-cli.test.mjs) · [员工 stdio 会话](employee-local-mcp.md)

## 固定版技能的员工授权，9 个场景

- 本人分别批准固定程序及指定员工的单个脚本。重授整版许可后，旧员工许可仍指向原修订。应用和操作按发布方与标识核对，两套账号的选择和员工权限可分别检查。丢失授权响应后只查询该请求。[员工授权视图](../../2026-12-02-migrate-workbench-interface/evidence/skill-program-permissions.md) · [员工脚本授权测试](../../../../../tests/community/employee-script-grants.test.mjs)
- 任务内调用按归属、固定版和两项授权发出单次许可。监听团队通过原配对传递许可，可信组件核对后启动容器。核对原调用复用原输入和宿主回执。执行器核对区分实际可运行、仅查回执和隔离未通过，旧协议和迟到答复分别检查。[监听团队许可](paired-skill-permits.md) · [真实隔离与回执](team-executor-receipts.md)
- 本机 pnpm 与 Compose 从空安装开始，默认没有可信执行器和通信卷。部署者为指定团队增加通信卷时，用原团队状态、工作数据及配对重建，重复准备保留原配置。两支团队分别核对登记和实际状态。执行器私有状态由部署者保管。[部署与装配](team-executor-installation.md) · [真实容器启动](../../../../../tests/community/executor/deployment.test.mjs)

## 团队应用 OAuth，6 个场景

- 平台按当前应用声明完成登录与续期，范围不一致即拒绝。业务服务可以位于团队内网；客户端密钥和刷新令牌留在平台。监听 Node 由原配对取得单次加密输入，并用同一员工账号核对未知写入结果。授权服务必须由平台访问，只有团队 Node 可达时提示检查或重登。[登录、续期与错误提示](application-oauth.md) · [监听 Node、员工账号与采集身份](../../../../../tests/community/application-oauth-work.test.mjs)
- 服务账号分别核对采集、目录及员工调用权限。令牌需有可确定的正整数有效期且不超过一小时。后台续期失败显示原原因，成功重新登录或撤销后清除。[每种调用身份](../../../../../tests/community/application-oauth.test.mjs) · [一小时边界及浏览器提示](application-oauth.md#一小时边界与工作台提示)

## 所选环境与交互资源，13 个场景

- 监听员工、团队工具和跨队交接分别核对任务、人员、固定版本和文件分块。中途撤权后停止提供内容。原报告和任务可重读相同回执。组件报告按配对和连接版本分开，旧 Node 不会让旧报告变为当前记录。[监听环境领取任务](listening-assigned-work.md) · [资料改稿及撤权](employee-dialogues.md) · [台账和内容技能](listening-task-tools.md) · [交接文件](listening-handoffs.md) · [组件状态回归](../../../../../tests/community/component-status.test.mjs)
- pnpm 本机与 Compose 分别复验环境、首次提示、宿主机配对及重启。对话中的业务上下文、执行 Node 和目录分别选择。切换后保留原操作的 Node、批准、终端和原对话记录。环境回执丢失时核对原请求，只有明确缺失才以原号重提。[同版正式安装](community-source-package.md#cf92ae44-的发行包复验) · [原终端与回执](../../../../../tests/community/interactive-terminals.test.mjs) · [环境和目录选择](../../../../../tests/community/conversation-environments-browser.test.mjs) · [跨环境访问与已确认历史](../../../../../tests/community/conversation-environments.test.mjs)
- 打开的文件页签继续关联原 Node 和源版本。断线或撤销后关闭失效内容。Office 在原 Node 生成预览，用 PDF 摘要和字体清单核对对应版本，下载保留原格式。旧协议仍可下载原件。[原文件页签](../../../../../tests/community/working-files-browser.test.mjs) · [Office 转换与传输重试](../../2026-12-02-migrate-workbench-interface/evidence/environment-office-preview.md)

## 实际调用的能力范围，20 个场景

- 私人助手来回切换配对环境时，真实 DSH 使用原账号和目录，模型凭据不进入 Shell。终端片段可发起无工具侧聊，关闭后从原对话重取，仅带回本人选择的文字。文件侧聊在解除配对后按照原授权拒绝。[主聊的真实工具](../../../../../tests/community/personal-environment-tools.test.mjs) · [侧聊网页](../../../../../tests/community/side-chats-browser.test.mjs) · [侧聊执行与读权](../../../../../tests/community/side-chats.test.mjs)
- 约定的隔离缺失时停止。远程 MCP 清单按团队和连接核对完整版，版本变化、失败、离线及迟到答复均按原状态处理。大清单经签名分块，核对时无工具调用。业务写入经本人批准，回执丢失后再连接只能向原目标核对，写权撤销后不得重发写入。[隔离边界](managed-tool-isolation.md) · [目录与分块](../../../../../tests/community/remote-mcp-inventory.test.mjs) · [真实写入及回查](../../../../../tests/community/remote-mcp-actions.test.mjs)
- 内容技能和文件目录均按正式团队的固定版绑定。独立安装需自行确认同摘要的原件，员工按需读取获准步骤和文件。带程序的固定版技能另验本团队原件、实际隔离和当前回执。[内容技能](task-skills.md) · [技能目录的采用和使用](local-skill-adoption.md) · [宿主执行器的证据](team-executor-receipts.md)
- 程序有独立脚本许可。应用账号唯一时自动选用，多个需本人指定。受管脚本已获许可时在团队环境内写入，不等待逐次批准。HTTP 或远程 MCP 回执不明时用原账号、编号和参数向同一目标查询。受管 CLI 和本地 MCP 的读取使用选定版本及账号，后者在相同授权范围内复用进程。[应用账号和实际写入](../../../../../tests/community/executor/skill-applications.test.mjs) · [本地应用读取](../../../../../tests/community/executor/skill-local-applications.test.mjs)
- 本地模型目录按所选环境及地址修订查询，离线、撤销和地址改变各自核对。MiniMax 只在本人明确选择已配置版本并完成录音时收到该段音频，取消、设置操作和旧凭据不触发识别。[本地模型](../../2026-12-02-migrate-workbench-interface/evidence/local-model-environments.md) · [可选网页识别](../../2026-12-02-migrate-workbench-interface/evidence/minimax-recognition.md)
