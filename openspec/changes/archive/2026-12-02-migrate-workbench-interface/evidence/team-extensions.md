# M04、M06 各团队的安装记录

应用与技能的现行入口见[团队操作指南](../../../../../docs/teams/extension-preparation.md)。下文保留前期插件原型的截图和回执。默认安装撤下插件入口后的复验见[平台和工作台验证记录](../../2026-12-02-integrate-community-backend/verification.md#2026-11-29--默认安装的团队插件入口)。

## 本轮市场里的团队应用和技能

Firefox 在「市场 → 应用 → 已安装」打开技能安装清单。设备组甲和乙各有一份待准备程序的「盘点核对」，只有甲另有一份内容已就绪的技能。按状态和团队筛选后打开详情，核对到乙自己的固定程序；从甲的技能详情返回，原搜索词和筛选仍然有效。应用目录里用键盘打开乙的同名应用，再返回时，焦点仍在乙的条目。[桌面](skeleton-screens/current-team-skill-directory-desktop.png) · [窄屏](skeleton-screens/current-team-skill-directory-narrow.png) · [浏览器与平台回执](../../../../../tests/community/team-application-skill-directory.test.mjs)

2026-11-29，390 像素宽的技能目录把名称和团队信息挤在同一行，“设备盘点步骤”只露出前几个字。按原技能安装清单的排法分两行显示后，Firefox 在桌面和窄屏均能读到名称和下方的团队来源。团队应用、技能和另建版本三项联验在 macOS 和独立 Ubuntu 各通过 3/3。版本预览的两张新截图与此前留存的图逐字节相同。[版本核对](team-package-editions.md)

### 在另一会话准备技能

2026-11-29，在 Firefox 把安装状态筛到「已安装」，从另一登录会话给甲团队采用一份固定版技能。修复前，平台已返回甲团队的安装编号，原页面仍停在「没有匹配记录」。现在原页收到平台变更通知后显示甲的技能，并保留原筛选。输入乙团队的安装记录号能找到乙自己的「盘点核对」。从另一请求上传乙的固定程序后，该行从「待准备程序」变为「程序已登记，待核对运行条件」，搜索框仍是原编号。

同一固定程序被两个请求同时提交时，两次均取得核验回执，安装清单只收到一次变更。macOS 联跑技能与应用目录、固定程序许可和团队市场，共 9/9 通过（365 秒）；独立 Ubuntu 从重建的平台和工作台复验前两个文件，5/5 通过（231 秒）。[目录的跨会话用例](../../../../../tests/community/team-application-skill-directory.test.mjs) · [并发提交和许可回执](../../../../../tests/community/skill-program-permissions.test.mjs)

### 同一版技能从哪个团队打开

在 Firefox 中让甲、乙两队采用同一份本地技能，用键盘从乙的安装记录打开固定版。刷新详情后选择「返回市场」，修复前键盘焦点丢失。现在从同一记录返回时，浏览器仍保留「已安装」筛选和搜索词，焦点回到乙的条目。另从乙的配套程序进入团队资源页，后退并关闭程序详情后也回到乙的安装记录。直接从市场搜索本地技能，刷新并关闭详情后，焦点回到原搜索结果。

macOS 重建工作台，串行验收本地技能导入、市场目录导航及团队应用与技能目录，共 5/5 通过，用时 109.5 秒。独立 Ubuntu arm64 重建工作台，复验本地技能和团队目录，3/3 通过，用时 81.4 秒。[两队采用同一固定版](../../../../../tests/community/team-application-skill-directory.test.mjs) · [本地技能的导入与目录返回](../../../../../tests/community/local-skills.test.mjs)

### 同名应用的读取与重试

2026-11-30，分别为甲、乙两队的「远程备注」绑定不同合成连接。在 Firefox 中从乙的目录条目打开，依次模拟应用详情和连接设置各一次 HTTP 503。修复前详情显示错误，键盘找不到重试按钮。修复后可以在原抽屉用键盘重试两次，只看到乙的连接地址。刷新并返回目录后，原筛选及乙条目的焦点仍然保留。[浏览器回归](../../../../../tests/community/team-application-skill-directory.test.mjs)

macOS 与独立 Ubuntu arm64 分别重建工作台，串行运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/team-application-skill-directory.test.mjs tests/community/custom-mcp-applications.test.mjs`，均通过 2/2。第二个用例同时复验了连接变更预览、受影响的授权及过期预览的拒绝。

### 一版技能的使用位置

基准 `61192a3b` 的 `RealSkillInstallations.tsx` 列出原生安装的行业引用计数和记录编号。新版沿用原组件的列表与样式，从固定版详情按团队显示已绑定文件的使用位置。点击团队名打开该团队的资源。平台的 `GET /api/skill-library/{id}/uses` 在一次数据库读取中取得总数和当前页。尚未绑定的声明与同名的另一版本单独核对。

| 视口      | 原使用关系（合成引用）                                 | 新版使用关系（51 处中的尾页）                         |
| --------- | ------------------------------------------------------ | ----------------------------------------------------- |
| 390 像素  | [原版](skeleton-screens/original-skill-usage-390.png)  | [新版](skeleton-screens/current-skill-usage-390.png)  |
| 1280 像素 | [原版](skeleton-screens/original-skill-usage-1280.png) | [新版](skeleton-screens/current-skill-usage-1280.png) |

在 Firefox 中先交付同名旧版的答复，再在第二页交付第一页的答复，两次均显示读取错误，正确答复恢复后可翻页和打开原记录。匿名读取返回 401，员工视角返回 403；另一版的使用团队和仅声明目录的团队均未计入。[工作台与平台用例](../../../../../tests/community/skill-edition-usage.test.mjs)

一支团队先从团队包取得声明，再补上本地技能文件，修复前已打开的页面一直显示 51 处。修正后，从两笔并发准备请求绑定同一固定版，平台只追加一条变更，原浏览器看到 52 处。macOS 重建后串行复验技能导入、采用、任务工具和团队目录，6/6 通过（208 秒）；带截图的浏览器专项另通过 1/1。独立 Ubuntu 重建后也核对了 51 处分页、错误答复及并发绑定后的更新。拆出公共测试夹具后，独立 Ubuntu 复验 3/3 通过（150 秒）。macOS 同组三项中两项通过，跨部署采用用例超过 95 秒；沿用原时限单独复验，通过 1/1（46.7 秒）。超时原因尚未确定。

## 历史插件原型的界面与回执

在基线 `61192a3b` 的工作台打开「市场 → 应用 → 已安装 → 应用安装记录」，在同一浏览器和视口通过独立工作台走同一条路径。源页面由 `MarketPage`、`MarketPluginInstallations` 和 `RealSkillInstallations` 构成。新页面从平台读取记录。[新工作台页面](../../../../../packages/teloa/workbench/src/client/extensions/MaintenancePage.tsx)

| Firefox 视口 | 原版空列表                                                            | 新版空列表                                                           | 新版有记录                                                                  |
| ------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1280 × 880   | [原页面](skeleton-screens/original-team-extensions-empty-desktop.png) | [新页面](skeleton-screens/current-team-extensions-empty-desktop.png) | [团队扩展详情](skeleton-screens/current-team-extensions-detail-desktop.png) |
| 390 × 844    | [原页面](skeleton-screens/original-team-extensions-empty-narrow.png)  | [新页面](skeleton-screens/current-team-extensions-empty-narrow.png)  | [团队扩展详情](skeleton-screens/current-team-extensions-detail-narrow.png)  |

截图按「已安装」页面边界取景。窄屏均为 390 × 559，桌面原版为 1040 × 562，新版为 1040 × 560。标题、返回按钮、两枚页签、刷新和浏览入口在对应位置。空列表文案具体说明当前是否有团队采用平台扩展。

## 在两支团队复验

- 同一包分别建立甲、乙两支团队。相同扩展的资源实例、使用位置分属各团队，定义和制品的两份摘要可以分别核对。以甲团队的资源号访问乙的详情返回 404。
- 从市场进入设置，给甲的环境配对并连接脚本化 Node，观察到上线、离线及刷新后的离线状态。乙继续显示尚未配对。两边的加载状态均为待核对。尝试从普通资源启停入口开启扩展，平台返回 409。
- 在技能页签只给甲采用固定版目录，用「已安装」找到该版本并读取正文。返回后搜索和状态筛选保留。切换筛选后打开乙的待准备技能，目标是乙自己的团队资源。
- 应用视图能找到团队名下的 HTTP、远程 MCP 和本地 MCP 定义。远程 MCP 打开所属团队的连接设置，本地程序打开对应团队资源。打开安装记录再返回，仍停在应用的「已安装」视图。
- 对 51 个团队扩展连续取两页，合计 51 个不同的实例。未登录、伪装员工和无效游标分别得到 401、403、400。

Firefox 和真实平台接口验收（`9fd83e0d:tests/community/team-extensions.test.mjs`）覆盖上述操作。Node 在此用例中只报告自己的连接状态。当时目标扩展的安装、加载、启停和菜单列入 R07.3，后续范围以[A5 的决定](../../../../../docs/architecture/foundation/a5-extension-isolation.md#本轮交付范围)为准。

## 验证命令

- `pnpm test:team-preparation` 通过 12 项。首次全并发运行时，原有的创建 MCP 应用浏览器用例等待手动表单超时。该用例单独通过后，按仓库其他浏览器套件的方式限制为最多同时运行两个测试文件，完整重跑通过。
- `node --test --test-concurrency=2 tests/community/component-status.test.mjs tests/community/team-export.test.mjs tests/community/resource-drafts.test.mjs tests/community/local-skill-adoption.test.mjs` 通过 8 项，覆盖组件状态、导出、草案与技能采用。
- `pnpm --filter @teloa/workbench --filter @teloa/platform typecheck`、`pnpm --filter @teloa/protocol exec tsc --noEmit` 和 `pnpm check:workbench-sources --row M06` 通过。
- `pnpm check:quality` 检查本批 38 个文件，`openspec validate --all --strict` 通过 5 项。变更文档的 250 处相对链接和锚点均可解析。

## 固定版本的扩展原件

Firefox 从「设置 → 平台扩展」在甲团队上传一份真实的合成 npm 格式 `.tgz`，再下载并按字节比对。乙采用同一版本仍显示待提供文件。读写错误的资源版本、内容摘要、未登录或员工预览都被拒绝。更改已存原件的字节后，设置页显示损坏并收起下载；并发提供两次正确原件，仍使用原文件号。所有这些状态均可在 Node 离线时核对。DSH 的加载状态须由执行环境另行报告。

2026-11-25，扩展原件、技能程序文件、员工脚本许可及技能采用联跑 9/9 通过，用时 2 分钟。共享协议与平台构建、工作台构建、平台及工作台类型检查通过。两个团队与实际文件（`9fd83e0d:tests/community/team-extensions.test.mjs`） · 当时的操作见 `f7098ce3:docs/teams/extension-preparation.md`「准备固定版本的扩展包」。

## 扩展许可及跨设备回执

2026-11-25，桌面 Firefox 给甲组的固定版扩展授予运行许可，平台保存后截断 HTTP 回应。另一台 390 像素宽的 Firefox 通过工作台事件看到这份授权并撤销。桌面刷新后按原请求找回第 1 次决定，当前许可仍为撤销。另一次请求在到达平台前中断，查询原请求得到空回执，用户点击重试后按原编号生成一条决定。乙组采用同一制品时，仍须在自己的 Node 单独获准。两端及权限接口（`9fd83e0d:tests/community/extension-permissions.test.mjs`） · [宿主撤销](../../2026-12-02-integrate-community-backend/verification/isolated-dsh-extensions.md#平台许可与宿主撤销)

扩展许可、团队扩展准备及技能程序许可三份测试共 8 项通过，耗时 1 分 45 秒。增加投递前中断、按原编号重试以及匿名和员工身份读取检查后，许可专项 2/2 通过，用时 25 秒。当时的操作见 `f7098ce3:docs/teams/extension-preparation.md`「在配对环境中确认扩展许可」。

市场和设置的「实际运行」均从团队固定版安装读取。配对状态、许可决定和实际加载状态分别显示。读到宿主的结果或失去可信读口时，两处使用同一份状态映射。[受监督宿主的验收](../../2026-12-02-integrate-community-backend/verification/isolated-dsh-extensions.md#工作台读取受监督宿主)

在关闭热加载的 DSH 宿主中，从设置页点「停用」，刷新后同一份安装仍分别显示启用选择与实际运行状态。[设置页实拍](skeleton-screens/current-extension-restart-pending.png) · [使用入口和旧调用的核对](../../2026-12-02-integrate-community-backend/verification/isolated-dsh-extensions.md#停用后等待重启)

## 无事件流时读取扩展管理页

2026-11-28，在 Firefox 关闭事件流，保留已打开的团队扩展详情。从另一端修复已损坏的扩展原件，暂扣平台查到新状态的响应，再连续让标签页回到前台。改动前平台收到两次详情读取，前一次被页面取消。修正后只收到一次。放行该响应，原页重新显示下载入口，取回的字节与修复后的原件相同。收到明确的许可或宿主状态变更时，页面仍立即重新核对。浏览器用例（`9fd83e0d:tests/community/team-extensions.test.mjs`）

工作台构建和类型检查通过。用这份构建串行运行团队扩展、许可、宿主状态及真实 Docker 宿主四份测试，10/10 通过，用时 149 秒。另一个已登录的浏览器能看见撤权，关闭热加载的宿主在停用后继续回报实际运行状态，旧使用地址拒绝新调用。双设备许可（`9fd83e0d:tests/community/extension-permissions.test.mjs`） · 真实宿主（`456e9e7c:tests/community/extensions/isolated-host.test.mjs`）

## 从原团队和原页读取安装清单

2026-11-28，Firefox 在甲团队的筛选下收到平台对乙团队的真实答复。修复前可以在甲的列表中打开乙的同名扩展。平台现在随安装列表返回团队筛选及本页起点。市场和设置核对这两个值，也核对每行所属团队。目标不符时，列表给出原地重试入口，错误的空页也不会显示成「还没有团队采用的平台扩展」。

实测依次交付乙的列表、筛选写甲但内容仍属乙的列表，以及页起点不符的空列表。三次均未显示乙的入口，恢复正常答复后可打开甲的扩展。另让已打开的甲详情在刷新时收到平台实际返回的 404；地址继续指向甲，页面显示缺失。安装、制品和授权回归 4/4 通过，用时 84.2 秒；加入详情消失场景后，单独复验通过，用时 17.0 秒。两团队的安装目录与详情（`9fd83e0d:tests/community/team-extensions.test.mjs`） · 授权与停用（`9fd83e0d:tests/community/extension-permissions.test.mjs`）

## 从扩展详情回到原安装条目

2026-11-28，Firefox 从已筛选的安装目录用 Enter 打开团队扩展，原页面打开了详情，但键盘焦点没有落到返回入口。修正后，市场和设置用同一套键盘导航，按团队、安装实例和目录地址找回原条目。在桌面先从市场进入甲团队的扩展，转到设置、刷新，再返回市场，焦点回到甲的同名条目。在 390 像素宽的设置页浏览 51 条同名安装记录，从第二页打开唯一一条，刷新详情后用 Enter 返回。浏览器仍在原页，焦点落在原条目，再打开取得相同安装号。

macOS 运行团队扩展接口与 Firefox 两项验收，2/2 通过。Ubuntu 串行运行团队扩展和市场目录返回，共 3/3 通过。两套运行均零跳过。安装目录的键盘操作（`9fd83e0d:tests/community/team-extensions.test.mjs`） · [市场条目返回](../../../../../tests/community/market-directory-navigation.test.mjs)

## 详情读取期间更换运行许可

2026-11-28，在固定版本的扩展详情中回放一份交错的响应：团队和版本正确，使用入口带有另一笔许可号，本次响应没有该运行许可。修复前的独立工作台未能显示读取错误。新版按详情契约核对版本、环境、Node、制品摘要和许可号。读到不匹配的响应时，设置页提供「重试」，收起使用入口、启停按钮和制品表单。Firefox 重读原接口后，本人仍可上传、核验及下载原团队的制品。浏览器复验（`9fd83e0d:tests/community/team-extensions.test.mjs`）

在平台持有原准备许可的详情读取期间，让另一请求签发运行许可并接上新的宿主，再交付第一份响应。实测第一份回执保留原许可，宿主状态为「待核对」，没有使用入口或启停操作。重新读取才能看到新许可和运行中的宿主。此项 PostgreSQL 与平台接口用例单跑 1/1 通过。两个请求的时序（`9fd83e0d:tests/community/extension-observations.test.mjs`）

## 重试时暂扣后台读取

2026-12-01，Ubuntu 的 `5cd18a31` 整轮第 395 项已看到错误提示，但等不到「重试」按钮。旧用例在一次 503 后立即放行后续请求，后台刷新可以先恢复页面。新版用例先确认提示已显示，等 Firefox 用 Enter 激活原处的「重试」才放行后续读取。应用详情与连接设置各走一遍，仍须读回所选团队的连接并在返回时恢复原条目焦点。macOS 和独立 Ubuntu arm64 各通过 1/1，用时 38.0 秒和 42.5 秒，零跳过。[浏览器用例](../../../../../tests/community/team-application-skill-directory.test.mjs)
