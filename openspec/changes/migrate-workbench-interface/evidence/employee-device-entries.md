# 从员工档案打开电脑和工作邮箱

在「员工 → 工作」打开电脑，独立页面显示该员工的姓名、职责和所属团队。从这里可以放大预览、弹出窗口、回到该员工的档案，或打开与该员工的一对一对话。「更多员工操作 → 工作邮箱」保留原抽屉和未接入说明，关闭后焦点回到原菜单。[原档案组件](../../../../packages/client/ui-workbench/src/client/EmployeeDevices.tsx) · [迁入组件](../../../../packages/teloa/workbench/src/client/employee-computer/EmployeeDevices.tsx) · [电脑页面取数](../../../../packages/teloa/workbench/src/client/employee-computer/EmployeeComputerRoute.tsx)

## 2026-11-24 浏览器验收

使用两个正式团队，两个员工都叫「告警分析员」。Firefox 从甲组员工档案打开原电脑地址，在独立窗口看到甲组的姓名、职责和归属。返回员工详情仍是甲组，点「对话」只向甲组该员工提交一次。直接打开乙组员工的电脑看到乙组归属，乙组归档后仍可查看详情，「对话」不可用。访客打开同一地址只见登录页，浏览器没有请求员工目录；不存在的员工显示无法访问。未接入时「申请接管」禁用，邮箱只显示状态，所有操作均未请求远程桌面或邮箱服务。[实测用例](../../../../tests/community/employee-computer-browser.test.mjs) · [正式电脑页面](skeleton-screens/current-employee-computer-profile-desktop.png)

以 `61192a3b` 为基准，分别对照桌面和 390 像素宽窗口中的邮箱抽屉，使用同一组合成员工资料。两版的标题、员工姓名、状态及说明顺序一致。基准取样和正式档案的打开方式不同，关闭按钮的焦点外观略有差异。[原电脑画面及预览操作](optional-voice-and-device-interfaces.md)

| 邮箱抽屉 | 原版                                                        | 新版                                                       |
| -------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| 桌面     | [基准](skeleton-screens/original-employee-mail-desktop.png) | [迁入](skeleton-screens/current-employee-mail-desktop.png) |
| 窄屏     | [基准](skeleton-screens/original-employee-mail-narrow.png)  | [迁入](skeleton-screens/current-employee-mail-narrow.png)  |

员工电脑、档案、活动、对话、名册、条件设置和外观的七个测试文件合跑，15 项通过，零跳过。首次合跑相邻用例时，同名员工档案中的头像曾等待超时；原用例单独运行、三次带浏览器事件记录的复跑及最终合跑均通过，尚未复现原因。工作台类型检查、S10/T04/T06 源码清单及 OpenSpec 严格校验均通过。

## 电脑页在点「对话」时重新获得焦点

在员工独立电脑页按下「对话」后触发窗口焦点更新，暂时延迟员工目录响应，再松开鼠标。修复前旧按钮已从页面移走，Firefox 没有打开原对话。电脑页现在在同一登录会话、同一员工的目录复查期间保留按钮，响应到达后更新最新状态。换人、退出或读取失败会收起旧资料，平台仍按本人、团队与员工核对请求。修复后该用例能打开甲组原员工的对话；与原员工编辑器、设置和网页语音共 8 项通过。[可重复的鼠标按下与刷新步骤](../../../../tests/community/employee-computer-browser.test.mjs)

独立电脑页点击「对话」后，验收会等待原员工的姓名和可用的输入框出现，再切换到第二名员工。在 `969900d5` 的整组回归里，曾在地址刚改变就开始下一次导航，Firefox 报一个侧栏组件未加载。新版用例核对打开后的页面，保留了所有页面错误检查。与对话分组、私人侧聊、员工和项目单聊合跑 9/9 通过。
