# 受管应用的固定程序

2026-11-26，以「样品计数器」CLI 和「样品查询台」stdio MCP 验证 C9 的应用定义。程序版本与应用资源版本分别保存。发布者声明程序包的 SHA-512、程序包内入口、固定启动参数，以及分发文件中依赖锁的位置和 SHA-256。[公共契约](../../../../packages/teloa/protocol/src/teams/application-program.ts) · [工作台入口](../../../../docs/teams/extension-preparation.md#核对应用要求的本地程序)

- 用 390 像素宽的 Firefox 导入含这两种应用的团队包，在「包含资源」核对名称、版本、入口、参数和两个摘要。打开预览后，团队目录仍为空。确认采用后，分别从两个团队资源的深链再核对同一版定义。程序说明沿用原工作台的面板和排版。[界面源码](../../../../packages/teloa/workbench/src/client/applications/ApplicationProgramNotice.tsx)
- 给发送团队单独配置一个调用账号，再下载实际导出文件，导入第二套空部署。两个程序定义逐字段一致。接收团队的账号列表为空，两个应用都显示还需准备程序。只改变其中一项声明的锁摘要、沿用原资源版本，准备页列出冲突，采用返回 HTTP 409。
- 对浮动或无效版本、错误摘要、越界路径、本机用户目录、凭据字段、运行授权字段及远程服务附带程序分别测试。被拒的文件在预览和采用时均返回 HTTP 422。已有未声明固定程序的 CLI 资源仍可预览。[接口与 Firefox 用例](../../../../tests/community/managed-application-programs.test.mjs)

此处核对的是固定版声明。执行所声明的 CLI、维持本地 MCP 授权会话，以及撤权后终止会话，分别属于 R07.3 的运行验收。

平台与协议构建、工作台类型检查和构建通过。串行运行 `tests/community/` 下的 `managed-application-programs.test.mjs`、`team-export.test.mjs`、`team-package-editions.test.mjs` 和 `custom-mcp-applications.test.mjs`，7/7 通过，耗时 2 分 11 秒。工作台源码清册覆盖 53 行，M04 已登记程序说明面板。

## 团队核对随附的 npm 锁文件

2026-11-26，在 390 像素宽的 Firefox 中为两个团队采用同一份应用。甲组在团队资源详情选择锁文件，看到两个固定版本的程序包，下载内容逐字节相同。将保存的原件损坏后刷新，页面提示重新提供原件，下载返回 HTTP 409。用原件修复后甲组恢复，乙组仍需提供文件。两次核验期间合成软件源收到零次请求。甲组的应用准备状态仍缺程序运行条件。[平台和 Firefox 用例](../../../../tests/community/application-dependency-lock.test.mjs)

未登录读取返回 HTTP 401，指定员工身份返回 403，借用另一个团队的资源号返回 404，替换声明摘要返回 409。错误文件和摘要正确但缺少必需依赖的文件均被拒绝。协议检查另覆盖嵌套及提升安装、可缺省的依赖和 peer、包外路径，以及带凭据的下载地址。[离线核验](../../../../packages/teloa/protocol/src/node/application-lock.ts)

串行运行 `tests/community/` 下的 `application-dependency-lock.test.mjs`、`managed-application-programs.test.mjs`、`team-extensions.test.mjs`，6/6 通过，耗时 1 分 34 秒。扩展设置和应用详情共用的文件选择、上传和修复也在这组验收中覆盖。

## 环境中的程序许可与原回执

2026-11-26，两个独立登录的 Firefox 分别以 1366 和 390 像素宽打开同一团队的 CLI 应用。桌面确认运行许可后丢失 HTTP 答复，窄屏读到许可并撤销。桌面重新载入后，取回原来的授予回执（第 1 次决定）和现行的撤销状态（第 2 次决定）。重新提交原请求也返回这两份记录。[浏览器与接口用例](../../../../tests/community/application-program-permissions.test.mjs)

另一个团队和同团队的 stdio MCP 应用各自从未授权开始。原件未核验、用锁文件摘要代替完整定义摘要、更换资源版本或借用另一团队的环境与 Node，均返回 HTTP 409。为该 MCP 单独授权，再撤销配对、换一个 Node，新节点的许可为空，原回执仍可读。团队准备页仍逐项列出缺少的程序。此处没有运行第三方程序。

应用、扩展许可及锁文件三份测试串行 5/5 通过，耗时 54.8 秒。在保存许可的事务中同时锁定现行团队环境与配对后，应用和扩展两份测试再通过 3/3，用时 47.7 秒。[共用的许可记录](../../../../packages/teloa/platform/src/domains/resources/program-permissions.ts) · [扩展原行为](../../../../tests/community/extension-permissions.test.mjs)

## 命名 CLI 在一次性容器中的实际调用

2026-11-26，用两个合成 npm 压缩包验证清点操作。可信执行器按锁文件核对每份原件，将它们作为只读文件交给固定镜像。容器在空目录里离线安装，核对落盘包名、版本、完整性记录及入口，再运行清点程序。程序读到依赖返回的数量 7，以系统用户 1000 运行。标签中包含空格、中文标点和形似选项的文本，程序收到一个完整的标签参数。依赖的安装钩子未执行。[隔离运行](../../../../packages/teloa/tool-executor/src/application-cli.ts) · [容器测试](../../../../tests/community/executor/application-cli.test.mjs)

实际压缩包名与声明不符时，即使发布者提供了该压缩包的正确摘要，执行器也在调用前停止。另测了缺项、错类型、未声明选项、锁和包内容更改及撤权。上述三个 CLI 用例和原技能执行的两个用例共 5/5 通过，用时 9.7 秒。

390 像素宽的 Firefox 从市场的原预览展开「查看调用参数」，核对了选项和枚举，再采用、导出并导入第二套部署。CLI 和 stdio 的声明预览、程序许可两个文件共 3/3 通过，用时 43.3 秒。执行器实测采用本地合成原件和无凭据应用。员工任务经配对 Node 取得应用许可、原编号核对和 stdio 会话仍待联验。[浏览器测试](../../../../tests/community/managed-application-programs.test.mjs)

## 可信宿主核对并恢复 CLI 原回执

2026-11-26，用两个独立的客户端在本地 Unix 套接字上同时提交同一份签名许可，经过可信宿主和真实 Docker。许可绑定员工、调用账号、工具授权、环境、应用定义、实际参数和本次编号。安装准备可以同时进行，只有取得持久登记的一方能将参数交给程序。两次请求合计发出一次清点命令。替换签名里的调用账号或传输中的文件内容，两种请求均在启动前被拒。

停止执行和查询服务，使用原磁盘记录重新启动。发证端仅允许读取原结果时，查到的正文与签名和首次一致，再送一次执行请求也没有启动程序。CLI 宿主、CLI 执行器与原有技能许可三个文件共 10/10 通过，用时 7.7 秒。此轮由测试发证端签名，覆盖 Node 到同机执行器的运行和回读。[套接字与磁盘回执实测](../../../../tests/community/executor/application-cli-host.test.mjs)
