# A1 DSH 接入现状与依据

[A1 执行引擎](a1-execution-engine.md) · [创造模式与扩展兼容](a1-extension-compatibility.md) · [按提交查看源码](a6-rewrite-package-boundaries.md#按提交查看源码)

本文件区分历史快照、本轮静态复核和上游公开能力。源代码与配置可证明接线方式，不能代替安装、加载或升级的运行验证。

2026-11-20 在 `db337389` 核对，Web 启动入口 `db337389:packages/cli/src/runtime-webserver.ts` 仍加载 DSH Web 宿主，工作台入口 `db337389:packages/client/ui-workbench/src/index.ts` 仍引用 DSH 设置插件和配套 Cordis。重构将按[平台宿主与升级边界](a1-platform-host.md)替换这两处接线。

## 历史口径

原[实现快照](../baseline-snapshot.md)记录 320 个 DSH 包、42 个兼容补丁，固定 `0.2.1-rc.2`；补丁作用于运行目录中的私有副本。会话控制、子代理、Goal、tool-jobs、凭据、插件管理和遥测等涉及实现替换或继承上游类。业务核心不直接依赖 DSH，但 `harness-dsh` 同时承载计划调度、群路由和任务驱动；主插件集中注入服务，部分资源生命周期尚未托管。

2026-11-15 以 `9670586e` 复核：版本清单有 343 个 DSH 包声明，运行脚本实际选择 24 组补丁，覆盖部分客户端代码。声明数不是已安装包数，补丁选择数也不等于历史文件总数；前端、IM、语音等仍有直接 DSH 依赖，适配边界尚未完全收敛。当时工作树未安装 DSH，没有完成安装图或实际升级兼容验证。

历史代码还包含委派外部 Codex、Claude Code 的能力。新架构首版通过新适配器接入 DSH，其他运行时接入另行决定。[A1 引擎支持范围](a1-execution-engine.md#已定的引擎支持与业务权责)

## 2026-11-16 静态复核

Teloa 基线：`765996db`。以下是本轮读取配置和源码得到的事实，本轮未运行插件或升级引擎。

| 检查点         | 当前事实                                                                                                                                             | 代码依据                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 引擎版本       | 固定 `0.2.1-rc.2`；版本清单的上游源码基线为 `687f282e8625c6b8d11ff58211a90524be2e4317`                                                               | 根依赖 `765996db:package.json`、DSH 版本清单 `765996db:config/dsh-package-versions.json`                                                                           |
| 创造模式       | `preset-cordis` 仍启用，默认预设为 `teloa-standard`；配置存在不等于全部能力已验收                                                                    | 装配补丁 `765996db:packages/bundle/cordis.patch.yml`                                                                                                               |
| 热加载         | `client-hmr` 与 `hmr` 均为禁用；装配校验检查宿主 HMR 服务实际缺席。不能通过只改一个配置开关宣称已支持热加载                                          | 装配补丁 `765996db:packages/bundle/cordis.patch.yml`、`765996db:packages/harness-dsh/src/composition-safety.ts`                                                    |
| 扩展安装       | 已有继承 DSH Plugin Manager 的适配，处理受保护插件与保留命名空间，并调用上游安装能力                                                                 | `765996db:packages/harness-dsh/src/native-plugin-manager.ts`                                                                                                       |
| 前端页面与菜单 | 工作台提供 `main` 面板和 `layout`，声明了 `sidebar.panellist`；但 `WorkbenchSidebar` 仅渲染 `sidebar.settings`，因此不能据此保证社区菜单扩展入口可见 | 插槽与服务注册 `765996db:packages/client/ui-workbench/src/client/index.ts`、WorkbenchSidebar `765996db:packages/client/ui-workbench/src/client/WorkbenchFrame.tsx` |

HMR 配置注释记载了历史根布局卸载导致白屏等原因。这说明现有关闭策略的背景，不证明相同问题在上游当前版本仍存在。恢复前应在目标组合重新验证宿主装配、前端替换与安全检查。

## 上游能力依据

公开资料查阅日期：2026-11-16。下面分别引用 Teloa 固定版本和本轮查阅的上游源码快照；上游快照不是 Teloa 已安装版本，也不是本轮批准的升级目标。

| 能力                | 公开依据与适用范围                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 创造模式与持久安装  | 固定版本 `dsh-v0.2.1-rc.2` 的 [Cordis 工具说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.2/packages/extensions/tool-cordis/README.md)与 [Plugin Manager](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.2/packages/boot/plugin-manager/README.md)说明：创造模式通过 Plugin Manager 修改持久配置；HMR 开启时可即时应用，否则需要重启。安装代码运行于宿主进程，影响范围不局限于创建它的单次会话                                                        |
| 临时动态运行        | 快照 `39163dd30f703a79079e2d2446545cff3c453738` 的 [Host Runner](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/extensions/cordis-host-runner/README.md)与 [Client Runner](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/extensions/cordis-client-runner/README.md)区分定义、运行、停止和清除；临时定义属于进程内状态，浏览器刷新也不会自动恢复此前运行。它们不等同于持久安装流程 |
| Cordis 与前后端解耦 | 同一快照的[架构说明](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.md)与 [Web Client](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/web-client.md)说明服务注入、事件及可释放副作用；浏览器有独立上下文，通过通信和投影消费宿主状态，并非共享同一个进程内上下文                                                                                                   |
| 前端扩展            | 同一快照的 [UI Slots](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/client/ui-slots/README.md)与 [UI 插件开发指南](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md)给出 Client 模块、共享依赖、服务与插槽接入方式；插槽声明和实际渲染是不同环节，插件卸载需清理所属贡献                                                 |
| 升级兼容            | [固定发布版本的迁移指南](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/session-append-overloads/guide.md)记录 `Session.append` 包装接口迁移，说明升级可能要求代码适配；不能承诺任意新版本自动兼容                                                                                                                                                                                                                                            |

## 对设计的影响

已有机制足以支持 A1 的扩展方向，但平台仍需补齐前端入口、兼容声明、状态呈现与受控加载验证。上游有能力不等于 Teloa 当前已接通；代码里保留注册也不等于用户实际可用。本轮结果仅作为设计依据，具体实施与回归另行留档。
