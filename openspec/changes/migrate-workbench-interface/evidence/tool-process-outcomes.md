# 对话里的工具过程和结果

原工作台在 `61192a3b` 用 `NativeProcessOutcomeFlow.tsx` 包装 DSH 的过程组。原 Chrome 用例在本轮重跑，复现了成功写入、失败、回执不明，以及迟到和相互矛盾的结果。错误后原标题仍为“已调用工具”。基准用例位于该提交的 `packages/client/ui-workbench/tests/native-process-outcome.browser.test.ts`。[基准夹具的实际截图](skeleton-screens/original-tool-process.png)

新版沿用过程组标题、图标、展开箭头、文字高亮和独立滚动。展开后逐项列出所属工具和结果。父调用成功、子调用失败时，可在原位置看到是哪一项失败。刷新或 Node 离线后，从原对话读回已保存的回执。[桌面](skeleton-screens/current-tool-process-desktop.png) · [窄屏](skeleton-screens/current-tool-process-narrow.png) · [源码来源和许可证](../../../../packages/teloa/workbench/src/client/conversation/tool-activity/NOTICE.md)

| 验收                                 | 实际核对                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 固定 DSH，在临时目录使用本地合成模型 | `personal-environment-tools.test.mjs` 通过 Node 的真实引擎执行六次调用。五次成功，编辑不存在的文件失败。平台记录可核对六项的工具名和结果，原始路径、文件内容、命令输出和模型凭据均未出现在工具回执中。        |
| Node 重连与版本协商                  | `node-protocol-versions.test.mjs` 在版本 4 连接上核对“待核对”，另一个执行仍可正常查询。版本 5 连接按原事件编号补齐工具回执和结束事件，平台确认后 Node 才释放副本。                                            |
| 配对、归属、重传和分页               | `tool-activity.test.mjs` 核对了跨环境拒绝、先收到结果后收到开始、重复回执、冲突结果和执行结束后补报。65 项调用按 64 项分页，另一对话、匿名请求和员工代读不能取得原回执。                                      |
| Firefox 主聊                         | `tool-activity-browser.test.mjs` 在同一位置从“正在写入文件”更新为“已写入文件”。失败子调用保持可见。一组 26 项的历史调用在组内滚动，键盘可重新折叠。收到另一执行的回执时，界面允许重读，重读不会再次执行工具。 |

部分接入的范围是 C03 的过程组及逐项状态。原界面还能检查调用参数和结果正文，这项操作仍在 C03 清单。平台批准业务动作时的参数核对继续使用原审批入口。[C03 宿主注册](../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/conversations.md) · [Node 协议](../../../../docs/architecture/foundation/a2-teloa-node/node-protocol.md#主聊里的工具调用回执)

2026-11-27，表中四份社区测试一并运行，8/8 通过，用时 15.6 秒。另行运行基准 Chrome 用例，1/1 通过。Firefox 使用独立工作台的发行构建连接实际平台与配对 Node。[协议回归](../../../../tests/community/node-protocol-versions.test.mjs) · [实际引擎](../../../../tests/community/personal-environment-tools.test.mjs) · [回执校验](../../../../tests/community/tool-activity.test.mjs) · [浏览器操作](../../../../tests/community/tool-activity-browser.test.mjs)
