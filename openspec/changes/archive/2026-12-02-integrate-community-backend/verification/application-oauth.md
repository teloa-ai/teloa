# 团队应用 OAuth 登录与调用

2026-11-25，在独立 PostgreSQL、Temporal、Teloa Node 和 Firefox 上用合成授权服务、业务接口和账号验证。[正式设计与使用方法](../../../../../docs/architecture/foundation/a5-application-oauth.md)

| 从哪里操作                       | 核对了什么                                                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工作台的团队应用详情 → OAuth 2.0 | 浏览器选员工账号、发现授权服务器、查看回调地址、登录、刷新页面并撤销。另选服务账号后，平台用客户端凭据取令牌及续期。浏览器存储中查不到密钥和令牌。                               |
| 平台授权回调与续期               | 按发起会话和发行者核对回调。已用回调不能再次交换令牌。并发请求共用一次续期，业务连接池占满时仍能取得本次访问令牌。续期中撤销或账号发生变化，等待者拿不到旧授权。                 |
| 当前固定版本的权限声明           | 登录页显示业务包声明的 scope。申请或签发的权限过多、缺少或重复时均会拒绝。同一组权限只调整顺序可用。续期新增权限会使该身份显示需重新登录。过长或缺少真实有效期的访问令牌均被拒。 |
| 团队 Node 读取远程 MCP 清单      | 只为员工登录时，目录读取不能借用员工授权。给这条连接单独授权后，配对 Node 取得短期令牌并读回工具。撤销后再查，业务服务没有收到请求。                                             |
| 采集和经批准的业务写入           | 独立采集账号恰好读取一条历史事实。员工使用自己的账号提议创建一条业务记录，本人批准前写入为零，批准后配对 Node 发起一次写入。                                                     |
| 团队内网的授权服务               | 使用本地 HTTPS 服务与临时证书。公网配置不会访问此内网目标；指定内网并附上匹配的 CA 后成功。另一调用身份未配置 CA 时仍拒绝连接。                                                  |

## 重跑

新授权用例 6/6 通过，远程 MCP、工单、采集与团队权限的相邻测试 6/6 通过，均无跳过或取消。初次浏览器验收发现表单组与调用身份选择器同名，已分别命名。窄屏和桌面使用独立 Firefox 上下文从正式入口读取同一份已保存身份。

在冻结安装后运行以下命令。测试自建授权服务器，显示的账号和截图数据均为合成样本。

```sh
pnpm build:community-native
node --test --test-concurrency=1 tests/community/application-oauth{,-tls,-work,-browser}.test.mjs
node --test --test-concurrency=1 tests/community/{remote-mcp-inventory,remote-mcp-actions,work-actions,node-collection,team-access}.test.mjs
pnpm check:workbench-sources --row S04
```

[平台身份与并发续期](../../../../../tests/community/application-oauth.test.mjs) · [匹配的证书](../../../../../tests/community/application-oauth-tls.test.mjs) · [采集及批准后的写入](../../../../../tests/community/application-oauth-work.test.mjs) · [工作台操作](../../../../../tests/community/application-oauth-browser.test.mjs)

## S04 原界面与迁移页面

基准来自 `61192a3b` 的 `ApplicationOAuthEditor`、`ApplicationOAuthLoginFields` 和 `ApplicationAccessPanel.module.css`。原图在独立 Firefox 中打开实际组件。迁移图从登录后的工作台进入，新增的团队、连接和调用身份选择器决定本次授权的归属。权限范围由当前应用提供，登录页只显示声明值。

| Firefox 视口 | 原组件                                                                                                                    | 当前工作台                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1366 × 900   | [原编辑器](../../2026-12-02-migrate-workbench-interface/evidence/skeleton-screens/original-application-oauth-desktop.png) | [团队调用身份](../../2026-12-02-migrate-workbench-interface/evidence/skeleton-screens/current-application-oauth-desktop.png) |
| 390 × 844    | [原窄屏](../../2026-12-02-migrate-workbench-interface/evidence/skeleton-screens/original-application-oauth-narrow.png)    | [窄屏登录状态](../../2026-12-02-migrate-workbench-interface/evidence/skeleton-screens/current-application-oauth-narrow.png)  |

团队应用 OAuth 的授权与业务调用使用本地合成服务验证。对特定外部发行者的兼容性以该服务实际支持的授权方式为准。

## 一小时边界与工作台提示

2026-11-26，使用本地授权服务和团队 Node 运行 OAuth 平台、TLS 和 Firefox 三个测试文件，共 5/5 通过。签发 3600 秒且范围符合时可登录，3601 秒和未声明有效期均被拒。工作台收到两小时令牌时显示调整授权服务及声明有效期的提示。本人更正服务再登录后，平台显示实际连接的账号。[令牌边界](../../../../../tests/community/application-oauth.test.mjs) · [设置页重试](../../../../../tests/community/application-oauth-browser.test.mjs)

### 续期之后找回原因

用团队应用的两个身份分别做了续期。员工的令牌缺少有效期时，平台拒绝交付。原工作台重新打开该身份只显示「需要重新登录」。本次修正后，Firefox 刷新页面仍显示调整授权服务器的具体原因。切到同应用的另一身份时提示消失，回到员工身份时可以找回。重复取用没有再次向授权服务器续期。撤销后提示清除。

在连接身份原本可读工具目录的情况下，授权服务改为签发 3601 秒的令牌。配对 Node 的目录检查结束并报告缺少可用凭据，外部应用收到的调用数没有增加。重新签发 3600 秒令牌并登录后，同一连接重新从实际目标取得目录，原提示清除。平台只给对应身份保存固定原因码。该字段由业务库第 127 次迁移加入。[团队身份和配对 Node](../../../../../tests/community/application-oauth.test.mjs) · [设置页](../../../../../tests/community/application-oauth-browser.test.mjs)

运行 `node --test --test-concurrency=1 tests/community/application-oauth*.test.mjs tests/community/remote-mcp-inventory.test.mjs`，7/7 通过，用时 43 秒，包含 HTTPS 信任、采集及获批业务调用。平台和工作台构建、工作台类型检查通过。

### 核对授权服务原样返回的秒数

使用本地合成授权服务返回 `"2 hours"` 时，修正前的登录回调返回了 200。修正后平台先读签发响应中的有效期，再由 OAuth 客户端核对令牌和身份。带单位的值、数组、小数、空值、缺失或 3601 秒均不能完成登录，原先已撤销的身份仍为已撤销。纯数字字符串 `"3600"` 可以采用。后台续期遇到带单位的值时，同一调用身份显示调整授权服务的提示，团队 Node 发往合成业务服务的请求数保持不变。HTTPS 下的服务账号同样拒绝带单位的值，改为 `"300"` 后通过。[登录和续期](../../../../../tests/community/application-oauth.test.mjs) · [服务账号](../../../../../tests/community/application-oauth-tls.test.mjs)

`pnpm --filter @teloa/platform build` 成功。重跑上述 OAuth 与远程 MCP 目录验收，7/7 通过，用时 78 秒，零跳过、零取消。

另从签署提交 `a78a9373` 制作源码归档，SHA-256 为 `cd13a092b6a603edf85a84396eb1a6d7908aba9d1885b8d5d2724b368f124636`。在解压目录离线安装、构建，测试环境从归档读取平台、Node 和工作台。浏览器登录、HTTPS、续期、授权范围与 MCP 目录六项通过，用时 117 秒。另跑采集与获批业务调用，一项通过，用时 14 秒。授权服务、业务数据和账号均来自隔离测试。[OAuth 端到端用例](../../../../../tests/community/application-oauth-work.test.mjs) · [浏览器登录](../../../../../tests/community/application-oauth-browser.test.mjs)

### 续期完成时再次核对有效期

2026-11-27，合成授权服务签发 4 秒的访问令牌，并轮换只能使用一次的刷新令牌。用另一个 PostgreSQL 事务锁住这个账号，确认保存操作正在等待，待令牌过期后释放锁。修正前调用方仍取得了过期的令牌。修正后，平台保存轮换后的凭据，在实际交付前拒绝过期令牌。下一次调用仍能用新凭据续期并获得有效令牌，两次请求各续期一次。[复现用例](../../../../../tests/community/application-oauth.test.mjs)

平台构建和类型检查通过。按上述串行命令复查 OAuth 和远程 MCP 目录，共 8/8 通过，用时 74 秒，零跳过、零取消。

### 系统时钟回拨期间的续期

2026-11-28，在 Ubuntu arm64 整轮和单项复验中，合成授权服务发出的四秒令牌在数据库行锁释放后仍被交给调用方。记录两种计时后复现：等待经过 4,001 毫秒，系统时间只前进 3,168 毫秒。原检查因此误以为令牌还剩约 0.6 秒。随后在测试中固定系统时间、让真实等待继续，原实现再次失败。

平台从发起授权请求时同时计算系统时间和单调时钟下的到期点，按两者中较短的剩余时间核对新令牌。写入数据库前也按剩余时长折算到期时间。锁释放时已过期的访问令牌被拒，轮换后的刷新凭据仍保留，下一次调用凭该凭据成功续期。[授权服务响应](../../../../../packages/teloa/platform/src/domains/application-oauth/provider.ts) · [令牌交付](../../../../../packages/teloa/platform/src/domains/application-oauth/grants.ts)

在 macOS 和独立 Ubuntu 各运行四份团队应用 OAuth 测试文件，各 8/8 通过，覆盖登录、续期、私有证书、员工调用及只允许平台主动连接的团队。两边另在固定系统时间的场景读回数据库，确认保存的访问令牌已到期、旧令牌没有交出，均通过。[回归用例](../../../../../tests/community/application-oauth.test.mjs)

## 登录结果暂时读不到时核对原授权

2026-11-27，在窄屏 Firefox 里完成一次团队应用登录后，单独让工作台读取该次授权结果的 GET 返回 503。原界面结束等待，无法从原操作重新核对。修复后表单保留本次查询，已提交的客户端密钥框为空。用键盘选择「重新核对本次登录」，请求仍指向同一授权。授权服务只换取一次令牌；两小时的令牌被拒绝，原表单显示一小时时限的设置提示。

下一次明确登录时，授权服务签发一小时的令牌并保存身份。让该次状态查询返回与过期回执一致的 404，工作台重新读取所选身份，显示已连接的账号。两次由本人发起的登录总共两次换取令牌。此项模拟了查询失败和查询期限结束，回调、令牌签发、身份保存、续期及撤销均使用真实平台和本机合成授权服务。[浏览器和调用次数](../../../../../tests/community/application-oauth-browser.test.mjs)

与连接的 CA、账号和范围、获批调用、续期及工作台词表合跑，8/8 通过，用时 54 秒，零跳过、零取消。

## 只有平台能连入团队 Node

2026-11-27，用同一份合成仪表应用分别配对主动连接的团队 Node 和只开放监听地址的团队 Node。旧实现中后者可以领取任务，但无法协商业务调用。现在两者均能在本人批准后，以获准员工的账号办理一次写入；采集账号只读取历史。授权服务签发的访问令牌有效期为 300 秒。[双向连接验收](../../../../../tests/community/application-oauth-work.test.mjs) · [领取调用输入](../../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#监听团队-node-领取已批准的应用调用)

监听场景只登记 Node 自己的地址。批准前没有凭据领取。把领取请求关联到另一执行时，平台明确拒绝，未交付加密输入；原执行分别使用两个一次性地址领取写入和核对所需的输入。测试核对了控制消息和传输正文，其中均未出现测试账号的访问令牌、刷新令牌或客户端密钥的明文。合成工单服务收到写入后断开连接；其日志记录了同一员工的一次 POST 和按原操作号发起的一次 GET，平台按原业务操作读回该单号。

OAuth、专用 CA、两种配对方向与监听任务合跑 8/8 通过，用时 103 秒。增加错配执行和两笔加密传输的检查后，两个应用调用场景均通过，用时 38 秒。上面的回执取自 HTTP 业务应用。已登记的远程 MCP 工具另有[监听连接实测](remote-mcp-actions.md#换成监听连接后核对原操作)。[令牌及续期](../../../../../tests/community/application-oauth.test.mjs) · [监听的员工任务](../../../../../tests/community/listening-work-turns.test.mjs)
