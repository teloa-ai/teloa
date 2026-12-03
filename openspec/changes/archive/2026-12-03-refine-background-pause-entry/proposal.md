# Proposal

## Why

工作台在所有已登录页面常驻「暂停后台工作」。即使没有后台任务，按钮也占用顶栏，还容易让人以为当前有任务正在运行。

## What Changes

将暂停入口收进右上角头像菜单。平台确认暂停后，在各页顶栏展示实际停止进度和恢复入口。

## Capabilities

### Modified Capabilities

- `workbench-page-parity` 增加按后台暂停状态显示全局操作入口的要求。

## Impact

涉及工作台顶栏、账号入口和浏览器验收。沿用现有后台控制接口及 B3-D06 的暂停语义。
