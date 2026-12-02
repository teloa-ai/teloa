# T04 员工档案、职责版本与对话身份

2026-11-24。甲乙两个团队采用同一份正式团队包，各有一位独立的员工。本人从名册进入甲员工的档案，在「更多员工操作」里修改姓名、头像、岗位使命和负责范围。名册、员工卡片和一对一对话头显示新身份。乙员工和原模板仍显示原内容。[工作台用例](../../../../../tests/community/employee-profiles.test.mjs) · [员工与模板](../../../../../docs/architecture/modules/c2-employees-and-templates.md)

## 页面与版本

员工抽屉、头像选择器和编辑表单迁自当前仓库的原组件。基线为 `61192a3b`。原版截图在 Firefox 中渲染原编辑器与原样式，新版截图来自登录后的真实团队。两边使用同一个虚构姓名、职责、形状和颜色。新版多显示团队内的负责范围。已核对 1366 和 390 像素视口，另在德语浏览器验证编辑器、头像和负责范围。原编辑器 `61192a3b:packages/client/ui-workbench/src/client/EmployeeProfileEditor.tsx` · [迁入后](../../../../../packages/teloa/workbench/src/client/employees/EmployeeProfileEditor.tsx)

| 视口 | 原版                                                                 | 新版                                                                  |
| ---- | -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 桌面 | [原编辑窗口](skeleton-screens/original-employee-profile-desktop.png) | [新版编辑窗口](skeleton-screens/current-employee-profile-desktop.png) |
| 窄屏 | [原编辑窗口](skeleton-screens/original-employee-profile-narrow.png)  | [新版编辑窗口](skeleton-screens/current-employee-profile-narrow.png)  |

关闭后再编辑同一员工可找回草稿。在另一处先保存时，原窗口显示最新版本和自己的草稿，由本人选择是否放弃草稿重新编辑。测试还在服务端保存后丢弃浏览器回包，再从原窗口重试，核对同一请求只生成一个版本。档案的修改记录可以翻页查看，初始版本来自加入团队时的固定模板。

## 执行和对外授权

| 情形                             | 核对的结果                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 改名或更换头像                   | 对外调用方保留原授权。员工改名后还能在相同可见范围内接着原对话回答。                                                 |
| 修改职责或负责范围               | 新任务使用该员工的新职责。修改前已经交办的任务经 Temporal 和团队 Node 按原职责执行；员工对话按发出消息时的职责办理。 |
| 外部调用方持有旧职责版本         | 名单显示原授权已失效。旧凭据发起新工作被拒绝，本人核对新版本并授权后，新工作的回执带新版本号。                       |
| 用其他团队的员工号访问或重放请求 | 接口按本人、团队和员工核对归属。原请求可以找回原保存版本，改参数重放会被拒绝。                                       |

岗位使命与负责范围是工作说明。员工账号、模型、工具和资料继续从各自的绑定或授权读取。[档案服务](../../../../../packages/teloa/platform/src/domains/employee-profiles/index.ts) · [对外调用验收](../../2026-12-02-integrate-community-backend/verification/external-employee-work.md)

本次在实际工作分支运行员工档案、单聊、侧聊、资料执行、外部调用、团队归档与名册、员工任务、全局搜索、从对话交办及显示设置 11 份测试，23 项全部通过。正式包构建和工作台类型检查通过。

T04 的名册筛选见[员工名册验收](team-directory.md#按员工状态筛选)。档案内的[工作、协作和能力](employee-profile-activity.md)已接入实际记录。从名册起草、去市场挑选及打开新员工见[招募入口验收](employee-hiring.md)。

## 名册载入时打开员工档案

2026-11-30，在同名员工的团队页延迟名册请求。Firefox 先对「打开员工档案」按下鼠标，再收到正常的名册响应，名册把按钮移离指针。修复前，原地松手后没有出现员工档案地址。现在沿用工作台的按压处理，原地松手打开同一团队、同一员工的工作页签。其后的草稿编辑继续核对原员工、档案版次和另一位员工的状态。[浏览器回归](../../../../../tests/community/employee-profiles.test.mjs)

重建工作台后，串行运行 `employee-profiles`、`employee-activity` 和 `employee-computer-browser`。macOS 与独立 Ubuntu arm64 各 5/5 通过，无失败、取消或跳过。工作台类型、OpenSpec 严格校验及文档路径检查均通过。

## 从对话标题打开档案

基准 `61192a3b` 的 `WorkbenchFrame.tsx` 把员工身份按钮接到当前员工的详情。2026-11-27，在 `cd875c82` 上从新工作台名册进入单聊，Firefox 可见更新后的头像和姓名，但标题没有按钮。恢复原入口后，名册与对话共用员工详情。在对话内切换档案标签会保留会话地址。档案复制出来的链接仍指向名册里的这位员工。[会话外壳](../../../../../packages/teloa/workbench/src/client/conversation/SignedInConversation.tsx) · [员工详情](../../../../../packages/teloa/workbench/src/client/employees/EmployeeDetail.tsx)

原版 `TeamPage` 的嵌入模式直接显示员工主页。工作台在员工页签内用同一份档案正文显示头像、岗位和工作、协作、能力三个标签。用例在两个 Firefox 视口以键盘打开身份按钮，核对能力页的岗位使命、原对话地址和关闭后的焦点。换到另一团队的员工时收起前一位员工的页签。[浏览器与真实团队](../../../../../tests/community/employee-profiles.test.mjs)

在 1366 和 390 像素宽的 Firefox 中断开这位员工的 Node 后，档案仍能打开。返回了另一支团队的数据时，页面提示重读，保留原对话；切换到另一段单聊时，网页也未因此读取新环境的终端。概览、员工档案、工作与协作、员工状态四份测试串行通过 5 项，用时 2 分 21 秒。[桌面右栏](skeleton-screens/current-chat-employee-desktop.png) · [手机右栏](skeleton-screens/current-chat-employee-narrow.png)
