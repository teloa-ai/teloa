# 原工作台的宿主注册

用 `pnpm check:workbench-sources --row C03` 可从对话页查回原文件卡。`registeredSources` 列出插槽引入的本地源码入口，`files` 还包括这些入口引用的样式、组件和资源。完整清单的 `outsidePageSources` 单列只在宿主入口可达、尚未归到页面的文件。[源码核对记录](../../../../../openspec/changes/migrate-workbench-interface/evidence/source-inventory.md#插槽装配的逐页源码)

原工作台通过 DSH 插槽把组件装进页面。独立工作台可在 React 中直接装配同一控件。下列清单用原入口文件和行号，把基准中的每处注册对应到新版页面、生产构建使用的文件或待迁的操作。[前端迁移基准](../../d1-workbench-architecture.md#前端迁移基准)

- [外壳、设置与预设](settings-and-shell.md)
- [对话、输入和侧栏](conversations.md)
- [工作卡与业务对象回执](work-cards.md)

| 迁移状态 | 怎样核对                                                               |
| -------- | ---------------------------------------------------------------------- |
| 已接入   | 目的组件进入发行构建，所列交互有工作台操作证据。                       |
| 部分接入 | 目的组件进入发行构建。该行写明了已有操作和仍缺的原行为。               |
| 仅迁源码 | 目的组件在仓库中，独立取样可用，当前发行构建未装配。                   |
| 待迁入   | 原控件或对应行为仍待接入，按该行记录找回。                             |
| 宿主内部 | 原注册只为原宿主实现细节服务，在此记录它原来的用途。                   |
| 其他版本 | 原社区版从未显示此控件。该行链接到基准源码中的版本判断和已定发行边界。 |

「后续安排」按每处原注册登记。**待接入或复验**表示尚需接上已定接口或核对真实操作。**按已定条件开放**表示服从该行引用的启动条件。**待产品确认**表示该行有一项行为或数据归属要由项目负责人决定。同一行可以同时有两项安排。查 `--slots` 的 `migration.followUp` 可分别筛选 `implementation`、`conditional` 和 `decision`。

文件及行号固定在 `61192a3b`。在基准的 `packages/client/ui-workbench/src/client/` 下用 `git show` 可查看原声明。目的文件相对于新版 `packages/teloa/workbench/src/client/`。执行 `pnpm check:workbench-sources --slots` 可查看声明名、键、原组件、条件和对应页面。同一行循环注册的多个键保留在该声明下；工作台实际启用的每种操作仍按所在页验收。[53 行页面清单](../index.md) · [固定版 DSH 浏览器包](../../../../../openspec/changes/migrate-workbench-interface/evidence/dsh-browser-packages.md)
