# 私人助手创造模式

2026-11-25，从 `673e513f` 继续实施。工作台的选择器和标题标记来自固定版 DSH 的前端源码。平台记录每段私人主聊选定的模式，Teloa Node 在该对话选定的环境加载已有的 DSH 创造模式声明。审批、插件安装及员工的工具范围沿用各自的入口。[A1 扩展边界](../../../../../docs/architecture/foundation/a1-extension-compatibility.md) · [工作台预设界面对照](../../2026-12-02-migrate-workbench-interface/evidence/preset-settings.md)

| 核对的行为       | 实测结果                                                                                                                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首条消息前选模式 | Firefox 在正式工作台选择创造模式。平台保存选择并提高修订号，同一对话创建请求可找回原编号。按过期模式发消息会被拒绝。首条消息受理后，平台拒绝改选，网页刷新后保留原模式。                                                               |
| 离线阅读和重连   | 停掉真实 Node 并刷新网页，原回复和模式标记仍可读。重连同一 Node 后，从原输入框发送第二条超过 64 KiB 的消息。控制帧记录为带创造模式的 `startWithFile`，模型收到了首轮的助手回复，网页显示第二轮结果。                                   |
| 工具和模型用量   | 两个独立的 DSH 进程续用同一原生会话编号。合成模型实际调用 `cordis_inspect_list` 并收到引擎的服务清单。没有其他工具授权时，两项检查工具和技能读取可见；模型调用逐次计量，第一轮两次共 22 个输入、6 个输出 token，第二轮一次为 11 和 3。 |
| 执行范围         | 改目录、用普通模式续接同一原生会话以及把创造模式传给私人侧聊，均在调用模型前被拒绝。未协商创造模式的私人 Node 收到零次执行；用户在空对话改回标准模式后可以正常发送。员工的对话拒绝修改模式，同一请求重复提交不会启动第二次执行。       |

运行 `node --test --test-concurrency=1 tests/community/{assistant-creator-driver,private-conversation-mode,personal-environment-tools,side-question-driver,conversation-environments,model-backoff}.test.mjs`，10/10 通过，耗时 88 秒。平台和工作台完成构建，Node、引擎适配器、工作台和平台完成类型检查。源码清单核对了 53 项页面、59 个上游包，并在正式构建输入中找到两处会话控件。[浏览器和协议用例](../../../../../tests/community/private-conversation-mode.test.mjs) · [引擎工具及用量用例](../../../../../tests/community/assistant-creator-driver.test.mjs)

测试使用一次性 PostgreSQL、回环合成模型与固定版 DSH `0.2.1-rc.2`。设置页默认值的保存、跨页同步和未发送草稿的后续联验见[正式设置入口](../../2026-12-02-migrate-workbench-interface/evidence/preset-settings.md#正式设置入口)。
