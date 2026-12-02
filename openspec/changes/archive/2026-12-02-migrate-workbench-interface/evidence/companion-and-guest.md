# 助手小窗和访客外壳的两种视口

## 助手小窗 C06

Firefox 在 1366 × 900 和 390 × 844 两种视口展示相同的一问一答。原版用基准 `61192a3b` 的组件和原公开端口夹具，独立工作台从实际平台保存的私人对话读取消息。原版图仅取小窗本身；新版图遮盖了与布局无关的本机账号提示。两份视图中的发送按钮、历史区、打开完整会话和关闭小窗均可操作。原组件 `61192a3b:packages/client/ui-workbench/src/client/AssistantMiniChat.tsx` · [工作台实测](../../../../../tests/community/assistant-quick-chat.test.mjs)

| 视口 | 原组件                                                     | 独立工作台                                                  |
| ---- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| 桌面 | [原小窗](skeleton-screens/original-quick-chat-desktop.png) | [当前小窗](skeleton-screens/current-quick-chat-desktop.png) |
| 窄屏 | [原小窗](skeleton-screens/original-quick-chat-narrow.png)  | [当前小窗](skeleton-screens/current-quick-chat-narrow.png)  |

原定位计算采用 340 像素宽度，实际样式已改为 380 像素。在桌面复现时，小窗右缘到达 1378 像素，超出视口 12 像素。独立工作台按面板实际尺寸和可见视口定位。复验时，两种视口的小窗四边均在屏内，内容没有横向溢出。打开同一原主聊，丢失发送回执后显式重试，平台只收到一次工作。刷新后仍可找回草稿。已有个人主聊草稿时，展开完整会话也保留两份草稿供本人处理。[定位](../../../../../packages/teloa/workbench/src/client/companion/AssistantCompanion.tsx)

### 翻查更早消息时原地重试

2026-11-30，Firefox 在小窗翻查更早消息时收到一次 HTTP 503。修复前，小窗收起了已显示的历史。修复后，已确认的消息与草稿保持可见，键盘激活「重试」会读取同一个游标，成功后清除错误提示。测试核对了原对话的请求次数和游标，也核对了另一条主聊的消息未变。翻查返回 HTTP 403 时，小窗会清除已有的历史正文。

重新构建工作台后，用 Firefox 运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/assistant-quick-chat.test.mjs tests/community/conversation-directory.test.mjs`。macOS 和独立 Ubuntu 环境各 8/8 通过，均无失败、取消或跳过。范围为助手小窗及对话目录。[小窗测试](../../../../../tests/community/assistant-quick-chat.test.mjs) · [对话目录测试](../../../../../tests/community/conversation-directory.test.mjs)

## 访客外壳 W01 / S01

用基准单独发布的访客入口及新平台正式网页分别打开「总览」。首屏的提问、原输入框、菜单和登录位置可对照。新版底部说明工作在所选环境中执行。两种视口用键盘定位登录按钮，在新版按 Enter 均能打开本部署的登录表单。[固定基准](../../../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准) · [独立部署登录流程](../../../../../tests/community/workbench-login.test.mjs)

| 视口 | 原访客页                                                    | 独立工作台                                                   |
| ---- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| 桌面 | [原外壳](skeleton-screens/original-guest-shell-desktop.png) | [当前外壳](skeleton-screens/current-guest-shell-desktop.png) |
| 窄屏 | [原外壳](skeleton-screens/original-guest-shell-narrow.png)  | [当前外壳](skeleton-screens/current-guest-shell-narrow.png)  |

2026-11-25，小窗、群内私人侧聊和关闭 Node 的打包平台登录三份测试合计 6/6 通过，取消和跳过均为零。原小窗组件在两个视口各自关闭重开，仍能见到未发草稿。十种界面语言的小窗入口沿用该套件的实际浏览器验证。群侧聊向原群带回内容的独立边界见[群选段](../../../../../tests/community/group-side-chat.test.mjs)。
