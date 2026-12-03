# environment-plugin-inventory Specification

## Purpose

工作台所有者可以选择已配对的执行环境，查看该 Node 的全局插件、可用 Agent 预设的会话组成、插件来源和报告时间。Teloa 平台模块使用独立视图展示其实际运行状态。

## Requirements

### Requirement: Read environment plugin composition

系统 SHALL 依据所选已配对且用户有权查看的执行环境，展示引擎信息、全局插件和该环境支持的 Agent 模式会话组成。配置启用状态与工具执行权限独立；页面 SHALL 支持搜索、按来源筛选及展开详情。

#### Scenario: Select an environment and a preset

- **WHEN** 用户在组件状态中选择执行环境和该环境支持的模式
- **THEN** 页面展示对应环境上报的引擎和插件，以及选中模式的会话条目；切换至平台模块时展示 Teloa 平台模块及其生命周期状态。

#### Scenario: Inspect an older or disconnected Node

- **WHEN** 所选环境离线或缺少清单
- **THEN** 页面标识已保存报告的时间或清单未知，不将平台模块或其他环境的条目用作替代。

#### Scenario: Protect local settings

- **WHEN** Node 发布插件清单
- **THEN** 只发布允许的描述字段；本地路径、插件配置、用户凭据及执行授权留在原有边界。
