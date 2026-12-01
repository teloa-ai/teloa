# W08 外部派活的任务详情

2026-11-26 已将轮次链接接入[任务详情的执行过程](task-process-visibility.md)。以下保留 11 月 25 日的界面与测试记录。

2026-11-25。在 Firefox 里，由本人验收第一轮报告，再从桌面和手机宽度的任务详情打开已交付版本及本轮原会话。原界面取自本仓库 `61192a3b` 的 `EmployeeApiWorkPanel.tsx`，使用原主题、样式和中文翻译渲染一项合成工作。下表均截取「原 API 工作」面板，迁移后截图来自实际平台。[原页面要求](../../../../docs/architecture/entrypoints/workbench-migration/work.md#w08)

| 浏览器视口 | 原界面                                                            | 迁移后                                                             |
| ---------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1366 × 900 | [桌面原面板](skeleton-screens/original-external-work-desktop.png) | [桌面任务详情](skeleton-screens/current-external-work-desktop.png) |
| 390 × 844  | [窄屏原面板](skeleton-screens/original-external-work-narrow.png)  | [窄屏任务详情](skeleton-screens/current-external-work-narrow.png)  |

原有的刷新、打开会话和提交后续轮次保留在详情内。平台提供工作编号、调用方和可交付的固定版本。第一轮任务在第二轮开始后仍能打开原来的会话和成果，面板标明当前查看的轮次。窄屏上的工作编号可换行，页面和面板均无横向溢出。[平台交付契约](../../../../docs/architecture/entrypoints/d5-api-and-sdk.md)

- 本人签发合成调用凭据，选择由本人验收。报告提交后，SDK 暂时取不到该报告。本人验收后，浏览器和 SDK 读到同一份第一版正文，另一浏览器会话可从任务原链接打开它。
- 续办请求已经受理时断开网页回包。刷新、核对后，共有两轮和两个任务。打开第二轮时，第一轮的版本链接留在第一轮任务中。撤销调用凭据后，SDK 读取原工作返回 401。[网页用例](../../../../tests/community/external-employee-browser.test.mjs)
- SDK、HTTP 和 MCP 的模型归属、版本 2 退回时重取版本 1，以及签名通知重投的服务端验收见[外部派活与交付](../../integrate-community-backend/verification/external-employee-work.md)。

本次截图覆盖外部工作面板。执行结果未知时，由本人在原来源另行准备核验的抽屉属于独立操作，此处未验收。

## 原工作详情在按下核对按钮后到达

2026-11-30，Ubuntu 的 `d23a687b` 整轮在刷新后的「核对上次续办」等不到浏览器响应，原冻结构建单独复跑通过。随后在真实浏览器中先扣住只读的原工作详情，再由本人按下核对按钮。释放详情后，第二轮信息显示在按钮上方，原位置已经移出按钮范围。修正前松开鼠标没有发出核对请求，12 秒后复现同样的超时。[整轮失败记录](../../integrate-community-backend/verification/community-suite-release-candidates.md#d23a687b-的原-api-工作续办复验)

按钮现在沿用工作台已有的指针处理，让停在原位置的点击继续交给已按下的按钮。Firefox 确认原续办先被平台受理，在回包丢失后刷新并核对。核对发送的请求号、参数、原任务及版本与第一次相同，最终只有两个轮次和两个任务。第一轮的已交付版本仍留在原任务，第二轮可以从最新轮次链接打开。[浏览器回归](../../../../tests/community/external-employee-browser.test.mjs)

工作台构建和类型检查通过。macOS 和独立 Ubuntu arm64 各串行执行浏览器流程及外部交付、回调去重用例，两端均通过 2/2，零失败、取消及跳过。Ubuntu 复验使用核对过摘要的同一工作台构建。
