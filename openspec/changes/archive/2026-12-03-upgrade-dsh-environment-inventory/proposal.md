## Why

执行环境当前只报告三个发行组件。用户需要查看所选 Node 实际采用的 DSH 插件组合，以及平台自己装配的 Cordis 模块。DSH Node 及该页的交互参考同时升级到用户指定的 0.2.2-rc.5。

## What Changes

- 固定 DSH 官方发布和运行依赖，保留 Node 自己的执行环境和工具授权。
- 由 Node 提供只读插件清单，分别呈现全局条目与受支持预设的会话条目。
- 组件状态默认选择执行环境，提供独立的平台模块视图、搜索、来源筛选及可展开的条目。

## Capabilities

### New Capabilities

- `environment-plugin-inventory`：查看执行环境的插件组成及报告时间。

### Modified Capabilities

## Impact

影响 Node DSH 适配器、协议、平台组件状态读取、工作台设置和升级验收。
