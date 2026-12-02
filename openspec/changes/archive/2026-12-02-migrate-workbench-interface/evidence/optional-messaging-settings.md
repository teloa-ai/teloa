# IM 渠道设置

工作台保留了原版的四种渠道表单、配对码、个人默认对话对象和群绑定。设置页从调用方取得就绪状态。只有就绪时才读取渠道、账号和群；恢复中的请求有独立的核对入口。正式发行工作台保留原设置导航和直达地址，渠道未启用时显示相应状态。[设置页](../../../../../packages/teloa/workbench/src/client/conditional-settings/ImChannelsSettingsPage.tsx) · [D2 IM 渠道](../../../../../docs/architecture/entrypoints/d2-im-channels.md)

## 操作对照

2026-11-24 以 `61192a3b` 的原组件和一组本地样本在 Firefox 核对。桌面和窄屏都保留了渠道状态、厂商选择、凭据表单、配对、人员和群绑定的顺序。原「主助手」改为「Teloa 助手」，密钥说明改为平台保管。下载开发包及旧版审批卡的限制说明只在宿主提供对应条件时显示。[桌面基准](skeleton-screens/original-messaging-desktop.png) · [桌面迁入](skeleton-screens/current-messaging-desktop.png) · [窄屏基准](skeleton-screens/original-messaging-narrow.png) · [窄屏迁入](skeleton-screens/current-messaging-narrow.png)

- 读状态和服务不可用时，配置表单关闭，取得渠道列表的调用次数为零。模拟就绪后，可核对上次操作、选 Lark、保存两项合成凭据；保存成功后原表单清空。密码字段与错误提示都没有回显凭据。
- 选定值班员工时，只修改样本账号的默认对话对象。绑定群后显示相应的渠道与群号，解绑后恢复空状态。取消删除渠道没有提交删除。
- 浏览器拒绝剪贴板写入时，配对码留在页面上可手动复制。浏览器确认写入成功后，才显示「已复制」并隐藏配对码。全过程未访问外部服务。[双屏交互回归](../../../../../tests/community/optional-im-settings.test.mjs)

在真实 Cordis 工作台从设置菜单打开 IM，提示「当前部署未启用 IM 通道」。刷新原直达地址仍选中该页，网络记录中没有 IM 渠道、配对、个人或群绑定请求。真实厂商收发、设备配对和员工通话分别按原条件验收。[正常安装的入口](../../../../../tests/community/optional-settings.test.mjs) · [S09 逐页记录](page-acceptance/library-market-settings.md)

工作台构建、TypeScript 与 S09 实际构建输入检查通过。渠道及三个正式设置入口、组件状态、网页语音、显示偏好和快捷键共 14 项浏览器与接口回归通过。

## 跨设备 HTTP 访问时复制

在 Firefox 中通过普通 HTTP 打开合成渠道设置页，生成配对码后点击「复制并隐藏」。旧页面在没有异步剪贴板接口时一直保留配对码，无法完成复制。现在沿用工作台已有的复制方式，按浏览器实际结果显示反馈。测试先让浏览器拒绝复制，确认原码仍可见，再从同一按钮重试。窄屏用浏览器的复制事件核对选中的六位原码；桌面另验异步剪贴板成功。两种情况下都只生成一次配对码。

同一轮在设备管理页核对了配对命令中的路径、套接字和本次配对编号。取消后发起新配对，按钮重新显示「复制本机配对命令」。在轨迹的结构化结果中，复制指定字段只得到该字段的原值。测试使用合成的渠道、设备和执行记录，拦截复制事件以保护宿主剪贴板。三份用例在 macOS 和 Ubuntu arm64 各 5/5 通过，含未启用服务的真实平台页面。[渠道配对](../../../../../tests/community/optional-im-settings.test.mjs) · [设备配对](../../../../../tests/community/optional-settings.test.mjs) · [轨迹字段](../../../../../tests/community/trajectory-views.test.mjs)
