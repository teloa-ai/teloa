# Proposal

## Why

访客首页和登录后的首页使用了不同的标题、输入框和侧栏排版。深色工作台打开账号时会出现亮色表单。在 390 像素宽的手机上，已登录输入框的发送键还会单独占一行。

## What Changes

统一两种首页的欢迎区、输入区和公共导航。访客可以先写草稿，输入框下方说明登录后可查看的工作。账号弹窗沿用工作台主题和表单样式。窄屏输入工具为发送键预留位置。

## Capabilities

### Modified Capabilities

- `workbench-page-parity` 增加访客与已登录工作台之间的视觉连续性及窄屏验收场景。

## Impact

涉及 `@teloa/workbench` 和工作台浏览器测试。身份校验和私人数据读取遵循[登录和条件入口 S01](../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s01)与[A4 统一登录体验](../../../../docs/architecture/foundation/a4-login-and-sessions.md#统一登录体验)。此次调整在现有交互范围内实施。
