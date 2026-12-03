## Why

工作台和 Node 使用的上下文插件落后于 npm 正式发布版。升级需要同时校验浏览器资源、Node 重建的历史和现有会话入口。

## What Changes

将两端固定到同一份 `dsh-context@0.90.1` 发布包，适配新版按需读取会话详情的方式，并保留图标入口和独立的底栏统计。

## Capabilities

### Modified Capabilities

- `workbench-page-parity` 明确上下文客户端与 Node 投影升级的配套验证。

## Impact

涉及个人 Node 适配器、工作台上下文浏览器、上游资产及许可、锁文件和浏览器验收。
