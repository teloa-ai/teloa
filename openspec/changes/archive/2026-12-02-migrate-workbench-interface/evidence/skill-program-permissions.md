# M04 团队固定版技能程序

原工作台的 `SkillProgramPermissionPanel` 在技能安装详情里显示固定版本、程序运行许可和运行节点条件。新工作台沿用许可状态、授予、撤销、查看固定版本、刷新与原请求核对。用户从市场的技能安装记录打开实际采用该技能的团队，提供原件并核验后才能授予这版许可。执行目标未核实隔离时，详情显示原因。[操作说明](../../../../../docs/teams/extension-preparation.md#为团队准备技能程序) · [工作台组件](../../../../../packages/teloa/workbench/src/client/extensions/SkillProgramPermissionPanel.tsx)

| Firefox 视口 | 基准组件                                                          | 新工作台的实际团队                                                 |
| ------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1280 × 880   | [原许可面板](skeleton-screens/original-skill-program-desktop.png) | [团队技能详情](skeleton-screens/current-skill-program-desktop.png) |
| 390 × 844    | [原许可面板](skeleton-screens/original-skill-program-narrow.png)  | [团队技能详情](skeleton-screens/current-skill-program-narrow.png)  |

基准使用 `61192a3b` 中的组件、主题和样式，在隔离的浏览器预览中注入合成程序声明和已授权状态。新图使用 PostgreSQL、正式 HTTP 接口和实际登录的 Firefox，显示本人恢复原回执后的状态。基准图用于对照呈现，执行器验证单列在 [R07.3](../../2026-12-02-integrate-community-backend/tasks.md)。

## 实际验证

- 两个团队从同一份包采用同一程序。核验的文件、许可和回执绑定本团队的资源实例及版本。文件内容不符、媒体类型不符、旧版本、跨团队或员工身份的请求均被拒绝。两次同时提交相同原件只有一条登记。
- 本人下载的字节与原件完全一致。替换或删除平台上的原件后，详情报告损坏。本人仍可撤销已有许可。重新提供正确文件可以修复，原有撤销决定继续有效。
- 同修订的不同许可决定只有一个成功。重试已提交的许可请求返回原决定和此刻有效的决定。Firefox 分别在平台已提交但回执丢失、以及请求根本未到达两种情形下核对。后一种只查询原回执，许可修订保持原值。
- 准备原件或授予固定版许可后，员工的工具授权与团队程序执行状态各自独立。当前测试没有运行上传的程序。[真实数据库和浏览器用例](../../../../../tests/community/skill-program-permissions.test.mjs)
- `pnpm build:community-native` 后串行运行 `skill-program-permissions.test.mjs`、`team-extensions.test.mjs` 和 `local-skill-adoption.test.mjs`，5/5 通过。已采用的纯内容技能仍通过签名的 Node 工具读取。[安装目录](../../../../../tests/community/team-extensions.test.mjs) · [技能目录回归](../../../../../tests/community/local-skill-adoption.test.mjs)

## 在授权前查看真实程序声明

2026-11-25，通过正式市场页面选择数量甲组、上传固定版样本并核验。Firefox 显示了 `total` 的入口和“未声明应用操作”，以及 `stock` 的入口和 `sample/inventory · read`。再次查询两个团队的许可，均为空。换成未准备文件的乙组、旧版本、员工或未登录的请求时，平台分别返回 409、409、403、401。另一个团队号搭配甲组资源号返回 404。[工作台与 PostgreSQL 验收](../../../../../tests/community/skill-program-permissions.test.mjs)

同一组测试还校验了根目录不压缩 ZIP、带一层目录的 Deflate ZIP 和中文文件的原字节。空技能说明、缺失入口、重复脚本或摘要不符均不可用。四项用例通过，其中两项使用真实 Firefox；此处只验收打开、核验和授权。[归档读取](../../../../../packages/teloa/protocol/src/node/skill-archive.ts)

## 刷新期间撤销员工的脚本许可

2026-11-26，用 Firefox 暂停读取程序声明，在已经授权的 `total` 复选框上按下鼠标，等声明返回再松开。修正前，原控件在按下与松开之间换位，导致撤销操作没有发出。修正后，页面先列出已授权脚本，声明返回时补上其他可选项。原控件始终留在指针下，一次松手收到一次成功回执，原授权记录仍可核对。员工授权与固定版程序的五项回归全部通过，耗时 25.7 秒。[Firefox 与真实授权接口](../../../../../tests/community/employee-script-grants.test.mjs)

### 页面滚动期间松开鼠标

独立检出 `e9fd70aa` 的复验中，程序清单抵达后松开鼠标，平台没有返回撤销回执。能稳定复现的一种情况是，先在 `total` 许可上按下鼠标，等新脚本出现，再让员工档案滚动 64 像素，鼠标留在原地。脚本在列表中的位置没变，原来的松手操作仍未发出请求。[独立回归](../../2026-12-02-integrate-community-backend/verification/community-suite-and-workbench-receipts.md#独立检出-e9fd70aa-的九份失败文件复验)

控件现在使用工作台共用的鼠标按压处理。Firefox 实测同一手势只收到 `total` 的撤销回执。按下另一项 `stock` 后主动移开再松手，其授权仍然有效，随后按空格撤销，回执指向 `stock`。工作台构建、类型检查通过。员工许可与团队程序许可 3/3 通过，另将这段浏览器操作连续运行三次，三次均通过。[控件](../../../../../packages/teloa/workbench/src/client/employees/EmployeeProgramGrants.tsx) · [实际许可及回执](../../../../../tests/community/employee-script-grants.test.mjs)

## 公开详情里的团队执行器与历史回执

2026-11-26，Firefox 从真实安装详情先读到团队环境尚未配对。配对并点「刷新列表」，先看到尚未登记执行器；登记后，页面显示尚无已核验的回执。整个过程没有启动技能。许可、员工可用性与实时在线状态均不能从登记推断。[浏览器用例](../../../../../tests/community/skill-program-permissions.test.mjs)

在 Node 主连、平台主连两组验收中，平台对同一份版本的实际结果核验签名后，详情返回的时间与数据库首次确认时间相同。重复交回原回执不会刷新时间。另一团队采用相同版本、核验相同原件并登记同一执行器公钥，详情仍为空。撤销后再登记相同公钥，原团队的新登记也从空记录开始。[配对与回执用例](../../../../../tests/community/executor/paired-skill-authority.test.mjs)

执行 `pnpm build:community-native` 和工作台 TypeScript 检查。串行运行 `paired-skill-authority`、`employee-script-grants`、`skill-host-registration` 和 `skill-program-permissions` 四个测试文件，8/8 通过，耗时 101.6 秒。此处验证本人查看登记与历史结果，普通员工发起受管脚本的交付仍在 [R07.3](../../2026-12-02-integrate-community-backend/tasks.md)。

后续已从同一详情在 Firefox 核对当前执行器，分别看到只读、可执行及离线反馈。[工作台、宿主及协议验收](../../2026-12-02-integrate-community-backend/verification/team-executor-receipts.md#从工作台核对当前执行器)

## 从程序声明打开本团队采用的应用

2026-11-26，两个团队分别采用同一份固定版技能和两项应用。在甲组上传原件后，Firefox 的程序详情分别显示了应用声明为读取、声明为写入、此版未列出操作、本团队尚未采用应用。鼠标打开 HTTP 应用进入甲组的安装详情，键盘打开远程 MCP 应用进入甲组的连接详情。相同短名称但来源不同的应用没有混在一起，多个脚本共用的操作在接口中只返回一次。[浏览器与 PostgreSQL 用例](../../../../../tests/community/skill-program-permissions.test.mjs)

在乙组核验同一原件后，返回的安装编号属于乙组。两个团队的程序许可仍为空。未登录、员工身份、错配的团队与资源、错误版本或尚未核验文件依次返回 401、403、404、409 和 409。此处的读写标记取自应用定义，实际员工授权和动态 MCP 工具单独核对。[团队操作说明](../../../../../docs/teams/extension-preparation.md#为团队准备技能程序)

协议、平台和工作台构建通过，平台和工作台通过类型检查。固定版程序、员工授权、远程 MCP 工具清单和自定义应用四份测试共 7/7 通过，耗时 96.5 秒。

## 在员工设置核对应用及调用账号

2026-11-26，在 390 像素宽的 Firefox 中打开盘点员的固定版技能。同一脚本需要库存应用的两项操作。读取操作列出了已登记授权的账号，调整库存显示尚无授权记录，另一来源的同名应用显示本团队尚未采用。按 Enter 在原授权表单中预选库存应用，焦点回到应用选择器，工具和调用账号仍待选择。

换到另一名员工后，测试暂停了该员工授权清单的真实 HTTP 响应。等候期间没有显示前一人的账号，也没有断言此人缺少授权。收到响应后显示尚无记录。撤销盘点员的应用授权，再打开该员工，原账号随即移出。浏览器在上述操作中没有写入任何授权，固定版程序许可仍为空。[Firefox、团队账户与员工接口](../../../../../tests/community/employee-script-grants.test.mjs)

协议与工作台构建、工作台类型检查通过。员工授权、员工档案和固定版程序三份测试共 8/8 通过，用时 142.9 秒。[本人操作](../../../../../docs/teams/extension-preparation.md#为团队准备技能程序)

## 清单加载期间核对员工已有许可

2026-11-28，Ubuntu 的 `b689cb95` 整轮在员工档案刷新后未收到原许可的 GET 回执。另从实际平台暂缓返回该版本的脚本清单，按住「核对原程序许可请求」，等清单在按钮上方展开再松手。修正前，松手后等待 12 秒仍没有发出查询。

修正后，Ubuntu Firefox 查回的地址和回执都对应最初许可的请求号，核对期间没有 POST。另一名员工及另一团队均未取得授权。再撤销该员工的许可，仍能读回最初的回执，同时看到当前已撤销。员工脚本与扩展许可两份测试共 4/4 通过，用时 100.3 秒。[原回执与当前状态](../../../../../tests/community/employee-script-grants.test.mjs)

macOS 首轮完成上述回执核对，在后续刷新时等候 `load` 超时。将撤权场景改成只暂缓实际清单响应后，后两次 macOS 核对分别在初次选择程序和等候清单的复选框时超时，尚无该平台本轮的完整通过结果。
