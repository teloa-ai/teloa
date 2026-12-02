# 员工与助手的通话条

S09 保留了 `61192a3b` 的非模态通话条、拖动和键盘定位、静音、打断、挂断、回到原会话，以及浏览器端的音频采集和播放代码。员工显示自己的头像，助手使用产品统一头像。源码清单把通话条和媒体客户端标为条件组件。正式工作台的员工档案显示禁用的「通话」，语音设置说明当前可用的网页录音入口。原组件 `61192a3b:packages/client/ui-workbench/src/client/EmployeeVoiceCall.tsx` · [迁入组件与媒体许可证](../../../../../packages/teloa/workbench/src/client/voice/call/) · [S09 实施条件](../../../../../docs/architecture/entrypoints/d3-voice-and-devices.md)

## 2026-11-24 验收

- 在 Firefox 注入无语音服务的状态，通话条显示员工姓名、已结束状态及配置提示。可用方向键移动，点「查看会话」返回发起对话，点「关闭」收起。桌面和 390 像素宽窗口中的通话条与原组件均为 288 × 297 像素，逐像素一致。[桌面原版](skeleton-screens/original-voice-call-desktop.png) · [桌面迁入](skeleton-screens/current-voice-call-desktop.png) · [窄屏原版](skeleton-screens/original-voice-call-narrow.png) · [窄屏迁入](skeleton-screens/current-voice-call-narrow.png)
- 在语音就绪结果返回前挂断助手通话，迟到的就绪结果不会预约、读回或结束一通从未创建的通话。合成员工通话已请求预约时，首次丢失关闭回执会显示原来的重试按钮，重试复用原请求。浏览器在两种屏宽下都没有请求麦克风或打开媒体连接。[浏览器操作](../../../../../tests/community/voice-call-panel.test.mjs)
- 使用合成音频和本地模拟的媒体连接，核对采样、静音、跨来源拒绝、音频代次、播放中断和回收。设备报告已打开但还没有提供采样时，客户端等待首帧；在这期间取消会立即释放设备。14 项媒体用例与 1 项浏览器用例通过。音频播放排程保留原第三方 MIT 声明。[媒体用例](../../../../../tests/community/optional-settings/voice-media-cases.ts) · [第三方声明](../../../../../packages/teloa/workbench/src/client/voice/call/LICENSE)

当前发行的网页语音依旧从对话输入框录音、经本部署的 Node 转写后回填草稿；真实通话供应商、通话服务和硬件的验收随各自功能启动。[网页语音实测](../../2026-12-02-integrate-community-backend/verification.md#2026-11-23--r08-网页语音回到原草稿)
