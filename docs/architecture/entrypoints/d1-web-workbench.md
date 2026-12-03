# D1 网页工作台

[架构总览](../../architecture-design.md) · [产品 3.3 导航](../../product/user-workflows.md#33-导航) · [产品 6.2 首批验收](../../product/community-edition.md#网页工作台的首批验收) · [确认记录](../../../openspec/changes/archive/2026-11-19-finalize-d1-web-workbench/design.md#决策记录)

**网页工作台入口和首批验收范围已定稿（2026-11-19）。** 五项日常工作的桌面键盘与 Android TalkBack 验收，以及首页可用时间和传输量，已有本轮运行记录。平台工作台、实时对话与可见历史沿用已有的开工设计。[日常工作验收](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/daily-work-accessibility.md) · [首屏测量](../../../openspec/changes/archive/2026-12-02-migrate-workbench-interface/evidence/first-screen.md) · [开工设计](d1-workbench-architecture.md)

前置议题：[A1](../foundation/a1-execution-engine.md)、[A6](../foundation/a6-project-structure-and-ai-development.md)。

六个一级导航、示例团队及安全填写卡片按产品约定呈现。首页取[原工作台来源](d1-workbench-architecture.md#前端迁移基准)与[开箱约定](../../product/community-edition.md#62-开箱内容已定)。界面跟随浏览器语言，提供十种语言，按产品术语表检查用词。

已登录时，主导航左下角的头像菜单提供「账号」和「暂停后台工作」。手机先点「展开导航」即可打开同一菜单。暂停后，各页顶栏显示实际停止进度，有待核对的工作时标出数量。点击「恢复」，平台确认后收起提示。后台工作的范围与恢复条件见 [B3-D06](../core/b3-execution/pause-and-resume.md)。

## 手机日常工作与首次配置（D1-D01）

手机浏览器首批要能办完五项日常工作，包括对话派活、查进度、看证据、审批和验收。从「需要你」打开审批或验收事项时，回到原业务入口核对权限和状态。首次配模型、搭团队优先适配电脑，随电脑端验收。[B5 跨设备的「需要你」](../core/b5-events/attention-items.md)

## 扩展入口（D1-D02）

平台扩展统一在设置里管理。业务相关扩展也能从对应业务页打开，例如从团队的业务页打开已启用的工单扩展。通用扩展从设置里打开。扩展菜单、页面和设置入口沿用 A1 的兼容及启停规则，停用后清理相应的使用入口。具体支持的插槽、服务与兼容版本随实现验证。[A1 扩展兼容](../foundation/a1-extension-compatibility.md#带菜单和页面的扩展)

## 首批无障碍验收（D1-D03）

D1-D01 的五项日常工作逐项验收。每项都要实际办完两遍，一遍在电脑上只用键盘，一遍在手机上开启读屏。例如，验收一份调查报告时，两种方式都要能找到待验收任务，查看报告和证据，选择通过或退回，并获知提交结果。

表单单选和工具栏选择沿用同一套主题颜色、展开指示及键盘焦点。常规字段在桌面至少高 40 像素，在窄屏或触控设备至少高 44 像素。桌面工具栏可用紧凑尺寸。单选保留浏览器的键盘操作，触屏使用系统选项面板。页面、对话框和菜单按用途区分主要操作、次要操作、危险确认和图标按钮。

## 首屏性能（D1-D04）

等工作台能运行后，用实际构建测量首屏体积和可用时间。记录浏览器、网络、缓存和数据量，按页面可用的时点计时。「首屏几秒可用」沿用 A0 的体验目标，实测结果在运行验收时记录。[A0 容量与质量验收](../foundation/a0-capacity-and-validation.md#待验证目标)

## 多标签页实时更新（D1-D05）

多个对话和「需要你」共用一条工作台 SSE。同一登录的标签页共享连接，关闭持有连接的页面后由其他页接手。HTTP/1.1 下打开多个页面时，用户仍要能发送消息和处理审批。[工作台事件流与验收场景](d1-workbench-events.md)

## Teloa Node 入口补充

平台托管工作台，经授权访问 Node。业务团队、执行环境和项目工作区的选择，以及侧边终端、文件的数据来源，见 [D1-D06](d1-conversation-environment.md)。侧聊与交互终端分别见 [D1-D07](d1-side-chats.md) 和 [D1-D08](d1-interactive-terminals.md)。凭据从专门入口配置，第三方 DSH 前端扩展的通用跨端桥接仍按 [NODE-D10](../foundation/a2-teloa-node/overview.md#已明确暂缓node-d10) 延后。
