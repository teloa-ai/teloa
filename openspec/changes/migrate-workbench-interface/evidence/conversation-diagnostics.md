# 从会话或执行下载诊断

在原版 `61192a3b` 的会话页打开更多菜单，核对新工作台中的同一入口。「新建工作会话」「工作成果」「下载诊断副本」沿用原顺序。原版截图用空白私人会话，新版截图用已收到消息、Node 已离线的会话。两组各用 Firefox 打开实际工作台。[原版桌面](skeleton-screens/original-diagnostic-menu.png) · [新版桌面](skeleton-screens/current-diagnostic-menu.png) · [原版窄屏](skeleton-screens/original-diagnostic-menu-mobile.png) · [新版窄屏](skeleton-screens/current-diagnostic-menu-mobile.png)

## 文件里能核对什么

本人可以按会话或单次执行下载 NDJSON。在会话接口提供 `from`、`until` 时，按执行请求时间选取，包含起点、截至终点之前。首行记录平台版本、平台支持的协议版本、生成时间和范围。中间各行记录执行、Node、环境、时间和已确认的事件序号。末行记录数量、完整性和原因。单份最多包含最近 100 次执行与合计 1,200 个事件，文件内明确标出截断。原生会话编号、自由文本故障、消息、附件名和内容均排除。在页面上打开引擎详情另按该执行的权限读取。[B7 正式范围](../../../../docs/architecture/core/b7-observability/logs-and-exports.md) · [文件格式](../../../../packages/teloa/protocol/src/workbench/diagnostic-copy.ts) · [平台查询](../../../../packages/teloa/platform/src/domains/diagnostics/index.ts)

## 验收

- 配对测试 Node 先发送第 2 个事件。平台生成的文件标明缺口，已确认事件数为零。补齐第 1 个事件、收到失败回执并断开 Node 后，重读可以核对全部三个事件及失败类型。自由文本错误与合成聊天正文均未进入文件。
- 在真实 PostgreSQL 中核对会话、执行及时间范围。排除其他会话的数据，拒绝访客、员工身份和私人侧聊编号。1,250 条已确认事件中只导出 1,200 条，未知事件以固定类别表示。上传附件后，诊断只登记交付事件的类型，未带出附件编号、摘要、名称或正文。
- Firefox 通过键盘打开页头最右侧的菜单，保存一份可解析的文件。桌面和窄屏均核对了短对话的输入框停在原滚动区域底部。请求在途时取消、改看另一段对话，以及服务返回了错误的会话编号，均未保存过期文件。随后重新下载，文件对应新会话。整个过程只向该部署发请求。
- 实时查看「工作成果」时，尚未登记的上传不可见。Node 确认交付后，同一面板可打开、预览并发布该版文件，关闭发布窗口后仍可阅读原件。

复测成果附件时发现服务在取消读取后偶发遗留文件句柄。现在仅校验文件时会在校验结束关闭句柄，下载从刚校验过的同一文件读取。对空文件、跨多个读取块、损坏摘要、中途取消，以及读取期间替换文件做了回归。平台用例从与正常启动相同的编译入口运行。[文件读取回归](../../../../packages/teloa/platform/tests/record-facts.test.ts)

诊断与文件发布、传输、项目发布规则共 8 项集成测试通过。模型回执、六标签页共用事件流和独立登录工作台另做了回归。S07 的系统组件清单与完整引擎面板各自按对应验收行记录。[诊断专项](../../../../tests/community/diagnostic-copy.test.mjs) · [工作成果浏览器用例](../../../../tests/community/artifact-publications-browser.test.mjs) · [S07 页面清单](../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s07)
