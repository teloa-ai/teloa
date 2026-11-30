# W02 首次使用与团队起草

原版「继续工作」没有最近工作时，会显示对话图标、标题「从第一项工作开始」和一句提示。新工作台保留图标、标题、位置以及上方的助手输入框。首次使用的三步和「我想……」放在原提示所在处。已开始的工作仍在原列表显示。原首页源码 `61192a3b:packages/client/ui-workbench/src/client/WorkHome.tsx` · [产品开箱约定](../../../../docs/product/community-edition.md#62-开箱内容已定) · [意图和目的地](../../../../docs/product/user-workflows.md#31-我想)

| Firefox 视口 | 原版空态                                                   | 新版空态                                                  |
| ------------ | ---------------------------------------------------------- | --------------------------------------------------------- |
| 1360 × 900   | [原桌面](skeleton-screens/original-first-work-desktop.png) | [新桌面](skeleton-screens/current-first-work-desktop.png) |
| 390 × 844    | [原窄屏](skeleton-screens/original-first-work-narrow.png)  | [新窄屏](skeleton-screens/current-first-work-narrow.png)  |

原版从 `61192a3b` 对应的工作台和空数据启动，两侧均从页面截取同一段空态。查看示例后，正式首页仍显示三步引导。

## 三步各自办理到哪里

1. **配置模型。** 从首页进入模型设置；没有可用账号时，点「添加模型账号」。用工作空间共享范围保存一条合成的本地模型连接，回到「工作空间默认模型」选择并保存。平台读回的模型就是刚添加的一条。此处验证账号和默认配置的保存，模型回复另有真实 DSH 验收。[模型设置](../../../../docs/teams/auxiliary-models.md) · [真实模型验收](../../archive/2026-11-25-establish-execution-skeleton/verification.md)
2. **搭建团队。** 私人助手先取得用户填写的工作目标和可选系统名称。测试填写「货架盘点」和「库房登记簿」，检查申请和配对 Node 收到的内容。凭据失效时没有模型调用，重试沿用同一申请。查看建议、存为草稿、预览三个阶段均可单独核对。只有本人确认采用后才创建正式团队，重复取回采用回执保持同一个团队号。[问题表单](skeleton-screens/current-first-team-questions.png) · [从配置到采用的 Firefox 用例](../../../../tests/community/resource-drafts-browser.test.mjs) · [起草与采用说明](../../../../docs/teams/resource-drafts.md)
3. **交办第一件事。** 可打开本人的 Teloa 助手主聊，或按员工列出各团队的承办人。打开入口会定位原对话，派活要由用户发起。员工链路分别核对了原名册、发送消息、从消息创建任务、按任务要求提交以及本人验收。首页在产生正式工作后恢复最近工作列表。[员工对话](../../../../tests/community/employee-dialogues.test.mjs) · [消息派活与验收](../../../../tests/community/dialogue-assignments.test.mjs)

在十种产品语言的 Firefox 窄屏上核对三步的入口、本地化模型按钮、「我想……」里的十二个去处和页面宽度。另从空安装断网打开随发行提供的示例，再以同包新建正式团队，核对后者没有示例记录。[首页用例](../../../../tests/community/work-home.test.mjs) · [离线示例和同包另建](../../../../tests/community/team-example.test.mjs)

## 本次复验

- `pnpm test:resource-drafts` 构建社区版并通过 3 项。另从首页依次走到名册、发消息、按明确目标创建任务，连同草稿和交办用例共通过 6 项。
- 首页、断网示例及消息交办组合通过 5 项。市场、工作空间主模型和员工模型的相邻用例通过 5 项。各组合有重叠用例，分别记录运行结果。
- 工作台类型检查、`pnpm check:workbench-sources --row W02` 和 OpenSpec 全量严格校验通过。新生产包用两个桌面浏览器重测了首页首次可输入时间。[条件与样本](first-screen.md#首次引导接入后)

## 首页和任务页显示同一位负责人

2026-11-24，在 Firefox 给员工交办一项工作，首页和任务详情都显示员工姓名。本人接手后，「继续工作」和任务目录显示「本人」，首页的员工在办数减一。又从私人主聊提交一项需要批准的工具操作，首页显示「通用团队 · Teloa 助手」，任务列表和详情显示「Teloa 助手」。测试读回 PostgreSQL 中的任务，并实际点击三个入口。私人助手也能从本人选定的消息接办报告，再由本人逐版验收。[首页用例](../../../../tests/community/work-home.test.mjs) · [私人报告的首次交办与验收](../../integrate-community-backend/verification/assistant-reports.md)

运行 `node --test tests/community/work-home.test.mjs tests/community/work-directory.test.mjs tests/community/conversation-environments.test.mjs`，7 项通过；另核对 W02、W04 的源码清单和工作台类型。

## 从首次使用指南读取默认模型

2026-11-28，独立 Ubuntu 对 `7d92e664` 的整轮回归在点击「配置模型」后等待下拉框时超时。原记录无法区分页面是否到达模型设置、接口是否已响应。相同操作在另一份独立构建上复跑通过。验收用例现在核对工作台实际收到的登录状态、原链接到达的地址，以及平台返回的初始默认模型，再操作下拉框。[从设置到保存草稿的用例](../../../../tests/community/resource-drafts-browser.test.mjs)

新版用例在 macOS 和独立 Ubuntu 各通过 1/1，分别耗时 67 秒和 35 秒。两次均从空模型配置开始，经同一首页继续制作团队草稿，覆盖保存冲突和采用回执丢失。先前超时的原因尚未确定。

## 打开示例与从同一份包建队

2026-11-28，在 Firefox 中让平台正常创建示例，再把返回给页面的包名换成另一项。首页提示核对，重试沿用原申请号、来源、包名、版本和摘要。目录只读一次，业务库中只有一个示例团队。另一次在成功响应交给页面前转到市场，响应到达后保留市场页。打开「从此包创建正式团队」时若详情属于别的团队，浏览器不会提交预览。[回执与导航用例](../../../../tests/community/team-example-receipts.test.mjs)

从真实示例进入市场，准备请求包含原包的内容摘要。保留包名和版本只换摘要时，平台返回 409。用原包创建的正式团队没有示例记录。两份示例测试在 macOS 和独立 Ubuntu 上分别通过 2/2。两端均核对了另一个标签页从已移除的示例收回资源，以及正式团队仍可读取自己的记录。[离线开箱用例](../../../../tests/community/team-example.test.mjs)

## 首次登录时用鼠标打开示例

2026-11-29，从空卷用相同发行镜像连续安装五次。第五次 Firefox 在「看看示例」上按下鼠标时，按钮顶部在 455 像素处，抬起前移动到 479 像素处。鼠标位置未变，松开和点击都落在外层元素上，浏览器没有发出读取示例目录的请求。[当次发行包](../../integrate-community-backend/verification/community-source-package.md#58982188-的正式安装和离线示例)

[首装回归](../../../../tests/community/team-example.test.mjs)在真实登录后保留助手环境的读取回执，按下时选中示例，再让环境加载提示出现。用例先核实按钮确实已移出鼠标所在点，再松开鼠标。修复前收不到目录回执。按钮现在沿用工作台现有的鼠标按压处理，保持按下的目标；主动拖离按钮后松开仍可取消。Firefox 取得原目录与创建回执，并从同一份包另建空团队。用 Enter 打开、重试同一申请及离开首页后处理迟到回执的用例也通过。[键盘和回执](../../../../tests/community/team-example-receipts.test.mjs)
